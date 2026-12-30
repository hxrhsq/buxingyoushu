"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CityPicker } from "@/components/CityPicker";
import { DiscoverPanel } from "@/components/DiscoverPanel";
import { ElderView } from "@/components/ElderView";
import { MapPanel } from "@/components/MapPanel";
import { NegotiationPanel } from "@/components/NegotiationPanel";
import { PlanActionBar } from "@/components/PlanActionBar";
import { SiteHeader } from "@/components/SiteHeader";
import { AuditDetails, VerifiedRoutePanel } from "@/components/VerifiedRoutePanel";
import { StaminaMeter } from "@/components/StaminaMeter";
import { WalkLimitPanel } from "@/components/WalkLimitPanel";
import type { RestSpotLookup, VerifiedItinerary } from "@/lib/types";
import { useAgent } from "@/hooks/useAgent";
import { useDiscover } from "@/hooks/useDiscover";
import { useJourney } from "@/hooks/useJourney";
import { useMapJsConfig } from "@/hooks/useMapJsConfig";
import { usePlan } from "@/hooks/usePlan";
import { useRouteGeometry } from "@/hooks/useRouteGeometry";
import { useVerifiedRoute } from "@/hooks/useVerifiedRoute";
import { buildVerifiedScene } from "@/lib/map/verified-scene";
import type { MapFeature, MapRouteLine } from "@/components/map/types";
import { executableOfficial, resolveNegotiationLayout } from "@/lib/negotiation/official-view";
import { parseCategories } from "@/lib/discovery";
import { computeRouteProgress } from "@/lib/route-progress";
import { shouldRenderVerifiedRoutePanel } from "@/lib/verification-view";
import {
  DEFAULT_MAX_SEGMENT_METERS,
  DEFAULT_MAX_WALK_METERS,
  HOME_CITIES,
  cityConfigOf,
  isPresetCity,
} from "@/lib/verification";
import { HotelCard } from "@/components/HotelCard";
import {
  DEFAULT_PACE_MULTIPLIER,
  DEFAULT_STAY_MINUTES,
  minutesLabel,
  type PaceMultiplier,
} from "@/lib/walk-minutes";

type MobileTab = "map" | "plan";
/** 生成路线之后的右栏分页：一屏只回答一个问题 */
type PlanPage = "route" | "adjust" | "advanced";

