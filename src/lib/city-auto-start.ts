import { haversineMeters } from "./geo.ts";
import type { AmapPoi, LatLng, MatchStatus, RouteStart } from "@/lib/types";
import { isAdministrativeOfficeName, MIN_STOPS } from "./verification.ts";

/** 核心步行聚簇半径（直线 1.4km ≈ 实际步行 1.5~1.7km，对齐适老单段 1.5km 慢游红线） */
export const WALK_CORE_RADIUS_METERS = 1_400;
/** 次级邻域半径（直线 2.8km，用于中等密度城市寻找最集中的片区） */
export const WALK_WIDE_RADIUS_METERS = 2_800;
/** 自动集合点与任一景点坐标的最小间隔，避免起点与第一站重合导致 0 米步行 */
const MIN_START_TO_STOP_METERS = 60;

/** 非行政区划的常见后缀（名字虽以「区」结尾，但属于景区/街区/小区，绝不能当成行政区判冲突） */
const NON_ADMIN_ZONE_SUFFIXES = [
  "风景名胜区",
  "风景区",
  "名胜区",
  "旅游度假区",
  "度假区",
  "旅游区",
  "景区",
  "保护区",
  "历史文化街区",
  "文化街区",
  "历史街区",
  "商业街区",
  "步行街区",
  "文创街区",
  "街区",
  "创意园区",
  "产业园区",
  "科技园区",
  "文化园区",
  "校区",
  "院区",
  "小区",
  "社区",
  "服务区",
  "休息区",
  "展区",
  "片区",
  "商区",
  "城区",
  "湖区",
  "山区",
  "港区",
  "厂区",
  "矿区",
];

/** 属于真实行政区划或国家级开发区的特殊「园区/新区」后缀 */
const VALID_ADMIN_SPECIAL_SUFFIXES = ["工业园区", "高新区", "新区"];

function isAdministrativeToken(token: string): boolean {
  if (token.length < 2 || token.length > 9) return false;
  if (VALID_ADMIN_SPECIAL_SUFFIXES.some((suffix) => token.endsWith(suffix))) {
    return true;
  }
  if (NON_ADMIN_ZONE_SUFFIXES.some((suffix) => token.endsWith(suffix))) {
    return false;
  }
  return /(?:自治县|自治旗|区|县|旗)$/.test(token);
}

/**
 * 从地址文本中提取区/县级行政区名称（不依赖每座城市手写 districts 清单）。
 * 先匹配预设区县（若该城有预设），再用通用行政区模式提取并剔除「XX景区/街区/小区」等伪区名。
 */
export function extractAdminDistrict(
  address: string | null | undefined,
  knownDistricts: readonly string[] = [],
): string | null {
  if (!address) return null;
  const text = address.trim();
  if (!text) return null;

  for (const district of knownDistricts) {
    if (district && text.includes(district)) return district;
  }

  // 先剥离可选的省级与地级市/自治州前缀（至少 2 个汉字 + 市，不会误吞「市南区/市中区」首字的「市」）
  const anchored = text.match(
    /^(?:[\u4e00-\u9fa5]{2,8}?省|[\u4e00-\u9fa5]{2,10}?自治区)?(?:[\u4e00-\u9fa5]{2,10}?(?:自治州|地区|盟|市))?([\u4e00-\u9fa5]{1,8}?(?:工业园区|高新区|新区|自治县|自治旗|区|县|旗))/,
  );
  if (anchored) {
    let candidate = anchored[1];
    // 若中间仍夹了地级市（如无省前缀但带其他前缀），剥掉非首字的「…市」
    const innerShi = candidate.lastIndexOf("市");
    if (innerShi > 0 && innerShi < candidate.length - 1) {
      candidate = candidate.slice(innerShi + 1);
    }
    if (isAdministrativeToken(candidate)) return candidate;
  }

  return null;
}

function sameAdminDistrict(a: string, b: string): boolean {
  if (a === b) return true;
  // 兼容「苏州工业园区」与「工业园区」这类简称包含关系
  if (a.length >= 3 && b.length >= 3 && (a.endsWith(b) || b.endsWith(a))) {
    return true;
  }
  return false;
}

/**
 * 比对飞猪地址与高德 adname 的行政区归属是否一致。
 * - 高德自身返回精确的 adname，因此无需为全国 330+ 城手写区县清单；
 * - 双方都能识别出行政区且一致 → true；明确指向不同行政区 → false；飞猪地址未写区县 → null。
 */
