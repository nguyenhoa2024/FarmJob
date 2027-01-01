import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { buildRoute } from '../lib/router.ts';
import type { MetricRange, MetricSample } from '../types/api.ts';
import { TimeSeriesChart } from '../components/SvgCharts.tsx';
import {
  Button,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  Skeleton,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

const RANGES: MetricRange[] = ['1h', '6h', '24h', '7d'];

export function SystemScreen() {
  const {
    route,
    navigate,
    t,
    tError,
    fmtShortTime,
    fmtShortDateTime,
    fmtDateTime,
    subscribeSseBatch,
    subscribeSseReconnect,
  } = useApp();

  const rangeRaw = route.query.get('range') ?? '1h';
  const rangeParam: MetricRange = RANGES.includes(rangeRaw as MetricRange)
    ? (rangeRaw as MetricRange)
    : '1h';

  const [current, setCurrent] = useState<MetricSample | null>(null);
  const [samples, setSamples] = useState<MetricSample[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<unknown>(null);

  const loadMetrics = useCallback(
    async (silent = false, signal?: AbortSignal) => {
      if (!silent) setLoading(true);
      setLoadErr(null);
      try {
        const res = await apiClient.getSystemMetrics(rangeParam, signal);
        setCurrent(res.current);
        setSamples(res.items);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (err instanceof ApiError && err.status === 401) return;
        setLoadErr(err);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [rangeParam],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadMetrics(false, ctrl.signal);
    return () => ctrl.abort();
  }, [loadMetrics]);

  useEffect(() => {
    return subscribeSseReconnect(() => {
      void loadMetrics(true);
    });
  }, [subscribeSseReconnect, loadMetrics]);

  useEffect(() => {
    return subscribeSseBatch((patch) => {
      if (!patch.metricsSample) return;
      const sample = patch.metricsSample;
      setCurrent(sample);
      setSamples((prev) => [...prev, sample].slice(-720));
    });
  }, [subscribeSseBatch]);

  const formatX = rangeParam === '7d' ? fmtShortDateTime : fmtShortTime;

  const cpuSeries = samples.map((s) => ({
    xLabel: formatX(s.at),
    value: s.cpu_percent,
  }));

  const memSeries = samples.map((s) => ({
    xLabel: formatX(s.at),
    value:
      s.mem_total_mb > 0
        ? Math.round((s.mem_used_mb / s.mem_total_mb) * 1000) / 10
        : 0,
  }));

  const diskSeries = samples.map((s) => ({
    xLabel: formatX(s.at),
    value:
      s.disk_total_gb > 0
        ? Math.round((s.disk_used_gb / s.disk_total_gb) * 1000) / 10
        : 0,
  }));

  const loadSeries = samples.map((s) => ({
    xLabel: formatX(s.at),
    value: s.load1,
  }));

  const curMemPct =
    current && current.mem_total_mb > 0
      ? Math.round((current.mem_used_mb / current.mem_total_mb) * 100)
      : 0;
  const curDiskPct =
    current && current.disk_total_gb > 0
      ? Math.round((current.disk_used_gb / current.disk_total_gb) * 100)
      : 0;

  return (
    <div className="space-y-5">
      {/* Header & Range Switch */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('system.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('system.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Time range"
            className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5"
          >
            {RANGES.map((r) => {
              const active = rangeParam === r;
              return (
                <button
                  key={r}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    navigate(buildRoute('/system', { range: r === '1h' ? undefined : r }))
                  }
                  className={`min-h-10 min-w-12 lg:min-h-7 lg:min-w-11 rounded px-3 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--fg-primary)] shadow-xs'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                  }`}
                >
                  {t(`system.range.${r}`)}
                </button>
              );
            })}
          </div>

          <Button onClick={() => void loadMetrics(false)} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} />
          </Button>
        </div>
      </div>

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void loadMetrics(false)}
        />
      ) : null}

      {loading && samples.length === 0 ? (
        <div className="grid gap-4 lg:grid-cols-2" role="status" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className={`p-4 ${PANEL_CLS}`}>
              <Skeleton className="h-4 w-32" />
              <Skeleton className="mt-3 h-40 w-full" />
            </div>
          ))}
        </div>
      ) : !current && samples.length === 0 ? (
        <div className={PANEL_CLS}>
          <EmptyState title={t('system.empty')} />
        </div>
      ) : (
        <>
          {/* Current Host Summary Strip */}
          {current ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className={`p-4 ${PANEL_CLS}`}>
                <p className="text-xs font-medium text-[var(--fg-muted)]">
                  {t('system.cpu')}
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  {current.cpu_percent.toFixed(1)}%
                </p>
                <p className="mt-1 text-xs text-[var(--fg-muted)] tabular-nums">
                  {t('system.lastSample', { time: fmtDateTime(current.at) })}
                </p>
              </div>

              <div className={`p-4 ${PANEL_CLS}`}>
                <p className="text-xs font-medium text-[var(--fg-muted)]">
                  {t('system.memory')}
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  {curMemPct}%
                </p>
                <p className="mt-1 text-xs text-[var(--fg-muted)] tabular-nums">
                  {(current.mem_used_mb / 1024).toFixed(1)} /{' '}
                  {(current.mem_total_mb / 1024).toFixed(1)} GB ·{' '}
                  {t('system.swap', { mb: current.swap_used_mb })}
                </p>
              </div>

              <div className={`p-4 ${PANEL_CLS}`}>
                <p className="text-xs font-medium text-[var(--fg-muted)]">
                  {t('system.disk')}
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  {curDiskPct}%
                </p>
                <p className="mt-1 text-xs text-[var(--fg-muted)] tabular-nums">
                  {current.disk_used_gb.toFixed(1)} / {current.disk_total_gb.toFixed(1)} GB
                </p>
              </div>

              <div className={`p-4 ${PANEL_CLS}`}>
                <p className="text-xs font-medium text-[var(--fg-muted)]">
                  {t('system.load')}
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  {current.load1.toFixed(2)}
                </p>
              </div>
            </div>
          ) : null}

          {/* 4 Full-Width ResizeObserver Time-Series SVG Charts */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className={`p-4 ${PANEL_CLS}`}>
              <h2 className="mb-2 text-sm font-semibold">{t('system.cpu')} (%)</h2>
              <TimeSeriesChart
                data={cpuSeries}
                title={t('system.cpu')}
                unit="%"
                fixedMin={0}
                fixedMax={100}
                emptyText={t('system.empty')}
              />
            </section>

            <section className={`p-4 ${PANEL_CLS}`}>
              <h2 className="mb-2 text-sm font-semibold">{t('system.memory')} (%)</h2>
              <TimeSeriesChart
                data={memSeries}
                title={t('system.memory')}
                unit="%"
                fixedMin={0}
                fixedMax={100}
                emptyText={t('system.empty')}
              />
            </section>

            <section className={`p-4 ${PANEL_CLS}`}>
              <h2 className="mb-2 text-sm font-semibold">{t('system.disk')} (%)</h2>
              <TimeSeriesChart
                data={diskSeries}
                title={t('system.disk')}
                unit="%"
                fixedMin={0}
                fixedMax={100}
                emptyText={t('system.empty')}
              />
            </section>

            <section className={`p-4 ${PANEL_CLS}`}>
              <h2 className="mb-2 text-sm font-semibold">{t('system.load')}</h2>
              <TimeSeriesChart
                data={loadSeries}
                title={t('system.load')}
                fixedMin={0}
                emptyText={t('system.empty')}
                formatValue={(v) => v.toFixed(2)}
              />
            </section>
          </div>
        </>
      )}
    </div>
  );
}
