import { useCallback, useState } from 'react';
import { onDataChanged, useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { buildRoute } from '../lib/router.ts';
import type { KeyCountBucket, Stats, StatsDays } from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { HourlyBarChart, MeterBar, TimeSeriesChart } from '../components/SvgCharts.tsx';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  Skeleton,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

const VALID_DAYS: StatsDays[] = [7, 30, 90];

export function StatsScreen() {
  const { route, navigate, t, tError } = useApp();

  const daysRaw = Number.parseInt(route.query.get('days') ?? '30', 10);
  const daysParam: StatsDays = VALID_DAYS.includes(daysRaw as StatsDays)
    ? (daysRaw as StatsDays)
    : 30;
  const viewModeRaw = route.query.get('view') === 'table' ? 'table' : 'charts';

  const [stats, setStats] = useState<Stats | null>(null);

  const fetchStats = useCallback(
    (signal: AbortSignal) => apiClient.getStats(daysParam, signal),
    [daysParam],
  );

  const { loading, loadErr, reload, view } = useLiveLoad(
    true,
    fetchStats,
    setStats,
    onDataChanged(['devices', 'accounts', 'pages', 'groups', 'sync'], 600),
  );

  const setParams = (next: { days?: StatsDays; view?: 'charts' | 'table' }) => {
    const d = next.days ?? daysParam;
    const v = next.view ?? viewModeRaw;
    navigate(
      buildRoute('/stats', {
        days: d !== 30 ? d : undefined,
        view: v !== 'charts' ? v : undefined,
      }),
    );
  };

  const formatBucketLabel = (
    key: string | null,
    isAccessStatus = false,
  ): string => {
    if (key === null || key === '') return t('stats.unassigned');
    if (
      isAccessStatus &&
      (key === 'AUTHORIZED' || key === 'PENDING' || key === 'EXPIRED' || key === 'REVOKED')
    ) {
      return t(`accessStatus.${key}` as TranslationKey);
    }
    return key;
  };

  const renderDistributionPanel = (
    title: string,
    buckets: KeyCountBucket[],
    isAccessStatus = false,
  ) => {
    const total = buckets.reduce((s, b) => s + b.count, 0);
    return (
      <section className={`p-4 space-y-3 ${PANEL_CLS}`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--fg-primary)]">{title}</h3>
          <Badge tone="neutral">{total}</Badge>
        </div>

        {buckets.length === 0 ? (
          <p className="py-4 text-center text-xs text-[var(--fg-muted)]">
            {t('stats.empty')}
          </p>
        ) : viewModeRaw === 'charts' ? (
          <div className="space-y-2.5">
            {buckets.map((b, idx) => {
              const pct = total > 0 ? Math.round((b.count / total) * 100) : 0;
              return (
                <MeterBar
                  key={`${b.key ?? 'none'}-${idx}`}
                  label={formatBucketLabel(b.key, isAccessStatus)}
                  valueText={`${b.count} (${pct}%)`}
                  percent={pct}
                  warnThreshold={101}
                  critThreshold={101}
                />
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto rounded border border-[var(--border-subtle)]">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs text-[var(--fg-muted)]">
                <tr>
                  <th className="px-3 py-2 font-semibold">{t('stats.col.category')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('stats.col.count')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('stats.col.share')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {buckets.map((b, idx) => {
                  const pct = total > 0 ? ((b.count / total) * 100).toFixed(1) : '0.0';
                  return (
                    <tr key={`${b.key ?? 'none'}-${idx}`}>
                      <td className="px-3 py-2 font-medium text-[var(--fg-primary)]">
                        {formatBucketLabel(b.key, isAccessStatus)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {b.count}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--fg-muted)]">
                        {pct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('stats.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('stats.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Days switch */}
          <div
            role="group"
            aria-label={t('stats.daysLabel')}
            className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5"
          >
            {VALID_DAYS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={daysParam === d}
                onClick={() => setParams({ days: d })}
                className={`min-h-10 lg:min-h-7 rounded px-2.5 text-xs font-medium cursor-pointer ${
                  daysParam === d
                    ? 'bg-[var(--bg-surface)] text-[var(--fg-primary)] shadow-xs'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                }`}
              >
                {t(`stats.days${d}` as TranslationKey)}
              </button>
            ))}
          </div>

          {/* Charts / Table mode switch */}
          <div
            role="group"
            aria-label={t('stats.viewMode')}
            className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5"
          >
            {(['charts', 'table'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={viewModeRaw === mode}
                data-testid={`stats-view-${mode}`}
                onClick={() => setParams({ view: mode })}
                className={`min-h-10 lg:min-h-7 rounded px-3 text-xs font-medium cursor-pointer ${
                  viewModeRaw === mode
                    ? 'bg-[var(--bg-surface)] text-[var(--fg-primary)] shadow-xs'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                }`}
              >
                {mode === 'charts' ? t('stats.viewCharts') : t('stats.viewTable')}
              </button>
            ))}
          </div>

          <Button onClick={() => reload()} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
        />
      ) : loading && !stats ? (
        <div className="grid gap-4 lg:grid-cols-2" role="status" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className={`p-4 ${PANEL_CLS}`}>
              <Skeleton className="h-44 w-full" />
            </div>
          ))}
        </div>
      ) : !stats ? null : (
        <div className="space-y-5" {...view}>
          {/* Daily Trend Section */}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-[var(--fg-primary)]">
              {t('stats.dailyTitle')} ({t(`stats.days${daysParam}` as TranslationKey)})
            </h2>

            {stats.days.length === 0 ? (
              <div className={PANEL_CLS}>
                <EmptyState title={t('stats.empty')} />
              </div>
            ) : viewModeRaw === 'charts' ? (
              <div className="grid gap-4 lg:grid-cols-2">
                {stats.devices !== null ? (
                  <>
                    <div className={`p-4 ${PANEL_CLS}`}>
                      <h3 className="mb-2 text-[13px] font-semibold">
                        {t('stats.devicesOnline')}
                      </h3>
                      <TimeSeriesChart
                        data={stats.days.map((d) => ({
                          xLabel: d.day.slice(5),
                          value: d.devices_online,
                        }))}
                        title={t('stats.devicesOnline')}
                        fixedMin={0}
                        emptyText={t('stats.empty')}
                        formatValue={(v) => String(Math.round(v))}
                      />
                    </div>
                    <div className={`p-4 ${PANEL_CLS}`}>
                      <h3 className="mb-2 text-[13px] font-semibold">
                        {t('stats.deviceEvents')}
                      </h3>
                      <HourlyBarChart
                        data={stats.days.map((d) => ({
                          label: d.day.slice(5),
                          count: d.device_events,
                        }))}
                        title={t('stats.deviceEvents')}
                        emptyText={t('stats.empty')}
                      />
                    </div>
                  </>
                ) : null}

                <div className={`p-4 ${PANEL_CLS}`}>
                  <h3 className="mb-2 text-[13px] font-semibold">
                    {t('stats.accountChanges')}
                  </h3>
                  <HourlyBarChart
                    data={stats.days.map((d) => ({
                      label: d.day.slice(5),
                      count: d.account_changes,
                    }))}
                    title={t('stats.accountChanges')}
                    emptyText={t('stats.empty')}
                  />
                </div>

                <div className={`p-4 ${PANEL_CLS}`}>
                  <h3 className="mb-2 text-[13px] font-semibold">
                    {t('stats.pageChanges')}
                  </h3>
                  <HourlyBarChart
                    data={stats.days.map((d) => ({
                      label: d.day.slice(5),
                      count: d.page_changes,
                    }))}
                    title={t('stats.pageChanges')}
                    emptyText={t('stats.empty')}
                  />
                </div>
              </div>
            ) : (
              <div className={PANEL_CLS} data-testid="stats-daily-table">
                <div className="overflow-x-auto max-w-full">
                  <table className="w-full text-left text-[13px]">
                    <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                          {t('stats.col.day')}
                        </th>
                        {stats.devices !== null ? (
                          <>
                            <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                              {t('stats.devicesOnline')}
                            </th>
                            <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                              {t('stats.deviceEvents')}
                            </th>
                          </>
                        ) : null}
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                          {t('stats.accountChanges')}
                        </th>
                        <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
                          {t('stats.pageChanges')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {stats.days.map((d) => (
                        <tr key={d.day} className="hover:bg-[var(--bg-hover)]">
                          <td className="px-4 py-2 font-mono text-xs text-[var(--fg-primary)] whitespace-nowrap">
                            {d.day}
                          </td>
                          {stats.devices !== null ? (
                            <>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {d.devices_online}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {d.device_events}
                              </td>
                            </>
                          ) : null}
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {d.account_changes}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {d.page_changes}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* Accounts & Pages Breakdowns */}
          <div className="grid gap-4 lg:grid-cols-3">
            {renderDistributionPanel(
              t('stats.accountsByStatus'),
              stats.accounts.by_status,
              true,
            )}
            {renderDistributionPanel(t('stats.accountsByGroup'), stats.accounts.by_group)}
            <div className="space-y-4">
              {renderDistributionPanel(
                t('stats.pagesByStatus'),
                stats.pages.by_status,
                true,
              )}
              <a
                href="#/pages?account_id=none"
                onClick={(ev) => {
                  ev.preventDefault();
                  navigate('/pages?account_id=none');
                }}
                className={`block p-4 transition-colors hover:border-[var(--border-strong)] ${PANEL_CLS}`}
              >
                <p className="text-xs font-medium text-[var(--fg-muted)]">
                  {t('stats.pagesWithoutAccount')}
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--fg-primary)]">
                  {stats.pages.without_account}
                </p>
              </a>
            </div>
          </div>

          {/* Devices Breakdowns (when module enabled) */}
          {stats.devices !== null ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {renderDistributionPanel(t('stats.devicesByGroup'), stats.devices.by_group)}
              {renderDistributionPanel(t('stats.devicesByModel'), stats.devices.by_model)}
              {renderDistributionPanel(t('stats.devicesByOs'), stats.devices.by_os)}
              {renderDistributionPanel(t('stats.devicesByApp'), stats.devices.by_app)}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