export function compareDistricts(
  flyaiAddress: string | null | undefined,
  amapAdname: string | null | undefined,
  knownDistricts: readonly string[] = [],
): {
  flyaiDistrict: string | null;
  amapDistrict: string | null;
  agrees: boolean | null;
} {
  const amapDistrict = amapAdname?.trim() || null;
  if (!flyaiAddress || !amapDistrict) {
    return {
      flyaiDistrict: extractAdminDistrict(flyaiAddress, knownDistricts),
      amapDistrict,
      agrees: null,
    };
  }

  if (flyaiAddress.includes(amapDistrict)) {
    return { flyaiDistrict: amapDistrict, amapDistrict, agrees: true };
  }

  const flyaiDistrict = extractAdminDistrict(flyaiAddress, knownDistricts);
  if (!flyaiDistrict) {
    return { flyaiDistrict: null, amapDistrict, agrees: null };
  }

  return {
    flyaiDistrict,
    amapDistrict,
    agrees: sameAdminDistrict(flyaiDistrict, amapDistrict),
  };
}

export interface ClusterCandidate {
  id: string;
  name: string;
  position: LatLng;
  status: MatchStatus;
  adname?: string | null;
  address?: string | null;
  amapId?: string | null;
}

export interface WalkableCluster {
  /** 最密集片区的核心锚点景点 */
  anchor: ClusterCandidate;
  /** 核心聚簇的几何中心（用于周边搜地铁站/公园/广场集合点） */
  center: LatLng;
  /** 聚簇内按距离排序的成员列表（含 anchor） */
  members: ClusterCandidate[];
  /** 1.8km 核心步行圈内的景点总数（含 anchor） */
  coreCount: number;
  /** 3.5km 邻域圈内的景点总数（含 anchor） */
  wideCount: number;
  /** 片区主导行政区名（如「青羊区」「思明区」） */
  dominantAdname: string | null;
  /** 动态生成的片区展示名（如「青羊区·宽窄巷子片区」） */
  districtLabel: string;
  /** 全城最密处 3.5km 内仍不足 3 站，说明候选景点天生分散 */
  dispersed: boolean;
}

/**
 * 在未预设默认起点的城市中，从已通过高德核验的候选点里自动找出「最适合步行连逛」的密集聚簇。
 * 纯几何计算，0 外部 API 调用。
 */
