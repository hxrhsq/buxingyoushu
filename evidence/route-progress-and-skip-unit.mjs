/**
 * 「我到了」联动剩余体力 + 返程直线距离提醒 + 单站跳过（neverAccept 本地重排）离线单测。
 * 跑法：node --import ./evidence/register-alias.mjs evidence/route-progress-and-skip-unit.mjs
 */
import assert from "node:assert/strict";
import { makeCompleteFacts } from "./negotiation-fixture.ts";
import { buildElderSpeechSegments, formatElderShareText } from "../src/lib/elder-export.ts";
import { haversineMeters } from "../src/lib/geo.ts";
import { solveSolo } from "../src/lib/negotiation/solo.ts";
import {
  computeReturnStraightLineMeters,
  computeRouteProgress,
} from "../src/lib/route-progress.ts";

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

const sampleItinerary = {
  start: {
    name: "曲水亭街35号院",
    address: "曲水亭街35号",
    position: { lat: 36.669152, lng: 117.024244 },
  },
  stops: [
    {
      flyaiId: "s1",
      amapId: "a1",
      name: "百花洲",
      address: null,
      position: { lat: 36.6705, lng: 117.0249 },
      matchStatus: "matched",
      openingStatus: "open-24h",
      stayMinutes: 30,
    },
    {
      flyaiId: "s2",
      amapId: "a2",
      name: "芙蓉街",
      address: null,
      position: { lat: 36.6645, lng: 117.0218 },
      matchStatus: "matched",
      openingStatus: "open-24h",
      stayMinutes: 30,
    },
    {
      flyaiId: "s3",
      amapId: "a3",
      name: "宽厚里",
      address: null,
      position: { lat: 36.6612, lng: 117.0298 },
      matchStatus: "matched",
      openingStatus: "open-24h",
      stayMinutes: 30,
    },
  ],
  legs: [
    {
      from: { lat: 36.669152, lng: 117.024244 },
      to: { lat: 36.6705, lng: 117.0249 },
      fromName: "曲水亭街35号院",
      toName: "百花洲",
      distanceMeters: 200,
      durationSeconds: 180,
      durationMinutes: 3,
      polyline: [],
    },
    {
      from: { lat: 36.6705, lng: 117.0249 },
      to: { lat: 36.6645, lng: 117.0218 },
      fromName: "百花洲",
      toName: "芙蓉街",
      distanceMeters: 750,
      durationSeconds: 660,
      durationMinutes: 11,
      polyline: [],
    },
    {
      from: { lat: 36.6645, lng: 117.0218 },
      to: { lat: 36.6612, lng: 117.0298 },
      fromName: "芙蓉街",
      toName: "宽厚里",
      distanceMeters: 850,
      durationSeconds: 780,
      durationMinutes: 13,
      polyline: [],
    },
  ],
  totalWalkMeters: 1800,
  totalWalkMinutes: 27,
  totalStayMinutes: 90,
  bufferMinutes: 20,
  totalMinutes: 137,
  budgetMinutes: 240,
  feasible: true,
};

check("未点任何「我到了」时剩余步行等于全程，且忽略不在当前路线的旧站 id", () => {
  const p0 = computeRouteProgress(sampleItinerary, ["old-skipped-stop"]);
  assert.equal(p0.furthestArrivedIndex, -1);
  assert.equal(p0.arrivedCount, 0);
  assert.equal(p0.allArrived, false);
  assert.equal(p0.remainingStops, 3);
  assert.equal(p0.remainingWalkMeters, 1800);
  assert.equal(p0.remainingWalkMinutes, 27);
});

