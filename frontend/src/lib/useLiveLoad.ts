import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import type { SseBatchPatch } from '../types/api.ts';
import { ApiError } from './api.ts';
import { LiveLoader } from './live.ts';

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
  const loaderRef = useRef<LiveLoader<T> | null>(null);
  const applyRef = useRef(apply);
  const patchRef = useRef(onPatch);
  applyRef.current = apply;
  patchRef.current = onPatch;

  useEffect(() => {
    if (!enabled) return;
    const loader = new LiveLoader<T>({
      fetch,
      apply: (r) => applyRef.current(r),
      onLoading: setLoading,
      // 401 ends the session in the API client
      onError: (err) => setLoadErr(err instanceof ApiError && err.status === 401 ? null : err),
    });
    loaderRef.current = loader;
    void loader.load();
    const offReconnect = subscribeSseReconnect(() => void loader.load(true));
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
  return { loading, loadErr, reload };
}
