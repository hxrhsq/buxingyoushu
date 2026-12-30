export interface RequestScope {
  cityName: string;
  sequence: number;
  closed: boolean;
}

export interface ScopedRequest {
  scope: RequestScope;
  sequence: number;
}

export function createRequestScope(cityName: string): RequestScope {
  return { cityName, sequence: 0, closed: false };
}

export function beginScopedRequest(scope: RequestScope | null): ScopedRequest | null {
  if (!scope || scope.closed) return null;
  return { scope, sequence: ++scope.sequence };
}

export function canApplyScopedRequest(active: RequestScope | null, request: ScopedRequest): boolean {
  return active === request.scope && !request.scope.closed && request.sequence === request.scope.sequence;
}
