import type { PlanSnapshot, RevisionView } from "../plan-api";

/** 角色页只显示服务端已放行的正式版本；待确认提案不能替代它。 */
export function executableOfficial(
  snapshot: Pick<PlanSnapshot, "canExecute" | "official" | "officialRevision"> | null,
  busy: boolean,
  syncError: string | null,
): RevisionView | null {
  if (busy || syncError || !snapshot?.canExecute.allowed || !snapshot.official) return null;
  const official = snapshot.official;
  if (official.status !== "jointly-confirmed" || official.suspended || snapshot.officialRevision !== official.revision) return null;
  return official;
}

export interface NegotiationLayoutInput<T> {
  jointBlocked: boolean;
  jointRoute: T | null;
  soloOverride: T | null;
  agentItinerary: T | null;
  planPage: "route" | "adjust" | "advanced";
}

export interface NegotiationLayoutState<T> {
  activeItinerary: T | null;
  hasRoute: boolean;
  showLeftPane: boolean;
  showNegotiation: boolean;
  showPreflightHint: boolean;
}

/**
 * 统一判定主界面在单人/双人态下的当前生效行程与面板可见性：
 * 1. jointBlocked（待双方确认／保存中／失效阻断）时绝不把单人 soloOverride 漏出来；
 * 2. jointBlocked 时必须保持双人协商面板可见，避免点击「发起双人协商」后页面失去面板与退出入口。
 */
export function resolveNegotiationLayout<T extends { stops?: unknown[] }>(
  input: NegotiationLayoutInput<T>,
): NegotiationLayoutState<T> {
  const activeItinerary = input.jointBlocked
    ? null
    : (input.jointRoute ?? input.soloOverride ?? input.agentItinerary);
  const hasRoute = (activeItinerary?.stops?.length ?? 0) > 0;
  return {
    activeItinerary,
    hasRoute,
    showLeftPane: hasRoute || input.jointBlocked,
    showNegotiation: input.jointBlocked || (hasRoute && input.planPage === "advanced"),
    showPreflightHint: !hasRoute && !input.jointBlocked,
  };
}

