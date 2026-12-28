import type { AgentNarration } from "@/lib/types";

/**
 * 把百炼在场讲解拆成适合 Web Speech API 依次朗读的中文短句数组（0 外部 API 消耗）。
 * 拆段可以避免部分浏览器对超长单句截断或静默卡住。
 */
export function buildNarrationSpeechSegments(
  stopName: string,
  narration: Pick<AgentNarration, "headline" | "details" | "nextSuggestion">,
): string[] {
  const segments: string[] = [];
  const headline = narration.headline.trim();
  if (stopName.trim()) {
    segments.push(headline ? `${stopName.trim()}讲解。${headline}` : `${stopName.trim()}讲解。`);
  } else if (headline) {
    segments.push(headline);
  }
  for (const raw of narration.details) {
    const clean = raw.trim();
    if (clean) segments.push(clean);
  }
  const next = narration.nextSuggestion?.trim();
  if (next) {
    segments.push(`下一步建议：${next}`);
  }
  return segments;
}
