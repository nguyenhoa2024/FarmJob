import { useCallback, useState } from 'react';
import { useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import type { Activity, Overview } from '../types/api.ts';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  Skeleton,
} from '../components/ui.tsx';
import { IconChevronRight, IconRefresh } from '../components/icons.tsx';

export function OverviewScreen() {
  const {
    devicesEnabled,
    navigate,
    t,
    tError,
    fmtRelative,
    fmtDateTime,
  } = useApp();

  const [overview, setOverview] = useState<Overview | null>(null);
  const [recentActivity, setRecentActivity] = useState<Activity[]>([]);

  const fetchAll = useCallback(
    (signal: AbortSignal) =>
      Promise.all([
        apiClient.getOverview(signal),
        apiClient.getActivity({ page: 1, page_size: 6 }, signal),
      ]),
    [],
  );

  const { loading, loadErr, reload } = useLiveLoad(
    true,
    fetchAll,
    ([ov, activityRes]) => {
      setOverview(ov);
      setRecentActivity(activityRes.items);
    },
    (patch) => {
      if (patch.overview) setOverview(patch.overview);
      if (patch.dataChanges.size > 0 || patch.alerts.size > 0) return 300;
      if (patch.activities.length > 0) return 1500;
      return null;
    },
  );

  if (loading && !overview) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-5 p-4" role="status" aria-busy="true">
        <Skeleton className="h-6 w-48" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className={`p-4 ${PANEL_CLS}`}>
              <Skeleton className="h-4 w-20" />
              <Skeleton className="mt-2 h-8 w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (loadErr && !overview) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
        <h1 className="text-lg font-semibold tracking-tight">{t('overview.title')}</h1>
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
        />
      </div>
    );
  }

  if (!overview) return null;

  const dev = devicesEnabled ? overview.devices : null;
  const ix = overview.interactions;
  const pg = overview.pages;
  const successRate = ix.total_jobs > 0
    ? Math.round((ix.success_count / ix.total_jobs) * 100)
    : 0;

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold tracking-tight">{t('overview.title')}</h1>
        <Button onClick={() => reload()}>
          <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {/* KPI Cards Row — the numbers that matter */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {/* Phones Online */}
        {dev ? (
          <a
            href="#/devices"
            onClick={(ev) => { ev.preventDefault(); navigate('/devices'); }}
            className={`${PANEL_CLS} flex flex-col gap-1 p-4 transition-colors hover:bg-[var(--bg-hover)]`}
          >
            <span className="text-xs font-medium text-[var(--fg-muted)]">
              {t('overview.sectionPhones')}
            </span>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold tabular-nums text-[var(--status-ok)]">
                {dev.online}
              </span>
              <span className="text-sm text-[var(--fg-muted)]">/ {dev.total}</span>
            </div>
            {dev.pending > 0 ? (
              <Badge tone="warning">{dev.pending} {t('approval.PENDING')}</Badge>
            ) : null}
          </a>
        ) : null}

        {/* Pages */}
        <a
          href="#/pages"
          onClick={(ev) => { ev.preventDefault(); navigate('/pages'); }}
          className={`${PANEL_CLS} flex flex-col gap-1 p-4 transition-colors hover:bg-[var(--bg-hover)]`}
        >
          <span className="text-xs font-medium text-[var(--fg-muted)]">
            {t('overview.sectionPages')}
          </span>
          <span className="text-2xl font-bold tabular-nums text-[var(--fg-primary)]">
            {pg.total}
          </span>
          <span className="text-xs text-[var(--fg-muted)]">
            {pg.authorized} {t('accessStatus.AUTHORIZED').toLowerCase()}
          </span>
        </a>

        {/* Interactions */}
        <a
          href="#/jobs"
          onClick={(ev) => { ev.preventDefault(); navigate('/jobs'); }}
          className={`${PANEL_CLS} flex flex-col gap-1 p-4 transition-colors hover:bg-[var(--bg-hover)]`}
        >
          <span className="text-xs font-medium text-[var(--fg-muted)]">
            {t('pages.stats.totalJobs')}
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums text-[var(--fg-primary)]">
              {ix.total_jobs}
            </span>
            {ix.total_jobs > 0 ? (
              <Badge tone={successRate >= 80 ? 'success' : successRate >= 50 ? 'warning' : 'danger'}>
                {successRate}%
              </Badge>
            ) : null}
          </div>
          <span className="text-xs text-[var(--fg-muted)]">
            {ix.success_count} {t('pages.stats.success').toLowerCase()} · {ix.failed_count} {t('pages.stats.failed').toLowerCase()}
          </span>
        </a>

        {/* Total Reward */}
        <div className={`${PANEL_CLS} flex flex-col gap-1 p-4`}>
          <span className="text-xs font-medium text-[var(--fg-muted)]">
            {t('pages.stats.totalReward')}
          </span>
          <span className="text-2xl font-bold tabular-nums text-[var(--accent)]">
            {ix.total_reward.toLocaleString()}đ
          </span>
          <span className="text-xs text-[var(--fg-muted)]">
            {ix.unique_pages} {t('pages.stats.uniquePages').toLowerCase()}
          </span>
        </div>
      </div>

      {/* Interaction breakdown + Quick Actions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Status breakdown */}
        <section className={`flex flex-col ${PANEL_CLS}`}>
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
            <h2 className="text-sm font-semibold">{t('pages.stats.totalJobs')}</h2>
            <a
              href="#/jobs"
              onClick={(ev) => { ev.preventDefault(); navigate('/jobs'); }}
              className="inline-flex min-h-7 items-center text-[13px] font-medium text-[var(--accent)] hover:underline"
            >
              {t('overview.viewAllActivity')}
            </a>
          </div>
          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-subtle)]">
            <a
              href="#/jobs?status=SUCCESS"
              onClick={(ev) => { ev.preventDefault(); navigate('/jobs?status=SUCCESS'); }}
              className="flex flex-col gap-1 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]"
            >
              <span className="text-xs text-[var(--fg-muted)]">{t('pages.stats.success')}</span>
              <span className="text-lg font-semibold tabular-nums text-[var(--status-ok)]">
                {ix.success_count}
              </span>
            </a>
            <a
              href="#/jobs?status=FAILED"
              onClick={(ev) => { ev.preventDefault(); navigate('/jobs?status=FAILED'); }}
              className="flex flex-col gap-1 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]"
            >
              <span className="text-xs text-[var(--fg-muted)]">{t('pages.stats.failed')}</span>
              <span className={`text-lg font-semibold tabular-nums ${ix.failed_count > 0 ? 'text-[var(--status-err)]' : 'text-[var(--fg-primary)]'}`}>
                {ix.failed_count}
              </span>
            </a>
            <a
              href="#/jobs?status=QUEUED"
              onClick={(ev) => { ev.preventDefault(); navigate('/jobs?status=QUEUED'); }}
              className="flex flex-col gap-1 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]"
            >
              <span className="text-xs text-[var(--fg-muted)]">{t('pages.stats.pending')}</span>
              <span className={`text-lg font-semibold tabular-nums ${ix.pending_count > 0 ? 'text-[var(--status-warn)]' : 'text-[var(--fg-primary)]'}`}>
                {ix.pending_count}
              </span>
            </a>
            <div className="flex flex-col gap-1 px-4 py-3">
              <span className="text-xs text-[var(--fg-muted)]">{t('pages.stats.uniquePages')}</span>
              <span className="text-lg font-semibold tabular-nums text-[var(--fg-primary)]">
                {ix.unique_pages}
              </span>
            </div>
          </div>
        </section>

        {/* Recent Activity */}
        <section className={`flex flex-col ${PANEL_CLS}`}>
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
            <h2 className="text-sm font-semibold">{t('overview.recentActivityTitle')}</h2>
          </div>

          {recentActivity.length === 0 ? (
            <EmptyState title={t('overview.recentActivityEmpty')} />
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {recentActivity.map((act) => (
                <div
                  key={act.id}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] hover:bg-[var(--bg-hover)]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge tone="neutral">{act.actor_name}</Badge>
                    <code className="font-mono text-xs text-[var(--fg-secondary)] truncate">
                      {act.action}
                    </code>
                  </div>
                  <span className="text-xs text-[var(--fg-muted)] tabular-nums shrink-0" title={fmtDateTime(act.at)}>
                    {fmtRelative(act.at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Quick links — needs attention */}
      {(overview.alerts_open > 0 || overview.sync_failed_24h > 0 || (dev && dev.offline > 0)) ? (
        <section className={`${PANEL_CLS}`}>
          <div className="border-b border-[var(--border-subtle)] px-4 py-3">
            <h2 className="text-sm font-semibold">{t('overview.attentionTitle')}</h2>
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {dev && dev.offline > 0 ? (
              <a
                href="#/devices?status=OFFLINE&approval=APPROVED"
                onClick={(ev) => { ev.preventDefault(); navigate('/devices?status=OFFLINE&approval=APPROVED'); }}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] hover:bg-[var(--bg-hover)]"
              >
                <div className="flex items-center gap-2">
                  <Badge tone="danger">{dev.offline}</Badge>
                  <span className="font-medium">{t('overview.attention.offlinePhones', { count: dev.offline })}</span>
                </div>
                <IconChevronRight width={14} height={14} className="text-[var(--fg-muted)]" />
              </a>
            ) : null}
            {overview.sync_failed_24h > 0 ? (
              <a
                href="#/sync-history?state=FAILED"
                onClick={(ev) => { ev.preventDefault(); navigate('/sync-history?state=FAILED'); }}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] hover:bg-[var(--bg-hover)]"
              >
                <div className="flex items-center gap-2">
                  <Badge tone="danger">{overview.sync_failed_24h}</Badge>
                  <span className="font-medium">{t('overview.attention.failedSyncs', { count: overview.sync_failed_24h })}</span>
                </div>
                <IconChevronRight width={14} height={14} className="text-[var(--fg-muted)]" />
              </a>
            ) : null}
            {overview.alerts_open > 0 ? (
              <a
                href="#/alerts?state=OPEN"
                onClick={(ev) => { ev.preventDefault(); navigate('/alerts?state=OPEN'); }}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] hover:bg-[var(--bg-hover)]"
              >
                <div className="flex items-center gap-2">
                  <Badge tone="danger">{overview.alerts_open}</Badge>
                  <span className="font-medium">{t('overview.attention.openAlerts', { count: overview.alerts_open })}</span>
                </div>
                <IconChevronRight width={14} height={14} className="text-[var(--fg-muted)]" />
              </a>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
