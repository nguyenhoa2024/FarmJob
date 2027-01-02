import { useCallback, useState } from 'react';
import { useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import type { AccessStatusCounts, Activity, Overview } from '../types/api.ts';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  Skeleton,
} from '../components/ui.tsx';
import { IconChevronRight, IconRefresh } from '../components/icons.tsx';

interface AttentionItem {
  id: string;
  label: string;
  count: number;
  tone: 'danger' | 'warning';
  to: string;
}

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
        apiClient.getActivity({ page: 1, page_size: 8 }, signal),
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
      <div className="space-y-5" role="status" aria-busy="true">
        <div className="flex items-center justify-between">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className={`p-4 ${PANEL_CLS}`}>
              <Skeleton className="h-4 w-28" />
              <Skeleton className="mt-3 h-20 w-full" />
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className={`p-4 ${PANEL_CLS}`}>
            <Skeleton className="h-44 w-full" />
          </div>
          <div className={`p-4 ${PANEL_CLS}`}>
            <Skeleton className="h-44 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (loadErr && !overview) {
    return (
      <div className="space-y-4">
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
  const acc: AccessStatusCounts = overview.accounts;
  const pg: AccessStatusCounts = overview.pages;

  const attention: AttentionItem[] = [];
  if (dev && dev.offline > 0) {
    attention.push({
      id: 'offline-phones',
      label: t('overview.attention.offlinePhones', { count: dev.offline }),
      count: dev.offline,
      tone: 'danger',
      to: '/devices?status=OFFLINE&approval=APPROVED',
    });
  }
  if (dev && dev.pending > 0) {
    attention.push({
      id: 'pending-phones',
      label: t('overview.attention.pendingPhones', { count: dev.pending }),
      count: dev.pending,
      tone: 'warning',
      to: '/devices?approval=PENDING',
    });
  }
  if (dev && dev.outdated > 0) {
    attention.push({
      id: 'outdated-phones',
      label: t('overview.attention.outdatedPhones', { count: dev.outdated }),
      count: dev.outdated,
      tone: 'warning',
      to: '/devices?outdated=true',
    });
  }
  if (acc.expired > 0) {
    attention.push({
      id: 'expired-accounts',
      label: t('overview.attention.expiredAccounts', { count: acc.expired }),
      count: acc.expired,
      tone: 'warning',
      to: '/accounts?status=EXPIRED',
    });
  }
  if (acc.revoked > 0) {
    attention.push({
      id: 'revoked-accounts',
      label: t('overview.attention.revokedAccounts', { count: acc.revoked }),
      count: acc.revoked,
      tone: 'danger',
      to: '/accounts?status=REVOKED',
    });
  }
  if (pg.expired > 0) {
    attention.push({
      id: 'expired-pages',
      label: t('overview.attention.expiredPages', { count: pg.expired }),
      count: pg.expired,
      tone: 'warning',
      to: '/pages?status=EXPIRED',
    });
  }
  if (pg.revoked > 0) {
    attention.push({
      id: 'revoked-pages',
      label: t('overview.attention.revokedPages', { count: pg.revoked }),
      count: pg.revoked,
      tone: 'danger',
      to: '/pages?status=REVOKED',
    });
  }
  if (overview.sync_failed_24h > 0) {
    attention.push({
      id: 'failed-syncs',
      label: t('overview.attention.failedSyncs', { count: overview.sync_failed_24h }),
      count: overview.sync_failed_24h,
      tone: 'danger',
      to: '/sync-history?state=FAILED',
    });
  }
  if (overview.alerts_open > 0) {
    attention.push({
      id: 'open-alerts',
      label: t('overview.attention.openAlerts', { count: overview.alerts_open }),
      count: overview.alerts_open,
      tone: 'danger',
      to: '/alerts?state=OPEN',
    });
  }

  const renderStatusCard = (
    title: string,
    baseRoute: string,
    viewAllLabel: string,
    counts: AccessStatusCounts,
    testId: string,
  ) => {
    const rows: Array<{
      label: string;
      value: number;
      to: string;
      tone: 'success' | 'warning' | 'danger' | 'neutral';
    }> = [
      {
        label: t('accessStatus.AUTHORIZED'),
        value: counts.authorized,
        to: `${baseRoute}?status=AUTHORIZED`,
        tone: 'success',
      },
      {
        label: t('accessStatus.PENDING'),
        value: counts.pending,
        to: `${baseRoute}?status=PENDING`,
        tone: 'warning',
      },
      {
        label: t('accessStatus.EXPIRED'),
        value: counts.expired,
        to: `${baseRoute}?status=EXPIRED`,
        tone: counts.expired > 0 ? 'warning' : 'neutral',
      },
      {
        label: t('accessStatus.REVOKED'),
        value: counts.revoked,
        to: `${baseRoute}?status=REVOKED`,
        tone: counts.revoked > 0 ? 'danger' : 'neutral',
      },
    ];

    return (
      <section className={`flex flex-col ${PANEL_CLS}`} data-testid={testId}>
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--fg-primary)]">{title}</h2>
            <p className="mt-0.5 text-2xl font-semibold tabular-nums text-[var(--fg-primary)]">
              {counts.total}
            </p>
          </div>
          <a
            href={`#${baseRoute}`}
            onClick={(ev) => {
              ev.preventDefault();
              navigate(baseRoute);
            }}
            className="inline-flex min-h-10 lg:min-h-7 items-center text-[13px] font-medium text-[var(--accent)] hover:underline"
          >
            {viewAllLabel}
          </a>
        </div>
        <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-subtle)]">
          {rows.map((r) => (
            <a
              key={r.label}
              href={`#${r.to}`}
              onClick={(ev) => {
                ev.preventDefault();
                navigate(r.to);
              }}
              className="flex flex-col gap-1 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]"
            >
              <span className="text-xs text-[var(--fg-muted)]">{r.label}</span>
              <div className="flex items-center justify-between gap-2">
                <span className="text-lg font-semibold tabular-nums text-[var(--fg-primary)]">
                  {r.value}
                </span>
                <Badge tone={r.tone}>{r.value}</Badge>
              </div>
            </a>
          ))}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('overview.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('overview.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => navigate('/stats')}>{t('overview.viewStats')}</Button>
          <Button onClick={() => reload()}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
            <span>{t('common.refresh')}</span>
          </Button>
        </div>
      </div>

      {/* Primary Domain Summary Grid: Phones, Accounts, Pages */}
      <div className={`grid grid-cols-1 gap-4 ${dev ? 'xl:grid-cols-3' : 'lg:grid-cols-2'}`}>
        {dev ? (
          <section className={`flex flex-col ${PANEL_CLS}`} data-testid="overview-phones-card">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--fg-primary)]">
                  {t('overview.sectionPhones')}
                </h2>
                <p className="mt-0.5 text-2xl font-semibold tabular-nums text-[var(--fg-primary)]">
                  {dev.total}
                </p>
              </div>
              <a
                href="#/devices"
                onClick={(ev) => {
                  ev.preventDefault();
                  navigate('/devices');
                }}
                className="inline-flex min-h-10 lg:min-h-7 items-center text-[13px] font-medium text-[var(--accent)] hover:underline"
              >
                {t('overview.viewAllPhones')}
              </a>
            </div>
            <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-subtle)]">
              <a
                href="#/devices?status=ONLINE"
                onClick={(ev) => {
                  ev.preventDefault();
                  navigate('/devices?status=ONLINE');
                }}
                className="flex flex-col gap-1 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]"
              >
                <span className="text-xs text-[var(--fg-muted)]">
                  {t('overview.kpi.online')}
                </span>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-semibold tabular-nums text-[var(--status-ok)]">
                    {dev.online}
                  </span>
                  <Badge tone="success">{t('status.ONLINE')}</Badge>
                </div>
              </a>

              <a
                href="#/devices?status=OFFLINE&approval=APPROVED"
                onClick={(ev) => {
                  ev.preventDefault();
                  navigate('/devices?status=OFFLINE&approval=APPROVED');
                }}
                className="flex flex-col gap-1 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]"
              >
                <span className="text-xs text-[var(--fg-muted)]">
                  {t('overview.kpi.offline')}
                </span>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-lg font-semibold tabular-nums ${
                      dev.offline > 0 ? 'text-[var(--status-err)]' : 'text-[var(--fg-primary)]'
                    }`}
                  >
                    {dev.offline}
                  </span>
                  <Badge tone={dev.offline > 0 ? 'danger' : 'neutral'}>
                    {t('status.OFFLINE')}
                  </Badge>
                </div>
              </a>

              <a
                href="#/devices?approval=PENDING"
                onClick={(ev) => {
                  ev.preventDefault();
                  navigate('/devices?approval=PENDING');
                }}
                className="flex flex-col gap-1 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]"
              >
                <span className="text-xs text-[var(--fg-muted)]">
                  {t('overview.kpi.pending')}
                </span>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-lg font-semibold tabular-nums ${
                      dev.pending > 0 ? 'text-[var(--status-warn)]' : 'text-[var(--fg-primary)]'
                    }`}
                  >
                    {dev.pending}
                  </span>
                  <Badge tone={dev.pending > 0 ? 'warning' : 'neutral'}>
                    {t('approval.PENDING')}
                  </Badge>
                </div>
              </a>

              <a
                href="#/devices?outdated=true"
                onClick={(ev) => {
                  ev.preventDefault();
                  navigate('/devices?outdated=true');
                }}
                className="flex flex-col gap-1 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]"
              >
                <span className="text-xs text-[var(--fg-muted)]">
                  {t('overview.kpi.outdated')}
                </span>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-lg font-semibold tabular-nums ${
                      dev.outdated > 0
                        ? 'text-[var(--status-warn)]'
                        : 'text-[var(--fg-primary)]'
                    }`}
                  >
                    {dev.outdated}
                  </span>
                  <Badge tone={dev.outdated > 0 ? 'warning' : 'neutral'}>
                    {t('device.outdatedBadge')}
                  </Badge>
                </div>
              </a>
            </div>
          </section>
        ) : null}

        {renderStatusCard(
          t('overview.sectionAccounts'),
          '/accounts',
          t('overview.viewAllAccounts'),
          acc,
          'overview-accounts-card',
        )}

        {renderStatusCard(
          t('overview.sectionPages'),
          '/pages',
          t('overview.viewAllPages'),
          pg,
          'overview-pages-card',
        )}
      </div>

      {/* Needs Attention + Recent Changes */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={`flex flex-col ${PANEL_CLS}`} data-testid="overview-attention-card">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">{t('overview.attentionTitle')}</h2>
              <Badge tone={attention.length > 0 ? 'warning' : 'success'}>
                {attention.length}
              </Badge>
            </div>
            <a
              href="#/sync"
              onClick={(ev) => {
                ev.preventDefault();
                navigate('/sync');
              }}
              className="inline-flex min-h-10 lg:min-h-7 items-center text-[13px] font-medium text-[var(--accent)] hover:underline"
            >
              {t('nav.sync')}
            </a>
          </div>

          {attention.length === 0 ? (
            <EmptyState
              title={t('overview.attentionClearTitle')}
              description={t('overview.attentionClearDesc')}
            />
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {attention.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.to}`}
                  onClick={(ev) => {
                    ev.preventDefault();
                    navigate(item.to);
                  }}
                  data-attention-item={item.id}
                  className="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 text-[13px] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Badge tone={item.tone}>{item.count}</Badge>
                    <span className="font-medium text-[var(--fg-primary)] truncate">
                      {item.label}
                    </span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--accent)]">
                    <span>{t('overview.viewFilteredList')}</span>
                    <IconChevronRight width={14} height={14} />
                  </span>
                </a>
              ))}
            </div>
          )}
        </section>

        <section className={`flex flex-col ${PANEL_CLS}`} data-testid="overview-recent-changes">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
            <h2 className="text-sm font-semibold">{t('overview.recentActivityTitle')}</h2>
            <a
              href="#/activity"
              onClick={(ev) => {
                ev.preventDefault();
                navigate('/activity');
              }}
              className="inline-flex min-h-10 lg:min-h-7 items-center text-[13px] font-medium text-[var(--accent)] hover:underline"
            >
              {t('overview.viewAllActivity')}
            </a>
          </div>

          {recentActivity.length === 0 ? (
            <EmptyState title={t('overview.recentActivityEmpty')} />
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {recentActivity.map((act) => (
                <div
                  key={act.id}
                  className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between hover:bg-[var(--bg-hover)]"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Badge tone="neutral">{t(`activity.actor.${act.actor_type}`)}</Badge>
                    <span className="text-[13px] font-medium text-[var(--fg-primary)]">
                      {act.actor_name}
                    </span>
                    <code className="font-mono text-xs text-[var(--fg-secondary)]">
                      {act.action}
                    </code>
                    {act.device_id && devicesEnabled ? (
                      <a
                        href={`#/devices/${encodeURIComponent(act.device_id)}`}
                        onClick={(ev) => {
                          ev.preventDefault();
                          navigate(`/devices/${encodeURIComponent(act.device_id!)}`);
                        }}
                        className="font-mono text-xs text-[var(--accent)] hover:underline"
                      >
                        {act.device_id}
                      </a>
                    ) : act.target_id ? (
                      <span className="font-mono text-xs text-[var(--fg-muted)]">
                        {act.target_id}
                      </span>
                    ) : null}
                  </div>
                  <span
                    className="text-xs text-[var(--fg-muted)] tabular-nums shrink-0"
                    title={fmtDateTime(act.at)}
                  >
                    {fmtRelative(act.at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
