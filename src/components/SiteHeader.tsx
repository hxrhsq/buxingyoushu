import type { JourneyContext } from "@/lib/types";
import { formatDistance, formatMinutes } from "@/lib/format";
import type { RouteProgress } from "@/lib/route-progress";
import { TrustBadge } from "@/components/TrustBadge";
import { HomeLink } from "@/components/HomeLink";

export function SiteHeader({
  context,
  plan,
}: {
  context: JourneyContext;

  /** 有它就说「当前生效路线」是真实核验出来的，顶部数字全部换成这一份的口径。没有真实路线时右侧什么都不显示。 */
  plan: {
    stops: number;
    totalMinutes: number;
    budgetMinutes: number;
    progress?: RouteProgress | null;
  } | null;
}) {
  const progress = plan?.progress ?? null;
  const showProgress = progress !== null && progress.furthestArrivedIndex >= 0;
  return (
    <header className="border-b border-line bg-card/90 backdrop-blur">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-brand-700 font-display text-lg font-bold text-white">
            步
          </span>
          <div>
            <h1 className="font-display text-base leading-tight font-bold tracking-tight text-brand-700">
              步行有数
            </h1>
            <p className="text-xs text-ink-500">每段走得动</p>
          </div>
        </div>

        <div className="hidden h-8 w-px bg-line sm:block" />

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-700">
          <span className="font-medium">{context.city}</span>
          <span className="text-ink-300">·</span>
          <span>{context.district}</span>
          <span className="text-ink-300">·</span>
          <span>4 小时漫游</span>
        </div>

        {/* 右侧：有真实路线时给核验标识；沿途点「我到了」后动态显示剩余体力消耗 */}
        <div className="ml-auto flex flex-wrap items-center gap-2 sm:gap-3">
          {showProgress && (
            <span
              data-testid="remaining-stamina-pill"
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                progress.allArrived
                  ? "border-zero-600/30 bg-zero-50 text-zero-600"
                  : "border-brand-600/30 bg-brand-50/80 text-brand-700"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${progress.allArrived ? "bg-zero-600" : "bg-brand-600"}`}
                aria-hidden
              />
              {progress.allArrived ? (
                <span>全部 {progress.totalStops} 站已到达 · 剩余 0 米</span>
              ) : (
                <span>
                  剩余还需走 {formatDistance(progress.remainingWalkMeters)} · 约{" "}
                  {progress.remainingWalkMinutes} 分钟
                </span>
              )}
            </span>
          )}
          {plan && <TrustBadge summary={`${plan.stops} 站 · ${formatMinutes(plan.totalMinutes)}`} />}
          <HomeLink />
        </div>
      </div>
    </header>
  );
}

