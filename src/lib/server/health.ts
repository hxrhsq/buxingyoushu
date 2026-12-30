import { mapJsConfig } from "./amap-js";
import { readAmapKey } from "./amap";
import { BAILIAN_VAR_NAMES, missingBailianVars } from "./bailian";

/** Readiness 只检查本实例配置，不发起上游请求，也不把配置存在冒充账户余额或业务实测。 */
export function readinessStatus() {
  const jsConfig = mapJsConfig();
  const missingBailian = missingBailianVars();
  const checks = {
    amapWebKey: Boolean(readAmapKey()),
    amapJsReady: jsConfig.ready,
    flyaiKey: Boolean(process.env.FLYAI_API_KEY?.trim()),
    bailianReady: missingBailian.length === 0,
  };
  const missing = [
    ...(checks.amapWebKey ? [] : ["AMAP_WEB_KEY"]),
    ...jsConfig.missing,
    ...(checks.flyaiKey ? [] : ["FLYAI_API_KEY"]),
    ...missingBailian,
  ];
  const ready = Object.values(checks).every(Boolean);
  return {
    ok: ready,
    status: ready ? "ready" : "not_ready",
    check: "readiness",
    checks,
    missing,
    missingBailianCount: missingBailian.length,
    requiredBailianVarCount: BAILIAN_VAR_NAMES.length,
    note: "仅检查本实例必需配置是否齐全；不代表上游凭证有效、账户有余额或真实业务链路已实测。",
  } as const;
}
