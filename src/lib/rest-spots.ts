import type {
  AuxiliaryLookupStatus,
  LatLng,
  LegRestSpot,
  RestSpotCandidate,
  RestSpotCategory,
  RestSpotLookup,
  StopRestSpots,
  VerifiedItinerary,
  WalkingLeg,
} from "@/lib/types";
import { haversineMeters } from "./geo.ts";
import {
  assumedTripWindow,
  isAdministrativeOfficeName,
  isWindowClosed,
  parseOpeningWindows,
} from "./verification.ts";

/**
 * 沿途可休息点（纯算法层：分类、几何、打分、去重与匹配，无网络依赖）。
 *
 * 口径与诚实边界：
 * - 用高德已有且稳定的 POI 代理「能坐下、能避暑、能喝水」的地点：
 *   公园广场（110101/110105）、图书馆（140500）、购物中心/商场（060101/060102）、
 *   便利店（060200）、咖啡茶座（050500/050600）；
 * - 距离统一为直线距离（站点版为点到点直线，路段版为点到高德实测折线的最短直线），
 *   不冒充高德步行实测距离，也不因此新增 walking 调用；
 * - 营业状态仅参考高德返回的 opentime 字段，不保证现场开放，界面统一写「附近有 / 营业以现场为准」。
 */

/** 一次 /v5/place/around 请求同时拉取全部代理类别，竖线分隔避免按类翻倍消耗配额。 */
export const REST_AROUND_TYPES = "110101|110105|140500|060101|060102|060200|050500|050600";

/** 站点周边有效半径（米）：超过 350 米直线就不算「站点附近顺手歇脚」。 */
export const STOP_REST_RADIUS_METERS = 350;

/** 长路段中途有效半径（米）：离步行路线直线 300 米以内才算顺路可歇。 */
export const MID_LEG_REST_RADIUS_METERS = 300;

/** 进阶版长路段触发门槛：严格按 >= 800 米 或 >= 15 分钟，克制触发。 */
export const MID_LEG_MIN_DISTANCE_METERS = 800;
export const MID_LEG_MIN_DURATION_MINUTES = 15;

/** 相邻锚点聚类半径（米）：200 米内的站点共用一次 place/around 查询，显著省配额。 */
export const ANCHOR_CLUSTER_METERS = 200;

/** 聚类查询时实际向高德传的半径（米）：确保聚类边沿站点仍覆盖完整有效半径。 */
export const CLUSTER_QUERY_RADIUS_METERS = STOP_REST_RADIUS_METERS + ANCHOR_CLUSTER_METERS;

/** 每个站点 / 长路段最多保留的候选数：第 1 个外露，其余折叠。 */
export const MAX_CANDIDATES_PER_SLOT = 3;

export const REST_SPOT_SCOPE_NOTE =
  "休息点来自高德周边 POI（公园广场、图书馆、商场、便利店、咖啡茶座），距离为直线距离而非步行实测；营业状态以现场为准，不保证开放。";

/** 原始高德休息点候选（入事实层，供 /api/resolve 零调用本地重匹配）。 */
export interface RestPoolPoi {
  id: string;
  name: string;
  position: LatLng;
  address: string | null;
  typecode: string | null;
  opentime: string | null;
}

interface CategorySpec {
  category: RestSpotCategory;
  label: string;
  freeBonus: number;
  indoorBonus: number;
  reliabilityBonus: number;
  freeTag: boolean;
  indoorTag: boolean;
}

const CATEGORY_SPECS: Record<RestSpotCategory, CategorySpec> = {
  park_plaza: {
    category: "park_plaza",
    label: "公园广场",
    freeBonus: 20,
    indoorBonus: 4,
    reliabilityBonus: 12,
    freeTag: true,
    indoorTag: false,
  },
  library: {
    category: "library",
    label: "图书馆",
    freeBonus: 20,
    indoorBonus: 15,
    reliabilityBonus: 5,
    freeTag: true,
    indoorTag: true,
  },
  mall: {
    category: "mall",
    label: "室内商场",
    freeBonus: 20,
    indoorBonus: 15,
    reliabilityBonus: 10,
    freeTag: true,
    indoorTag: true,
  },
  convenience: {
    category: "convenience",
    label: "便利店",
    freeBonus: 10,
    indoorBonus: 15,
    reliabilityBonus: 15,
    freeTag: false,
    indoorTag: true,
  },
  cafe_tea: {
    category: "cafe_tea",
    label: "咖啡茶座",
    freeBonus: 0,
    indoorBonus: 15,
    reliabilityBonus: 6,
    freeTag: false,
    indoorTag: true,
  },
};

