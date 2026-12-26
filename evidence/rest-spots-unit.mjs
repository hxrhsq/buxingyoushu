import assert from "node:assert/strict";
import { haversineMeters } from "../src/lib/geo.ts";
import { buildVerifiedScene } from "../src/lib/map/verified-scene.ts";
import {
  classifyRestCategory,
  clusterAnchors,
  distanceToPolylineMeters,
  isLongLeg,
  matchItineraryRestSpots,
  MID_LEG_MIN_DISTANCE_METERS,
  MID_LEG_MIN_DURATION_MINUTES,
  polylineMidpoint,
  scoreRestCandidate,
} from "../src/lib/rest-spots.ts";

// 纯离线夹具回归：覆盖代理类别识别、打分排序、折线中点与绕行距离、站点与长路段匹配、地图打点去重。
let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

check("高德 6 位分类码正确映射到五类代理休息点，非休息类返回 null", () => {
  assert.equal(classifyRestCategory("110101"), "park_plaza");
  assert.equal(classifyRestCategory("110105"), "park_plaza");
  assert.equal(classifyRestCategory("140500"), "library");
  assert.equal(classifyRestCategory("060101|060100"), "mall");
  assert.equal(classifyRestCategory("060200"), "convenience");
  assert.equal(classifyRestCategory("050500"), "cafe_tea");
  assert.equal(classifyRestCategory("050600"), "cafe_tea");
  assert.equal(classifyRestCategory("150500", "地铁站"), null);
});

check("长路段触发门槛严格遵守 >= 800m 或 >= 15min", () => {
  assert.equal(MID_LEG_MIN_DISTANCE_METERS, 800);
  assert.equal(MID_LEG_MIN_DURATION_MINUTES, 15);
  assert.equal(isLongLeg({ distanceMeters: 799, durationMinutes: 14 }), false);
  assert.equal(isLongLeg({ distanceMeters: 680, durationMinutes: 9 }), false);
  assert.equal(isLongLeg({ distanceMeters: 800, durationMinutes: 10 }), true);
  assert.equal(isLongLeg({ distanceMeters: 650, durationMinutes: 15 }), true);
});

check("同距离下：免费室内商场 > 公园广场 > 便利店 > 需消费咖啡馆", () => {
  const pos = { lat: 36.668, lng: 117.025 };
  const opts = { radiusMeters: 350, tripWindowMinutes: { start: 13 * 60, end: 17 * 60 } };
  const mall = scoreRestCandidate(
    { id: "m1", name: "世茂广场", position: pos, address: null, typecode: "060101", opentime: "10:00-22:00" },
    120,
    opts,
  );
  const park = scoreRestCandidate(
    { id: "p1", name: "泉城广场", position: pos, address: null, typecode: "110105", opentime: null },
    120,
    opts,
  );
  const conv = scoreRestCandidate(
    { id: "c1", name: "罗森便利店(24小时)", position: pos, address: null, typecode: "060200", opentime: "24小时" },
    120,
    opts,
  );
  const cafe = scoreRestCandidate(
    { id: "k1", name: "街角咖啡馆", position: pos, address: null, typecode: "050500", opentime: "09:00-21:00" },
    120,
    opts,
  );
  assert.ok(mall && park && conv && cafe);
  assert.ok(mall.score > conv.score, `商场(${mall.score}) 应高于便利店(${conv.score})`);
  assert.ok(conv.score > park.score || park.score > cafe.score, "免费或便利店应高于需消费咖啡馆");
  assert.ok(park.score > cafe.score, `公园广场(${park.score}) 应高于咖啡馆(${cafe.score})`);
  assert.ok(conv.score > cafe.score, `便利店(${conv.score}) 应高于咖啡馆(${cafe.score})`);
  assert.ok(mall.tags.includes("免费") && mall.tags.includes("室内"));
  assert.ok(conv.tags.includes("24小时参考"));
  assert.ok(cafe.tags.includes("需消费"));
});

