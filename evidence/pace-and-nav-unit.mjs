/**
 * 爸妈步速档位换算（0 新增高德调用）与高德步行导航外链离线单测。
 * 跑法：node --import ./evidence/register-alias.mjs evidence/pace-and-nav-unit.mjs
 */
import assert from "node:assert/strict";
import { makeCompleteFacts } from "./negotiation-fixture.ts";
import { amapWalkNavUrl } from "../src/lib/geo.ts";
import { solveSolo, withPaceMultiplier } from "../src/lib/negotiation/solo.ts";
import { isLongLeg, matchItineraryRestSpots } from "../src/lib/rest-spots.ts";
import {
  DEFAULT_PACE_MULTIPLIER,
  isPaceMultiplier,
  paceLabel,
  scaleWalkDuration,
} from "../src/lib/walk-minutes.ts";

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

const NOW = new Date("2026-11-15T05:00:00.000Z");

check("isPaceMultiplier 只接受 1 / 1.3 / 1.5，拒绝其他值，paceLabel 正确映射", () => {
  assert.equal(DEFAULT_PACE_MULTIPLIER, 1);
  assert.equal(isPaceMultiplier(1), true);
  assert.equal(isPaceMultiplier(1.3), true);
  assert.equal(isPaceMultiplier(1.5), true);
  for (const bad of [0, 0.5, 1.2, 2, "1.3", null, undefined, Number.NaN]) {
    assert.equal(isPaceMultiplier(bad), false, `不应接受 ${String(bad)}`);
  }
  assert.equal(paceLabel(1), "标准");
  assert.equal(paceLabel(1.3), "偏慢");
  assert.equal(paceLabel(1.5), "慢行");
});

check("scaleWalkDuration 正确按系数放缩秒数与分钟，且至少 1 分钟", () => {
  assert.deepEqual(scaleWalkDuration(600, 1), { durationSeconds: 600, durationMinutes: 10 });
  assert.deepEqual(scaleWalkDuration(600, 1.3), { durationSeconds: 780, durationMinutes: 13 });
  assert.deepEqual(scaleWalkDuration(600, 1.5), { durationSeconds: 900, durationMinutes: 15 });
  assert.deepEqual(scaleWalkDuration(20, 1.5), { durationSeconds: 30, durationMinutes: 1 });
});

check("withPaceMultiplier 放缩耗时但不改实测距离与折线，且不污染原 FactSet", () => {
  const facts = makeCompleteFacts();
  assert.equal(withPaceMultiplier(facts, 1), facts);
  assert.equal(withPaceMultiplier(facts, null), facts);

  const sampleKey = Object.keys(facts.legs)[0];
  assert.ok(sampleKey, "fixture 应至少含一条实测路段");
  const orig = facts.legs[sampleKey];
  orig.leg.steps = [{ instruction: "沿南宋御街向北直行", distanceMeters: 400, durationSeconds: 320 }];
  const origSeconds = orig.leg.durationSeconds;
  const origMinutes = orig.leg.durationMinutes;
  const origMeters = orig.leg.distanceMeters;

  const scaled = withPaceMultiplier(facts, 1.5);
  assert.notEqual(scaled, facts);
  const scaledEntry = scaled.legs[sampleKey];
  assert.equal(scaledEntry.leg.distanceMeters, origMeters);
  assert.deepEqual(scaledEntry.leg.polyline, orig.leg.polyline);
  assert.equal(scaledEntry.leg.durationSeconds, Math.round(origSeconds * 1.5));
  assert.equal(scaledEntry.leg.durationMinutes, Math.max(1, Math.round((origSeconds * 1.5) / 60)));
  assert.equal(scaledEntry.leg.steps?.[0].durationSeconds, 480);

  // 原始缓存中的值必须纹丝不动
  assert.equal(facts.legs[sampleKey].leg.durationSeconds, origSeconds);
  assert.equal(facts.legs[sampleKey].leg.durationMinutes, origMinutes);
  assert.equal(facts.legs[sampleKey].leg.steps?.[0].durationSeconds, 320);
});