/**
 * 将高德 6 位分类码映射到休息点代理类别。
 * 高德有时返回竖线分隔的多分类码（如 "060101|060100"），按顺序取第一个命中的。
 */
export function classifyRestCategory(typecode: string | null | undefined, name = ""): RestSpotCategory | null {
  const codes = (typecode ?? "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean);

  for (const code of codes) {
    if (code === "110101" || code === "110105" || code.startsWith("1101")) return "park_plaza";
    if (code === "140500" || code.startsWith("1405")) return "library";
    if (code === "060101" || code === "060102" || code.startsWith("0601")) return "mall";
    if (code === "060200" || code.startsWith("0602")) return "convenience";
    if (code === "050500" || code === "050600" || code.startsWith("0505") || code.startsWith("0506")) return "cafe_tea";
  }

  // 仅当高德缺 typecode 时用非常保守的名称兜底
  if (!codes.length && name) {
    if (/便利店|罗森|全家|7-?ELEVEn|7-?11|美宜佳|红旗连锁|十足/i.test(name)) return "convenience";
    if (/图书馆/.test(name)) return "library";
    if (/公园|广场/.test(name)) return "park_plaza";
  }
  return null;
}

export function isLongLeg(leg: Pick<WalkingLeg, "distanceMeters" | "durationMinutes">): boolean {
  return leg.distanceMeters >= MID_LEG_MIN_DISTANCE_METERS || leg.durationMinutes >= MID_LEG_MIN_DURATION_MINUTES;
}

function isLikely24Hours(poi: Pick<RestPoolPoi, "name" | "opentime">): boolean {
  const text = `${poi.name} ${poi.opentime ?? ""}`;
  return /24\s*小时|00:00\s*[-~～]\s*24:00|全天/.test(text);
}

function normalizeName(name: string): string {
  return name.replace(/[\s()（）·\-—]/g, "").toLowerCase();
}

/** 沿高德实测步行折线按累计弧长取 50% 真实道路中点；折线为空时退回起终点中点。 */
export function polylineMidpoint(
  polyline: readonly LatLng[],
  fallbackFrom: LatLng,
  fallbackTo: LatLng,
): LatLng {
  if (!polyline || polyline.length < 2) {
    return {
      lat: (fallbackFrom.lat + fallbackTo.lat) / 2,
      lng: (fallbackFrom.lng + fallbackTo.lng) / 2,
    };
  }
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 0; i < polyline.length - 1; i += 1) {
    const len = haversineMeters(polyline[i], polyline[i + 1]);
    segLengths.push(len);
    total += len;
  }
  if (total <= 0) return polyline[Math.floor(polyline.length / 2)];

  const target = total / 2;
  let acc = 0;
  for (let i = 0; i < segLengths.length; i += 1) {
    const len = segLengths[i];
    if (acc + len >= target && len > 0) {
      const t = (target - acc) / len;
      const a = polyline[i];
      const b = polyline[i + 1];
      return {
        lat: a.lat + (b.lat - a.lat) * t,
        lng: a.lng + (b.lng - a.lng) * t,
      };
    }
    acc += len;
  }
  return polyline[polyline.length - 1];
}

/** 点到线段的最短平面近似距离（米），在几百米尺度下精度 < 0.5 米。 */
function distanceToSegmentMeters(point: LatLng, a: LatLng, b: LatLng): number {
  const cosLat = Math.cos((point.lat * Math.PI) / 180);
  const metersPerDegLat = 111_132;
  const metersPerDegLng = 111_320 * cosLat;

  const ax = (a.lng - point.lng) * metersPerDegLng;
  const ay = (a.lat - point.lat) * metersPerDegLat;
  const bx = (b.lng - point.lng) * metersPerDegLng;
  const by = (b.lat - point.lat) * metersPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return Math.hypot(ax, ay);

  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  const px = ax + t * dx;
  const py = ay + t * dy;
  return Math.hypot(px, py);
}

