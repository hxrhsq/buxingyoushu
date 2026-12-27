import type { VerifiedItinerary } from "@/lib/types";
import { haversineMeters } from "./geo.ts";

export interface RouteProgress {
  /** 当前路线总站数 */
  totalStops: number;
  /** 在当前路线中被点过「我到了」的站数 */
  arrivedCount: number;
  /** 已到达的最远站点下标（0-indexed）；-1 表示还没到达任何本站 */
  furthestArrivedIndex: number;
  /** 是否已经走到最后一站 */
  allArrived: boolean;
  /** 从当前位置算起，剩余还需前往的站数 */
  remainingStops: number;
  /** 剩余还需步行的距离（米，累加后续实测路段） */
  remainingWalkMeters: number;
  /** 剩余还需步行的时间（分钟，累加后续路段耗时，已包含当前步速换算） */
  remainingWalkMinutes: number;
  /** 已完成的步行距离（米） */
  completedWalkMeters: number;
  /** 已完成的步行时间（分钟） */
  completedWalkMinutes: number;
}

/**
 * 根据「我到了」记录动态计算剩余步行体力消耗。
 * legs[i] 表示抵达 stops[i] 之前要走的那一段；若用户已到达最远下标 furthestArrivedIndex，
 * 则 legs[0..furthestArrivedIndex] 均视为已走完，剩余步行取其后的所有路段之和。
 */
export function computeRouteProgress(
  itinerary: Pick<VerifiedItinerary, "stops" | "legs" | "totalWalkMeters" | "totalWalkMinutes">,
  arrivedStopIds: readonly string[],
): RouteProgress {
  const totalStops = itinerary.stops.length;
  if (totalStops === 0) {
    return {
      totalStops: 0,
      arrivedCount: 0,
      furthestArrivedIndex: -1,
      allArrived: false,
      remainingStops: 0,
      remainingWalkMeters: 0,
      remainingWalkMinutes: 0,
      completedWalkMeters: 0,
      completedWalkMinutes: 0,
    };
  }

  const arrivedSet = new Set(arrivedStopIds);
  let arrivedCount = 0;
  let furthestArrivedIndex = -1;
  itinerary.stops.forEach((stop, index) => {
    if (arrivedSet.has(stop.flyaiId)) {
      arrivedCount += 1;
      furthestArrivedIndex = index;
    }
  });

  if (furthestArrivedIndex < 0) {
    return {
      totalStops,
      arrivedCount: 0,
      furthestArrivedIndex: -1,
      allArrived: false,
      remainingStops: totalStops,
      remainingWalkMeters: itinerary.totalWalkMeters,
      remainingWalkMinutes: itinerary.totalWalkMinutes,
      completedWalkMeters: 0,
      completedWalkMinutes: 0,
    };
  }

  let completedWalkMeters = 0;
  let completedWalkMinutes = 0;
  let remainingWalkMeters = 0;
  let remainingWalkMinutes = 0;

  itinerary.legs.forEach((leg, index) => {
    if (index <= furthestArrivedIndex) {
      completedWalkMeters += leg.distanceMeters;
      completedWalkMinutes += leg.durationMinutes;
    } else {
      remainingWalkMeters += leg.distanceMeters;
      remainingWalkMinutes += leg.durationMinutes;
    }
  });

  const allArrived = furthestArrivedIndex >= totalStops - 1;
  return {
    totalStops,
    arrivedCount,
    furthestArrivedIndex,
    allArrived,
    remainingStops: allArrived ? 0 : totalStops - 1 - furthestArrivedIndex,
    remainingWalkMeters: allArrived ? 0 : remainingWalkMeters,
    remainingWalkMinutes: allArrived ? 0 : remainingWalkMinutes,
    completedWalkMeters,
    completedWalkMinutes,
  };
}

/**
 * 计算终点到出发集合点的直线距离（米），用于路线末尾提醒「不含回程，请预留体力或打车」。
 * 明确为直线距离（haversine），绝不冒充高德步行实测距离。
 */
export function computeReturnStraightLineMeters(
  itinerary: Pick<VerifiedItinerary, "start" | "stops">,
): number | null {
  const lastStop = itinerary.stops[itinerary.stops.length - 1];
  if (!lastStop) return null;
  return Math.round(haversineMeters(lastStop.position, itinerary.start.position));
}
