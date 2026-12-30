import assert from "node:assert/strict";
import { matchItineraryRestSpots } from "../src/lib/rest-spots.ts";
import { auxiliaryLookupNotice, auxiliaryLookupStatusLabel } from "../src/lib/verification-view.ts";

const previousFetch = globalThis.fetch;
const previousKey = process.env.AMAP_WEB_KEY;
let mode = "fail";
let sequence = [];
try {
  process.env.AMAP_WEB_KEY = "offline-amap-key";
  globalThis.fetch = async () => {
    const current = sequence.length ? sequence.shift() : mode;
    if (current === "fail") {
      return Response.json({ status: "0", info: "INVALID_USER_KEY", infocode: "10001", pois: [] });
    }
    return Response.json({ status: "1", info: "OK", infocode: "10000", pois: [] });
  };

  const { lookupRestSpots } = await import("../src/lib/server/rest-spots.ts");
  const { lookupToilets } = await import("../src/lib/server/toilets.ts");
  const itinerary = (stops) => ({
    stops: stops.map((position, index) => ({ flyaiId: `s${index}`, name: `站点${index}`, position })),
    legs: [],
    assumedStartAt: "2026-12-30T10:00:00+08:00",
    totalMinutes: 120,
  });

  const failedRest = await lookupRestSpots("离线失败城", itinerary([{ lat: 30.1, lng: 120.1 }]));
  assert.equal(failedRest.lookup.status, "failed");
  assert.equal(failedRest.lookup.errors.length, 1);
  assert.match(failedRest.lookup.errors[0], /10001/);

  sequence = ["ok", "fail"];
  const partialRest = await lookupRestSpots("离线部分城", itinerary([
    { lat: 30.2, lng: 120.2 },
    { lat: 31.2, lng: 121.2 },
  ]));
  assert.equal(partialRest.lookup.status, "partial", "一次成功一次失败必须标记覆盖不完整");
  assert.equal(partialRest.lookup.errors.length, 1);

  mode = "ok";
  const emptyRest = await lookupRestSpots("离线空城", itinerary([{ lat: 32.1, lng: 122.1 }]));
  assert.equal(emptyRest.lookup.status, "empty");
  assert.deepEqual(emptyRest.lookup.errors, []);

  mode = "fail";
  const failedToilets = await lookupToilets("离线厕所失败城", [{ name: "一站", position: { lat: 30.1, lng: 120.1 } }]);
  assert.equal(failedToilets.status, "failed");
  assert.equal(failedToilets.errors.length, 1);
  mode = "ok";
  const emptyToilets = await lookupToilets("离线厕所空城", [{ name: "一站", position: { lat: 30.1, lng: 120.1 } }]);
  assert.equal(emptyToilets.status, "empty");
  assert.deepEqual(emptyToilets.errors, []);

  const rematched = matchItineraryRestSpots("离线部分城", itinerary([]), [], {
    newCalls: 0,
    fromCache: true,
    status: partialRest.lookup.status,
    errors: partialRest.lookup.errors,
  });
  assert.equal(rematched.status, "partial", "零调用重排也必须保留原查询失败范围");
  assert.equal(rematched.errors.length, 1);

  assert.match(auxiliaryLookupNotice("无障碍厕所", failedToilets), /不能据此判断/);
  assert.match(auxiliaryLookupNotice("沿途休息点", partialRest.lookup), /未覆盖区域/);
  assert.equal(auxiliaryLookupNotice("沿途休息点", emptyRest.lookup), null);
  assert.equal(auxiliaryLookupStatusLabel("empty"), "确认无候选");
  assert.equal(auxiliaryLookupStatusLabel(undefined), "旧记录未标注");

  console.log("PASS 休息点/厕所区分 empty、partial、failed，界面提示与重排保留状态");
} finally {
  globalThis.fetch = previousFetch;
  if (previousKey === undefined) delete process.env.AMAP_WEB_KEY;
  else process.env.AMAP_WEB_KEY = previousKey;
}
