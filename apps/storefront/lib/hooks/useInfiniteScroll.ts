"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface UseInfiniteScrollFetchResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface UseInfiniteScrollOpts<T> {
  initialItems: T[];
  initialCursor: string | null;
  initialHasMore: boolean;
  fetchPage: (cursor: string | null, signal: AbortSignal) => Promise<UseInfiniteScrollFetchResult<T>>;
  getId: (item: T) => string;
  pageSize?: number;
  urlSyncKey?: string;
  /**
   * Identity of the current initial page (e.g. the PLP filter signature).
   * When it changes, the hook replaces its accumulated items/cursor/hasMore
   * with the new initial page instead of appending to the previous result
   * set. Callers that never change it keep the original mount-only behavior.
   */
  resetKey?: string;
  /**
   * Back-navigation restore identity. When set, the hook remembers how
   * many items were loaded for this identity (module-level, same tab
   * session only) and, after a remount with only page 1, reports
   * `restoringCount` so the caller can reserve skeleton height while
   * the missing pages refetch fresh. Product data itself is never
   * persisted, so restored pages always carry current stock.
   */
  persistKey?: string;
}

export interface UseInfiniteScrollResult<T> {
  items: T[];
  isLoading: boolean;
  hasMore: boolean;
  error: Error | null;
  sentinelRef: (node: HTMLElement | null) => void;
  retry: () => void;
  loadMore: () => void;
  requiresManualLoad: boolean;
  /** Missing restored items still to refetch after a Back remount. */
  restoringCount: number;
  /** True while restored pages are still missing (skeletons should reserve height). */
  isRestoring: boolean;
}

interface PersistedScrollState {
  count: number;
  cursor: string | null;
  hasMore: boolean;
}

const persistedScrollStates = new Map<string, PersistedScrollState>();

interface NavigatorWithConnection extends Navigator {
  connection?: { saveData?: boolean };
}

const getSaveData = (): boolean => {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as NavigatorWithConnection).connection;
  return Boolean(conn?.saveData);
};

const syncUrl = (key: string, cursor: string | null) => {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (cursor) {
    url.searchParams.set(key, cursor);
  } else {
    url.searchParams.delete(key);
  }
  window.history.replaceState(null, "", url.toString());
};