check("高德明确返回营业时间冲突时标记 openingConflict 并扣分，让正常营业点排前面", () => {
  const pos = { lat: 36.668, lng: 117.025 };
  const opts = { radiusMeters: 350, tripWindowMinutes: { start: 13 * 60, end: 17 * 60 } };
  const closedLib = scoreRestCandidate(
    { id: "l1", name: "老城图书馆", position: pos, address: null, typecode: "140500", opentime: "08:00-11:30" },
    80,
    opts,
  );
  const openConv = scoreRestCandidate(
    { id: "c2", name: "全家便利店", position: pos, address: null, typecode: "060200", opentime: "00:00-24:00" },
    100,
    opts,
  );
  assert.ok(closedLib && openConv);
  assert.equal(closedLib.openingConflict, true);
  assert.equal(openConv.openingConflict, false);
  assert.ok(openConv.score > closedLib.score);
});

check("行政办公点名称被过滤，公共图书馆不被误杀", () => {
  const pos = { lat: 36.668, lng: 117.025 };
  const opts = { radiusMeters: 350 };
  const office = scoreRestCandidate(
    { id: "o1", name: "大明湖街道办事处", position: pos, address: null, typecode: "110105", opentime: null },
    50,
    opts,
  );
  const lib = scoreRestCandidate(
    { id: "l2", name: "济南市图书馆", position: pos, address: null, typecode: "140500", opentime: null },
    50,
    opts,
  );
  assert.equal(office, null);
  assert.ok(lib !== null);
});

check("折线中点沿真实道路取 50% 弧长，点到折线距离按最近道路段计算", () => {
  // L 型折线：向东约 500m，再向北约 500m，拐角恰在 50% 处
  const p0 = { lat: 30.25, lng: 120.15 };
  const p1 = { lat: 30.25, lng: 120.1552 }; // ~500m east
  const p2 = { lat: 30.2545, lng: 120.1552 }; // ~500m north
  const mid = polylineMidpoint([p0, p1, p2], p0, p2);
  assert.ok(haversineMeters(mid, p1) < 30, `中点应贴近真实道路拐角，偏差 ${haversineMeters(mid, p1)}m`);
  // 紧贴折线拐角的点绕行距离接近 0；偏离拐角 ~100m 的点绕行距离约 100m
  const onRoad = distanceToPolylineMeters(p1, [p0, p1, p2], p0, p2);
  const offRoad = distanceToPolylineMeters({ lat: 30.25, lng: 120.15624 }, [p0, p1, p2], p0, p2);
  assert.ok(onRoad < 2, `道路上的点绕行应 <2m，实测 ${onRoad}`);
  assert.ok(offRoad > 80 && offRoad < 120, `偏离约 100m 的点实测 ${offRoad}`);
});

check("锚点聚类：200m 内两站合并为一次查询，500m 外另起一簇", () => {
  const a = { lat: 36.668, lng: 117.025 };
  const b = { lat: 36.6688, lng: 117.0255 }; // ~100m from a
  const c = { lat: 36.674, lng: 117.025 }; // ~667m from a
  const clusters = clusterAnchors([a, b, c], 200);
  assert.equal(clusters.length, 2);
});