check("逐站点击「我到了」时动态扣减已完成路段，跳着点后站按最远站算剩余", () => {
  const p1 = computeRouteProgress(sampleItinerary, ["s1"]);
  assert.equal(p1.furthestArrivedIndex, 0);
  assert.equal(p1.allArrived, false);
  assert.equal(p1.remainingStops, 2);
  assert.equal(p1.remainingWalkMeters, 1600);
  assert.equal(p1.remainingWalkMinutes, 24);
  assert.equal(p1.completedWalkMeters, 200);

  // 漏点第 1 站直接点第 2 站，第 1~2 段均视作已走完，剩余只算第 3 段
  const p2 = computeRouteProgress(sampleItinerary, ["s2"]);
  assert.equal(p2.furthestArrivedIndex, 1);
  assert.equal(p2.remainingStops, 1);
  assert.equal(p2.remainingWalkMeters, 850);
  assert.equal(p2.remainingWalkMinutes, 13);

  // 到达最后一站，剩余归零
  const p3 = computeRouteProgress(sampleItinerary, ["s1", "s3"]);
  assert.equal(p3.furthestArrivedIndex, 2);
  assert.equal(p3.allArrived, true);
  assert.equal(p3.remainingStops, 0);
  assert.equal(p3.remainingWalkMeters, 0);
  assert.equal(p3.remainingWalkMinutes, 0);
  assert.equal(p3.completedWalkMeters, 1800);
});

check("computeReturnStraightLineMeters 准确计算终点到起点直线距离，并同步写入大字版导出文本与语音", () => {
  const expected = Math.round(
    haversineMeters(sampleItinerary.stops[2].position, sampleItinerary.start.position),
  );
  const actual = computeReturnStraightLineMeters(sampleItinerary);
  assert.equal(actual, expected);
  assert.ok(actual > 500 && actual < 1500, `期望直线约 1km 左右，实际 ${actual}m`);

  assert.equal(computeReturnStraightLineMeters({ start: sampleItinerary.start, stops: [] }), null);

  const shareText = formatElderShareText({ itinerary: sampleItinerary });
  assert.ok(shareText.includes(`直线约 ${actual} 米`));
  assert.ok(shareText.includes("不含回程"));

  const speech = buildElderSpeechSegments({ itinerary: sampleItinerary });
  assert.ok(speech[speech.length - 1].includes(`直线约${actual}米`));
});

check("单站一键「跳过这站」通过 neverAccept 本地重排，恢复后复原，删到不足 2 站如实报无解", () => {
  const NOW = new Date("2026-11-15T05:00:00.000Z");
  const facts = makeCompleteFacts();
  const base = solveSolo(
    facts,
    { maxWalkMeters: null, maxSegmentMeters: null, mustVisit: [], neverAccept: [] },
    NOW,
  );
  assert.equal(base.ok, true);
  const firstStop = base.solve.best.stops[0];

  // 跳过第 1 站
  const skipped = solveSolo(
    facts,
    { maxWalkMeters: null, maxSegmentMeters: null, mustVisit: [], neverAccept: [firstStop.flyaiId] },
    NOW,
  );
  assert.equal(skipped.ok, true);
  assert.equal(
    skipped.solve.best.stops.some((s) => s.flyaiId === firstStop.flyaiId),
    false,
    "重排结果不应再包含已跳过的站点",
  );

  // 恢复（清空 neverAccept）后恢复原路线
  const restored = solveSolo(
    facts,
    { maxWalkMeters: null, maxSegmentMeters: null, mustVisit: [], neverAccept: [] },
    NOW,
  );
  assert.equal(restored.ok, true);
  assert.deepEqual(
    restored.solve.best.stops.map((s) => s.flyaiId),
    base.solve.best.stops.map((s) => s.flyaiId),
  );

  // 排除过多站点直到只剩 1 站可走，必须如实返回 ok: false 而不硬凑单站假路线
  const almostAllIds = facts.pool.slice(0, facts.pool.length - 1).map((item) => item.id);
  const tooManySkipped = solveSolo(
    facts,
    { maxWalkMeters: null, maxSegmentMeters: null, mustVisit: [], neverAccept: almostAllIds },
    NOW,
  );
  assert.equal(tooManySkipped.ok, false);
});

console.log(`ALL ${passed} route-progress-and-skip checks passed.`);
