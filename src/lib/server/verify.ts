import {
  compareDistricts,
  fallbackClusterStart,
  findWalkableCluster,
  pickAutoStartFromAroundPois,
  type ClusterCandidate,
} from "@/lib/city-auto-start";
import { haversineMeters, wgs84ToGcj02 } from "@/lib/geo";
import { HANGZHOU_TIME_LABEL } from "@/lib/hangzhou-time";
import type {
  AmapCallLogEntry,
  AmapPoi,
  AmapUsage,
  CandidateMatch,
  DatumConclusion,
  DatumProbe,
  DiscoveredPoi,
  DiscoverySummary,
  FlyAiCallProof,
  LatLng,
  OpeningStatus,
  RouteStart,
  VerifiedItinerary,
  VerifiedStop,
  VerifyReport,
  WalkingLeg,
} from "@/lib/types";
import {
  BUFFER_MINUTES,
  BUDGET_MINUTES,
  COMPACT_MIN_STOPS,
  DATUM_DECISIVE_METERS,
  DEFAULT_VERIFY_CATEGORIES,
  DEVIATION_SUSPECT_METERS,
  MAX_STRAIGHT_LINE_METERS,
  MIN_STOPS,
  SHORTLIST_SIZE,
  SIMULATED_STAY_MINUTES,
  VERIFY_CITY,
  assumedTripWindow,
  cityConfigOf,
  isAdministrativeOfficeName,
  isWindowClosed,
  parseOpeningWindows,
  type AmapServerStatus,
} from "@/lib/verification";
import {
  amapCounters,
  maskAmapKey,
  planWalking,
  readAmapKey,
  searchAround,
  searchPlace,
} from "./amap";
import { discoverCity } from "./discover";
import { buildFactSet, getFactSet, mintFactsId, putFactSet } from "./facts";
import { lookupRestSpots } from "./rest-spots";
import { lookupToilets } from "./toilets";
import { composeItinerary, toLeg } from "@/lib/itinerary-compose";
import { auditStopSources, flyaiIdFromSourceOf } from "@/lib/source-evidence";
import {
  analyzeVerifiedChains,
  describeVerifiedChainFailure,
  type VerifiedChain,
} from "@/lib/verified-chain";
import type { FlyAiPoiCategory } from "@/lib/discovery";
import {
  emptyDiscoveryMessage,
  nextDiscoveryFallbackCategory,
  shouldSupplementDiscovery,
  shouldSupplementDiscoverySummary,
  summarizeDiscovery,
} from "@/lib/discovery";

if (typeof window !== "undefined") {
  throw new Error("lib/server/verify 只能在 Next.js 服务端加载。");
}

/** 整条流水线的结果缓存：重复点「校验路线」不再触发任何真实请求（3 小时仍在 6 小时事实层有效期内）。 */
const PIPELINE_CACHE_TTL_MS = 3 * 60 * 60 * 1000;
/** 只负责喂饱 amap.ts 里的串行闸门；真正的限速（≈2.5 QPS）在那边统一做。 */
const CONCURRENCY = 3;

const START_KEY = "__start__";

interface PipelineCacheEntry {
  at: number;
  report: VerifyReport;
}

const pipelineCache = new Map<string, PipelineCacheEntry>();
const pipelineInflight = new Map<string, Promise<VerifyReport>>();

export async function verifyRoute(
  cityName: string,
  categories: FlyAiPoiCategory[] = DEFAULT_VERIFY_CATEGORIES,
  startKeyword?: string,
): Promise<VerifyReport> {
  const keyword = startKeyword?.trim() || cityConfigOf(cityName).startKeyword;
  // 没显式换起点且有固定起点时，直接用实测坐标，不再做起点搜索
  const explicitStart = Boolean(startKeyword?.trim());
  const cacheKey = `${cityName}|${categories.join(",")}|${explicitStart ? `search:${keyword}` : `fixed:${keyword}`}`;
  const hit = pipelineCache.get(cacheKey);
  if (
    hit &&
    Date.now() - hit.at < PIPELINE_CACHE_TTL_MS &&
    (!hit.report.facts?.factsId || getFactSet(hit.report.facts.factsId) !== null)
  ) {
    return hit.report;
  }

  const pending = pipelineInflight.get(cacheKey);
  if (pending) return pending;

  const task = runPipeline(cityName, categories, keyword, explicitStart);
  pipelineInflight.set(cacheKey, task);
  try {
    const report = await task;
    // 只缓存跑通的流水线；失败要允许立刻重试
    if (report.ok) pipelineCache.set(cacheKey, { at: Date.now(), report });
    return report;
  } finally {
    pipelineInflight.delete(cacheKey);
  }
}

/** GET /api/verify 的返回体，用来在页面上证明高德调用确实发生在服务端。 */
export function amapServerStatus(): AmapServerStatus {
  const counters = amapCounters();
  return {
    keyPresent: counters.keyPresent,
    keyMask: counters.keyMask,
    placeHourlyUsed: counters.placeCalls,
    placeHourlyCap: counters.placeHourlyCap,
    walkingHourlyUsed: counters.walkingCalls,
    walkingHourlyCap: counters.walkingHourlyCap,
    placeDailyUsed: counters.placeDailyUsed,
    walkingDailyUsed: counters.walkingDailyUsed,
    placeDailyCap: counters.placeDailyCap,
    walkingDailyCap: counters.walkingDailyCap,
    cacheTtlSeconds: counters.cacheTtlSeconds,
    cacheEntries: counters.cacheEntries,
    pipelineCacheTtlSeconds: PIPELINE_CACHE_TTL_MS / 1000,
    budgetMinutes: BUDGET_MINUTES,
    simulatedStayMinutes: SIMULATED_STAY_MINUTES,
    bufferMinutes: BUFFER_MINUTES,
    deviationSuspectMeters: DEVIATION_SUSPECT_METERS,
    categories: [...DEFAULT_VERIFY_CATEGORIES],
    startKeyword: cityConfigOf(VERIFY_CITY).startKeyword,
    serverTime: new Date().toISOString(),
    pid: process.pid,
  };
}

