import { amapWalkNavUrl } from "@/lib/geo";
import type { RestSpotCandidate, RestSpotLookup } from "@/lib/types";

function tagSummary(item: RestSpotCandidate): string {
  const parts = [item.categoryLabel, ...item.tags.filter((tag) => tag !== item.categoryLabel)];
  return parts.join("·");
}

function CandidateRow({
  item,
  distancePrefix,
}: {
  item: RestSpotCandidate;
  distancePrefix: string;
}) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 leading-relaxed">
      <span className={item.openingConflict ? "text-ink-400 line-through" : "text-ink-700"}>
        {item.name}
        <span className="ml-1 text-ink-400">（{tagSummary(item)}）</span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1.5 text-ink-400 tabular-nums">
        <span>
          {distancePrefix} {item.straightLineMeters} 米
          {item.openingConflict ? " · 可能未营业" : ""}
        </span>
        <a
          href={amapWalkNavUrl({ name: item.name, position: item.position })}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-emerald-700 underline underline-offset-2 hover:text-emerald-900"
        >
          导航 ↗
        </a>
      </span>
      {item.opentime ? (
        <span className="w-full text-[9px] text-ink-400">参考营业：{item.opentime}</span>
      ) : null}
    </li>
  );
}

/**
 * 站点卡片下方的「附近可歇」一行（MVP）。
 *
 * 诚实口径：
 * - 只写「附近有」与直线距离，不承诺现场一定开放，不把直线距离说成步行实测；
 * - 最高分 1 个直接外露，其余 2 个收进折叠区，避免卡片信息爆炸。
 */
export function StopRestSpotLine({
  lookup,
  stopId,
  stopName,
}: {
  lookup: RestSpotLookup | null | undefined;
  stopId: string;
  stopName: string;
}) {
  if (!lookup) return null;
  const hit = lookup.byStop.find((item) => item.stopId === stopId || item.stopName === stopName);
  if (!hit) return null;
  const { primary, alternatives } = hit;

  return (
    <div className="mt-1 text-[10px] leading-relaxed text-ink-500" data-testid="stop-rest-spot">
      <div className="flex flex-wrap items-center gap-1">
        <span className="rounded bg-emerald-600/10 px-1 py-px text-[9px] font-medium text-emerald-700">
          附近可歇
        </span>
        <span className="text-ink-700">
          附近有 <strong className="font-medium">{primary.name}</strong>
          <span className="text-ink-400">（{tagSummary(primary)}）</span>
          {" · "}直线约 {primary.straightLineMeters} 米
          {primary.openingConflict ? <span className="ml-1 text-amber-700">· 可能未营业</span> : null}
        </span>
        <a
          href={amapWalkNavUrl({ name: primary.name, position: primary.position })}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="amap-nav-rest"
          className="ml-0.5 inline-flex shrink-0 items-center font-medium text-emerald-700 underline underline-offset-2 hover:text-emerald-900"
        >
          导航 ↗
        </a>
      </div>
      {alternatives.length > 0 ? (
        <details className="mt-0.5 pl-1 text-[9.5px] text-ink-400">
          <summary className="cursor-pointer select-none text-emerald-700">
            另有 {alternatives.length} 个备选（营业以现场为准）
          </summary>
          <ul className="mt-1 space-y-1 rounded-lg border border-line bg-paper px-2 py-1.5">
            {alternatives.map((alt) => (
              <CandidateRow key={alt.amapId} item={alt} distancePrefix="直线约" />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/**
 * 长路段（>= 800 米或 >= 15 分钟）中途插入的休息节点（进阶版）。
 *
 * 挂在两站之间的虚线时间轴上，帮爸妈看清「走到一半附近能坐下歇脚的地方」。
 */
export function MidLegRestNode({
  lookup,
  legIndex,
}: {
  lookup: RestSpotLookup | null | undefined;
  legIndex: number;
}) {
  if (!lookup) return null;
  const hit = lookup.byLeg.find((item) => item.legIndex === legIndex);
  if (!hit) return null;
  const { primary, alternatives } = hit;

  return (
    <div
      className="mt-2 rounded-xl border border-emerald-600/25 bg-emerald-50/70 px-3 py-2 text-[11px] leading-relaxed text-ink-700"
      data-testid="mid-leg-rest-spot"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-emerald-600 px-1.5 py-px text-[9.5px] font-semibold text-white">
            中途可歇
          </span>
          <span>
            走到一半附近有 <strong className="font-semibold text-emerald-900">{primary.name}</strong>
            <span className="text-ink-500">（{tagSummary(primary)}）</span>
          </span>
        </div>
        <a
          href={amapWalkNavUrl({ name: primary.name, position: primary.position })}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="amap-nav-mid-rest"
          className="inline-flex shrink-0 items-center rounded-full border border-emerald-600/30 bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-700 transition hover:bg-emerald-100/60"
        >
          导航去歇脚 ↗
        </a>
      </div>
      <p className="mt-0.5 text-[10px] text-ink-500">
        离步行路线直线约 {primary.straightLineMeters} 米 · 营业以现场为准
        {primary.opentime ? `（参考营业：${primary.opentime}）` : ""}
        {primary.openingConflict ? " · 可能未营业" : ""}
      </p>
      {alternatives.length > 0 ? (
        <details className="mt-1 text-[10px] text-ink-500">
          <summary className="cursor-pointer select-none text-emerald-700">
            查看沿途另外 {alternatives.length} 个备选
          </summary>
          <ul className="mt-1 space-y-1 rounded-lg border border-emerald-600/15 bg-white/80 px-2 py-1.5">
            {alternatives.map((alt) => (
              <CandidateRow key={alt.amapId} item={alt} distancePrefix="离路线直线约" />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
