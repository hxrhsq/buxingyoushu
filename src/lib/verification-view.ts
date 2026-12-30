import { parseCategories, type FlyAiPoiCategory } from "./discovery.ts";
import type { VerifyReport } from "./types.ts";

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

export {
  beginScopedRequest as beginVerification,
  canApplyScopedRequest as canApplyVerification,
  createRequestScope as createVerificationScope,
} from "./request-scope.ts";
export type { RequestScope as VerificationScope, ScopedRequest as VerificationRequest } from "./request-scope.ts";
