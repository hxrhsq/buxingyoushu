import type { WalkingLeg } from "@/lib/types";
import {
  BUFFER_MINUTES,
  BUDGET_MINUTES,
  COMPACT_MIN_STOPS,
  DEFAULT_MAX_SEGMENT_METERS,
  DEFAULT_MAX_WALK_METERS,
  MAX_STOPS,
  MIN_STOPS,
  SIMULATED_STAY_MINUTES,
} from "./verification.ts";

interface ChainItem {
  match: { flyaiId: string };
}

export interface ChainConstraints {
  /** 单段连续步行上限（米）；默认 DEFAULT_MAX_SEGMENT_METERS (1500m)，传 null 表示不限 */
  maxSegmentMeters?: number | null;
  /** 全程纯步行总距离上限（米）；默认 DEFAULT_MAX_WALK_METERS (3500m)，传 null 表示不限 */
  maxWalkMeters?: number | null;
  /** 3~4 站无解时是否允许降为 2 站紧凑慢游（默认 true） */
  allowCompactTwoStops?: boolean;
}

export interface VerifiedChain<T> {
  items: T[];
  legs: WalkingLeg[];
  totalMinutes: number;
}

export interface VerifiedChainAnalysis<T> {
  best: VerifiedChain<T> | null;
  /** 具有全部有向实测段的 3~4 站有序组合数，包含超过预算或超出步行距离红线的组合。 */
  completeCount: number;
  /** 至少缺一段可用有向实测段的 3~4 站有序组合数，不能据此判定超时。 */
  missingLegCount: number;
  /** 所有完整 3~4 站组合的最短总时长；包含模拟停留与余量，非 API 请求耗时。 */
  minCompleteMinutes: number | null;
  /** 满足 240 分钟预算但因超出单段/全程适老纯步行红线而被拒绝的组合数（含 2 站兜底检查）。 */
  distanceRejectedCount: number;
  /** 所有具备完整实测段的组合（含 2~4 站）中，「最长单段步行」的最小值（米）。 */
  minLongestSegmentMeters: number | null;
  /** 所有具备完整实测段的组合（含 2~4 站）中，「全程纯步行」的最小值（米）。 */
  minTotalWalkMeters: number | null;
  /** 2 站兜底阶段具备完整实测段的有序组合数。 */
  twoStopCompleteCount: number;
  /** 2 站兜底阶段缺段的有序组合数。 */
  twoStopMissingLegCount: number;
}

/**
 * 只分析已经测出的有向路段，不调用任何外部服务。
 * 选路规则：
 * 1. 先在 3~4 站中挑满足「总时长 ≤ 240 分钟 + 单段 ≤ 1500 米 + 全程纯步行 ≤ 3500 米」的组合（4 站优先，同站数取总时长更短者）；
 * 2. 若 3~4 站均不满足（或池内仅 2 站），自动回退检查满足同样适老步行红线的 2 站紧凑慢游组合；
 * 3. 连 2 站都超出适老纯步行红线时返回 best=null，并记录实测最短单段与总步行米数供如实归因。
 */
export function analyzeVerifiedChains<T extends ChainItem>(
  pool: readonly T[],
  pairLegs: ReadonlyMap<string, WalkingLeg>,
  options: ChainConstraints = {},
): VerifiedChainAnalysis<T> {
  const maxSegmentMeters =
    options.maxSegmentMeters === undefined ? DEFAULT_MAX_SEGMENT_METERS : options.maxSegmentMeters;
  const maxWalkMeters =
    options.maxWalkMeters === undefined ? DEFAULT_MAX_WALK_METERS : options.maxWalkMeters;
  const allowCompactTwoStops = options.allowCompactTwoStops ?? true;

  const analysis: VerifiedChainAnalysis<T> = {
    best: null,
    completeCount: 0,
    missingLegCount: 0,
    minCompleteMinutes: null,
    distanceRejectedCount: 0,
    minLongestSegmentMeters: null,
    minTotalWalkMeters: null,
    twoStopCompleteCount: 0,
    twoStopMissingLegCount: 0,
  };

  const evaluateSize = (size: number, isPrimaryRange: boolean) => {
    for (const combo of permutations(pool, size)) {
      const legs: WalkingLeg[] = [];
      let walkMinutes = 0;
      let walkMeters = 0;
      let longestSegment = 0;
      let previous = "__start__";
      let complete = true;
      for (const item of combo) {
        const leg = pairLegs.get(`${previous}->${item.match.flyaiId}`);
        if (!leg) {
          complete = false;
          break;
        }
        legs.push(leg);
        walkMinutes += leg.durationMinutes;
        walkMeters += leg.distanceMeters;
        if (leg.distanceMeters > longestSegment) longestSegment = leg.distanceMeters;
        previous = item.match.flyaiId;
      }

      if (!complete) {
        if (isPrimaryRange) analysis.missingLegCount += 1;
        else analysis.twoStopMissingLegCount += 1;
        continue;
      }

      if (isPrimaryRange) analysis.completeCount += 1;
      else analysis.twoStopCompleteCount += 1;

      const totalMinutes = walkMinutes + combo.length * SIMULATED_STAY_MINUTES + BUFFER_MINUTES;
      if (isPrimaryRange) {
        analysis.minCompleteMinutes =
          analysis.minCompleteMinutes === null
            ? totalMinutes
            : Math.min(analysis.minCompleteMinutes, totalMinutes);
      }
      analysis.minLongestSegmentMeters =
        analysis.minLongestSegmentMeters === null
          ? longestSegment
          : Math.min(analysis.minLongestSegmentMeters, longestSegment);
      analysis.minTotalWalkMeters =
        analysis.minTotalWalkMeters === null
          ? walkMeters
          : Math.min(analysis.minTotalWalkMeters, walkMeters);

      const overSegment = maxSegmentMeters !== null && longestSegment > maxSegmentMeters;
      const overWalk = maxWalkMeters !== null && walkMeters > maxWalkMeters;
      if (overSegment || overWalk) {
        analysis.distanceRejectedCount += 1;
        continue;
      }

      if (totalMinutes > BUDGET_MINUTES) continue;

      const best = analysis.best;
      if (
        !best ||
        combo.length > best.items.length ||
        (combo.length === best.items.length && totalMinutes < best.totalMinutes)
      ) {
        analysis.best = { items: combo, legs, totalMinutes };
      }
    }
  };

  for (let size = MAX_STOPS; size >= MIN_STOPS; size -= 1) {
    evaluateSize(size, true);
  }

  const shouldTryCompactTwoStops =
    allowCompactTwoStops &&
    pool.length >= COMPACT_MIN_STOPS &&
    (pool.length === COMPACT_MIN_STOPS || analysis.distanceRejectedCount > 0);

  if (!analysis.best && shouldTryCompactTwoStops) {
    evaluateSize(COMPACT_MIN_STOPS, false);
  }

  return analysis;
}

