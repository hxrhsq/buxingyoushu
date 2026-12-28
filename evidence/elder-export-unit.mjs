/**
 * 大字版「复制给爸妈（纯文字行程单）」与「朗读路线（分段语音脚本）」离线单测。
 * 跑法：node --import ./evidence/register-alias.mjs evidence/elder-export-unit.mjs
 */
import assert from "node:assert/strict";
import {
  buildElderSpeechSegments,
  formatElderShareText,
  formatElderSpeechText,
} from "../src/lib/elder-export.ts";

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
      name: "百花洲历史文化街区",
      address: "历下区百花洲",
      position: { lat: 36.6705, lng: 117.0249 },
      matchStatus: "matched",
      openingStatus: "open-24h",
      stayMinutes: 30,
    },
    {
      flyaiId: "s2",
      amapId: "a2",
      name: "芙蓉街",
      address: "历下区芙蓉街",
      position: { lat: 36.6645, lng: 117.0218 },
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
      toName: "百花洲历史文化街区",
      distanceMeters: 220,
      durationSeconds: 240,
      durationMinutes: 4,
      polyline: [],
    },
    {
      from: { lat: 36.6705, lng: 117.0249 },
      to: { lat: 36.6645, lng: 117.0218 },
      fromName: "百花洲历史文化街区",
      toName: "芙蓉街",
      distanceMeters: 920,
      durationSeconds: 1020,
      durationMinutes: 17,
      polyline: [],
    },
  ],
  totalWalkMeters: 1140,
  totalWalkMinutes: 21,
  totalStayMinutes: 60,
  bufferMinutes: 20,
  totalMinutes: 101,
  budgetMinutes: 240,
  feasible: true,
};

const sampleToilets = {
  cityName: "济南",
  found: 1,
  nearest: [
    {
      anchorName: "百花洲历史文化街区",
      toiletName: "百花洲公共洗手间",
      straightLineMeters: 85,
      position: { lat: 36.6702, lng: 117.0251 },
    },
  ],
  fromCache: true,
  newCalls: 0,
  note: "",
};

const sampleRestSpots = {
  cityName: "济南",
  found: 2,
  byStop: [
    {
      stopId: "s1",
      stopName: "百花洲历史文化街区",
      primary: {
        id: "r1",
        name: "百花洲茶社旁公园长廊",
        category: "park_plaza",
        categoryLabel: "公园/广场",
        position: { lat: 36.6704, lng: 117.025 },
        address: null,
        straightLineMeters: 60,
        score: 90,
        tags: ["免费"],
        opentime: null,
        openingConflict: false,
      },
      alternatives: [],
    },
  ],
  byLeg: [
    {
      legIndex: 1,
      fromName: "百花洲历史文化街区",
      toName: "芙蓉街",
      legDistanceMeters: 920,
      legDurationMinutes: 17,
      midpoint: { lat: 36.6675, lng: 117.023 },
      primary: {
        id: "r2",
        name: "泉城路便利店",
        category: "convenience",
        categoryLabel: "便利店",
        position: { lat: 36.6676, lng: 117.0233 },
        address: null,
        straightLineMeters: 95,
        score: 86,
        tags: ["24小时参考"],
        opentime: "24小时",
        openingConflict: false,
      },
      alternatives: [],
    },
  ],
  fromCache: true,
  newCalls: 0,
  note: "",
};

check("formatElderShareText 输出完整清爽的微信纯文本行程单（含步速、休息点、厕所与免责口径）", () => {
  const text = formatElderShareText({
    itinerary: sampleItinerary,
    toilets: sampleToilets,
    restSpots: sampleRestSpots,
    paceMultiplier: 1.3,
    limitMinutes: 120,
  });
  assert.ok(text.includes("曲水亭街35号院"));
  assert.ok(text.includes("一共去 2 个地方"));
  assert.ok(text.includes("1140 米"));
  assert.ok(text.includes("21 分钟"));
  assert.ok(text.includes("按偏慢步速 1.3× 换算"));
  assert.ok(text.includes("整趟（含逛和休息）约 101 分钟，没有超过说好的 2 小时"));
  assert.ok(text.includes("1. 百花洲历史文化街区"));
  assert.ok(text.includes("从集合点走过来：220 米，约 4 分钟"));
  assert.ok(text.includes("附近可歇：百花洲茶社旁公园长廊（公园/广场，直线约 60 米，营业以现场为准）"));
  assert.ok(text.includes("附近无障碍厕所：直线约 85 米"));
  assert.ok(text.includes("2. 芙蓉街"));
  assert.ok(text.includes("半路附近可歇：泉城路便利店（便利店，离路直线约 95 米，营业以现场为准）"));
  assert.ok(text.includes("已按 1.3× 慢速换算"));
  assert.ok(text.includes("开放与营业状态请以现场为准"));
});

check("formatElderShareText 按含逛总时长 totalMinutes 对比上限，而非误用纯步行时长", () => {
  // 纯步行只有 21 分钟，但含逛和休息总时长 101 分钟 > 90 分钟（1.5 小时），必须如实提醒超出
  const text = formatElderShareText({
    itinerary: sampleItinerary,
    paceMultiplier: 1,
    limitMinutes: 90,
    segmentLimitMeters: 800,
  });
  assert.ok(text.includes("提醒：整趟（含逛和休息）约 101 分钟（其中纯步行 21 分钟），超过了说好的 1.5 小时"));
  assert.ok(text.includes("提醒：最长一段连走 920 米，超过了说好的 800 米"));
  assert.ok(!text.includes("慢速换算"));
});

check("buildElderSpeechSegments 按总览+逐站+结语分段，口语自然且不含特殊外链符号", () => {
  const segments = buildElderSpeechSegments({
    itinerary: sampleItinerary,
    toilets: sampleToilets,
    restSpots: sampleRestSpots,
    paceMultiplier: 1.5,
    limitMinutes: 120,
  });
  // 1 段总览 + 2 站 + 1 段结语 = 4 段
  assert.equal(segments.length, 4);
  assert.ok(segments[0].includes("曲水亭街35号院"));
  assert.ok(segments[0].includes("慢行步速换算"));
  assert.ok(segments[1].includes("第1站，百花洲历史文化街区"));
  assert.ok(segments[1].includes("百花洲茶社旁公园长廊"));
  assert.ok(segments[1].includes("无障碍厕所"));
  assert.ok(segments[2].includes("第2站，芙蓉街"));
  assert.ok(segments[2].includes("泉城路便利店"));
  assert.ok(segments[3].includes("营业情况请以现场为准"));

  const full = formatElderSpeechText({
    itinerary: sampleItinerary,
    toilets: sampleToilets,
    restSpots: sampleRestSpots,
  });
  assert.ok(!full.includes("↗"));
  assert.ok(!full.includes("【"));
  for (const seg of segments) {
    assert.ok(seg.length <= 220, `单段朗读文本不宜过长以防截断，实际 ${seg.length} 字`);
  }
});

check("无休息点、无厕所、无上限时输出干净无空行错乱", () => {
  const text = formatElderShareText({ itinerary: sampleItinerary });
  assert.ok(!text.includes("undefined"));
  assert.ok(!text.includes("null"));
  assert.ok(!text.includes("附近可歇"));
  assert.ok(!text.includes("无障碍厕所"));
});

console.log(`ALL ${passed} elder-export checks passed.`);