async function runPipeline(
  cityName: string,
  categories: FlyAiPoiCategory[],
  startKeyword: string,
  explicitStart: boolean,
): Promise<VerifyReport> {
  const activeCategories = [...categories];
  let supplementCount = 0;

  while (true) {
    const next = nextDiscoveryFallbackCategory(activeCategories);
    // 前序类别命中 discoverCity 缓存（包括短时空结果缓存），只新增尚未查过的类别。
    const attempt = await runPipelineOnce(
      cityName,
      activeCategories,
      startKeyword,
      explicitStart,
      (discovery) => Boolean(next) && shouldSupplementDiscoverySummary(discovery, supplementCount),
    );
    const report: VerifyReport = { ...attempt, requestedCategories: [...categories] };
    const canSupplement = Boolean(next) && shouldSupplementDiscovery(report, supplementCount);
    if (!next || !canSupplement) {
      if (!next && shouldSupplementDiscovery(report, supplementCount) && report.discovery?.status === "empty") {
        return { ...report, error: emptyDiscoveryMessage(cityName, activeCategories), insufficiency: null };
      }
      if (supplementCount === 0 || report.ok) return report;
      const note = `本次自动补查涉及类别：${activeCategories.join("、")}。`;
      return {
        ...report,
        error: report.error ? `${report.error}（${note}）` : null,
        insufficiency: report.insufficiency ? `${report.insufficiency}（${note}）` : null,
      };
    }

    console.info(
      `[verify] ${cityName} 按「${activeCategories.join("、")}」候选不足或过散（${report.discovery?.status ?? "unknown"}），自动补查「${next}」。`,
    );
    activeCategories.push(next);
    supplementCount += 1;
  }
}