check("solveSolo 套用 1.5× 慢行步速后增加总步行时间且在紧凑上限下重新剪枝", () => {
  const facts = makeCompleteFacts();
  const base = solveSolo(
    facts,
    { maxWalkMeters: null, maxSegmentMeters: null, mustVisit: [], neverAccept: [], paceMultiplier: 1 },
    NOW,
  );
  assert.equal(base.ok, true);
  assert.equal(base.explanation.paceMultiplier, 1);

  const slow = solveSolo(
    facts,
    { maxWalkMeters: null, maxSegmentMeters: null, mustVisit: [], neverAccept: [], paceMultiplier: 1.5 },
    NOW,
  );
  assert.equal(slow.ok, true);
  assert.equal(slow.explanation.paceMultiplier, 1.5);
  assert.ok(
    slow.explanation.totalWalkMinutes > base.explanation.totalWalkMinutes,
    `1.5× 步行分钟(${slow.explanation.totalWalkMinutes}) 应大于 1×(${base.explanation.totalWalkMinutes})`,
  );

  // 按 1× 刚好的纯步行分钟上限设限，切到 1.5× 必须遵守上限（删站或按实情返回不可行）
  const tightCap = base.explanation.totalWalkMinutes;
  const slowTight = solveSolo(
    facts,
    {
      maxWalkMeters: null,
      maxWalkMinutes: tightCap,
      maxSegmentMeters: null,
      mustVisit: [],
      neverAccept: [],
      paceMultiplier: 1.5,
    },
    NOW,
  );
  if (slowTight.ok) {
    assert.ok(slowTight.explanation.totalWalkMinutes <= tightCap);
    assert.ok(slowTight.solve.best.stops.length <= base.solve.best.stops.length);
  } else {
    assert.equal(slowTight.kind, "no-solution");
  }
});

check("慢速换算把原 <15 分钟的 700m 路段拉长至 >=15 分钟时，自动触发中途休息节点（0 新增高德调用）", () => {
  const p0 = { lat: 30.24, lng: 120.16 };
  const pMid = { lat: 30.2432, lng: 120.16 };
  const p1 = { lat: 30.2463, lng: 120.16 };

  const legStandard = {
    from: p0,
    to: p1,
    fromName: "起",
    toName: "甲",
    distanceMeters: 700,
    durationSeconds: 660, // 11 分钟，标准步速下不触发长路段
    durationMinutes: 11,
    polyline: [p0, pMid, p1],
  };
  assert.equal(isLongLeg(legStandard), false);

  const scaled = scaleWalkDuration(legStandard.durationSeconds, 1.5);
  const legSlow = { ...legStandard, ...scaled }; // 990s -> 17 分钟
  assert.equal(legSlow.durationMinutes, 17);
  assert.equal(isLongLeg(legSlow), true);

  const pool = [
    {
      id: "rest-mid-1",
      name: "清河坊便利店",
      position: { lat: 30.2432, lng: 120.1604 },
      address: "河坊街 88 号",
      typecode: "060200",
      opentime: "24小时",
    },
  ];
  const baseItinerary = {
    assumedStartAt: NOW.toISOString(),
    stops: [
      {
        flyaiId: "s1",
        amapId: "a1",
        name: "甲",
        position: p1,
        address: null,
        matchStatus: "matched",
        openingStatus: "unknown",
        stayMinutes: 30,
      },
    ],
    legs: [legStandard],
    totalMinutes: 61,
  };

  const lookupStandard = matchItineraryRestSpots("杭州市", baseItinerary, pool);
  assert.equal(lookupStandard.byLeg.length, 0);

  const lookupSlow = matchItineraryRestSpots(
    "杭州市",
    { ...baseItinerary, legs: [legSlow], totalMinutes: 67 },
    pool,
  );
  assert.equal(lookupSlow.byLeg.length, 1, "慢速换算达 17 分钟后应插入中途休息节点");
  assert.equal(lookupSlow.byLeg[0].legIndex, 0);
  assert.equal(lookupSlow.byLeg[0].primary.name, "清河坊便利店");
});

check("amapWalkNavUrl 生成规范的高德 GCJ-02 步行导航外链（含可选起点）", () => {
  const urlNoFrom = amapWalkNavUrl({
    name: "胡雪岩故居",
    position: { lat: 30.2389123, lng: 120.1723456 },
  });
  const parsed = new URL(urlNoFrom);
  assert.equal(parsed.origin + parsed.pathname, "https://uri.amap.com/navigation");
  assert.equal(parsed.searchParams.get("to"), "120.172346,30.238912,胡雪岩故居");
  assert.equal(parsed.searchParams.get("mode"), "walk");
  assert.equal(parsed.searchParams.get("policy"), "0");
  assert.equal(parsed.searchParams.get("src"), "buxingyoushu");
  assert.equal(parsed.searchParams.get("coordinate"), "gaode");
  assert.equal(parsed.searchParams.get("callnative"), "1");
  assert.equal(parsed.searchParams.get("from"), null);

  const urlWithFrom = amapWalkNavUrl({
    name: "清河坊历史街区",
    position: { lat: 30.241, lng: 120.17 },
    from: { position: { lat: 30.235, lng: 120.165 } },
  });
  const parsedWithFrom = new URL(urlWithFrom);
  assert.equal(parsedWithFrom.searchParams.get("from"), "120.165000,30.235000,起点");
});

console.log(`ALL ${passed} pace-and-nav checks passed.`);