/** 点到整条步行折线的最短直线距离（米）；折线为空时取点到起终点线段的最短距离。 */
export function distanceToPolylineMeters(
  point: LatLng,
  polyline: readonly LatLng[],
  fallbackFrom: LatLng,
  fallbackTo: LatLng,
): number {
  if (!polyline || polyline.length < 2) {
    return distanceToSegmentMeters(point, fallbackFrom, fallbackTo);
  }
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < polyline.length - 1; i += 1) {
    const d = distanceToSegmentMeters(point, polyline[i], polyline[i + 1]);
    if (d < best) best = d;
  }
  return best;
}

export interface ScoreOptions {
  radiusMeters: number;
  tripWindowMinutes?: { start: number; end: number } | null;
}

/** 对单个休息点打分：距离最近优先 + 免费免消费加分 + 室内避暑加分 + 便利店/24h 可靠度加分。 */
export function scoreRestCandidate(
  poi: RestPoolPoi,
  distanceMeters: number,
  options: ScoreOptions,
): RestSpotCandidate | null {
  const category = classifyRestCategory(poi.typecode, poi.name);
  if (!category) return null;
  if (category !== "library" && isAdministrativeOfficeName(poi.name)) return null;
  if (distanceMeters > options.radiusMeters) return null;

  const spec = CATEGORY_SPECS[category];
  const roundedMeters = Math.max(1, Math.round(distanceMeters));
  const distanceScore = Math.round(50 * Math.max(0, 1 - roundedMeters / options.radiusMeters));

  const is24h = isLikely24Hours(poi);
  const reliabilityBonus = is24h ? Math.max(spec.reliabilityBonus, 15) : spec.reliabilityBonus;

  let openingConflict = false;
  if (poi.opentime && options.tripWindowMinutes) {
    const windows = parseOpeningWindows(poi.opentime);
    if (windows && isWindowClosed(windows, options.tripWindowMinutes.start, options.tripWindowMinutes.end)) {
      openingConflict = true;
    }
  }
  const openingPenalty = openingConflict ? -25 : 0;

  const score = Math.max(
    0,
    distanceScore + spec.freeBonus + spec.indoorBonus + reliabilityBonus + openingPenalty,
  );

  const tags: string[] = [];
  if (spec.freeTag) tags.push("免费");
  if (spec.indoorTag) tags.push("室内");
  if (category === "convenience" || is24h) tags.push(is24h ? "24小时参考" : "营业较稳");
  if (category === "cafe_tea") tags.push("需消费");

  return {
    amapId: poi.id,
    name: poi.name,
    category,
    categoryLabel: spec.label,
    tags,
    position: poi.position,
    address: poi.address,
    straightLineMeters: roundedMeters,
    score,
    opentime: poi.opentime,
    openingConflict,
  };
}

/** 聚类站点锚点，减少重复的高德 place/around 请求。 */
export function clusterAnchors(
  points: readonly LatLng[],
  clusterMeters = ANCHOR_CLUSTER_METERS,
): LatLng[] {
  const centers: LatLng[] = [];
  for (const point of points) {
    const covered = centers.some((center) => haversineMeters(center, point) <= clusterMeters);
    if (!covered) centers.push(point);
  }
  return centers;
}

/** 去重原始 POI 池（按高德 id）。 */
export function dedupeRestPool(pois: readonly RestPoolPoi[]): RestPoolPoi[] {
  const seen = new Map<string, RestPoolPoi>();
  for (const poi of pois) {
    if (!poi.id || seen.has(poi.id)) continue;
    seen.set(poi.id, poi);
  }
  return [...seen.values()];
}

function isSameAsStop(
  poi: RestPoolPoi,
  stop: { amapId: string; name: string; position: LatLng },
): boolean {
  if (stop.amapId && poi.id === stop.amapId) return true;
  const a = normalizeName(poi.name);
  const b = normalizeName(stop.name);
  if (a && b && a === b) return true;
  if (haversineMeters(poi.position, stop.position) < 15 && a && b && (a.includes(b) || b.includes(a))) {
    return true;
  }
  return false;
}

function rankAndDedupe(candidates: RestSpotCandidate[], limit = MAX_CANDIDATES_PER_SLOT): RestSpotCandidate[] {
  const sorted = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.straightLineMeters !== b.straightLineMeters) return a.straightLineMeters - b.straightLineMeters;
    return a.amapId.localeCompare(b.amapId);
  });

  const picked: RestSpotCandidate[] = [];
  for (const item of sorted) {
    const norm = normalizeName(item.name);
    const dup = picked.some(
      (existing) =>
        existing.amapId === item.amapId ||
        (normalizeName(existing.name) === norm && haversineMeters(existing.position, item.position) < 60),
    );
    if (dup) continue;
    picked.push(item);
    if (picked.length >= limit) break;
  }
  return picked;
}

