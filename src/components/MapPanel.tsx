"use client";

import { useCallback, useMemo, useState } from "react";
import { MapView, mapMode } from "@/components/map";
import type { MapFeature, MapRouteLine, MapStreet } from "@/components/map/types";
import type { MapConfigState } from "@/hooks/useMapJsConfig";
import { amapWalkNavUrl } from "@/lib/geo";
import type { LatLng } from "@/lib/types";

const LEGEND = [
  { label: "已走过", swatch: "bg-brand-600" },
  { label: "当前地点", swatch: "bg-accent-500" },
  { label: "未走", swatch: "border border-ink-300 bg-white" },
] as const;

export function MapPanel({
  features,
  routeLines,
  lakeOutline,
  streets,
  activeFeatureId,
  onSelectFeature,
  scene,
  mapConfig,
  undrawnLegs,
}: {
  features: MapFeature[];
  routeLines: MapRouteLine[];
  lakeOutline: LatLng[];
  streets: MapStreet[];
  activeFeatureId: string | null;
  onSelectFeature: (id: string) => void;
  scene: "verified" | "demo";
  mapConfig: MapConfigState;
  undrawnLegs: string[];
}) {
  // SDK 加载失败只有地图组件知道，但图例也要说真话，所以状态放在这一层。
  const [sdkFailure, setSdkFailure] = useState<string | null>(null);
  const [showRestSpots, setShowRestSpots] = useState(true);
  const [selectedRestId, setSelectedRestId] = useState<string | null>(null);
  const handleFailed = useCallback((reason: string) => setSdkFailure(reason), []);
  const handleSelectRest = useCallback((feature: MapFeature) => {
    setSelectedRestId((prev) => (prev === feature.id ? null : feature.id));
  }, []);
  const { real } = mapMode(scene, mapConfig, sdkFailure);

  const restCount = useMemo(
    () => features.filter((feature) => feature.kind === "rest").length,
    [features],
  );
  const visibleFeatures = useMemo(
    () => (showRestSpots ? features : features.filter((feature) => feature.kind !== "rest")),
    [features, showRestSpots],
  );
  const selectedRest = useMemo(
    () =>
      showRestSpots && selectedRestId
        ? (features.find((feature) => feature.kind === "rest" && feature.id === selectedRestId) ?? null)
        : null,
    [features, selectedRestId, showRestSpots],
  );

  return (
    <section className="relative h-full overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
      <div className="h-[52vh] min-h-[320px] w-full lg:h-full lg:min-h-[540px]">
        <MapView
          features={visibleFeatures}
          routeLines={routeLines}
          lakeOutline={lakeOutline}
          streets={streets}
          activeFeatureId={activeFeatureId}
          onSelectFeature={onSelectFeature}
          onSelectRest={handleSelectRest}
          scene={scene}
          mapConfig={mapConfig}
          undrawnLegs={undrawnLegs}
          sdkFailure={sdkFailure}
          onFailed={handleFailed}
        />
      </div>

      {/* 窄屏地图只有半屏高，图例浮在上面会盖住标记；所以小屏让它排在地图下方，只有桌面端才悬浮。 */}
      <div className="pointer-events-auto mx-3 mt-3 rounded-xl border border-line bg-card/90 px-3 py-2 text-[11px] text-ink-500 backdrop-blur lg:absolute lg:top-3 lg:left-3 lg:mx-0 lg:mt-0">
        <p className="text-[10px] font-semibold text-ink-900">
          {scene === "verified" ? "高德核验后的行程" : "演示行程（未核验）"}
        </p>
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {scene === "verified" && (
            <li className="flex items-center gap-2">
              <span className="grid size-2.5 place-items-center rounded-full bg-ink-900 text-[7px] text-white">
                起
              </span>
              核验起点
            </li>
          )}
          {LEGEND.map((item) => (
            <li key={item.label} className="flex items-center gap-2">
              <span className={`size-2.5 rounded-full ${item.swatch}`} />
              {item.label}
            </li>
          ))}
          {scene === "verified" && restCount > 0 && (
            <li className="flex items-center gap-2">
              <span className="grid size-3 place-items-center rounded-full border border-emerald-400 bg-emerald-50 text-[7px] font-bold text-emerald-700">
                歇
              </span>
              <span>沿途休息点</span>
              <button
                type="button"
                data-testid="toggle-rest-markers"
                aria-pressed={showRestSpots}
                onClick={() => {
                  setShowRestSpots((prev) => !prev);
                  setSelectedRestId(null);
                }}
                className="ml-1 rounded border border-line bg-paper px-1.5 py-0.5 text-[9px] font-medium text-brand-700 hover:bg-white"
              >
                {showRestSpots ? "隐藏" : `显示(${restCount})`}
              </button>
            </li>
          )}
          {scene === "demo" && (
            <li className="flex items-center gap-2">
              <span className="grid size-3 place-items rounded-sm border border-ink-500 text-[8px] text-ink-500">
                M
              </span>
              地铁站
            </li>
          )}
        </ul>
        {/* 真地图不解释；不是真地图时必须说清，否则会让人以为是真实底图 */}
        {!real && mapConfig.phase !== "loading" && (
          <p className="mt-1.5 border-t border-line pt-1.5 text-[9px] leading-relaxed text-ink-300">
            示意图，非真实地图
          </p>
        )}
      </div>

      {/* 点击地图上的绿色「歇」点弹出休息点信息卡，不切走当前选中的景点 */}
      {selectedRest && (
        <div
          data-testid="map-rest-popover"
          className="mx-3 my-2 rounded-xl border border-emerald-200 bg-white/95 p-3 text-xs shadow-md backdrop-blur lg:absolute lg:bottom-4 lg:left-4 lg:z-20 lg:mx-0 lg:my-0 lg:max-w-xs"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 font-semibold text-emerald-950">
                <span className="grid size-4 shrink-0 place-items-center rounded-full border border-emerald-400 bg-emerald-50 text-[9px] font-bold text-emerald-700">
                  歇
                </span>
                <span className="truncate">{selectedRest.name}</span>
              </p>
              {selectedRest.subtitle && (
                <p className="mt-1 text-[11px] text-ink-600">{selectedRest.subtitle}</p>
              )}
              <p className="mt-1 text-[10px] text-ink-400">
                附近可坐下歇脚参考 · 营业与开放状态请以现场为准
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedRestId(null)}
              aria-label="关闭休息点卡片"
              className="shrink-0 rounded p-0.5 text-ink-400 hover:bg-paper hover:text-ink-700"
            >
              ✕
            </button>
          </div>
          <a
            href={amapWalkNavUrl({ name: selectedRest.name, position: selectedRest.position })}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-emerald-800"
          >
            高德导航去歇脚
            <span aria-hidden>↗</span>
          </a>
        </div>
      )}
    </section>
  );
}
