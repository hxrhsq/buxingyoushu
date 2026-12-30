"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createFlyAiClient } from "@/lib/adapters";
import {
  DEFAULT_DISCOVER_CATEGORIES,
  DISCOVER_CHOICE_CATEGORIES,
  DISCOVER_ENDPOINT,
  discoverBatchForCity,
  MAX_CATEGORIES_PER_CALL,
  parseCategories,
  type FlyAiPoiCategory,
  type FlyAiServerStatus,
} from "@/lib/discovery";
import { createMockDiscoverBatch } from "@/data/mock";
import {
  beginScopedRequest,
  canApplyScopedRequest,
  createRequestScope,
  type RequestScope,
} from "@/lib/request-scope";
import type { DiscoverBatch } from "@/lib/types";

export type DiscoverPhase = "idle" | "loading" | "live" | "failed" | "mock";

const flyai = createFlyAiClient();

interface DiscoverView {
  owner: object;
  phase: DiscoverPhase;
  batch: DiscoverBatch | null;
  error: string | null;
}

function emptyView(owner: object): DiscoverView {
  return { owner, phase: "idle", batch: null, error: null };
}

/**
 * 只负责「手动触发 → 展示真实 POI 候选」。
 * 这里的数据不进地图、不改动行程：坐标未经高德核实前不参与任何路线计算。
 */
export function useDiscover(cityName: string) {
  const [selected, setSelected] = useState<FlyAiPoiCategory[]>([
    ...DEFAULT_DISCOVER_CATEGORIES,
  ]);
  // 同一城市离开后再回来也是新作用域；旧 loading/error/batch 在渲染期就不可读。
  const owner = useMemo(() => ({ cityName }), [cityName]);
  const [view, setView] = useState<DiscoverView>(() => emptyView(owner));
  const blank = useMemo(() => emptyView(owner), [owner]);
  const current = view.owner === owner ? view : blank;
  const { phase, batch, error } = current;
  const [status, setStatus] = useState<FlyAiServerStatus | null>(null);
  const scopeRef = useRef<RequestScope | null>(null);
  const statusSequence = useRef(0);

  useLayoutEffect(() => {
    const scope = createRequestScope(cityName);
    scopeRef.current = scope;
    return () => {
      scope.closed = true;
    };
  }, [cityName]);

  const fetchStatus = useCallback(async (): Promise<FlyAiServerStatus | null> => {
    try {
      const response = await fetch(DISCOVER_ENDPOINT);
      return response.ok ? ((await response.json()) as FlyAiServerStatus) : null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const sequence = ++statusSequence.current;
    void fetchStatus().then((next) => {
      if (!cancelled && sequence === statusSequence.current) setStatus(next);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchStatus]);

  const toggleCategory = useCallback((category: FlyAiPoiCategory) => {
    setSelected((prev) => {
      if (prev.includes(category)) {
        // 至少留一个类别，否则「重新发现」没有查询目标
        return prev.length === 1 ? prev : prev.filter((item) => item !== category);
      }
      if (prev.length >= MAX_CATEGORIES_PER_CALL) return prev;
      return [...prev, category];
    });
  }, []);

  /** 只改选择，不自动触发飞猪或高德请求。 */
  const selectCategories = useCallback((next: FlyAiPoiCategory[]) => {
    const picked = parseCategories(next);
    if (picked.length) setSelected(picked);
  }, []);

  const rediscover = useCallback(async () => {
    const scope = scopeRef.current;
    if (!scope || scope.cityName !== cityName) return;
    const request = beginScopedRequest(scope);
    if (!request) return;
    setView((previous) => canApplyScopedRequest(scopeRef.current, request)
      ? { ...(previous.owner === owner ? previous : emptyView(owner)), phase: "loading", error: null }
      : previous);
    try {
      const result = await flyai.searchPoi({ cityName, categories: selected });
      if (result.cityName !== cityName) throw new Error("发现结果的城市与本次请求不一致，已丢弃。");
      setView((previous) => canApplyScopedRequest(scopeRef.current, request)
        ? {
            ...previous,
            batch: result,
            phase: result.ok ? (result.origin === "mock-fallback" ? "mock" : "live") : "failed",
            error: result.ok ? null : (result.error ?? "飞猪没有返回可用数据。"),
          }
        : previous);
    } catch (caught) {
      setView((previous) => canApplyScopedRequest(scopeRef.current, request)
        ? {
            ...previous,
            batch: null,
            phase: "failed",
            error: caught instanceof Error ? caught.message : String(caught),
          }
        : previous);
    } finally {
      // 调用结束后刷新服务端计数；旧城市或旧请求的回包没有写回资格。
      if (canApplyScopedRequest(scopeRef.current, request)) {
        const sequence = ++statusSequence.current;
        const nextStatus = await fetchStatus();
        if (canApplyScopedRequest(scopeRef.current, request) && sequence === statusSequence.current) {
          setStatus(nextStatus);
        }
      }
    }
  }, [cityName, fetchStatus, owner, selected]);

  /** 失败后由用户显式切回演示数据，同时使尚未返回的真实请求失效。 */
  const fallbackToMock = useCallback(() => {
    const scope = scopeRef.current;
    if (!scope || scope.cityName !== cityName || !beginScopedRequest(scope)) return;
    const mock = createMockDiscoverBatch(cityName, selected);
    setView((previous) => previous.owner === owner
      ? { ...previous, batch: mock, phase: "mock", error: null }
      : { ...emptyView(owner), batch: mock, phase: "mock" });
  }, [cityName, owner, selected]);

  return {
    categories: DISCOVER_CHOICE_CATEGORIES,
    maxCategories: MAX_CATEGORIES_PER_CALL,
    selected,
    toggleCategory,
    selectCategories,
    phase,
    batch: discoverBatchForCity(cityName, batch),
    error,
    status,
    rediscover,
    fallbackToMock,
  };
}

export type Discover = ReturnType<typeof useDiscover>;
