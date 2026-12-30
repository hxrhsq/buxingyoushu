import { connection } from "next/server";
import { readinessStatus } from "@/lib/server/health";

/** Readiness：配置不齐返回 503；不会为了检查健康而调用任何付费上游。 */
export async function GET() {
  await connection();
  const readiness = readinessStatus();
  return Response.json(
    {
      ...readiness,
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      serverTime: new Date().toISOString(),
    },
    { status: readiness.ok ? 200 : 503 },
  );
}