export function findWalkableCluster(
  candidates: readonly ClusterCandidate[],
): WalkableCluster | null {
  if (!candidates.length) return null;

  interface ScoredAnchor {
    anchor: ClusterCandidate;
    coreNeighbors: { item: ClusterCandidate; meters: number }[];
    wideNeighbors: { item: ClusterCandidate; meters: number }[];
    allOthers: { item: ClusterCandidate; meters: number }[];
    nearestMeanMeters: number;
  }

  const scored: ScoredAnchor[] = candidates.map((anchor) => {
    const allOthers = candidates
      .filter((other) => other.id !== anchor.id)
      .map((item) => ({ item, meters: haversineMeters(anchor.position, item.position) }))
      .sort((a, b) => a.meters - b.meters);

    const coreNeighbors = allOthers.filter((entry) => entry.meters <= WALK_CORE_RADIUS_METERS);
    const wideNeighbors = allOthers.filter((entry) => entry.meters <= WALK_WIDE_RADIUS_METERS);
    const sample = allOthers.slice(0, Math.min(2, allOthers.length));
    const nearestMeanMeters = sample.length
      ? sample.reduce((sum, entry) => sum + entry.meters, 0) / sample.length
      : 0;

    return { anchor, coreNeighbors, wideNeighbors, allOthers, nearestMeanMeters };
  });

  scored.sort((a, b) => {
    if (b.coreNeighbors.length !== a.coreNeighbors.length) {
      return b.coreNeighbors.length - a.coreNeighbors.length;
    }
    if (b.wideNeighbors.length !== a.wideNeighbors.length) {
      return b.wideNeighbors.length - a.wideNeighbors.length;
    }
    if (a.nearestMeanMeters !== b.nearestMeanMeters) {
      return a.nearestMeanMeters - b.nearestMeanMeters;
    }
    if (a.anchor.status !== b.anchor.status) {
      return a.anchor.status === "matched" ? -1 : 1;
    }
    return 0;
  });

  const best = scored[0];
  const coreGroup = [best.anchor, ...best.coreNeighbors.slice(0, 3).map((n) => n.item)];
  const wideGroup =
    best.wideNeighbors.length >= 2
      ? [best.anchor, ...best.wideNeighbors.map((n) => n.item)]
      : [best.anchor, ...best.allOthers.slice(0, 2).map((n) => n.item)];

  const centerSource = coreGroup.length >= 2 ? coreGroup : wideGroup;
  const center: LatLng = {
    lat: centerSource.reduce((sum, item) => sum + item.position.lat, 0) / centerSource.length,
    lng: centerSource.reduce((sum, item) => sum + item.position.lng, 0) / centerSource.length,
  };

  const adnameCounts = new Map<string, number>();
  for (const item of wideGroup) {
    const ad = item.adname?.trim();
    if (ad) adnameCounts.set(ad, (adnameCounts.get(ad) ?? 0) + 1);
  }
  const dominantAdname =
    [...adnameCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
    best.anchor.adname?.trim() ??
    null;

  const shortAnchor = best.anchor.name.replace(/历史文化街区|历史街区|风景名胜区|风景区|景区$/u, "") || best.anchor.name;
  const districtLabel = dominantAdname
    ? `${dominantAdname}·${shortAnchor}片区`
    : `${shortAnchor}周边`;

  return {
    anchor: best.anchor,
    center,
    members: wideGroup,
    coreCount: best.coreNeighbors.length + 1,
    wideCount: best.wideNeighbors.length + 1,
    dominantAdname,
    districtLabel,
    dispersed: best.wideNeighbors.length + 1 < MIN_STOPS,
  };
}

function startCategoryPriority(typecode: string | null): number {
  if (!typecode) return 4;
  const codes = typecode.split("|");
  if (codes.some((c) => c.startsWith("1505"))) return 0; // 地铁站
  if (codes.some((c) => c.startsWith("1101"))) return 1; // 公园 / 广场
  if (codes.some((c) => c.startsWith("1903") || c.startsWith("1102"))) return 2; // 步行街 / 地标
  return 3;
}

/**
 * 从聚簇中心的高德周边 POI（地铁站 / 公园 / 广场 / 街口）中挑选最佳集合点。
 * 保证与所有候选景点坐标保持至少 60 米间隔，避免起点到首站出现 0 米同坐标路径。
 */
export function pickAutoStartFromAroundPois(
  aroundPois: readonly AmapPoi[],
  cluster: WalkableCluster,
  stopPositions: readonly LatLng[],
  cityName: string,
): RouteStart | null {
  const clean = aroundPois.filter((poi) => !isAdministrativeOfficeName(poi.name));
  if (!clean.length) return null;

  const minDistToStops = (pos: LatLng): number =>
    stopPositions.length
      ? Math.min(...stopPositions.map((stopPos) => haversineMeters(pos, stopPos)))
      : Number.POSITIVE_INFINITY;

  const wellSeparated = clean.filter((poi) => minDistToStops(poi.position) >= MIN_START_TO_STOP_METERS);
  const pool = wellSeparated.length
    ? wellSeparated
    : clean.filter((poi) => minDistToStops(poi.position) >= 20);
  if (!pool.length) return null;

  const ranked = [...pool].sort((a, b) => {
    const prioDiff = startCategoryPriority(a.typecode) - startCategoryPriority(b.typecode);
    if (prioDiff !== 0) return prioDiff;
    return haversineMeters(a.position, cluster.center) - haversineMeters(b.position, cluster.center);
  });

  const chosen = ranked[0];
  return {
    name: chosen.name,
    amapId: chosen.id,
    address: chosen.address,
    position: chosen.position,
    reason: `该城未预设固定起点：先对飞猪候选做高德核验，自动定位到景点最密集的「${cluster.districtLabel}」（1.4km 核心圈 ${cluster.coreCount} 站），再取核心区附近的公共地标「${chosen.name}」（限${cityName}高德实测坐标）作为推荐集合点。`,
  };
}

/**
 * 周边未搜到独立地铁/公园/广场时的纯几何兜底起点：
 * - 若核心步行聚簇内已有 >= 4 个景点，把聚簇里的第 1 个景点升格为集合点（并从待排景点中移出，避免 0 米自走）；
 * - 若核心聚簇内不足 4 站，取聚簇几何中心（若与某站过近则微调偏移约 100 米）作为集合点，保留聚簇内全部站点参与路线规划。
 */
export function fallbackClusterStart(
  cluster: WalkableCluster,
  candidates: readonly ClusterCandidate[],
  cityName: string,
): { start: RouteStart; excludedStopId: string | null } {
  if (cluster.coreCount > MIN_STOPS) {
    const anchor = cluster.anchor;
    return {
      start: {
        name: `${anchor.name}（推荐集合点）`,
        amapId: anchor.amapId ?? "",
        address: anchor.address ?? null,
        position: anchor.position,
        reason: `该城未预设固定起点：自动选定景点最密集的「${cluster.districtLabel}」，以核心地标「${anchor.name}」的高德实测坐标作为出发集合点。`,
      },
      excludedStopId: anchor.id,
    };
  }

  let center = cluster.center;
  const tooClose = candidates.some((item) => haversineMeters(center, item.position) < MIN_START_TO_STOP_METERS);
  if (tooClose) {
    // 向北微移约 110 米（0.001 纬度），确保高德步行规划起终点不重合
    center = { lat: Number((center.lat + 0.001).toFixed(6)), lng: Number(center.lng.toFixed(6)) };
  }

  return {
    start: {
      name: `${cluster.anchor.name}片区集合点`,
      amapId: "",
      address: cluster.dominantAdname ? `${cityName}${cluster.dominantAdname}` : cityName,
      position: center,
      reason: `该城未预设固定起点：按已核验景点的最密聚簇「${cluster.districtLabel}」几何中心确定集合位置。`,
    },
    excludedStopId: null,
  };
}