export function useInfiniteScroll<T>(opts: UseInfiniteScrollOpts<T>): UseInfiniteScrollResult<T> {
  const {
    initialItems,
    initialCursor,
    initialHasMore,
    fetchPage,
    getId,
    pageSize: _pageSize = 8,
    urlSyncKey = "after",
    resetKey,
    persistKey,
  } = opts;

  const [items, setItems] = useState<T[]>(initialItems);
  const [cursor, setCursor] = useState<string | null>(initialCursor);
  const [hasMore, setHasMore] = useState<boolean>(initialHasMore);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<Error | null>(null);
  const [requiresManualLoad] = useState<boolean>(getSaveData());
  const [sentinelNode, setSentinelNode] = useState<HTMLElement | null>(null);
  // Back-navigation restore target, read synchronously on mount so
  // the first client render after Back already reserves skeleton
  // height for the pages that were loaded before leaving. Only the
  // loaded count/cursor are remembered — never product data.
  const [restoreTarget, setRestoreTarget] = useState<PersistedScrollState | null>(() => {
    if (!persistKey) return null;
    const persisted = persistedScrollStates.get(persistKey);
    return persisted && persisted.count > initialItems.length ? persisted : null;
  });

  const seenIdsRef = useRef<Set<string>>(new Set(initialItems.map(getId)));
  const resetKeyRef = useRef<string | undefined>(resetKey);

  // New initial page under the same mounted hook (filter/search/sort
  // navigation that re-renders in place rather than remounting): replace the
  // accumulated list with the new page 1. Without this, `items` stays bound
  // to the mount-time result set forever — the PLP refetch bug.
  useEffect(() => {
    if (resetKeyRef.current === resetKey) return;
    resetKeyRef.current = resetKey;
    if (inflightRef.current) inflightRef.current.abort();
    seenIdsRef.current = new Set(initialItems.map(getId));
    setItems(initialItems);
    setCursor(initialCursor);
    setHasMore(initialHasMore);
    setError(null);
    setIsLoading(false);
    // A filter/search change is a new result set, not a Back restore:
    // never resurrect the previous set's loaded height for it.
    setRestoreTarget(null);
  }, [resetKey, initialItems, initialCursor, initialHasMore, getId]);
  const isVisibleRef = useRef<boolean>(typeof document === "undefined" || document.visibilityState === "visible");
  const manualTriggerRef = useRef<boolean>(false);
  const inflightRef = useRef<AbortController | null>(null);

  const ingest = useCallback((incoming: T[]) => {
    if (incoming.length === 0) return;
    setItems((prev) => {
      const seen = seenIdsRef.current;
      const next: T[] = [...prev];
      for (const it of incoming) {
        const id = getId(it);
        if (seen.has(id)) continue;
        seen.add(id);
        next.push(it);
      }
      return next;
    });
  }, [getId]);

  const runFetch = useCallback(async (nextCursor: string | null) => {
    if (inflightRef.current) inflightRef.current.abort();
    const controller = new AbortController();
    inflightRef.current = controller;
    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchPage(nextCursor, controller.signal);
      if (controller.signal.aborted) return;
      ingest(result.items);
      setHasMore(result.hasMore);
      setCursor(result.nextCursor);
      syncUrl(urlSyncKey, result.hasMore ? result.nextCursor : null);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err : new Error("Unknown error"));
    } finally {
      if (inflightRef.current === controller) inflightRef.current = null;
      setIsLoading(false);
    }
  }, [fetchPage, ingest, urlSyncKey]);

  const restoreComplete =
    !restoreTarget ||
    items.length >= restoreTarget.count ||
    (restoreTarget.cursor !== null && cursor === restoreTarget.cursor) ||
    (!hasMore && !isLoading && !error);
  const restoringCount = restoreComplete
    ? 0
    : Math.max(0, (restoreTarget?.count ?? 0) - items.length);
  const isRestoring = restoringCount > 0;

  // Remember the loaded depth for a later Back remount. While a
  // restore is still missing pages, keep the deeper target instead
  // of overwriting it with the remount's page-1 count.
  useEffect(() => {
    if (!persistKey) return;
    if (restoreTarget && items.length < restoreTarget.count) {
      persistedScrollStates.set(persistKey, restoreTarget);
      return;
    }
    persistedScrollStates.set(persistKey, {
      count: items.length,
      cursor,
      hasMore,
    });
  }, [persistKey, restoreTarget, items.length, cursor, hasMore]);

  // Refetch the missing restored pages fresh, one cursor at a time,
  // without waiting for the sentinel: after Back the shopper is
  // already deep in the list, and the sentinel sits below the
  // reserved skeletons. Save-data visitors keep manual loading.
  useEffect(() => {
    if (!isRestoring || isLoading || error || !hasMore) return;
    if (requiresManualLoad) return;
    if (!isVisibleRef.current) return;
    void runFetch(cursor);
  }, [isRestoring, isLoading, error, hasMore, requiresManualLoad, runFetch, cursor]);

  useEffect(() => {
    const onVisibility = () => {
      isVisibleRef.current = document.visibilityState === "visible";
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const tryStartFetch = useCallback((manual: boolean) => {
    if (!hasMore || isLoading) return;
    if (error) return;
    if (!manual && requiresManualLoad) return;
    if (!isVisibleRef.current) return;
    void runFetch(cursor);
  }, [hasMore, isLoading, error, requiresManualLoad, runFetch, cursor]);

  const sentinelRef = useCallback((node: HTMLElement | null) => {
    setSentinelNode(node);
  }, []);

  useEffect(() => {
    if (!sentinelNode) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            tryStartFetch(manualTriggerRef.current);
            manualTriggerRef.current = false;
          }
        }
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(sentinelNode);
    return () => observer.disconnect();
  }, [sentinelNode, tryStartFetch]);

  const retry = useCallback(() => {
    setError(null);
    if (!hasMore) return;
    void runFetch(cursor);
  }, [hasMore, runFetch, cursor]);

  const loadMore = useCallback(() => {
    if (!hasMore || isLoading) return;
    if (requiresManualLoad || manualTriggerRef.current) {
      manualTriggerRef.current = true;
    }
    tryStartFetch(true);
    manualTriggerRef.current = false;
  }, [hasMore, isLoading, tryStartFetch, requiresManualLoad]);

  useEffect(() => {
    return () => {
      if (inflightRef.current) inflightRef.current.abort();
    };
  }, []);

  return useMemo(
    () => ({
      items,
      isLoading,
      hasMore,
      error,
      sentinelRef,
      retry,
      loadMore,
      requiresManualLoad,
      restoringCount,
      isRestoring,
    }),
    [items, isLoading, hasMore, error, sentinelRef, retry, loadMore, requiresManualLoad, restoringCount, isRestoring],
  );
}