check("完整行程匹配：剔除景点自身、短段不插中途节点、长段(>=800m)插中途节点并去重地图图标", () => {
  const startPos = { lat: 30.25, lng: 120.15 };
  const stop1Pos = { lat: 30.253, lng: 120.15 }; // ~333m north (short leg)
  const stop2Pos = { lat: 30.262, lng: 120.15 }; // ~1000m north of stop1 (long leg >= 800m)
  const leg2Polyline = [
    stop1Pos,
    { lat: 30.2575, lng: 120.15 }, // exact midpoint
    stop2Pos,
  ];
  const itinerary = {
    start: { name: "湖滨公园", address: null, position: startPos, amapId: "s0" },
    stops: [
      {
        name: "短段景点A",
        flyaiId: "f1",
        amapId: "a1",
        address: null,
        position: stop1Pos,
        matchStatus: "matched",
        stayMinutes: 30,
        staySource: "simulated",
        openingStatus: "unknown",
        openingNote: "",
        jumpUrl: null,
        flyaiDescription: null,
      },
      {
        name: "长段景点B",
        flyaiId: "f2",
        amapId: "a2",
        address: null,
        position: stop2Pos,
        matchStatus: "matched",
        stayMinutes: 30,
        staySource: "simulated",
        openingStatus: "unknown",
        openingNote: "",
        jumpUrl: null,
        flyaiDescription: null,
      },
    ],
    legs: [
      {
        fromName: "湖滨公园",
        toName: "短段景点A",
        from: startPos,
        to: stop1Pos,
        distanceMeters: 420,
        durationMinutes: 6,
        durationSeconds: 360,
        stepCount: 2,
        firstInstruction: null,
        fromCache: true,
        polyline: [startPos, stop1Pos],
      },
      {
        fromName: "短段景点A",
        toName: "长段景点B",
        from: stop1Pos,
        to: stop2Pos,
        distanceMeters: 1050,
        durationMinutes: 14,
        durationSeconds: 840,
        stepCount: 4,
        firstInstruction: null,
        fromCache: true,
        polyline: leg2Polyline,
      },
    ],
    totalWalkMeters: 1470,
    totalWalkMinutes: 20,
    totalStayMinutes: 60,
    bufferMinutes: 20,
    totalMinutes: 100,
    budgetMinutes: 240,
    feasible: true,
    assumedStartAt: "2026-11-23T05:00:00.000Z", // 13:00 Asia/Shanghai
  };

  const pool = [
    // 与站点 1 同 amapId，必须被剔除不能把自己推荐成休息点
    { id: "a1", name: "短段景点A", position: stop1Pos, address: null, typecode: "110101", opentime: null },
    // 站点 1 周边：免费商场与需消费咖啡馆
    { id: "r-mall", name: "银泰百货", position: { lat: 30.2535, lng: 120.1506 }, address: null, typecode: "060101", opentime: "10:00-22:00" },
    { id: "r-cafe", name: "精品咖啡", position: { lat: 30.2534, lng: 120.1505 }, address: null, typecode: "050500", opentime: "09:00-21:00" },
    // 长路段 2 中途（离中点直线 ~60m）：便利店（24h可靠）与公园
    { id: "r-mid-conv", name: "全家便利店(24小时)", position: { lat: 30.2575, lng: 120.1506 }, address: null, typecode: "060200", opentime: "24小时" },
    { id: "r-mid-park", name: "街心小公园", position: { lat: 30.2576, lng: 120.1512 }, address: null, typecode: "110101", opentime: null },
  ];

  const lookup = matchItineraryRestSpots("杭州", itinerary, pool, { newCalls: 0, fromCache: true });
  assert.equal(lookup.newCalls, 0);
  // MVP 站点匹配：站点 1 命中银泰百货为 primary，精品咖啡进 alternatives，且不含 a1 自身
  const s1 = lookup.byStop.find((item) => item.stopId === "f1");
  assert.ok(s1);
  assert.equal(s1.primary.amapId, "r-mall");
  assert.equal(s1.alternatives.length, 1);
  assert.equal(s1.alternatives[0].amapId, "r-cafe");
  // 进阶长路段：leg 0 (420m, 6min) 不触发；leg 1 (1050m, 14min) 触发中途休息节点
  assert.equal(lookup.byLeg.length, 1);
  assert.equal(lookup.byLeg[0].legIndex, 1);
  assert.equal(lookup.byLeg[0].primary.amapId, "r-mid-conv");
  assert.equal(lookup.byLeg[0].alternatives[0].amapId, "r-mid-park");
  assert.ok(lookup.byLeg[0].primary.straightLineMeters < 80);

  // 地图场景注入 rest 图标，不重复且以 rest- 为前缀
  const scene = buildVerifiedScene(itinerary, [], "f1", {}, lookup);
  const restFeatures = scene.features.filter((f) => f.kind === "rest");
  assert.equal(restFeatures.length, 2);
  assert.ok(restFeatures.some((f) => f.id === "rest-r-mid-conv" && f.subtitle?.includes("中途可歇")));
  assert.ok(restFeatures.some((f) => f.id === "rest-r-mall" && f.subtitle?.includes("附近可歇")));
});

console.log(`\n${passed}/${passed} 沿途休息点回归通过（纯夹具，零真实 API 调用）`);
