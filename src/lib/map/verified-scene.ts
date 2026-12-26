import type { MapFeature, MapFeatureState, MapRouteLine } from "@/components/map/types";
import type { LatLng, RestSpotLookup, VerifiedItinerary, WalkingLeg } from "@/lib/types";

export const START_FEATURE_ID = "amap-start";
export const GEOMETRY_ENDPOINT = "/api/route-geometry";

/** 一段路的稳定标识：服务端补查回来的几何按它对齐，换行程也不会重复请求同一段。 */
export function legKey(leg: WalkingLeg): string {
  const point = (p: LatLng) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
  return `${point(leg.from)}|${point(leg.to)}`;
}

export interface MapScene {
  features: MapFeature[];
  routeLines: MapRouteLine[];
  /** 高德没返回道路几何、因此地图上刻意没画的路段（不补直线） */
  undrawnLegs: string[];
}

/**
 * 把「已核验行程」翻译成地图视图契约。
 * 坐标一律用核验后的高德 POI 位置，折线一律用高德步行规划的 polyline；
 * 飞猪原始坐标和两点直线在这里都没有入口。
 */
export function buildVerifiedScene(
  itinerary: VerifiedItinerary,
  arrivedStopIds: string[],
  activeStopId: string | null,
  geometry: Record<string, LatLng[]> = {},
  restSpots?: RestSpotLookup | null,
): MapScene {
  const arrived = new Set(arrivedStopIds);

  const features: MapFeature[] = [
    {
      id: START_FEATURE_ID,
      name: itinerary.start.name,
      kind: "start",
      position: itinerary.start.position,
      state: "visited",
    },
    ...itinerary.stops.map<MapFeature>((stop, index) => {
      const state: MapFeatureState =
        stop.flyaiId === activeStopId
          ? "active"
          : arrived.has(stop.flyaiId)
            ? "visited"
            : "upcoming";
      return {
        id: stop.flyaiId,
        name: stop.name,
        kind: "poi",
        position: stop.position,
        order: index + 1,
        state,
      };
    }),
  ];

  if (restSpots) {
    const addedRestIds = new Set<string>();
    const pushRest = (amapId: string, name: string, position: LatLng, subtitle: string) => {
      if (!amapId || addedRestIds.has(amapId)) return;
      addedRestIds.add(amapId);
      features.push({
        id: `rest-${amapId}`,
        name,
        kind: "rest",
        position,
        subtitle,
        state: "upcoming",
      });
    };
    // 优先标出长路段中途休息点，再标出各站最高分休息点，同一地点不重复打点
    for (const item of restSpots.byLeg) {
      pushRest(
        item.primary.amapId,
        item.primary.name,
        item.primary.position,
        `中途可歇 · ${item.primary.categoryLabel} · 离路线约 ${item.primary.straightLineMeters} 米`,
      );
    }
    for (const item of restSpots.byStop) {
      pushRest(
        item.primary.amapId,
        item.primary.name,
        item.primary.position,
        `附近可歇 · ${item.primary.categoryLabel} · 直线约 ${item.primary.straightLineMeters} 米`,
      );
    }
  }

  const routeLines: MapRouteLine[] = [];
  const undrawnLegs: string[] = [];

  itinerary.stops.forEach((stop, index) => {
    const leg = itinerary.legs[index];
    if (!leg) return;
    const label = `${leg.fromName} → ${leg.toName}`;
    // 报告里可能没有几何（早于本功能生成的缓存报告），就用按需补查回来的那份；
    // 两者都没有就不画这一段，绝不拿两点直线冒充导航线。
    const path = leg.polyline?.length ? leg.polyline : (geometry[legKey(leg)] ?? []);
    if (path.length < 2) {
      undrawnLegs.push(label);
      return;
    }
    routeLines.push({
      id: `${START_FEATURE_ID}->${stop.flyaiId}-${index}`,
      points: path,
      state: arrived.has(stop.flyaiId) ? "walked" : "upcoming",
    });
  });

  return { features, routeLines, undrawnLegs };
}