async function runPipelineOnce(
  cityName: string,
  categories: FlyAiPoiCategory[],
  startKeyword: string,
  explicitStart: boolean,
  shouldDeferToSupplement: (discovery: DiscoverySummary) => boolean = () => false,
): Promise<VerifyReport> {
  const generatedAt = new Date().toISOString();
  const log: AmapCallLogEntry[] = [];
  const flyaiProofs: FlyAiCallProof[] = [];

  const cityConfig = cityConfigOf(cityName);
  const base = {
    cityName,
    districtName: cityConfig.districtName,
    budgetMinutes: BUDGET_MINUTES,
    generatedAt,
    categories: [...categories],
  };

  if (!readAmapKey()) {
    return fail(
      base,
      log,
      flyaiProofs,
      "服务端没有读到 AMAP_WEB_KEY，已拒绝发起任何高德调用（不会用演示结果冒充真实核验）。请在项目根目录 .env.local 写入 AMAP_WEB_KEY 后重试。",
    );
  }

  /* 1. 取飞猪真实候选。走 discoverCity 复用第二阶段的缓存与调用上限。 */
  const batch = await discoverCity(cityName, [...categories]);
  for (const result of batch.results) {
    if (result.proof) flyaiProofs.push(result.proof);
  }
  const discovered = dedupeByName(batch.results.flatMap((result) => result.items));
  if (!batch.ok) {
    return {
      ...fail(base, log, flyaiProofs, `飞猪候选获取失败，无法核验：${batch.error ?? "未知错误"}`),
      discovery: summarizeDiscovery(batch, discovered.length, discovered.length),
    };
  }

  // 行政办公点（居委会一类）在花高德调用之前剔掉；理由后面记进拒绝清单，不静默吞掉
  const officeRejected = discovered.filter((item) => isAdministrativeOfficeName(item.name));
  const candidates = discovered.filter((item) => !isAdministrativeOfficeName(item.name));
  const candidateCount = discovered.length;
  const discovery = summarizeDiscovery(batch, candidateCount, candidates.length, MIN_STOPS, candidates);
  const deferToSupplement = shouldDeferToSupplement(discovery);
  if (deferToSupplement || candidates.length < COMPACT_MIN_STOPS) {
    const reason =
      discovery.status === "dispersed"
        ? `当前类别的 ${candidates.length} 个有效候选分布较分散，尚未形成单段 1.5 公里内的紧凑慢游圈；将在上游响应正常时尝试补查公园、博物馆等老城类别。`
        : `当前类别只有 ${candidates.length} 个有效候选，少于组成一条慢游行程最少需要的 ${COMPACT_MIN_STOPS} 个；将在上游响应正常时尝试补查其它慢游类别。`;
    return {
      ...base,
      ok: false,
      error: null,
      discovery,
      candidateCount,
      datum: { probes: [], flyaiDatum: null, reason: "候选数量或聚簇密度未达标，尚未消耗高德核验调用" },
      start: null,
      matches: [],
      matchedCount: 0,
      suspiciousCount: 0,
      unverifiedCount: 0,
      routableCount: 0,
      itinerary: null,
      insufficiency: reason,
      rejections: officeRejected.map((item) => ({
        name: item.name,
        reason: "名字是行政办公点（居委会/村委会一类），不适合作为步行终点；未消耗高德调用",
      })),
      amap: usage(log),
      flyaiProofs,
    };
  }

  /* 2. 起点：
   *   - 有实测固定起点且未手动换起点 → 直接用固定坐标（0 次 POI 调用）；
   *   - 用户显式填了起点关键词，或预设城市带 startKeyword → 走高德 POI 搜索确定起点；
   *   - 全国自选城市且未填起点（startKeyword 为空）→ 先完成第 3~5 步候选坐标核验，再按最密步行聚簇自动定集合点。
   */
  let start: RouteStart | null = null;
  let excludedStartStopId: string | null = null;
  const needsAutoClusterStart = !explicitStart && !cityConfig.start && !startKeyword;

  if (!explicitStart && cityConfig.start) {
    start = { ...cityConfig.start, amapId: "", reason: "固定默认起点：名称、地址与坐标来自实测，避免关键词落错。" };
  } else if (!needsAutoClusterStart) {
    const startResult = await searchPlace(startKeyword, { region: cityName, pageSize: 10 });
    log.push(startResult.entry);
    if (!startResult.ok || !startResult.data?.length) {
      return fail(
        base,
        log,
        flyaiProofs,
        `高德 POI 搜索没能确定起点「${startKeyword}」：${startResult.error ?? "返回 0 条"}`,
      );
    }
    start = pickStart(startResult.data, startKeyword, cityName);
    if (!start) {
      return fail(base, log, flyaiProofs, `未能从高德返回结果中确定起点「${startKeyword}」。`);
    }
  }

  /* 3. 每个候选做一次高德 POI 搜索，按名称/地址/行政区比对。 */
  const placeResults = await mapLimit(candidates, CONCURRENCY, async (candidate) => {
    const result = await searchPlace(candidate.name, { region: cityName, pageSize: 10 });
    log.push(result.entry);
    return { candidate, result };
  });

  const preliminary = placeResults.map(({ candidate, result }) =>
    compareCandidate(candidate, result.ok ? result.data : null, result.error, cityName),
  );

  /* 4. 坐标系判定：用同名地标比对「飞猪原样」与「飞猪当 WGS-84 转换后」两种假设。 */
  const datum = concludeDatum(preliminary);

  /* 5. 按判定出的坐标系给出偏差与匹配状态。 */
  const matches = preliminary.map((item) => applyDatum(item, datum));
  const matchedCount = matches.filter((m) => m.status === "matched").length;
  const suspiciousCount = matches.filter((m) => m.status === "suspicious").length;
  const unverifiedCount = matches.filter((m) => m.status === "unverified").length;
  const routable = matches.filter((m) => m.routable && m.routablePosition);
  const rejections: { name: string; reason: string }[] = [];
  for (const item of officeRejected) {
    rejections.push({
      name: item.name,
      reason: "飞猪把它标进了可逛类别，但名字是行政办公点（居委会/村委会一类），步行终点会落在办公室门口；未消耗高德调用",
    });
  }
  /** 高德明确「没有路线」的有向段；与「从没测过」严格区分，见 facts.ts */
  const failedPairKeys: string[] = [];
  for (const match of matches.filter((m) => !m.routable)) {
    rejections.push({ name: match.name, reason: match.routableReason || match.reason || "未通过地理核验" });
  }

  if (routable.length < COMPACT_MIN_STOPS) {
    return {
      ...base,
      ok: false,
      error: null,
      candidateCount,
      datum,
      start,
      matches,
      matchedCount,
      suspiciousCount,
      unverifiedCount,
      routableCount: routable.length,
      itinerary: null,
      insufficiency: `通过地理核验的地点只有 ${routable.length} 个，少于组成一条慢游行程最少需要的 ${COMPACT_MIN_STOPS} 个。这里不会用未经核验或虚构的地点凑数。`,
      rejections,
      amap: usage(log),
      flyaiProofs,
    };
  }

  let clusterDispersed = false;
  if (needsAutoClusterStart) {
    const clusterCandidates: ClusterCandidate[] = routable.map((m) => ({
      id: m.flyaiId,
      name: m.name,
      position: m.routablePosition as LatLng,
      status: m.status,
      adname: m.amap?.adname ?? null,
      address: m.amap?.address ?? null,
      amapId: m.amap?.id ?? null,
    }));
    const cluster = findWalkableCluster(clusterCandidates);
    if (cluster) {
      base.districtName = cluster.districtLabel;
      clusterDispersed = cluster.dispersed;
      const aroundResult = await searchAround(cluster.center, {
        radius: 650,
        types: "150500|110101|110105|190301",
        pageSize: 10,
      });
      log.push(aroundResult.entry);
      const stopPositions = clusterCandidates.map((item) => item.position);
      const aroundStart = aroundResult.ok && aroundResult.data
        ? pickAutoStartFromAroundPois(aroundResult.data, cluster, stopPositions, cityName)
        : null;
      if (aroundStart) {
        start = aroundStart;
      } else {
        const fallback = fallbackClusterStart(cluster, clusterCandidates, cityName);
        start = fallback.start;
        excludedStartStopId = fallback.excludedStopId;
        if (excludedStartStopId) {
          const promoted = routable.find((item) => item.flyaiId === excludedStartStopId);
          if (promoted) {
            rejections.push({
              name: promoted.name,
              reason: "该城未搜到独立地铁站/公园集合点，已将该核心地标设为出发集合点，不再重复作为途经站",
            });
          }
        }
      }
    }
  }

  if (!start) {
    return fail(base, log, flyaiProofs, "起点未能确定。");
  }

  const planningRoutable = excludedStartStopId
    ? routable.filter((item) => item.flyaiId !== excludedStartStopId)
    : routable;

  /* 6. 起点→每个已核验候选的真实步行距离与耗时（不用直线距离替代）。 */
  const fromStart = await mapLimit(planningRoutable, CONCURRENCY, async (match) => {
    const position = match.routablePosition as LatLng;
    const straight = haversineMeters(start.position, position);
    if (straight > MAX_STRAIGHT_LINE_METERS) {
      return { match, leg: null, skipped: `直线距离 ${(straight / 1000).toFixed(1)} 公里，超过当前 ${MAX_STRAIGHT_LINE_METERS / 1000} 公里步行候选范围，未消耗路径规划调用；未实测，不断言实际步行耗时` };
    }
    const result = await planWalking(start.position, position);
    log.push(result.entry);
    if (!result.ok || !result.data) {
      failedPairKeys.push(`${START_KEY}->${match.flyaiId}`);
      return { match, leg: null, skipped: `高德步行路径规划失败：${result.error ?? "无路线"}` };
    }
    return { match, leg: toLeg(start.name, match.name, start.position, position, result.data, result.entry.fromCache), skipped: null };
  });

  const reachable = fromStart.filter((item): item is { match: CandidateMatch; leg: WalkingLeg; skipped: null } => item.leg !== null);
  for (const item of fromStart.filter((entry) => entry.skipped)) {
    rejections.push({ name: item.match.name, reason: item.skipped as string });
  }

  const dispersionHint =
    needsAutoClusterStart || clusterDispersed
      ? "（该城当前类别候选分布较分散，可在首页点「换起点」输入您住的酒店/片区，或到「核验明细」切换其他类别再试。）"
      : "";

  if (reachable.length < COMPACT_MIN_STOPS) {
    return {
      ...base,
      ok: false,
      error: null,
      candidateCount,
      datum,
      start,
      matches,
      matchedCount,
      suspiciousCount,
      unverifiedCount,
      routableCount: routable.length,
      itinerary: null,
      insufficiency: `地理核验通过 ${routable.length} 个，但在 ${MAX_STRAIGHT_LINE_METERS / 1000} 公里步行圈内只有 ${reachable.length} 个能算出真实步行路线，少于最少需要的 ${COMPACT_MIN_STOPS} 个，无法组成行程。${dispersionHint}`,
      rejections,
      amap: usage(log),
      flyaiProofs,
    };
  }

  /* 7. 按真实步行耗时取最近的若干个，再测两两之间的真实步行路线。 */
  const shortlist = [...reachable].sort((a, b) => a.leg.durationMinutes - b.leg.durationMinutes).slice(0, SHORTLIST_SIZE);
  for (const item of reachable.filter((entry) => !shortlist.includes(entry))) {
    rejections.push({
      name: item.match.name,
      reason: `从起点步行 ${item.leg.durationMinutes} 分钟（${item.leg.distanceMeters} 米），不在最近的 ${SHORTLIST_SIZE} 个之内，未进入组合计算`,
    });
  }

  const pairLegs = new Map<string, WalkingLeg>();
  for (const item of shortlist) pairLegs.set(`${START_KEY}->${item.match.flyaiId}`, item.leg);

  const pairTasks: { from: ShortlistItem; to: ShortlistItem }[] = [];
  for (const from of shortlist) {
    for (const to of shortlist) {
      if (from.match.flyaiId !== to.match.flyaiId) pairTasks.push({ from, to });
    }
  }
  await mapLimit(pairTasks, CONCURRENCY, async ({ from, to }) => {
    const fromPosition = from.match.routablePosition as LatLng;
    const toPosition = to.match.routablePosition as LatLng;
    const result = await planWalking(fromPosition, toPosition);
    log.push(result.entry);
    if (result.ok && result.data) {
      pairLegs.set(
        `${from.match.flyaiId}->${to.match.flyaiId}`,
        toLeg(from.match.name, to.match.name, fromPosition, toPosition, result.data, result.entry.fromCache),
      );
    } else {
      failedPairKeys.push(`${from.match.flyaiId}->${to.match.flyaiId}`);
      rejections.push({
        name: `${from.match.name} → ${to.match.name}`,
        reason: `高德步行路径规划失败：${result.error ?? "无路线"}，含这一段的组合已被排除`,
      });
    }
    return null;
  });

  /* 8. 营业时间：高德给了时间且整段行程都落在外面，才算「确认冲突」。 */
  const tripWindow = assumedTripWindow(new Date());
  const conflicted = new Set<string>();
  for (const item of shortlist) {
    const opening = evaluateOpening(item.match, tripWindow.startMinutes, tripWindow.endMinutes);
    item.match.openingStatus = opening.status;
    item.match.openingNote = opening.note;
    if (opening.status === "conflict") {
      conflicted.add(item.match.flyaiId);
      rejections.push({ name: item.match.name, reason: opening.note });
    }
  }

  const pool = shortlist.filter((item) => !conflicted.has(item.match.flyaiId));
  if (pool.length < COMPACT_MIN_STOPS) {
    return {
      ...base,
      ok: false,
      error: null,
      candidateCount,
      datum,
      start,
      matches,
      matchedCount,
      suspiciousCount,
      unverifiedCount,
      routableCount: routable.length,
      itinerary: null,
      insufficiency: `排除营业时间确认冲突的地点后只剩 ${pool.length} 个，少于最少需要的 ${COMPACT_MIN_STOPS} 个。`,
      rejections,
      amap: usage(log),
      flyaiProofs,
    };
  }

  /* 9. 优先穷举满足适老纯步行红线（单段 ≤ 1.5km、全程 ≤ 3.5km）的 3~4 站组合；3~4 站超红线时降为 2 站紧凑慢游。 */
  const chainAnalysis = analyzeVerifiedChains(pool, pairLegs);
  const chosen = chainAnalysis.best;
  if (!chosen) {
    return {
      ...base,
      ok: false,
      error: null,
      candidateCount,
      datum,
      start,
      matches,
      matchedCount,
      suspiciousCount,
      unverifiedCount,
      routableCount: routable.length,
      itinerary: null,
      insufficiency: `${describeVerifiedChainFailure(chainAnalysis, pool.length)}${dispersionHint}`,
      rejections,
      amap: usage(log),
      flyaiProofs,
    };
  }

  for (const item of pool.filter((entry) => !chosen.items.includes(entry))) {
    rejections.push({
      name: item.match.name,
      reason:
        chosen.items.length < MIN_STOPS || chainAnalysis.distanceRejectedCount > 0
          ? "与当前核心慢游簇距离较远（拼入会超出单段 1.5 公里或全程 3.5 公里的适老纯步行红线），已自动舍弃"
          : "组合可行，但不是四小时内最优顺序（已选出总耗时更短的组合）",
    });
  }

  const rawItinerary = buildItinerary(chosen, start, tripWindow.startAt);
  // B1 来源校验：每一站的 id 与原始链接必须能对回本次飞猪候选；对不上就标未校验并留痕
  const sourceAudit = auditStopSources(rawItinerary, matches);
  if (sourceAudit.flagged.length) {
    console.warn(`[verify] 来源校验未通过的站点：${sourceAudit.flagged.join("、")}（已标未校验，仍保留实测链条）`);
  }
  const itinerary = sourceAudit.itinerary;

  /* 沿途无障碍洗手间：整趟只查一次 place/text（types=200303），命中缓存为 0 新增。
     失败不阻断核验本身，但状态必须标为 failed，不能写成确认没查到。 */
  const toilets = await lookupToilets(
    cityName,
    [
      { name: `${start.name}（起点）`, position: start.position },
      ...itinerary.stops.map((stop) => ({ name: stop.name, position: stop.position })),
    ],
  );

  /* 沿途可休息点（站点周边 + >=800m/15min 长路段中途）：
     通过聚类与 6 小时网格缓存控制配额；失败同样不阻断主流程。 */
  const restResult = await lookupRestSpots(cityName, itinerary);

  /* 事实层入库：把这次已经付费测出的全部有向段与休息点候选池留下，供 /api/resolve 与双人协商零调用重解。 */
  const measuredLegs = new Map(pairLegs);
  for (const item of reachable) {
    const key = `${START_KEY}->${item.match.flyaiId}`;
    if (!measuredLegs.has(key)) measuredLegs.set(key, item.leg);
  }
  const factMatches = excludedStartStopId
    ? matches.filter((item) => item.flyaiId !== excludedStartStopId)
    : matches;
  const facts = buildFactSet({
    factsId: mintFactsId(),
    cityName,
    categories,
    start,
    matches: factMatches,
    legs: measuredLegs,
    failedKeys: failedPairKeys,
    restPool: restResult.pool,
    restStatus: restResult.lookup.status,
    restErrors: restResult.lookup.errors,
  });

  return {
    ...base,
    ok: true,
    error: null,
    candidateCount,
    datum,
    start,
    matches,
    matchedCount,
    suspiciousCount,
    unverifiedCount,
    routableCount: routable.length,
    itinerary,
    insufficiency: null,
    rejections,
    amap: usage(log),
    flyaiProofs,
    toilets,
    restSpots: restResult.lookup,
    facts: putFactSet(facts),
  };
}

