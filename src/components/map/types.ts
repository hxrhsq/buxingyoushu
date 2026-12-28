import type { LatLng } from "@/lib/types";

export type MapFeatureState = "upcoming" | "active" | "visited";

export interface MapFeature {
  id: string;
  name: string;
  /** start = 固定起点；rest = 沿途休息点小图标（不参与站点选中与视野强缩放） */
  kind: "poi" | "metro" | "start" | "rest";
  position: LatLng;
  /** 行程顺序，从 1 开始；地铁站与休息点不排序 */
  order?: number;
  /** 休息点提示文案（如类别或「中途可歇」） */
  subtitle?: string;
  state: MapFeatureState;
}

export interface MapRouteLine {
  id: string;
  /** 真实地图里这条线必须是高德导航折线的点；缺几何的路段根本不会被送进来 */
  points: LatLng[];
  state: "walked" | "upcoming";
}

export interface MapStreet {
  name: string;
  path: LatLng[];
}

/**
 * 地图视图契约。业务层只依赖这个接口，不依赖具体是 SVG 还是高德。
 * 接入高德时新写一个满足 MapViewProps 的 AmapJsMap，
 * 然后在 src/components/map/index.ts 里换掉导出即可，页面代码零改动。
 */
export interface MapViewProps {
  features: MapFeature[];
  routeLines: MapRouteLine[];
  lakeOutline: LatLng[];
  streets: MapStreet[];
  activeFeatureId: string | null;
  onSelectFeature: (id: string) => void;
  /** 点击地图上的休息点「歇」图标时弹出详情卡，不干扰当前站点选中状态 */
  onSelectRest?: (feature: MapFeature) => void;
}
