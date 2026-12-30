import assert from "node:assert/strict";
import { BAILIAN_VAR_NAMES } from "../src/lib/server/bailian.ts";
import { readinessStatus } from "../src/lib/server/health.ts";

const names = ["AMAP_WEB_KEY", "AMAP_JS_KEY", "AMAP_JS_SECURITY_CODE", "FLYAI_API_KEY", ...BAILIAN_VAR_NAMES];
const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
try {
  for (const name of names) delete process.env[name];
  const missing = readinessStatus();
  assert.equal(missing.ok, false);
  assert.equal(missing.status, "not_ready");
  assert.equal(missing.check, "readiness");
  assert.ok(missing.missing.includes("AMAP_WEB_KEY"));
  assert.ok(missing.missing.includes("FLYAI_API_KEY"));
  assert.equal(missing.missingBailianCount, BAILIAN_VAR_NAMES.length);

  Object.assign(process.env, {
    AMAP_WEB_KEY: "offline-web-secret",
    AMAP_JS_KEY: "offline-js-secret",
    AMAP_JS_SECURITY_CODE: "offline-js-code-secret",
    FLYAI_API_KEY: "offline-flyai-secret",
    DASHSCOPE_API_KEY: "offline-bailian-secret",
    BAILIAN_WORKSPACE_ID: "offline-workspace",
    BAILIAN_AGENT_ID: "offline-agent",
    BAILIAN_ENV_ID: "offline-environment",
  });
  const ready = readinessStatus();
  assert.equal(ready.ok, true);
  assert.equal(ready.status, "ready");
  assert.deepEqual(ready.missing, []);
  assert.match(ready.note, /不代表上游凭证有效/);
  const serialized = JSON.stringify(ready);
  for (const name of names) {
    assert.equal(serialized.includes(process.env[name]), false, `${name} 的值不得进入健康检查`);
  }

  delete process.env.FLYAI_API_KEY;
  const withoutFlyai = readinessStatus();
  assert.equal(withoutFlyai.ok, false);
  assert.equal(withoutFlyai.checks.flyaiKey, false);
  assert.ok(withoutFlyai.missing.includes("FLYAI_API_KEY"));

  process.env.FLYAI_API_KEY = "offline-flyai-secret";
  process.env.AMAP_JS_KEY = process.env.AMAP_WEB_KEY;
  const duplicateAmapKey = readinessStatus();
  assert.equal(duplicateAmapKey.ok, false);
  assert.equal(duplicateAmapKey.checks.amapJsReady, false);

  console.log("PASS liveness/readiness 分离，配置缺失可拒绝就绪且不泄露任何密钥");
} finally {
  for (const name of names) {
    if (previous[name] === undefined) delete process.env[name];
    else process.env[name] = previous[name];
  }
}
