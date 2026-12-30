import assert from "node:assert/strict";

const previousFetch = globalThis.fetch;
const previousTimeout = globalThis.setTimeout;
const previousKey = process.env.AMAP_WEB_KEY;
let mode = "rate-limit-twice";
let scenarioAttempts = 0;
let totalFetches = 0;

function envelope(currentMode) {
  if (currentMode === "always-rate-limit" || (currentMode === "rate-limit-twice" && scenarioAttempts <= 2)) {
    return { status: "0", info: "CUQPS_HAS_EXCEEDED_THE_LIMIT", infocode: "10021", pois: [] };
  }
  return { status: "1", info: "OK", infocode: "10000", pois: [] };
}

try {
  process.env.AMAP_WEB_KEY = "offline-amap-key";
  globalThis.setTimeout = (callback, _delay, ...args) => previousTimeout(callback, 0, ...args);
  globalThis.fetch = async () => {
    totalFetches += 1;
    scenarioAttempts += 1;
    return Response.json(envelope(mode));
  };

  const { amapCounters, searchPlace } = await import("../src/lib/server/amap.ts");
  const retried = await searchPlace("重试后成功", { region: "离线重试城" });
  assert.equal(retried.ok, true);
  assert.equal(retried.entry.retries, 2);
  assert.equal(scenarioAttempts, 3);
  assert.equal(amapCounters().placeCalls, 3, "初始请求加两次重试必须记三次 HTTP attempt");

  mode = "success";
  for (let index = amapCounters().placeCalls; index < 118; index += 1) {
    const result = await searchPlace(`填充${index}`, { region: `离线城${index}` });
    assert.equal(result.ok, true);
  }
  assert.equal(amapCounters().placeCalls, 118);

  mode = "always-rate-limit";
  scenarioAttempts = 0;
  const beforeLimited = totalFetches;
  const limited = await searchPlace("在小时闸前限流", { region: "离线硬闸城" });
  assert.equal(limited.ok, false);
  assert.match(limited.error, /本小时.*120/);
  assert.equal(scenarioAttempts, 2, "第119、120次可以发出，第三个HTTP attempt必须被硬闸拦截");
  assert.equal(totalFetches - beforeLimited, 2);
  assert.equal(limited.entry.retries, 1, "被额度拦截的第二次重试不算已发生HTTP重试");
  assert.equal(amapCounters().placeCalls, 120);
  assert.equal(amapCounters().placeDailyUsed, 120);

  scenarioAttempts = 0;
  const blocked = await searchPlace("硬闸后的新请求", { region: "离线硬闸城" });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.entry.retries, 0);
  assert.equal(scenarioAttempts, 0, "达到小时硬闸后不得再发HTTP");
  assert.equal(amapCounters().placeCalls, 120);

  console.log("PASS 高德重试逐次计入小时/日额度，硬闸同时约束新请求与重试");
} finally {
  globalThis.fetch = previousFetch;
  globalThis.setTimeout = previousTimeout;
  if (previousKey === undefined) delete process.env.AMAP_WEB_KEY;
  else process.env.AMAP_WEB_KEY = previousKey;
}
