import { parseCategories, type FlyAiPoiCategory } from "./discovery.ts";
import type { AuxiliaryLookupStatus, VerifyReport } from "./types.ts";

/** 保留已有 sessionStorage 格式；旧 usedCategories 只供兼容，不作为报告来源。 */
export interface RouteSnapshot {
  cityName: string;
  report: VerifyReport;
  usedCategories: FlyAiPoiCategory[];
  usedStartKeyword?: string | null;
}

export function reportForCity(cityName: string, override: VerifyReport | null, snapshot: RouteSnapshot | null): VerifyReport | null {
  if (override?.cityName === cityName) return override;
  return snapshot?.cityName === cityName && snapshot.report.cityName === cityName && snapshot.report.itinerary
    ? snapshot.report : null;
}

export function categoriesForReport(report: VerifyReport | null, requestedCategories: FlyAiPoiCategory[]): FlyAiPoiCategory[] {
  // 新请求尚未返回或失败时，也不能给已有报告贴上新类别。
  return report ? parseCategories(report.categories) : requestedCategories;
}

/** 没有可行路线时，失败报告和请求异常仍然必须进入可见面板。 */
export function shouldRenderVerifiedRoutePanel(
  hasRoute: boolean,
  feedback: { report: VerifyReport | null; error: string | null },
): boolean {
  return hasRoute || feedback.report !== null || feedback.error !== null;
}

export function auxiliaryLookupStatusLabel(status: AuxiliaryLookupStatus | undefined): string {
  if (!status) return "旧记录未标注";
  return { ok: "查询成功", empty: "确认无候选", partial: "部分查询失败", failed: "查询失败" }[status];
}

export function auxiliaryLookupNotice(
  label: string,
  lookup: { status?: AuxiliaryLookupStatus } | null | undefined,
): string | null {
  if (lookup?.status === "failed") return `${label}查询失败，不能据此判断沿途是否有相关设施。`;
  if (lookup?.status === "partial") return `${label}部分区域查询失败；已展示成功结果，未覆盖区域不能视为没有相关设施。`;
  return null;
}

export {
  beginScopedRequest as beginVerification,
  canApplyScopedRequest as canApplyVerification,
  createRequestScope as createVerificationScope,
} from "./request-scope.ts";
export type { RequestScope as VerificationScope, ScopedRequest as VerificationRequest } from "./request-scope.ts";
