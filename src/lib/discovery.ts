import { CHINA_CITIES, pickStandardCity } from "./china-cities.ts";
import { CITY_CONFIGS, isPresetCity } from "./verification.ts";
import type { DiscoverBatch, DiscoveredPoiMissingField, DiscoverySummary, VerifyReport } from "@/lib/types";

/** 浏览器只调这一个站内地址，飞猪凭证与 CLI 调用都留在服务端。 */
export const DISCOVER_ENDPOINT = "/api/discover";

/**
 * 已经用真实 key 验证过能返回数据的类别（flyai search-poi --category）。
 * 服务端只接受这个白名单里的值，请求体里的其它字符串一律丢弃，
 * 因此类别参数不会被拼进 shell 命令。
 */
export const FLYAI_POI_CATEGORIES = [
  "自然风光",
  "文创街区",
  "城市观光",
  "公园乐园",
  "博物馆",
  "园林花园",
  "宗教场所",
  "地标建筑",
  "历史古迹",
] as const;

export type FlyAiPoiCategory = (typeof FLYAI_POI_CATEGORIES)[number];

/** 前端默认选择层不变；新增六类只用于服务端失败兜底，避免九类平铺增加噪音。 */
export const DISCOVER_CHOICE_CATEGORIES: readonly FlyAiPoiCategory[] = ["自然风光", "文创街区", "城市观光"];

/** 默认只查一个类别：每多选一个类别，服务端就多一次真实 CLI 调用。 */
export const DEFAULT_DISCOVER_CATEGORIES: FlyAiPoiCategory[] = ["文创街区"];

/** 单次「重新发现」最多查几个类别，用来控制调用量与费用。 */
export const MAX_CATEGORIES_PER_CALL = 2;

/**
 * 支持的城市全集：17 座已预设老城片区的城市 + 全国 330+ 座标准地级市/自治州/热门县级旅游城。
 * 统一经白名单字典校验，既开放全国自由选城，又拦截任意拼装字符串与无效输入。
 */
export const SUPPORTED_CITIES: string[] = Array.from(
  new Set([...Object.keys(CITY_CONFIGS), ...CHINA_CITIES.map((entry) => entry.name)]),
);

export const MISSING_FIELD_LABELS: Record<DiscoveredPoiMissingField, string> = {
  id: "ID",
  address: "地址",
  category: "分类",
  position: "坐标",
  jumpUrl: "飞猪链接",
  description: "简介",
};

/** 服务端状态，用于在页面上证明「请求确实是在服务端发出的」。 */
export interface FlyAiServerStatus {
  keyPresent: boolean;
  /** 脱敏后的 key 形状，例如 sk-1EYu****co；绝不返回完整值 */
  keyMask: string | null;
  cliEntry: string | null;
  cliAvailable: boolean;
  cacheTtlSeconds: number;
  cacheEntries: { key: string; ageSeconds: number; itemCount: number }[];
  hourlyCallsUsed: number;
  hourlyCallCap: number;
  serverTime: string;
  pid: number;
}

export function pickCity(input: unknown): string | null {
  if (typeof input !== "string") return null;
  if (/[\u0000-\u001f\u007f]/.test(input)) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (isPresetCity(trimmed)) return trimmed;
  if (trimmed.length >= 3 && trimmed.endsWith("市") && isPresetCity(trimmed.slice(0, -1))) {
    return trimmed.slice(0, -1);
  }
  return pickStandardCity(trimmed);
}

export function unsupportedCityMessage(received: unknown): string {
  const safe = String(received ?? "空").slice(0, 40);
  return `暂不支持城市「${safe}」；请选择中国标准城市（目前已开放济南、南京、扬州、杭州、苏州、成都、厦门等 ${SUPPORTED_CITIES.length} 座城市）。`;
}

/**
 * 只返回白名单里的类别，不替调用方补默认值：
 * 传了非法类别就应该报错，而不是静默换成另一个类别去查询。
 */
export function parseCategories(input: unknown): FlyAiPoiCategory[] {
  if (!Array.isArray(input)) return [];
  const picked: FlyAiPoiCategory[] = [];
  for (const value of input) {
    const match = FLYAI_POI_CATEGORIES.find((category) => category === value);
    if (match && !picked.includes(match)) picked.push(match);
    if (picked.length >= MAX_CATEGORIES_PER_CALL) break;
  }
  return picked;
}

/** 类别是集合；勾选顺序变化不应把同一份结果标成过期。 */
export function sameCategories(left: readonly string[], right: readonly string[]): boolean {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every((category) => b.has(category));
}

/** 即使切城后的清理 effect 尚未执行，也绝不把旧城市候选投影到新城市。 */
export function discoverBatchForCity<T extends { cityName: string }>(cityName: string, batch: T | null): T | null {
  return batch?.cityName === cityName ? batch : null;
}

/** 有效候选不足 3 条才补查；已有足够候选但路线不成立时如实报告，不无限扩类。 */
export const DISCOVERY_FALLBACK_ORDER: readonly FlyAiPoiCategory[] = [
  "公园乐园",
  "博物馆",
  "园林花园",
  "宗教场所",
  "地标建筑",
  "历史古迹",
  "城市观光",
  "自然风光",
  "文创街区",
];

export function nextDiscoveryFallbackCategory(requested: readonly string[]): FlyAiPoiCategory | null {
  const used = new Set(requested);
  return DISCOVERY_FALLBACK_ORDER.find((category) => !used.has(category)) ?? null;
}

export function summarizeDiscovery(
  batch: DiscoverBatch,
  candidateCount: number,
  usableCandidateCount: number,
  minimumCandidates = 3,
): DiscoverySummary {
  const enough = usableCandidateCount >= minimumCandidates;
  const hasError = batch.results.some((result) => result.status === "error");
  return {
    status: enough
      ? "ready"
      : hasError
        ? "unavailable"
        : candidateCount === 0
          ? "empty"
          : "insufficient",
    candidateCount,
    usableCandidateCount,
  };
}

/** 仅在真实响应有效且有效候选不足 3 条时补查；上游或字段异常不得扩大调用。 */
export function shouldSupplementDiscovery(report: VerifyReport): boolean {
  if (report.ok) return false;
  return report.discovery?.status === "empty" || report.discovery?.status === "insufficient";
}

export function emptyDiscoveryMessage(cityName: string, attempted: readonly string[]): string {
  return `暂时没有查到${cityName}适合慢游的可用景点。已尝试${attempted.join("、")}，可以稍后重试或先选择附近城市。`;
}
