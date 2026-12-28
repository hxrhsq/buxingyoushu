import { connection } from "next/server";
import { mapJsConfig } from "@/lib/server/amap-js";
import { readAmapKey } from "@/lib/server/amap";
import { missingBailianVars } from "@/lib/server/bailian";
import { factsStoreStatus } from "@/lib/server/facts";

/**
 * 容器与 PlayGround 部署健康检查接口。
 * 只返回布尔就绪态与运行指标，绝不暴露任何密钥或脱敏前后缀。
 */
export async function GET() {
  await connection();
  const jsConfig = mapJsConfig();
  const missingBailian = missingBailianVars();
  const facts = factsStoreStatus();

  return Response.json({
    ok: true,
    status: "ok",
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime()),
    serverTime: new Date().toISOString(),
    env: {
      amapWebKey: Boolean(readAmapKey()),
      amapJsReady: jsConfig.ready,
      flyaiKey: Boolean(process.env.FLYAI_API_KEY?.trim()),
      bailianReady: missingBailian.length === 0,
      missingBailianCount: missingBailian.length,
    },
    facts,
  });
}
