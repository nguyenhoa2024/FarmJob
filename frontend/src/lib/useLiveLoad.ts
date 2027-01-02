import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { useApp } from '../context/AppContext.tsx';
import type { DataChange, SseBatchPatch } from '../types/api.ts';
import { ApiError } from './api.ts';
import { LiveLoader } from './live.ts';

/** Returns a reload delay when any of the watched `data.changed` kinds arrive. */
export function hasDataChange(
  patch: Pick<SseBatchPatch, 'dataChanges'>,
  kinds: readonly DataChange[],
): boolean {
  for (const k of kinds) {
    if (patch.dataChanges.has(k)) return true;
  }
  return false;
}

/** Builds an `onPatch` handler that reloads when any watched `data.changed` kind arrives. */
export function onDataChanged(
  kinds: readonly DataChange[],
  delayMs = 300,
): (patch: SseBatchPatch) => number | null {
  return (patch) => (hasDataChange(patch, kinds) ? delayMs : null);
}

/**
 * `fetch` must be memoized: a new identity means another view and starts over.
 * `onPatch` returns within how many ms the view must be reloaded for these events, or null when they do not matter.
 */
export function useLiveLoad<T>(
  enabled: boolean,
  fetch: (signal: AbortSignal) => Promise<T>,
  apply: (result: T) => void,
  onPatch?: (patch: SseBatchPatch) => number | null,
) {
  const { subscribeSseBatch, subscribeSseReconnect } = useApp();
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const [shown, setShown] = useState<((signal: AbortSignal) => Promise<T>) | null>(null);
  const loaderRef = useRef<LiveLoader<T> | null>(null);
  const applyRef = useRef(apply);
  const patchRef = useRef(onPatch);
  applyRef.current = apply;
  patchRef.current = onPatch;

  useEffect(() => {
    if (!enabled) return;
    const loader = new LiveLoader<T>({
      fetch,
      apply: (r) => {
        applyRef.current(r);
        setShown(() => fetch);
      },
      onLoading: setLoading,
      // 401 ends the session in the API client
      onError: (err) => setLoadErr(err instanceof ApiError && err.status === 401 ? null : err),
    });
    loaderRef.current = loader;
    void loader.load();
    const offReconnect = subscribeSseReconnect((poll) => {
      // A poll waits for a slow answer. Only a new connection replaces the request, which may have died with the old one.
      if (poll) loader.soon(0);
      else void loader.load(true);
    });
    const offBatch = subscribeSseBatch((patch) => {
      const ms = patchRef.current?.(patch) ?? null;
      if (ms !== null) loader.soon(ms);
    });
    return () => {
      offReconnect();
      offBatch();
      loader.stop();
      if (loaderRef.current === loader) loaderRef.current = null;
    };
  }, [enabled, fetch, subscribeSseBatch, subscribeSseReconnect]);

  const reload = useCallback((silent = false) => void loaderRef.current?.load(silent), []);
  const ready = shown === fetch;
  /**
   * For the element that shows the data. Results of the previous filter, page or range are dimmed until the new
   * ones arrive, and never shown next to an error as if they belonged to the new choice.
   */
  const dimmed = shown !== null && !ready;
  const view = {
    hidden: Boolean(loadErr) && !ready,
    'aria-busy': dimmed || undefined,
    // also stops Enter and Space on a focused button; `inert` would drop the focus from the page buttons
    onClickCapture: dimmed
      ? (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
        }
      : undefined,
    style: dimmed ? ({ opacity: 0.5, pointerEvents: 'none' } as const) : undefined,
  };
  return { loading, loadErr, reload, ready, view };
}

/** Goes to the last page when the current one no longer exists, for example after its only row was handled. */
export function usePageInRange(ready: boolean, page: number, totalPages: number, go: (page: number) => void) {
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    if (ready && page > totalPages) goRef.current(totalPages);
  }, [ready, page, totalPages]);
}