export function JourneyApp({ city, onCityChange }: { city: string; onCityChange: (next: string) => void }) {
  const journey = useJourney(city);
  const [tab, setTab] = useState<MobileTab>("map");
  const [planPage, setPlanPage] = useState<PlanPage>("route");
  // 两个面板与调试面板共用同一份状态，所以在这里统一持有
  const discover = useDiscover(journey.context.city);
  const verifiedRoute = useVerifiedRoute(journey.context.city);
  const mapConfig = useMapJsConfig();
  // 双人协商挂在同一份已核验事实层上：不新建第二套数据，也不改单人链路
  const plan = usePlan();
  // 只有服务端判定「双方确认了同一个版本」时，这一版才成为正式执行路线。
  // 读的是服务端返回的 official 那一版，不退回更早的城市/类别结果，浏览器也不自行判定。
  const official = executableOfficial(plan.snapshot, plan.busy, plan.syncError);
  const jointRoute = official?.itinerary ?? null;
  const itineraryCategories = jointRoute ? parseCategories(plan.snapshot?.facts.categories) : verifiedRoute.usedCategories;
  const jointMode = plan.identity !== null || (plan.exited && plan.error !== null);
  const jointBlocked = jointMode && jointRoute === null;
  const jointBlockReason = plan.busy ? "正在保存协商结果，完成前暂停执行。"
    : plan.error ?? plan.snapshot?.canExecute.reason ?? "正在读取当前协商状态，请稍候。";
  const effectiveReport =
    jointBlocked ? null : jointRoute && verifiedRoute.report ? { ...verifiedRoute.report, itinerary: jointRoute } : verifiedRoute.report;
  // 只有双方确认的正式版本真的在屏幕上生效时，才把这条协商交给智能体：
  // 于是「我到了」读的就是地图与面板上那一份，不会再按 city/类别 回到旧的单人路线。
  const agentScope = useMemo(
    () => (jointRoute && plan.identity ? { planId: plan.identity.planId, token: plan.identity.token, itinerary: jointRoute } : null),
    [jointRoute, plan.identity],
  );
  const agent = useAgent(
    journey.context.city,
    journey.context.interests,
    effectiveReport,
    agentScope,
    jointBlocked,
    verifiedRoute.usedStartKeyword,
  );
  // 双人协商挂在同一份已核验事实层上：不新建第二套数据，也不改单人链路
  // 地图跟着「当前生效行程」走：智能体调整过就用调整后的，否则用（可能已被双方确认版替换过的）核验结果；
  // 两者都还没有时只能继续显示演示行程，绝不把未核验的飞猪坐标画上去。
  // 亲情模式：用户在「爸妈全程一共能走多久」里重解出的行程优先于智能体结果，因为它是最新的显式选择。
  const [soloOverride, setSoloOverride] = useState<VerifiedItinerary | null>(null);
  const [soloRestSpots, setSoloRestSpots] = useState<RestSpotLookup | null>(null);
  // 出门前先问的那一句：爸妈全程一共能走多久（分钟）。定下来之后，核验一完成就用它重解一次，不用生成完再改。
  // 三种状态不能混：undefined = 还没回答；null = 用户答了「不确定」（不设上限）；数字 = 用户选的分钟数。
  const [preflightMinutes, setPreflightMinutes] = useState<number | null | undefined>(undefined);
  // 每站停留分钟（D2）：只在「调整」页改；换类别重新核验后也要按它重解
  const [stayMinutes, setStayMinutes] = useState<number>(DEFAULT_STAY_MINUTES);
  // 爸妈步速档位（1 / 1.3 / 1.5）：只在「调整」页改，纯本地换算 0 调用
  const [paceMultiplier, setPaceMultiplier] = useState<PaceMultiplier>(DEFAULT_PACE_MULTIPLIER);
  /** 换起点：预设城默认用老城起点；全国自选城默认自动展开可选起点框（留空则按密度聚簇自动定集合点） */
  const [customStartKeyword, setCustomStartKeyword] = useState("");
  const [showStartEditor, setShowStartEditor] = useState(() => !isPresetCity(city));
  const [elderOpen, setElderOpen] = useState(false);
  const activeItinerary = jointBlocked ? null : (jointRoute ?? soloOverride ?? agent.activeItinerary);
  const activeRestSpots = jointBlocked
    ? null
    : (soloOverride ? (soloRestSpots ?? verifiedRoute.report?.restSpots ?? null) : (verifiedRoute.report?.restSpots ?? null));
  const {
    hasRoute,
    showLeftPane,
    showNegotiation,
    showPreflightHint,
  } = resolveNegotiationLayout({
    jointBlocked,
    jointRoute,
    soloOverride,
    agentItinerary: agent.activeItinerary,
    planPage,
  });
  const showVerifiedFeedback = shouldRenderVerifiedRoutePanel(hasRoute, verifiedRoute);

  /**
   * 出门前定的那条线，用在「核验刚成功」这一刻：拿事实层免费重解一次，
   * 用户就不用先生成一条不合用的路线再手动改。
   * 只在 factsId 变化时跑一次，避免每次渲染都发请求；失败就保留核验原结果。
   */
  /** 首屏一句话里提到的地点，用户标成「必去 / 不去」后才成为条件 */
  const [placeConditions, setPlaceConditions] = useState<Record<string, "must" | "never">>({});
  /** 单站卡片一键「跳过这站」累积的排除列表（复用 /api/resolve 的 neverAccept，0 新增高德调用） */
  const [skippedStops, setSkippedStops] = useState<{ id: string; name: string }[]>([]);
  const [skippingStopId, setSkippingStopId] = useState<string | null>(null);
  const [skipNotice, setSkipNotice] = useState<string | null>(null);
  /** 「一口气能走」的单段上限；默认启用适老红线 1500 米，用户在调整页显式点「不限」后才变为 null。 */
  const [segmentLimitMeters, setSegmentLimitMeters] = useState<number | null>(DEFAULT_MAX_SEGMENT_METERS);
  const preflightFactsId = verifiedRoute.report?.ok ? verifiedRoute.report.facts?.factsId ?? null : null;
  const previousFactsIdRef = useRef<string | null>(null);
  // 只有「已经有一份事实集，又换了一份新的」才作废旧重解与地点条件；首次核验成功不能误清空
  useEffect(() => {
    if (previousFactsIdRef.current !== null && previousFactsIdRef.current !== preflightFactsId) {
      setSoloOverride(null);
      setSoloRestSpots(null);
      setPlaceConditions({});
      setSkippedStops([]);
      setSkipNotice(null);
      setSegmentLimitMeters(DEFAULT_MAX_SEGMENT_METERS);
    }
    previousFactsIdRef.current = preflightFactsId;
  }, [preflightFactsId]);
  const [preflightNote, setPreflightNote] = useState<string | null>(null);
  // 已经按「这份事实集 + 这个分钟数」重解成功过的记号：「调整」页的面板刚解完会回写 preflightMinutes，
  // 没有这个记号这里会再发一次一模一样的请求。
  const resolvedKeyRef = useRef<string | null>(null);
  const togglePlaceCondition = (text: string, kind: "must" | "never") => {
    setPlaceConditions((previous) => {
      const next = { ...previous };
      if (next[text] === kind) delete next[text];
      else next[text] = kind;
      return next;
    });
  };
  /** 把地点文本落到已核验候选池的 id；对不上就不当条件，并如实告诉用户 */
  const placeResolution = useMemo(() => {
    const matches = verifiedRoute.report?.ok ? verifiedRoute.report.matches : [];
    const mustVisit: string[] = [];
    const neverAccept: string[] = [];
    const unmatched: string[] = [];
    for (const [text, kind] of Object.entries(placeConditions)) {
      const hit = matches.find((match) => match.routable && (match.name.includes(text) || text.includes(match.name)));
      if (hit) (kind === "must" ? mustVisit : neverAccept).push(hit.flyaiId);
      else unmatched.push(`「${text}」`);
    }
    return { mustVisit, neverAccept, unmatched };
  }, [verifiedRoute.report, placeConditions]);
  const skippedIds = useMemo(() => skippedStops.map((item) => item.id), [skippedStops]);
  const effectiveMustVisit = useMemo(
    () => placeResolution.mustVisit.filter((id) => !skippedIds.includes(id)),
    [placeResolution.mustVisit, skippedIds],
  );
  const effectiveNeverAccept = useMemo(
    () => Array.from(new Set([...placeResolution.neverAccept, ...skippedIds])),
    [placeResolution.neverAccept, skippedIds],
  );
  const conditionKey = `${effectiveMustVisit.join(",")}|${effectiveNeverAccept.join(",")}`;
  const hasPlaceConditions = effectiveMustVisit.length + effectiveNeverAccept.length > 0;
  const placeNote = placeResolution.unmatched.length
    ? `你提到的${placeResolution.unmatched.join("、")}在这座城没找到或没通过核验，没有当成条件。`
    : null;
  useEffect(() => {
    // 没回答、或答了「不确定」且未调步速时不重解：核验给出的就是标准步速且已满足适老红线的最优路线
    if (!preflightFactsId) return;
    if (
      typeof preflightMinutes !== "number" &&
      !hasPlaceConditions &&
      paceMultiplier === DEFAULT_PACE_MULTIPLIER &&
      segmentLimitMeters === DEFAULT_MAX_SEGMENT_METERS
    ) {
      return;
    }
    const resolvedKey = `${preflightFactsId}|${preflightMinutes}|${stayMinutes}|${paceMultiplier}|${segmentLimitMeters}|${conditionKey}`;
    if (resolvedKeyRef.current === resolvedKey) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/resolve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            factsId: preflightFactsId,
            maxTotalMinutes: typeof preflightMinutes === "number" ? preflightMinutes : null,
            stayMinutes,
            paceMultiplier,
            maxSegmentMeters: segmentLimitMeters,
            maxWalkMeters: segmentLimitMeters !== null ? DEFAULT_MAX_WALK_METERS : null,
            mustVisit: effectiveMustVisit,
            neverAccept: effectiveNeverAccept,
          }),
        });
        if (!response.ok) return;
        const body = await response.json();
        if (cancelled) return;
        if (body?.ok === true && body.itinerary) {
          resolvedKeyRef.current = resolvedKey;
          setSoloOverride(body.itinerary);
          setSoloRestSpots(body.restSpots ?? null);
          setPreflightNote(null);
        } else {
          // 定得太紧时如实说清楚，不能静默退回一条超限的路线
          setPreflightNote(
            `按「${typeof preflightMinutes === "number" ? minutesLabel(preflightMinutes) : "必去/不去等条件"}」排不出可行路线，下面显示的仍是原核验结果。` +
            (body?.reason ? `原因：${String(body.reason).slice(0, 90)}` : ""),
          );
        }
      } catch {
        // 重解失败不影响已核验的路线；用户仍可在面板里手动改
      }
    })();
    return () => { cancelled = true; };
  }, [
    preflightFactsId,
    preflightMinutes,
    stayMinutes,
    paceMultiplier,
    segmentLimitMeters,
    conditionKey,
    hasPlaceConditions,
    effectiveMustVisit,
    effectiveNeverAccept,
  ]);

  async function applySkippedList(
    nextSkipped: { id: string; name: string }[],
    busyKey: string,
    failurePrefix: string,
  ) {
    if (!preflightFactsId || skippingStopId !== null) return;
    setSkippingStopId(busyKey);
    setSkipNotice(null);
    const nextSkippedIds = nextSkipped.map((item) => item.id);
    const nextMust = placeResolution.mustVisit.filter((id) => !nextSkippedIds.includes(id));
    const nextNever = Array.from(new Set([...placeResolution.neverAccept, ...nextSkippedIds]));
    const nextConditionKey = `${nextMust.join(",")}|${nextNever.join(",")}`;
    try {
      const response = await fetch("/api/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          factsId: preflightFactsId,
          maxTotalMinutes: typeof preflightMinutes === "number" ? preflightMinutes : null,
          stayMinutes,
          paceMultiplier,
          maxSegmentMeters: segmentLimitMeters,
          maxWalkMeters: segmentLimitMeters !== null ? DEFAULT_MAX_WALK_METERS : null,
          mustVisit: nextMust,
          neverAccept: nextNever,
        }),
      });
      const body = await response.json();
      if (response.ok && body?.ok === true && body.itinerary) {
        resolvedKeyRef.current = `${preflightFactsId}|${preflightMinutes}|${stayMinutes}|${paceMultiplier}|${segmentLimitMeters}|${nextConditionKey}`;
        setSkippedStops(nextSkipped);
        setSoloOverride(body.itinerary);
        setSoloRestSpots(body.restSpots ?? null);
        setPreflightNote(null);
        setSkipNotice(null);
      } else {
        const reason = body?.reason || body?.error || "可用站点不足";
        setSkipNotice(`${failurePrefix}（${String(reason).slice(0, 100)}），已保留当前路线。`);
      }
    } catch {
      setSkipNotice(`${failurePrefix}（请求未完成），已保留当前路线。`);
    } finally {
      setSkippingStopId(null);
    }
  }

  function handleSkipStop(stop: { flyaiId: string; name: string }) {
    const nextSkipped = skippedStops.some((item) => item.id === stop.flyaiId)
      ? skippedStops
      : [...skippedStops, { id: stop.flyaiId, name: stop.name }];
    void applySkippedList(nextSkipped, stop.flyaiId, `跳过「${stop.name}」后排不出可行路线`);
  }

  function handleRestoreSkipped(stopId?: string) {
    const nextSkipped = stopId ? skippedStops.filter((item) => item.id !== stopId) : [];
    void applySkippedList(nextSkipped, stopId ?? "__restore_all__", "恢复站点重排失败");
  }

  // 调整过之后，核验面板显示的就是这一份；原始核验结果只在开发调试面板里保留。
  const routeAdjusted = activeItinerary !== null && activeItinerary !== (verifiedRoute.report?.itinerary ?? null);
  const routeProgress = useMemo(
    () => (activeItinerary ? computeRouteProgress(activeItinerary, agent.arrivedStopIds) : null),
    [activeItinerary, agent.arrivedStopIds],
  );
  const scene: "verified" | "demo" = activeItinerary ? "verified" : "demo";
  const geometry = useRouteGeometry(activeItinerary, jointRoute && plan.identity && official
    ? { planId: plan.identity.planId, token: plan.identity.token, officialRevision: official.revision }
    : null, jointMode);
  const verifiedScene = useMemo(
    () =>
      activeItinerary
        ? buildVerifiedScene(
            activeItinerary,
            agent.arrivedStopIds,
            agent.selectedStopId,
            geometry.byLeg,
            activeRestSpots,
          )
        : null,
    [activeItinerary, activeRestSpots, agent.arrivedStopIds, agent.selectedStopId, geometry.byLeg],
  );

  const mapFeatures: MapFeature[] = verifiedScene?.features ?? journey.mapFeatures;
  const mapRouteLines: MapRouteLine[] = verifiedScene?.routeLines ?? journey.mapRouteLines;
  const activeFeatureId =
    scene === "verified" ? agent.selectedStopId : journey.activePoi.id;

  const { selectPoi } = journey;
  const { selectStop } = agent;
  const selectFeature = useCallback(
    (id: string) => {
      // 两条链路都只是改前端选中状态：不会、也不允许触发百炼或高德调用
      if (scene === "verified") selectStop(id);
      else selectPoi(id);
    },
    [scene, selectPoi, selectStop],
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader
        context={{
          ...journey.context,
          district: verifiedRoute.report?.districtName || journey.context.district,
        }}
        plan={
          activeItinerary
            ? {
                stops: activeItinerary.stops.length,
                totalMinutes: activeItinerary.totalMinutes,
                budgetMinutes: activeItinerary.budgetMinutes,
                progress: routeProgress,
              }
            : null
        }
      />

      {/* 没有真实路线时右栏居中、地图整块不出现：首页只回答一个问题 */}
      <main className={`mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 px-4 pt-4 pb-40 sm:px-6 lg:items-start lg:pb-4 ${
        showLeftPane ? "lg:grid lg:grid-cols-[minmax(0,1fr)_25rem]" : "lg:grid lg:grid-cols-[minmax(0,44rem)] lg:justify-center"
      }`}>
        {showLeftPane && (
          <div
            // min-w-0 + overflow-hidden：grid 子项默认 min-width:auto，
            // 地图里的 SVG 是 replaced 元素，会把整列撑宽并压到右栏上。
            className={`min-w-0 overflow-hidden ${!jointBlocked && tab === "map" ? "block" : "hidden"} lg:sticky lg:top-4 lg:block lg:h-[calc(100dvh-7.5rem)]`}
          >
            {jointBlocked ? (
              <div className="flex min-h-[24rem] h-full items-center justify-center rounded-2xl border border-line bg-card p-6">
                <div className="max-w-md text-sm leading-6">
                  <h2 className="font-semibold">路线暂停执行，等待双方确认</h2>
                  <p className="mt-2 text-ink-500">{jointBlockReason}</p>
                  <p className="mt-2 text-ink-500">确认前不显示旧路线，也不会切回单人行程。</p>
                  <a href="#joint-negotiation" onClick={() => { setTab("plan"); setPlanPage("advanced"); }} className="mt-3 inline-block text-brand-700 underline">查看协商与确认</a>
                </div>
              </div>
            ) : <MapPanel
              features={mapFeatures}
              routeLines={mapRouteLines}
              lakeOutline={journey.geography.lakeOutline}
              streets={journey.geography.streets}
              activeFeatureId={activeFeatureId}
              onSelectFeature={selectFeature}
              scene={scene}
              mapConfig={mapConfig}
              undrawnLegs={verifiedScene?.undrawnLegs ?? []}
            />}
          </div>
        )}

        <div className="flex min-h-0 flex-col gap-4">
          {/* 手机端分页：没有路线时不显示「地图」，先把注意力留在生成上 */}
          {hasRoute && (
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-card p-1 lg:hidden">
              <TabButton active={tab === "map"} onClick={() => setTab("map")}>
                地图
              </TabButton>
              <TabButton active={tab === "plan"} onClick={() => setTab("plan")}>
                行程与探索
              </TabButton>
            </div>
          )}

          {/* 还没有路线时，先给一句「这是干什么的」，再给唯一的那一问 */}
          {!hasRoute && !jointBlocked && (
            <div className="rounded-3xl border border-line bg-card px-5 py-6 text-center shadow-card">
              <span className="inline-flex items-center gap-2 rounded-full border border-line bg-paper px-3.5 py-1 text-[11px] text-ink-500">
                <span className="size-1.5 rounded-full bg-zero-600" aria-hidden />
                {journey.context.city}半日慢游
              </span>
              <h2 className="mt-3 font-display text-2xl leading-snug font-bold text-brand-700 sm:text-3xl">
                陪爸妈慢逛{journey.context.district}，
                <br className="sm:hidden" />
                每段走得动
              </h2>
              <div
                className="mx-auto mt-4 flex max-w-xs items-center gap-1 rounded-xl border border-line bg-paper p-1"
                role="group"
                aria-label="选择城市"
              >
                {HOME_CITIES.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={city === name}
                    onClick={() => onCityChange(name)}
                    className={`flex-1 rounded-lg px-3 py-2 text-xs font-medium transition ${
                      city === name ? "bg-brand-700 text-white" : "text-ink-500 hover:bg-card"
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <CityPicker city={city} onSelectCity={onCityChange} />
              {isPresetCity(city) ? (
                <p className="mt-2.5 text-[11px] text-ink-500">
                  默认从「{cityConfigOf(city).start?.name ?? cityConfigOf(city).startKeyword}」出发（老城中心，景点都在旁边）。
                  <button
                    type="button"
                    onClick={() => setShowStartEditor((value) => !value)}
                    className="ml-1 text-brand-700 underline underline-offset-2"
                  >
                    换起点
                  </button>
                </p>
              ) : (
                <p className="mx-auto mt-2.5 max-w-md text-[11px] leading-relaxed text-ink-500">
                  实时探索「{city}」：留空起点时将自动定位景点最密集片区作为集合点，也可直接填您住的酒店或地铁站。
                  <button
                    type="button"
                    onClick={() => setShowStartEditor((value) => !value)}
                    className="ml-1 text-brand-700 underline underline-offset-2"
                  >
                    {showStartEditor ? "收起起点" : "自定义起点"}
                  </button>
                </p>
              )}
              {showStartEditor && (
                <div className="mx-auto mt-2 flex max-w-xs items-center gap-2">
                  <input
                    value={customStartKeyword}
                    maxLength={20}
                    onChange={(event) => setCustomStartKeyword(event.target.value)}
                    placeholder={
                      isPresetCity(city)
                        ? "输入新的起点（酒店 / 地铁站，最多 20 字）"
                        : "可选：输入酒店 / 地铁站（留空自动选最密片区）"
                    }
                    aria-label="新的起点关键词"
                    className="w-full rounded-lg border border-line bg-paper px-2.5 py-1.5 text-xs text-ink-700 outline-none focus:border-brand-700"
                  />
                </div>
              )}
              <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-ink-500">
                回答一个问题，就生成路线。
              </p>
            </div>
          )}

          {/* 主流程按钮：窄屏钉在屏幕下沿（滚到哪一步都能点，首屏就一定看得见），
              桌面端回到右栏顶部跟随滚动。同一份组件、同一批按钮，不会出现两个入口。 */}
          <div className="fixed inset-x-0 bottom-0 z-30 p-3 lg:sticky lg:inset-x-auto lg:bottom-auto lg:top-4 lg:z-20 lg:p-0">
            {jointBlocked ? (
              <div className="rounded-2xl border border-line bg-card/95 p-3 text-xs shadow-sm">
                <p className="font-medium">双人方案尚未生效</p>
                <p className="mt-1 text-ink-500">{jointBlockReason}</p>
                <a href="#joint-negotiation" onClick={() => { setTab("plan"); setPlanPage("advanced"); }} className="mt-2 inline-block text-brand-700 underline">查看双方条件并确认</a>
              </div>
            ) : <PlanActionBar route={verifiedRoute} agent={agent} activeItinerary={activeItinerary} categories={discover.selected} itineraryCategories={itineraryCategories} jointLocked={jointRoute !== null} preflightMinutes={preflightMinutes} onPreflightChange={setPreflightMinutes} placeConditions={placeConditions} onTogglePlaceCondition={togglePlaceCondition} startKeyword={customStartKeyword.trim() || undefined} cityName={journey.context.city} stayMinutes={stayMinutes} />}
          </div>

          {/* 右栏最顶部：分页 + 大字版入口。右栏只有 25rem，横排放不下，改成两行。 */}
          {!jointBlocked && (
            <div className="flex flex-col gap-2">
              <div
                className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-card p-1"
                role="tablist"
                aria-label="行程分页"
              >
                {([
                  ["route", "行程"],
                  ["adjust", "调整"],
                  ["advanced", "核验明细"],
                ] as [PlanPage, string][])
                  .filter(([key]) => hasRoute || key !== "adjust")
                  .map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={planPage === key}
                      onClick={() => setPlanPage(key)}
                      className={`rounded-lg px-2 py-2 text-xs font-medium transition ${
                        planPage === key ? "bg-brand-700 text-white" : "text-ink-500 hover:bg-paper"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
              </div>
              {hasRoute && (
                <button
                  type="button"
                  onClick={() => setElderOpen(true)}
                  className="flex w-full items-center justify-between rounded-xl border-2 border-brand-600/40 bg-brand-50/60 px-3 py-2 text-xs font-semibold text-brand-700 transition hover:border-brand-600"
                >
                  <span>给爸妈看 · 大字版</span>
                  <span aria-hidden>›</span>
                </button>
              )}
            </div>
          )}

          <div
            className={`${!hasRoute || jointBlocked || tab === "plan" ? "flex" : "hidden"} flex-col gap-4 lg:flex lg:overflow-y-auto lg:pr-1`}
          >
            {/* ── 还没有路线：行程页只留一句下一步，提问与生成都在上面的主流程条里 ── */}
            {showPreflightHint ? (
              <p className="rounded-2xl border border-line bg-card px-4 py-3 text-[11px] leading-relaxed text-ink-500">
                回答上面那一句、点「生成我的路线」即可。要换「文创街区」以外的类别，生成后到「核验明细」里换。
              </p>
            ) : null}

            {/* ── 行程页：看路线 ───────────────────────────────── */}
            {showVerifiedFeedback && planPage === "route" && !jointBlocked && (
              <>
                {placeNote && (
                  <p className="rounded-xl bg-amber-500/5 px-3 py-2 text-[11px] leading-relaxed text-ink-700 ring-1 ring-amber-500/25">
                    {placeNote}
                  </p>
                )}
                <VerifiedRoutePanel
                  route={verifiedRoute}
                  categories={discover.selected}
                  activeItinerary={activeItinerary}
                  restSpots={activeRestSpots}
                  paceMultiplier={jointRoute ? DEFAULT_PACE_MULTIPLIER : paceMultiplier}
                  routeAdjusted={jointRoute ? false : routeAdjusted}
                  jointRevision={jointRoute ? (plan.snapshot?.officialRevision ?? null) : null}
                  onSelectCategories={discover.selectCategories}
                  selectedStopId={agent.selectedStopId}
                  arrivedStopIds={agent.arrivedStopIds}
                  onSelectStop={agent.selectStop}
                  agent={agent}
                  skippedStops={skippedStops}
                  skippingStopId={skippingStopId}
                  skipNotice={skipNotice}
                  onSkipStop={preflightFactsId && !jointRoute ? handleSkipStop : undefined}
                  onRestoreSkipped={preflightFactsId && !jointRoute ? handleRestoreSkipped : undefined}
                  onDismissSkipNotice={() => setSkipNotice(null)}
                />
                {activeItinerary?.stops?.[0] && (
                  <HotelCard
                    key={`${journey.context.city}|${activeItinerary.stops[0].name}`}
                    cityName={journey.context.city}
                    firstStop={activeItinerary.stops[0]}
                  />
                )}
              </>
            )}

            {/* ── 调整页：改走多久 ─────────────────────────────── */}
            {hasRoute && planPage === "adjust" && !jointBlocked && (
              <>
                {preflightNote && (
                  <p className="rounded-xl bg-amber-500/5 px-3 py-2 text-[11px] leading-relaxed text-ink-700 ring-1 ring-amber-500/25">
                    {preflightNote}
                  </p>
                )}
                {/* 体力评估器：两条约束的「预算 vs 已用」进度条，先给结论再给调节项 */}
                <StaminaMeter
                  usedMinutes={activeItinerary?.totalMinutes ?? null}
                  usedWalkMinutes={activeItinerary?.totalWalkMinutes ?? null}
                  minuteLimit={preflightMinutes ?? null}
                  usedSegmentMeters={
                    activeItinerary?.legs?.length
                      ? Math.max(...activeItinerary.legs.map((leg) => leg.distanceMeters))
                      : null
                  }
                  segmentLimitMeters={segmentLimitMeters}
                />
                {verifiedRoute.report?.ok && verifiedRoute.report.facts?.factsId ? (
                  <WalkLimitPanel
                    factsId={verifiedRoute.report.facts.factsId}
                    showSegmentLimit
                    currentLongestSegmentMeters={
                      activeItinerary?.legs?.length
                        ? Math.max(...activeItinerary.legs.map((leg) => leg.distanceMeters))
                        : null
                    }
                    currentWalkMeters={activeItinerary?.totalWalkMeters ?? null}
                    currentWalkMinutes={activeItinerary?.totalWalkMinutes ?? null}
                    selectedMinutes={preflightMinutes}
                    selectedStay={stayMinutes}
                    selectedPace={paceMultiplier}
                    selectedSegment={segmentLimitMeters}
                    mustVisit={effectiveMustVisit}
                    neverAccept={effectiveNeverAccept}
                    onResolved={(itinerary, applied, resolvedRestSpots) => {
                      setSoloOverride(itinerary);
                      if (resolvedRestSpots !== undefined) setSoloRestSpots(resolvedRestSpots);
                      setPreflightNote(null);
                      resolvedKeyRef.current = `${preflightFactsId}|${applied.maxWalkMinutes}|${applied.stayMinutes}|${applied.paceMultiplier}|${applied.maxSegmentMeters}|${conditionKey}`;
                      setPreflightMinutes(applied.maxWalkMinutes);
                      setStayMinutes(applied.stayMinutes);
                      setPaceMultiplier(applied.paceMultiplier);
                      // 评估器的第二条进度条要靠这个上限；null 会显示成「未设上限」
                      setSegmentLimitMeters(applied.maxSegmentMeters);
                    }}
                  />
                ) : (
                  <p className="rounded-xl bg-paper px-3 py-2 text-[11px] text-ink-500">这份报告没有可复用的事实集，需要重新生成一次才能调整。</p>
                )}
              </>
            )}

            {/* ── 核验明细页：原始记录、候选统计、坐标系、排除原因、口径 ── */}
            {hasRoute && planPage === "advanced" && !jointBlocked && (
              <>
                <AuditDetails report={verifiedRoute.report} />
                <div className="rounded-2xl border border-line bg-card p-3">
                  <p className="text-xs font-semibold text-ink-700">换个类别重跑</p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-ink-500">
                    重新核验会真实消耗高德调用（约 36 次）。当前类别：{itineraryCategories.join(" + ")}。
                  </p>
                  <button
                    type="button"
                    onClick={() => void verifiedRoute.verify(discover.selected, customStartKeyword.trim() || undefined)}
                    disabled={verifiedRoute.phase === "loading"}
                    className="mt-2 rounded-lg border border-line bg-paper px-2.5 py-1.5 text-[11px] font-medium text-brand-700 disabled:opacity-50"
                  >
                    {verifiedRoute.phase === "loading" ? "核验中…" : "按当前类别重新核验"}
                  </button>
                </div>
                <DiscoverPanel cityName={journey.context.city} discover={discover} />
              </>
            )}

            {/* 双人协商面板放在独立稳定槽位：进入协商（jointBlocked 变 true）或提交条件（busy 切换）时不会卸载，
                避免点「发起双人协商」后页面失去面板与退出入口，或提交条件时丢失补测报价与草稿。 */}
            {showNegotiation && (
              <div id="joint-negotiation">
                <NegotiationPanel plan={plan} factsId={verifiedRoute.report?.facts?.factsId ?? null} />
              </div>
            )}

            {/* 还没有生成路线时点开「核验明细」，不展示旧版西湖 Mock，直接说明生成后可看的内容。 */}
            {!hasRoute && !jointBlocked && planPage === "advanced" && (
              <div className="rounded-2xl border border-line bg-card p-4 text-[11px] leading-relaxed text-ink-500">
                <p className="font-semibold text-ink-700">生成路线后即可查看核验明细</p>
                <p className="mt-1">
                  回到「行程」选好城市并点「按这个条件生成路线」，这里会展示飞猪候选地点、高德逐段实测记录、坐标系判定以及本次接口调用计数。
                </p>
              </div>
            )}
          </div>

        </div>
      </main>

      {/* 大字版：全屏覆盖，只讲去哪、走多久、厕所在哪、哪能歇 */}
      <ElderView
        open={elderOpen}
        onClose={() => setElderOpen(false)}
        itinerary={activeItinerary}
        toilets={verifiedRoute.report?.toilets}
        restSpots={activeRestSpots}
        paceMultiplier={jointRoute ? DEFAULT_PACE_MULTIPLIER : paceMultiplier}
        limitMinutes={preflightMinutes ?? null}
      />
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-lg px-3 py-2 text-xs font-medium transition ${
        active ? "bg-brand-700 text-white" : "text-ink-500 hover:bg-paper"
      }`}
    >
      {children}
    </button>
  );
}
