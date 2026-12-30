/**
 * PlayGround 并发事实层 LRU/TTL 护栏与到站讲解语音分段离线单测。
 * 跑法：node --import ./evidence/register-alias.mjs evidence/playground-hardening-unit.mjs
 */
import assert from "node:assert/strict";
import { buildNarrationSpeechSegments } from "../src/lib/narration-speech.ts";
import {
  factsStoreStatus,
  getFactSet,
  MAX_FACT_SETS,
  putFactSet,
  restoreFactSet,
} from "../src/lib/server/facts.ts";

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

function makeFakeFactSet(factsId, measuredAt = new Date().toISOString()) {
  return {
    factsId,
    cityName: "济南",
    categories: ["文创街区"],
    start: {
      name: "曲水亭街35号院",
      address: "曲水亭街35号",
      position: { lat: 36.669152, lng: 117.024244 },
      amapId: "",
      reason: "test",
    },
    pool: [],
    legs: {},
    failedPairs: [],
    measuredAt,
  };
}

check("factsStore 容量提升至 120 且 status 如实报告 maxEntries", () => {
  assert.equal(MAX_FACT_SETS, 120);
  const status = factsStoreStatus();
  assert.equal(status.maxEntries, 120);
  assert.equal(status.ttlSeconds, 6 * 3600);
});

check("factsStore 按最近访问 LRU 淘汰，同一毫秒也不会踢掉活跃访问用户", () => {
  const realDateNow = Date.now;
  const frozenNow = realDateNow();
  Date.now = () => frozenNow;
  try {
    const hotId = "hot-user-fact";
    const coldId = "cold-user-fact";
    putFactSet(makeFakeFactSet(hotId));
    putFactSet(makeFakeFactSet(coldId));

    // 所有读写都落在同一毫秒，单调访问序号仍必须保证严格 LRU 顺序。
    const fillCount = MAX_FACT_SETS;
    for (let i = 0; i < fillCount; i += 1) {
      if (i === Math.floor(fillCount / 2)) {
        assert.ok(getFactSet(hotId) !== null);
      }
      putFactSet(makeFakeFactSet(`filler-${i}`));
    }

    assert.ok(getFactSet(hotId) !== null, "活跃访问的 hotId 不应被淘汰");
    assert.equal(getFactSet(coldId), null, "长期未访问的 coldId 应优先被 LRU 淘汰");
  } finally {
    Date.now = realDateNow;
  }
});

check("超过 6 小时的旧事实集恢复后立即判定过期，绝不悄悄续期", () => {
  const sevenHoursAgo = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString();
  restoreFactSet(makeFakeFactSet("expired-fact", sevenHoursAgo));
  assert.equal(getFactSet("expired-fact"), null);
});

check("buildNarrationSpeechSegments 正确拆分标题、要点与下一步，并过滤空白条目", () => {
  const segments = buildNarrationSpeechSegments("百花洲历史文化街区", {
    headline: "泉水穿街而过，路面平坦好走。",
    details: ["这里紧邻大明湖，步行节奏轻松。", "   ", "周边茶社与阴凉处较多，适合歇脚。"],
    nextSuggestion: "往南步行约 650 米到芙蓉街。",
  });
  assert.deepEqual(segments, [
    "百花洲历史文化街区讲解。泉水穿街而过，路面平坦好走。",
    "这里紧邻大明湖，步行节奏轻松。",
    "周边茶社与阴凉处较多，适合歇脚。",
    "下一步建议：往南步行约 650 米到芙蓉街。",
  ]);

  const minimal = buildNarrationSpeechSegments("", {
    headline: "简要说明",
    details: [],
    nextSuggestion: null,
  });
  assert.deepEqual(minimal, ["简要说明"]);
});

console.log(`ALL ${passed} playground-hardening checks passed.`);
