import assert from "node:assert/strict";

const envNames = ["DASHSCOPE_API_KEY", "BAILIAN_WORKSPACE_ID", "BAILIAN_AGENT_ID", "BAILIAN_ENV_ID"];
const previousEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
const previousFetch = globalThis.fetch;
const previousNow = Date.now;
let now = 1_800_000_000_000;
let upstreamCalls = 0;
let mode = "ok";

function profileResponse() {
  return Response.json({
    name: "offline-agent",
    version: 7,
    model: { id: "offline-model", enable_thinking: false, thinking_budget: 0, max_tokens: 1024 },
    tools: [],
    skills: [],
    mcp_servers: [],
  });
}

try {
  Object.assign(process.env, {
    DASHSCOPE_API_KEY: "offline-key",
    BAILIAN_WORKSPACE_ID: "offline-workspace",
    BAILIAN_AGENT_ID: "offline-agent-id",
    BAILIAN_ENV_ID: "offline-environment",
  });
  Date.now = () => now;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 15));
    if (mode === "error") return new Response(JSON.stringify({ code: "OfflineFailure" }), { status: 503 });
    return profileResponse();
  };

  const { agentServerStatus } = await import("../src/lib/server/agent.ts");
  const firstThree = await Promise.all([agentServerStatus(), agentServerStatus(), agentServerStatus()]);
  assert.equal(upstreamCalls, 1, "三个并发状态请求应合并为一次上游读取");
  assert.equal(firstThree[0].profileFromCache, false);
  assert.equal(firstThree[1].profileFromCache, true);
  assert.equal(firstThree[2].profileFromCache, true);
  assert.equal(firstThree[0].profile.name, "offline-agent");

  const cached = await agentServerStatus();
  assert.equal(upstreamCalls, 1);
  assert.equal(cached.profileFromCache, true);
  assert.equal(cached.profileCacheTtlSeconds, 300);

  now += 4 * 60 * 1000;
  await agentServerStatus();
  assert.equal(upstreamCalls, 1, "五分钟内不得重复读取上游");
  now += 61 * 1000;
  const refreshed = await agentServerStatus();
  assert.equal(upstreamCalls, 2, "成功缓存到期后应刷新");
  assert.equal(refreshed.profileFromCache, false);

  process.env.BAILIAN_AGENT_ID = "offline-error-agent";
  mode = "error";
  const failed = await agentServerStatus();
  const failedAgain = await agentServerStatus();
  assert.equal(upstreamCalls, 3, "失败结果三十秒内也应短缓存");
  assert.equal(failed.profile, null);
  assert.match(failed.profileError, /503/);
  assert.equal(failedAgain.profileFromCache, true);
  now += 31 * 1000;
  await agentServerStatus();
  assert.equal(upstreamCalls, 4, "失败短缓存到期后允许重试恢复");

  console.log("PASS Agent 状态成功缓存、失败短缓存、TTL 与并发在途合并");
} finally {
  Date.now = previousNow;
  globalThis.fetch = previousFetch;
  for (const name of envNames) {
    if (previousEnv[name] === undefined) delete process.env[name];
    else process.env[name] = previousEnv[name];
  }
}
