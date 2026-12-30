import type { AmapPoi, LatLng, RestSpotLookup, VerifiedItinerary } from "@/lib/types";
import { haversineMeters } from "@/lib/geo";
import {
  ANCHOR_CLUSTER_METERS,
  CLUSTER_QUERY_RADIUS_METERS,
  MID_LEG_REST_RADIUS_METERS,
  REST_AROUND_TYPES,
  REST_SPOT_SCOPE_NOTE,
  clusterAnchors,
  dedupeRestPool,
  isLongLeg,
  matchItineraryRestSpots,
  polylineMidpoint,
  type RestPoolPoi,
} from "@/lib/rest-spots";
import { searchAround, type AmapCallResult } from "./amap";

if (typeof window !== "undefined") {
  throw new Error("lib/server/rest-spots 只能在 Next.js 服务端加载。");
}

function toRestPoolPoi(poi: AmapPoi): RestPoolPoi {
  return {
    id: poi.id,
    name: poi.name,
    position: poi.position,
    address: poi.address,
    typecode: poi.typecode,
    opentime: poi.opentime,
  };
}

export interface RestSpotsServerResult {
  lookup: RestSpotLookup;
  /** 原始高德候选池，随事实集保存，供 /api/resolve 零新增调用本地重匹配。 */
  pool: RestPoolPoi[];
}

/**
 * 沿途可休息点服务端查询（MVP 站点周边 + 进阶长路段中点）。
 *
 * 配额控制：
 * 1. 所有代理类别用竖线拼进单次 /v5/place/around 请求，不按类别翻倍；
 * 2. 站点先按 200m 聚类合并，紧凑街区（如济南/南京/扬州）通常只需 2~3 次请求；
 * 3. 长路段（>= 800m 或 >= 15min）中点若已被既有查询圆完整覆盖，直接复用不重复发请求；
 * 4. 单次失败不阻断核验主流程，只保留已成功拿回的候选。
 */
export async function lookupRestSpots(
  cityName: string,
  itinerary: Pick<VerifiedItinerary, "stops" | "legs" | "assumedStartAt" | "totalMinutes">,
): Promise<RestSpotsServerResult> {
  if (!itinerary.stops.length) {
    return {
      lookup: {
        cityName,
        status: "empty",
        errors: [],
        found: 0,
        byStop: [],
        byLeg: [],
        newCalls: 0,
        fromCache: false,
        note: REST_SPOT_SCOPE_NOTE,
      },
      pool: [],
    };
  }

  const queriedCircles: { center: LatLng; radius: number }[] = [];
  const rawPois: RestPoolPoi[] = [];
  let newCalls = 0;
  let totalCalls = 0;
  let cacheHits = 0;
  let successfulCalls = 0;
  let failedCalls = 0;
  const errors: string[] = [];

  const queryCircle = async (center: LatLng, radius: number) => {
    totalCalls += 1;
    queriedCircles.push({ center, radius });
    const result: AmapCallResult<AmapPoi[]> = await searchAround(center, {
      types: REST_AROUND_TYPES,
      radius,
      pageSize: 25,
      sortRule: "distance",
      showBusiness: true,
    });
    if (result.entry.fromCache) cacheHits += 1;
    else if (result.ok || result.entry.httpStatus !== null) newCalls += 1;
    if (result.ok && result.data) {
      successfulCalls += 1;
      for (const poi of result.data) rawPois.push(toRestPoolPoi(poi));
    } else {
      failedCalls += 1;
      errors.push(result.error ?? result.entry.error ?? "高德休息点周边查询失败。");
    }
  };

  // 1. MVP：站点周边聚类查询（200m 内共享一次 radius=550m 查询）
  const stopCenters = clusterAnchors(
    itinerary.stops.map((stop) => stop.position),
    ANCHOR_CLUSTER_METERS,
  );
  for (const center of stopCenters) {
    await queryCircle(center, CLUSTER_QUERY_RADIUS_METERS);
  }

  // 2. 进阶版：仅严格满足 >= 800m 或 >= 15min 的长路段，在中点补查周边休息点
  for (const leg of itinerary.legs) {
    if (!isLongLeg(leg)) continue;
    const midpoint = polylineMidpoint(leg.polyline, leg.from, leg.to);
    const alreadyCovered = queriedCircles.some(
      (circle) => haversineMeters(midpoint, circle.center) + MID_LEG_REST_RADIUS_METERS <= circle.radius,
    );
    if (!alreadyCovered) {
      await queryCircle(midpoint, MID_LEG_REST_RADIUS_METERS);
    }
  }

  const pool = dedupeRestPool(rawPois);
  const lookup = matchItineraryRestSpots(cityName, itinerary, pool, {
    newCalls,
    fromCache: totalCalls > 0 && cacheHits === totalCalls,
    status: failedCalls === 0 ? (pool.length > 0 ? "ok" : "empty") : successfulCalls > 0 ? "partial" : "failed",
    errors,
  });

  return { lookup, pool };
}