function fail(
  base: Pick<VerifyReport, "cityName" | "districtName" | "budgetMinutes" | "generatedAt" | "categories">,
  log: AmapCallLogEntry[],
  flyaiProofs: FlyAiCallProof[],
  error: string,
): VerifyReport {
  console.error(`[amap] 核验失败：${error}`);
  return {
    ...base,
    ok: false,
    error,
    candidateCount: 0,
    datum: { probes: [], flyaiDatum: null, reason: "流程在坐标系判定之前就失败了" },
    start: null,
    matches: [],
    matchedCount: 0,
    suspiciousCount: 0,
    unverifiedCount: 0,
    routableCount: 0,
    itinerary: null,
    insufficiency: null,
    rejections: [],
    amap: usage(log),
    flyaiProofs,
  };
}

function usage(log: AmapCallLogEntry[]): AmapUsage {
  const counters = amapCounters();
  return {
    keyPresent: Boolean(readAmapKey()),
    keyMask: maskAmapKey(readAmapKey()),
    placeCalls: log.filter(
      (entry) => (entry.api === "place/text" || entry.api === "place/around") && !entry.fromCache,
    ).length,
    walkingCalls: log.filter((entry) => entry.api === "direction/walking" && !entry.fromCache).length,
    cacheHits: log.filter((entry) => entry.fromCache).length,
    failedCalls: log.filter((entry) => entry.error).length,
    placeHourlyCap: counters.placeHourlyCap,
    walkingHourlyCap: counters.walkingHourlyCap,
    cacheTtlSeconds: counters.cacheTtlSeconds,
    log,
  };
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

function dedupeByName(items: DiscoveredPoi[]): DiscoveredPoi[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = normalizeName(item.name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* ── 名称 / 地址 / 行政区比对 ─────────────────────────────────────── */

const NAME_NOISE = /[\s·・\-—–()（）[\]【】.,，。]/g;

function normalizeName(name: string): string {
  return name.replace(NAME_NOISE, "").toLowerCase();
}

/**
 * 高德类型码里可以代表「地点本体」的一级类目：
 * 06 购物服务（商业街）、08 体育休闲、11 风景名胜、12 商务住宅（园区）、
 * 14 科教文化（博物馆/纪念馆）、19 地名地址（街区/道路/村落）、20 公共设施。
 * 其余（05 餐饮、10 住宿、07 生活服务、15 交通设施、18 道路附属…）即使名字里
 * 带上了景点名，也不是景点本体——实测搜「小河直街」会先返回「与河餐厅(小河直街店)」。
 * 高德允许一个 POI 带多个类型码（用 "|" 分隔），任一段命中即算。
 */
const PLACE_TYPECODE_PREFIXES = ["06", "08", "11", "12", "14", "19", "20"];

function isPlausiblePlace(poi: AmapPoi): boolean {
  if (!poi.typecode) return false;
  return poi.typecode
    .split("|")
    .some((code) => PLACE_TYPECODE_PREFIXES.some((prefix) => code.startsWith(prefix)));
}

interface PreliminaryMatch {
  match: CandidateMatch;
  /** 名称是否完全一致，用来挑选坐标系判定的地标样本 */
  nameExact: boolean;
  /** 高德只匹配到类型不符的 POI（餐厅/停车场/车站等），不是地点本体 */
  offType: boolean;
  /** 飞猪地址提取出的区县名（不依赖手写区县表） */
  flyaiDistrict: string | null;
  asGcj02Meters: number | null;
  asWgs84Meters: number | null;
}

function compareCandidate(
  candidate: DiscoveredPoi,
  amapPois: AmapPoi[] | null,
  amapError: string | null,
  cityName: string,
): PreliminaryMatch {
  const knownDistricts = cityConfigOf(cityName).districts;
  const base = {
    flyaiId: candidate.id,
    name: candidate.name,
    category: candidate.category,
    flyaiAddress: candidate.address,
    flyaiPosition: candidate.position,
    jumpUrl: candidate.jumpUrl,
    flyaiDescription: candidate.description ?? null,
    flyaiMainPic: candidate.mainPic ?? null,
    flyaiFreeStatus: candidate.freePoiStatus ?? null,
    flyaiCollectedAt: candidate.collectedAt ?? null,
    flyaiIdFromSource: flyaiIdFromSourceOf(candidate),
    deviationMeters: null,
    routablePosition: null,
    nameAgrees: null,
    addressAgrees: null,
    districtAgrees: null,
    openingStatus: "unknown" as OpeningStatus,
    openingNote: "高德未返回该地点的营业时间，无法核实",
  };

  if (!amapPois) {
    return {
      match: {
        ...base,
        status: "unverified",
        reason: `高德 POI 搜索失败：${amapError ?? "无返回"}`,
        amap: null,
        routable: false,
        routableReason: "高德侧没有可用坐标，不能参与已验证路线规划",
      },
      nameExact: false,
      offType: false,
      flyaiDistrict: null,
      asGcj02Meters: null,
      asWgs84Meters: null,
    };
  }
  if (!amapPois.length) {
    return {
      match: {
        ...base,
        status: "unverified",
        reason: `高德在${cityName}范围内搜不到名称含「${candidate.name}」的 POI`,
        amap: null,
        routable: false,
        routableReason: "身份无法确认，不能参与已验证路线规划",
      },
      nameExact: false,
      offType: false,
      flyaiDistrict: null,
      asGcj02Meters: null,
      asWgs84Meters: null,
    };
  }

  const target = normalizeName(candidate.name);
  const overlaps = (poi: AmapPoi) => {
    const name = normalizeName(poi.name);
    return target.length >= 2 && (name.includes(target) || target.includes(name));
  };

  // 高德搜「平湖秋月」会把「平湖秋月停车场」一起返回，搜「小河直街」会先返回
  // 「与河餐厅(小河直街店)」；这些都不是地点本体，优先挑类型码对得上的。
  const exact = amapPois.find((poi) => normalizeName(poi.name) === target) ?? null;
  const scenic = exact ?? amapPois.find((poi) => overlaps(poi) && isPlausiblePlace(poi)) ?? null;
  const fallback = scenic ?? amapPois.find((poi) => overlaps(poi)) ?? null;
  const chosen = scenic ?? fallback;

  if (!chosen) {
    return {
      match: {
        ...base,
        status: "unverified",
        reason: `高德返回 ${amapPois.length} 条结果，但名称都对不上（最接近的是「${amapPois[0].name}」）`,
        amap: null,
        nameAgrees: false,
        routable: false,
        routableReason: "名称比对失败，身份无法确认",
      },
      nameExact: false,
      offType: false,
      flyaiDistrict: null,
      asGcj02Meters: null,
      asWgs84Meters: null,
    };
  }

  const nameExact = Boolean(exact);
  const offType = !scenic;
  const districtCheck = compareDistricts(candidate.address, chosen.adname, knownDistricts);
  const addressAgrees = compareAddress(candidate.address, chosen.address);

  const asGcj02Meters = candidate.position
    ? Math.round(haversineMeters(candidate.position, chosen.position))
    : null;
  const asWgs84Meters = candidate.position
    ? Math.round(haversineMeters(wgs84ToGcj02(candidate.position), chosen.position))
    : null;

  const match: CandidateMatch = {
    ...base,
    status: "unverified",
    reason: null,
    amap: chosen,
    nameAgrees: nameExact,
    addressAgrees,
    districtAgrees: districtCheck.agrees,
    routablePosition: chosen.position,
    routable: false,
    routableReason: "",
    openingStatus: "unknown",
    openingNote: chosen.opentime
      ? `高德返回营业时间「${chosen.opentime}」，是否与行程窗口冲突见下方判定`
      : "高德未返回该地点的营业时间，无法核实",
  };

  return {
    match,
    nameExact,
    offType,
    flyaiDistrict: districtCheck.flyaiDistrict,
    asGcj02Meters,
    asWgs84Meters,
  };
}

function compareAddress(flyaiAddress: string | null, amapAddress: string | null): boolean | null {
  if (!flyaiAddress || !amapAddress) return null;
  const a = flyaiAddress.replace(NAME_NOISE, "");
  const b = amapAddress.replace(NAME_NOISE, "");
  if (!a || !b) return null;
  return a.includes(b) || b.includes(a);
}

/* ── 坐标系判定 ──────────────────────────────────────────────────── */

function concludeDatum(items: PreliminaryMatch[]): DatumConclusion {
  const samples = items
    .filter((item) => item.nameExact && item.asGcj02Meters !== null && item.asWgs84Meters !== null)
    .slice(0, 3);

  if (samples.length < 2) {
    return {
      probes: samples.map(toProbe),
      flyaiDatum: null,
      reason: `只有 ${samples.length} 个「飞猪与高德同名且双方都有坐标」的地标可用于比对，不足 2 个，无法判定飞猪用的是哪个坐标系。`,
    };
  }

  const probes = samples.map(toProbe);
  const meanGcj = average(probes.map((probe) => probe.asGcj02Meters));
  const meanWgs = average(probes.map((probe) => probe.asWgs84Meters));
  const detail = `样本 ${probes.map((p) => p.landmarkName).join("、")}：把飞猪坐标当 GCJ-02 直接比对，平均偏差 ${meanGcj.toFixed(0)} 米；把飞猪坐标当 WGS-84 转成 GCJ-02 再比对，平均偏差 ${meanWgs.toFixed(0)} 米。`;

  if (meanGcj + DATUM_DECISIVE_METERS <= meanWgs) {
    return {
      probes,
      flyaiDatum: "gcj02",
      reason: `${detail}两种假设相差 ${(meanWgs - meanGcj).toFixed(0)} 米，证据支持飞猪用的就是 GCJ-02（与高德一致），无需转换。`,
    };
  }
  if (meanWgs + DATUM_DECISIVE_METERS <= meanGcj) {
    return {
      probes,
      flyaiDatum: "wgs84",
      reason: `${detail}两种假设相差 ${(meanGcj - meanWgs).toFixed(0)} 米，证据支持飞猪用的是 WGS-84，比对前已转换为 GCJ-02。`,
    };
  }
  return {
    probes,
    flyaiDatum: null,
    reason: `${detail}两者只差 ${Math.abs(meanWgs - meanGcj).toFixed(0)} 米（小于 ${DATUM_DECISIVE_METERS} 米判定阈值），证据不足以断定坐标系。`,
  };
}

function toProbe(item: PreliminaryMatch): DatumProbe {
  return {
    landmarkName: item.match.name,
    flyaiPosition: item.match.flyaiPosition as LatLng,
    amapPosition: (item.match.amap as AmapPoi).position,
    asGcj02Meters: item.asGcj02Meters as number,
    asWgs84Meters: item.asWgs84Meters as number,
  };
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
}

/** 依据判定结果把 preliminary 收敛成最终状态；坐标系没判定时取两种假设里更小的偏差，并写明。 */
function applyDatum(item: PreliminaryMatch, datum: DatumConclusion): CandidateMatch {
  const match = { ...item.match };
  if (!match.amap) return match;

  const { asGcj02Meters, asWgs84Meters } = item;
  if (asGcj02Meters === null || asWgs84Meters === null) {
    // 飞猪没给坐标：身份靠名称+行政区确认，位置直接采用高德返回值
    match.deviationMeters = null;
    match.status = "suspicious";
    match.reason = "飞猪未返回坐标，无法比对偏差；位置采用高德返回值";
    match.routable = item.nameExact && match.districtAgrees !== false;
    match.routableReason = match.routable
      ? "名称与高德完全一致且行政区不冲突，位置取自高德"
      : "飞猪缺坐标且名称/行政区无法互相印证";
    return match;
  }

  const useConverted = datum.flyaiDatum === "wgs84";
  const deviation = useConverted ? asWgs84Meters : asGcj02Meters;
  const other = useConverted ? asGcj02Meters : asWgs84Meters;
  match.deviationMeters = datum.flyaiDatum === null ? Math.min(deviation, other) : deviation;

  const datumNote =
    datum.flyaiDatum === null
      ? `坐标系未能判定，偏差取两种假设中较小值（GCJ-02 假设 ${asGcj02Meters} 米 / WGS-84 假设 ${asWgs84Meters} 米）`
      : `按判定的 ${datum.flyaiDatum.toUpperCase()} 比对`;

  if (match.districtAgrees === false) {
    match.status = "suspicious";
    match.reason = `行政区不一致：飞猪地址指向「${item.flyaiDistrict ?? "未知"}」，高德为「${match.amap.adname}」，可能是同名异地`;
    match.routable = false;
    match.routableReason = "行政区冲突，身份不确定，不参与已验证路线规划";
    return match;
  }

  if (!item.nameExact) {
    match.status = "suspicious";
    match.reason = item.offType
      ? `高德只匹配到类型不符的「${match.amap.name}」（类型码 ${match.amap.typecode ?? "缺失"}），不是地点本体；${datumNote}偏差 ${match.deviationMeters} 米`
      : `仅名称包含匹配（高德为「${match.amap.name}」），不是完全同名；${datumNote}偏差 ${match.deviationMeters} 米`;
    // 餐厅/停车场/车站不能代替地点本体，否则步行终点会落在错误的地方
    match.routable =
      !item.offType &&
      match.districtAgrees === true &&
      match.deviationMeters <= DEVIATION_SUSPECT_METERS;
    match.routableReason = match.routable
      ? "名称部分匹配但行政区一致且坐标吻合，采用高德坐标参与规划"
      : item.offType
        ? "只匹配到餐厅/停车场/车站这类类型不符的 POI，步行终点会落错地方"
        : "名称只是部分匹配，身份不够确定";
    return match;
  }

  if (match.deviationMeters <= DEVIATION_SUSPECT_METERS) {
    match.status = "matched";
    match.reason = `名称完全一致，${datumNote}偏差 ${match.deviationMeters} 米（阈值 ${DEVIATION_SUSPECT_METERS} 米内）`;
    match.routable = true;
    match.routableReason = "名称、坐标均已与高德互相印证";
    return match;
  }

  // 偏差大不等于错：大型景区不同入口本来就有几百米差，所以只标可疑
  match.status = "suspicious";
  match.reason = `名称完全一致，但${datumNote}偏差 ${match.deviationMeters} 米，超过 ${DEVIATION_SUSPECT_METERS} 米。这不代表飞猪数据错误——大型景区不同入口/观景平台本来就有几百米落差；路线一律采用高德坐标。`;
  match.routable = true;
  match.routableReason = "身份由名称确认，坐标偏差只说明飞猪标点较粗，路线使用高德坐标";
  return match;
}

/* ── 起点与营业时间 ─────────────────────────────────────────────── */

const PARK_TYPECODES = ["1101", "1102", "1100"];

function pickStart(pois: AmapPoi[], startKeyword: string, cityName: string): RouteStart | null {
  const normKey = normalizeName(startKeyword);
  const named = pois.filter((poi) => {
    if (poi.name.includes(startKeyword)) return true;
    const normPoi = normalizeName(poi.name);
    return Boolean(normKey) && (normPoi.includes(normKey) || normKey.includes(normPoi));
  });
  const nonOffice = pois.filter((poi) => !isAdministrativeOfficeName(poi.name));
  const chosen =
    named.find((poi) => PARK_TYPECODES.some((code) => poi.typecode?.startsWith(code))) ??
    named[0] ??
    nonOffice[0] ??
    pois[0] ??
    null;
  if (!chosen) return null;
  const matchedByName = named.includes(chosen);
  return {
    name: chosen.name,
    amapId: chosen.id,
    address: chosen.address,
    position: chosen.position,
    reason: matchedByName
      ? `高德 POI 搜索「${startKeyword}」（限${cityName}）返回 ${pois.length} 条，取名称匹配的「${chosen.name}」；坐标为高德实测值，作为四小时步行路线的出发集合点。`
      : `高德 POI 搜索「${startKeyword}」（限${cityName}）返回 ${pois.length} 条，取相关度首条「${chosen.name}」的高德实测坐标作为出发集合点。`,
  };
}

function evaluateOpening(
  match: CandidateMatch,
  startMinutes: number,
  endMinutes: number,
): { status: OpeningStatus; note: string } {
  const windows = parseOpeningWindows(match.amap?.opentime ?? null);
  if (!windows) {
    return {
      status: "unknown",
      note: match.amap?.opentime
        ? `高德返回「${match.amap.opentime}」，但格式无法解析，按待核实处理，不做假设`
        : "高德未返回营业时间，待核实",
    };
  }
  if (windows.length === 1 && windows[0][0] === 0 && windows[0][1] === 24 * 60) {
    return { status: "open-24h", note: `高德：${match.amap?.opentime}，全天开放，无冲突` };
  }
  if (isWindowClosed(windows, startMinutes, endMinutes)) {
    return {
      status: "conflict",
      note: `确认冲突：高德营业时间「${match.amap?.opentime}」，而假定行程窗口是 ${formatMinutes(startMinutes)}–${formatMinutes(endMinutes)}（${HANGZHOU_TIME_LABEL}），整段都在营业时间外`,
    };
  }
  return { status: "no-conflict", note: `高德：${match.amap?.opentime}，与假定行程窗口 ${formatMinutes(startMinutes)}–${formatMinutes(endMinutes)}（${HANGZHOU_TIME_LABEL}）有交集` };
}

function formatMinutes(minutes: number): string {
  const clamped = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

/* ── 组合寻优与行程装配 ─────────────────────────────────────────── */

interface ShortlistItem {
  match: CandidateMatch;
  leg: WalkingLeg;
  skipped: null;
}

function buildItinerary(
  chain: VerifiedChain<ShortlistItem>,
  start: RouteStart,
  assumedStart: Date,
): VerifiedItinerary {
  const stops: VerifiedStop[] = chain.items.map((item) => ({
    name: item.match.name,
    flyaiId: item.match.flyaiId,
    amapId: item.match.amap?.id ?? "",
    address: item.match.amap?.address ?? null,
    position: item.match.routablePosition as LatLng,
    matchStatus: item.match.status,
    stayMinutes: SIMULATED_STAY_MINUTES,
    staySource: "simulated",
    openingStatus: item.match.openingStatus,
    openingNote: item.match.openingNote,
    jumpUrl: item.match.jumpUrl,
    flyaiDescription: item.match.flyaiDescription,
    flyaiMainPic: item.match.flyaiMainPic ?? null,
    flyaiFreeStatus: item.match.flyaiFreeStatus ?? null,
    flyaiCollectedAt: item.match.flyaiCollectedAt ?? null,
    flyaiIdFromSource: item.match.flyaiIdFromSource,
  }));

  return composeItinerary(start, stops, chain.legs, assumedStart);
}