/**
 * 纯本地匹配整趟行程的休息点（MVP 站点周边 + 进阶长路段中途插入）。
 * 既用于 /api/verify 采集后组装，也用于 /api/resolve 零调用重排。
 */
export function matchItineraryRestSpots(
  cityName: string,
  itinerary: Pick<VerifiedItinerary, "stops" | "legs" | "assumedStartAt" | "totalMinutes">,
  rawPool: readonly RestPoolPoi[],
  meta: {
    newCalls: number;
    fromCache: boolean;
    status?: AuxiliaryLookupStatus;
    errors?: string[];
  } = { newCalls: 0, fromCache: false },
): RestSpotLookup {
  const pool = dedupeRestPool(rawPool);
  const startDate = itinerary.assumedStartAt ? new Date(itinerary.assumedStartAt) : new Date();
  const windowInfo = Number.isNaN(startDate.getTime()) ? null : assumedTripWindow(startDate);
  const tripWindowMinutes = windowInfo
    ? { start: windowInfo.startMinutes, end: windowInfo.startMinutes + Math.max(60, itinerary.totalMinutes) }
    : null;

  const byStop: StopRestSpots[] = [];
  for (const stop of itinerary.stops) {
    const scored: RestSpotCandidate[] = [];
    for (const poi of pool) {
      if (isSameAsStop(poi, stop)) continue;
      const dist = haversineMeters(stop.position, poi.position);
      if (dist > STOP_REST_RADIUS_METERS) continue;
      const candidate = scoreRestCandidate(poi, dist, {
        radiusMeters: STOP_REST_RADIUS_METERS,
        tripWindowMinutes,
      });
      if (candidate) scored.push(candidate);
    }
    const ranked = rankAndDedupe(scored);
    if (ranked.length > 0) {
      byStop.push({
        stopName: stop.name,
        stopId: stop.flyaiId,
        primary: ranked[0],
        alternatives: ranked.slice(1),
      });
    }
  }

  const byLeg: LegRestSpot[] = [];
  itinerary.legs.forEach((leg, legIndex) => {
    if (!isLongLeg(leg)) return;
    const midpoint = polylineMidpoint(leg.polyline, leg.from, leg.to);
    const scored: RestSpotCandidate[] = [];
    for (const poi of pool) {
      // 必须真正落在长路段中段（距起终点至少 150m 或路段长度的 20%），避免把起终点旁的商场当成「半路可歇」
      const endMargin = Math.max(150, Math.min(250, leg.distanceMeters * 0.2));
      const nearEnd =
        haversineMeters(poi.position, leg.from) < endMargin || haversineMeters(poi.position, leg.to) < endMargin;
      if (nearEnd) continue;
      // 同时限制离道路中点不超过 350 米，再用点到折线的最短距离做绕行打分
      const midRange = Math.max(MID_LEG_REST_RADIUS_METERS, Math.min(350, leg.distanceMeters * 0.35));
      if (haversineMeters(poi.position, midpoint) > midRange) continue;
      const detourMeters = distanceToPolylineMeters(poi.position, leg.polyline, leg.from, leg.to);
      if (detourMeters > MID_LEG_REST_RADIUS_METERS) continue;
      const candidate = scoreRestCandidate(poi, detourMeters, {
        radiusMeters: MID_LEG_REST_RADIUS_METERS,
        tripWindowMinutes,
      });
      if (candidate) scored.push(candidate);
    }
    const ranked = rankAndDedupe(scored);
    if (ranked.length > 0) {
      byLeg.push({
        legIndex,
        fromName: leg.fromName,
        toName: leg.toName,
        legDistanceMeters: leg.distanceMeters,
        legDurationMinutes: leg.durationMinutes,
        midpoint,
        primary: ranked[0],
        alternatives: ranked.slice(1),
      });
    }
  });

  return {
    cityName,
    status: meta.status ?? (pool.length > 0 ? "ok" : "empty"),
    errors: meta.errors ?? [],
    found: pool.length,
    byStop,
    byLeg,
    newCalls: meta.newCalls,
    fromCache: meta.fromCache,
    note: REST_SPOT_SCOPE_NOTE,
  };
}