/** 仅用于 best 为 null 的分析结果；严格区分「缺实测段」「超出适老步行距离红线」与「超过 240 分钟预算」。 */
export function describeVerifiedChainFailure(
  analysis: VerifiedChainAnalysis<unknown>,
  candidateCount: number,
  options: Pick<ChainConstraints, "maxSegmentMeters" | "maxWalkMeters"> = {},
): string {
  const maxSegmentMeters =
    options.maxSegmentMeters === undefined ? DEFAULT_MAX_SEGMENT_METERS : options.maxSegmentMeters;
  const maxWalkMeters =
    options.maxWalkMeters === undefined ? DEFAULT_MAX_WALK_METERS : options.maxWalkMeters;
  const range = `${MIN_STOPS}~${MAX_STOPS} 站`;

  if (analysis.completeCount === 0 && analysis.twoStopCompleteCount === 0) {
    const missingCount = analysis.missingLegCount || analysis.twoStopMissingLegCount;
    const label = analysis.missingLegCount > 0 ? range : `${COMPACT_MIN_STOPS} 站`;
    return `${candidateCount} 个已核验地点的 ${missingCount} 种 ${label}有序组合均缺少至少一段可用的高德实测有向路段，暂时无法组成完整路线。不会用估算步行时间或反向路段补齐缺段。`;
  }

  if (analysis.distanceRejectedCount > 0) {
    const limitParts: string[] = [];
    if (maxSegmentMeters !== null) limitParts.push(`单段 ≤ ${maxSegmentMeters} 米`);
    if (maxWalkMeters !== null) limitParts.push(`全程纯步行 ≤ ${maxWalkMeters} 米`);
    const measuredParts: string[] = [];
    if (analysis.minLongestSegmentMeters !== null) {
      measuredParts.push(`最短单段连续步行仍需 ${analysis.minLongestSegmentMeters} 米`);
    }
    if (analysis.minTotalWalkMeters !== null) {
      measuredParts.push(`全程纯步行至少 ${analysis.minTotalWalkMeters} 米`);
    }
    return `已核验的 ${candidateCount} 个地点分布较散：即便降为 ${COMPACT_MIN_STOPS} 站慢游，实测${measuredParts.join("、")}，超出适老纯步行红线（${limitParts.join("、")}）。为避免让长辈在景点间长途硬走，未生成纯步行连逛路线；建议分片区打车游览，或在首页点「换起点」输入您住的街区再试。`;
  }

  const measured = `${analysis.completeCount} 种具备完整实测路段的 ${range}有序组合均超过 ${BUDGET_MINUTES} 分钟预算，最短也需要 ${analysis.minCompleteMinutes} 分钟（含模拟停留 ${SIMULATED_STAY_MINUTES} 分钟/站与 ${BUFFER_MINUTES} 分钟余量）`;
  const missing = analysis.missingLegCount
    ? `；另有 ${analysis.missingLegCount} 种组合缺少可用的实测有向路段，尚无法判断是否满足预算`
    : "";
  return `${candidateCount} 个已核验地点中，${measured}${missing}。这里不会缩短真实步行时间来凑数。`;
}

function permutations<T>(items: readonly T[], size: number): T[][] {
  const output: T[][] = [];
  const walk = (picked: T[], remaining: readonly T[]) => {
    if (picked.length === size) {
      output.push([...picked]);
      return;
    }
    for (let index = 0; index < remaining.length; index += 1) {
      walk([...picked, remaining[index]], [...remaining.slice(0, index), ...remaining.slice(index + 1)]);
    }
  };
  walk([], items);
  return output;
}
