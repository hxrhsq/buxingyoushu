import { connection } from "next/server";
import { factsStoreStatus } from "@/lib/server/facts";

/**
 * Liveness：只证明当前进程能响应，不检查上游，也不宣称业务就绪。
 * 部署 readiness 请使用 /api/health/ready。
 */
export async function GET() {
  await connection();
  return Response.json({
    ok: true,
    status: "ok",
    check: "liveness",
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime()),
    serverTime: new Date().toISOString(),
    facts: factsStoreStatus(),
  });
}
