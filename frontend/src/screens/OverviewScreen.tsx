import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canAckAlerts, isAdmin } from '../lib/permissions.ts';
import { clampPercent, formatBytes } from '../lib/version.ts';
import type {
  Activity,
  Alert,
  Backup,
  MetricSample,
  Overview,
} from '../types/api.ts';
import {
  HourlyBarChart,
  MeterBar,
  TimeSeriesChart,
} from '../components/SvgCharts.tsx';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  Skeleton,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

export function OverviewScreen() {
  const {
    session,
    devicesEnabled,
    navigate,
    t,
    tError,
    fmtShortTime,
    fmtRelative,
    fmtDateTime,
    pushToast,
    subscribeSseBatch,
    subscribeSseReconnect,
  } = useApp();

  const adminRole = isAdmin(session?.user.role);
  const allowAck = canAckAlerts(session?.user.role);

  const [overview, setOverview] = useState<Overview | null>(null);
  const [recentMetrics, setRecentMetrics] = useState<MetricSample[]>([]);
  const [openAlerts, setOpenAlerts] = useState<Alert[]>([]);
  const [recentActivity, setRecentActivity] = useState<Activity[]>([]);
  const [latestBackup, setLatestBackup] = useState<Backup | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const [ackingId, setAckingId] = useState<string | null>(null);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setLoadErr(null);
      try {
        const [ov, metricsRes, alertsRes, activityRes, backupsRes] =
          await Promise.all([
            apiClient.getOverview(),
            apiClient.getSystemMetrics('1h'),
            apiClient.getAlerts({ state: 'OPEN', page: 1, page_size: 6 }),
            apiClient.getActivity({ page: 1, page_size: 6 }),
            adminRole
              ? apiClient.getBackups().catch(() => ({ items: [] as Backup[] }))
              : Promise.resolve({ items: [] as Backup[] }),
          ]);
        setOverview(ov);
        setRecentMetrics(metricsRes.items);
        setOpenAlerts(alertsRes.items);
        setRecentActivity(activityRes.items);
        setLatestBackup(backupsRes.items[0] ?? null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        setLoadErr(err);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [adminRole],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    return subscribeSseReconnect(() => {
      void loadData(true);
    });
  }, [subscribeSseReconnect, loadData]);

  useEffect(() => {
    return subscribeSseBatch((patch) => {
      if (patch.overview) {
        setOverview(patch.overview);
      } else if (patch.metricsSample) {
        const sample = patch.metricsSample;
        setOverview((prev) => (prev ? { ...prev, metrics: sample } : prev));
      }

      if (patch.metricsSample) {
        const sample = patch.metricsSample;
        setRecentMetrics((prev) => [...prev, sample].slice(-120));
      }

      if (patch.alerts.size > 0) {
        setOpenAlerts((prev) => {
          const map = new Map(prev.map((a) => [a.id, a]));
          for (const updated of patch.alerts.values()) {
            if (updated.state === 'OPEN') {
              map.set(updated.id, updated);
            } else {
              map.delete(updated.id);
            }
          }
          return Array.from(map.values())
            .sort((a, b) => b.opened_at.localeCompare(a.opened_at))
            .slice(0, 6);
        });
      }

      if (patch.activities.length > 0) {
        setRecentActivity((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          const fresh = patch.activities.filter((x) => !seen.has(x.id));
          if (fresh.length === 0) return prev;
          return [...fresh.reverse(), ...prev].slice(0, 6);
        });
      }
    });
  }, [subscribeSseBatch]);

  const handleAck = async (alertId: string) => {
    setAckingId(alertId);
    try {
      await apiClient.ackAlert(alertId);
      setOpenAlerts((prev) => prev.filter((a) => a.id !== alertId));
      setOverview((prev) =>
        prev
          ? { ...prev, alerts_open: Math.max(0, prev.alerts_open - 1) }
          : prev,
      );
      pushToast({ kind: 'success', message: t('alerts.ackedToast') });
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setAckingId(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="space-y-5" role="status" aria-busy="true">
        <div className="flex items-center justify-between">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className={`p-4 ${PANEL_CLS}`}>
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-3 h-7 w-16" />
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
        <h1 className="text-lg font-semibold">{t('overview.title')}</h1>
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void loadData(false)}
        />
      </div>
    );
  }

  if (!overview) return null;

  const devSummary = devicesEnabled ? overview.devices : null;
  const m = overview.metrics;
  const memPct =
    m && m.mem_total_mb > 0 ? (m.mem_used_mb / m.mem_total_mb) * 100 : 0;
  const diskPct =
    m && m.disk_total_gb > 0 ? (m.disk_used_gb / m.disk_total_gb) * 100 : 0;

  const cpuSeries = recentMetrics.map((s) => ({
    xLabel: fmtShortTime(s.at),
    value: s.cpu_percent,
  }));
  const memSeries = recentMetrics.map((s) => ({
    xLabel: fmtShortTime(s.at),
    value:
      s.mem_total_mb > 0
        ? Math.round((s.mem_used_mb / s.mem_total_mb) * 1000) / 10
        : 0,
  }));
  const diskSeries = recentMetrics.map((s) => ({
    xLabel: fmtShortTime(s.at),
    value:
      s.disk_total_gb > 0
        ? Math.round((s.disk_used_gb / s.disk_total_gb) * 1000) / 10
        : 0,
  }));
  const loadSeries = recentMetrics.map((s) => ({
    xLabel: fmtShortTime(s.at),
    value: s.load1,
  }));

  const renderOpenAlertsSection = () => (
    <section className={`flex flex-col ${PANEL_CLS}`}>
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">{t('overview.openAlertsTitle')}</h2>
          <Badge tone={overview.alerts_open > 0 ? 'danger' : 'neutral'}>
            {overview.alerts_open}
          </Badge>
        </div>
        <a
          href="#/alerts"
          onClick={(ev) => {
            ev.preventDefault();
            navigate('/alerts');
          }}
          className="inline-flex min-h-10 lg:min-h-7 items-center text-[13px] font-medium text-[var(--accent)] hover:underline"
        >
          {t('overview.viewAllAlerts')}
        </a>
      </div>

      {openAlerts.length === 0 ? (
        <EmptyState title={t('overview.openAlertsEmpty')} />
      ) : (
        <div className="divide-y divide-[var(--border-subtle)]">
          {openAlerts.map((al) => (
            <div
              key={al.id}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between hover:bg-[var(--bg-hover)]"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={al.severity === 'critical' ? 'danger' : 'warning'}>
                    {t(`alerts.severity.${al.severity}`)}
                  </Badge>
                  <span className="text-[13px] font-medium text-[var(--fg-primary)]">
                    {t(`alerts.type.${al.type}`)}
                  </span>
                  {al.value !== null ? (
                    <span className="font-mono text-xs text-[var(--fg-muted)] tabular-nums">
                      ({Math.round(al.value * 10) / 10}%)
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--fg-muted)]">
                  {al.device_id && devicesEnabled ? (
                    <a
                      href={`#/devices/${encodeURIComponent(al.device_id)}`}
                      onClick={(ev) => {
                        ev.preventDefault();
                        navigate(`/devices/${encodeURIComponent(al.device_id!)}`);
                      }}
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      {al.device_name || al.device_id}
                    </a>
                  ) : (
                    <span>
                      {al.device_name || al.device_id || t('alerts.hostTarget')}
                    </span>
                  )}
                  <span>·</span>
                  <span className="tabular-nums">{fmtRelative(al.opened_at)}</span>
                </div>
              </div>

              {allowAck ? (
                <Button
                  compact
                  disabled={ackingId === al.id}
                  onClick={() => void handleAck(al.id)}
                  className="self-start sm:self-auto"
                >
                  {t('alerts.ackBtn')}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </section>
  );

  const renderRecentActivitySection = () => (
    <section className={`flex flex-col ${PANEL_CLS}`}>
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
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
              className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between hover:bg-[var(--bg-hover)]"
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
  );

  // SERVER-ONLY DASHBOARD MODE (Session.modules.devices === false or Overview.devices === null)
  if (!devSummary) {
    return (
      <div className="space-y-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">{t('overview.title')}</h1>
            <p className="text-[13px] text-[var(--fg-muted)]">
              {t('overview.subtitleServer')}
            </p>
          </div>
          <Button onClick={() => void loadData(false)} className="self-start sm:self-auto">
            <IconRefresh width={14} height={14} />
            <span>{t('common.refresh')}</span>
          </Button>
        </div>

        {/* Server Console KPI Strip */}
        <div
          className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
            adminRole ? 'xl:grid-cols-5' : 'xl:grid-cols-4'
          }`}
        >
          <a
            href="#/system"
            onClick={(ev) => {
              ev.preventDefault();
              navigate('/system');
            }}
            className={`block p-4 transition-colors hover:border-[var(--border-strong)] ${PANEL_CLS}`}
          >
            <p className="text-xs font-medium text-[var(--fg-muted)]">{t('system.cpu')}</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-[var(--fg-primary)]">
              {m ? `${m.cpu_percent.toFixed(1)}%` : t('common.none')}
            </p>
            <p className="mt-1 text-xs text-[var(--fg-muted)] tabular-nums">
              {m ? `Load 1m: ${m.load1.toFixed(2)}` : t('overview.hostEmpty')}
            </p>
          </a>

          <a
            href="#/system"
            onClick={(ev) => {
              ev.preventDefault();
              navigate('/system');
            }}
            className={`block p-4 transition-colors hover:border-[var(--border-strong)] ${PANEL_CLS}`}
          >
            <p className="text-xs font-medium text-[var(--fg-muted)]">
              {t('system.memory')}
            </p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-[var(--fg-primary)]">
              {m ? `${Math.round(memPct)}%` : t('common.none')}
            </p>
            <p className="mt-1 text-xs text-[var(--fg-muted)] tabular-nums">
              {m
                ? `${(m.mem_used_mb / 1024).toFixed(1)} / ${(m.mem_total_mb / 1024).toFixed(1)} GB`
                : t('overview.hostEmpty')}
            </p>
          </a>

          <a
            href="#/system"
            onClick={(ev) => {
              ev.preventDefault();
              navigate('/system');
            }}
            className={`block p-4 transition-colors hover:border-[var(--border-strong)] ${PANEL_CLS}`}
          >
            <p className="text-xs font-medium text-[var(--fg-muted)]">{t('system.disk')}</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-[var(--fg-primary)]">
              {m ? `${Math.round(diskPct)}%` : t('common.none')}
            </p>
            <p className="mt-1 text-xs text-[var(--fg-muted)] tabular-nums">
              {m
                ? `${m.disk_used_gb.toFixed(1)} / ${m.disk_total_gb.toFixed(1)} GB`
                : t('overview.hostEmpty')}
            </p>
          </a>

          <a
            href="#/alerts?state=OPEN"
            onClick={(ev) => {
              ev.preventDefault();
              navigate('/alerts?state=OPEN');
            }}
            className={`block p-4 transition-colors hover:border-[var(--border-strong)] ${PANEL_CLS}`}
          >
            <p className="text-xs font-medium text-[var(--fg-muted)]">
              {t('overview.kpi.openAlerts')}
            </p>
            <p
              className={`mt-1.5 text-2xl font-semibold tabular-nums ${
                overview.alerts_open > 0
                  ? 'text-[var(--status-err)]'
                  : 'text-[var(--fg-primary)]'
              }`}
            >
              {overview.alerts_open}
            </p>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">
              {t('overview.viewAllAlerts')}
            </p>
          </a>

          {adminRole ? (
            <a
              href="#/backups"
              onClick={(ev) => {
                ev.preventDefault();
                navigate('/backups');
              }}
              data-testid="overview-latest-backup"
              className={`block p-4 transition-colors hover:border-[var(--border-strong)] ${PANEL_CLS}`}
            >
              <p className="text-xs font-medium text-[var(--fg-muted)]">
                {t('overview.kpi.latestBackup')}
              </p>
              <p className="mt-1.5 text-lg font-semibold tabular-nums text-[var(--fg-primary)] truncate">
                {latestBackup
                  ? fmtRelative(latestBackup.created_at)
                  : t('overview.kpi.noBackupYet')}
              </p>
              <p className="mt-1 text-xs text-[var(--fg-muted)] tabular-nums truncate">
                {latestBackup
                  ? `${formatBytes(latestBackup.size_bytes)} · ${latestBackup.name}`
                  : t('overview.manageBackups')}
              </p>
            </a>
          ) : null}
        </div>

        {/* Host Telemetry Meter Strip */}
        <section className={`p-4 ${PANEL_CLS}`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t('overview.hostTitle')}</h2>
            <a
              href="#/system"
              onClick={(ev) => {
                ev.preventDefault();
                navigate('/system');
              }}
              className="inline-flex min-h-10 lg:min-h-7 items-center text-[13px] font-medium text-[var(--accent)] hover:underline"
            >
              {t('overview.viewMetrics')}
            </a>
          </div>
          {m ? (
            <div className="grid gap-4 md:grid-cols-3">
              <MeterBar
                label="CPU"
                valueText={`${m.cpu_percent.toFixed(1)}%`}
                percent={m.cpu_percent}
                subText={`Load 1m: ${m.load1.toFixed(2)}`}
              />
              <MeterBar
                label="RAM"
                valueText={`${(m.mem_used_mb / 1024).toFixed(1)} / ${(m.mem_total_mb / 1024).toFixed(1)} GB (${Math.round(memPct)}%)`}
                percent={memPct}
                subText={t('system.swap', { mb: m.swap_used_mb })}
              />
              <MeterBar
                label={t('system.disk')}
                valueText={`${m.disk_used_gb.toFixed(1)} / ${m.disk_total_gb.toFixed(1)} GB (${Math.round(diskPct)}%)`}
                percent={diskPct}
                subText={t('system.lastSample', { time: fmtRelative(m.at) })}
              />
            </div>
          ) : (
            <p className="py-6 text-center text-[13px] text-[var(--fg-muted)]">
              {t('overview.hostEmpty')}
            </p>
          )}
        </section>

        {/* Recent Host Resource History (CPU / Memory / Disk / Load) */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">{t('overview.hostHistoryTitle')}</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className={`p-4 ${PANEL_CLS}`}>
              <h3 className="mb-2 text-[13px] font-semibold">{t('system.cpu')} (%)</h3>
              <TimeSeriesChart
                data={cpuSeries}
                title={t('system.cpu')}
                unit="%"
                fixedMin={0}
                fixedMax={100}
                emptyText={t('system.empty')}
              />
            </div>
            <div className={`p-4 ${PANEL_CLS}`}>
              <h3 className="mb-2 text-[13px] font-semibold">{t('system.memory')} (%)</h3>
              <TimeSeriesChart
                data={memSeries}
                title={t('system.memory')}
                unit="%"
                fixedMin={0}
                fixedMax={100}
                emptyText={t('system.empty')}
              />
            </div>
            <div className={`p-4 ${PANEL_CLS}`}>
              <h3 className="mb-2 text-[13px] font-semibold">{t('system.disk')} (%)</h3>
              <TimeSeriesChart
                data={diskSeries}
                title={t('system.disk')}
                unit="%"
                fixedMin={0}
                fixedMax={100}
                emptyText={t('system.empty')}
              />
            </div>
            <div className={`p-4 ${PANEL_CLS}`}>
              <h3 className="mb-2 text-[13px] font-semibold">{t('system.load')}</h3>
              <TimeSeriesChart
                data={loadSeries}
                title={t('system.load')}
                fixedMin={0}
                emptyText={t('system.empty')}
                formatValue={(v) => v.toFixed(2)}
              />
            </div>
          </div>
        </section>

        {/* Open Alerts + Recent Activity */}
        <div className="grid gap-4 lg:grid-cols-2">
          {renderOpenAlertsSection()}
          {renderRecentActivitySection()}
        </div>
      </div>
    );
  }

  // SERVER + ENABLED DEVICES MODULE MODE
  const approvedCount = devSummary.online + devSummary.offline;
  const onlinePct =
    approvedCount > 0
      ? clampPercent((devSummary.online / approvedCount) * 100)
      : 0;

  const totalEvents24h = overview.events_24h.reduce((sum, b) => sum + b.count, 0);
  const hourlyBars = overview.events_24h.map((b) => ({
    label: fmtShortTime(b.hour),
    count: b.count,
  }));

  const totalVersionDevices = overview.versions.reduce((sum, v) => sum + v.count, 0);

  const kpis: Array<{
    label: string;
    value: number;
    hint?: string;
    to: string;
    tone?: 'ok' | 'warn' | 'err';
  }> = [
    {
      label: t('overview.kpi.total'),
      value: devSummary.total,
      hint: t('overview.kpi.totalHint'),
      to: '/devices',
    },
    {
      label: t('overview.kpi.online'),
      value: devSummary.online,
      to: '/devices?status=ONLINE',
      tone: 'ok',
    },
    {
      label: t('overview.kpi.offline'),
      value: devSummary.offline,
      to: '/devices?status=OFFLINE&approval=APPROVED',
      tone: devSummary.offline > 0 ? 'warn' : undefined,
    },
    {
      label: t('overview.kpi.pending'),
      value: devSummary.pending,
      to: '/devices?approval=PENDING',
      tone: devSummary.pending > 0 ? 'warn' : undefined,
    },
    {
      label: t('overview.kpi.outdated'),
      value: devSummary.outdated,
      to: '/devices?outdated=true',
      tone: devSummary.outdated > 0 ? 'warn' : undefined,
    },
    {
      label: t('overview.kpi.openAlerts'),
      value: overview.alerts_open,
      to: '/alerts?state=OPEN',
      tone: overview.alerts_open > 0 ? 'err' : undefined,
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('overview.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">
            {t('overview.subtitleWithDevices')}
          </p>
        </div>
        <Button onClick={() => void loadData(false)} className="self-start sm:self-auto">
          <IconRefresh width={14} height={14} />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {kpis.map((item) => {
          let valColor = 'text-[var(--fg-primary)]';
          if (item.tone === 'ok') valColor = 'text-[var(--status-ok)]';
          if (item.tone === 'warn') valColor = 'text-[var(--status-warn)]';
          if (item.tone === 'err') valColor = 'text-[var(--status-err)]';

          return (
            <a
              key={item.label}
              href={`#${item.to}`}
              onClick={(ev) => {
                ev.preventDefault();
                navigate(item.to);
              }}
              className={`block p-3.5 transition-colors hover:border-[var(--border-strong)] ${PANEL_CLS}`}
            >
              <p className="text-xs font-medium text-[var(--fg-muted)] truncate">
                {item.label}
              </p>
              <p className={`mt-1.5 text-2xl font-semibold tabular-nums ${valColor}`}>
                {item.value}
              </p>
              {item.hint ? (
                <p className="mt-1 text-xs text-[var(--fg-muted)] truncate">
                  {item.hint}
                </p>
              ) : null}
            </a>
          );
        })}
      </div>

      {/* Online / Offline Ratio Bar + Admin Latest Backup Strip */}
      <div className={`grid gap-4 ${adminRole ? 'lg:grid-cols-3' : 'grid-cols-1'}`}>
        <section className={`p-4 ${adminRole ? 'lg:col-span-2' : ''} ${PANEL_CLS}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <span className="font-semibold text-[var(--fg-primary)]">
              {t('overview.availabilityTitle')}
            </span>
            <span className="tabular-nums text-[var(--fg-secondary)]">
              {t('overview.onlineRatio', {
                online: devSummary.online,
                offline: devSummary.offline,
              })}{' '}
              ({Math.round(onlinePct)}%)
            </span>
          </div>
          <svg
            viewBox="0 0 400 8"
            preserveAspectRatio="none"
            className="mt-2.5 h-2 w-full rounded-sm overflow-hidden"
            role="img"
            aria-label={t('overview.availabilityTitle')}
          >
            <rect x="0" y="0" width="400" height="8" fill="var(--bg-subtle)" />
            <rect
              x="0"
              y="0"
              width={Math.round((onlinePct / 100) * 400 * 10) / 10}
              height="8"
              fill="var(--status-ok)"
            />
          </svg>
        </section>

        {adminRole ? (
          <a
            href="#/backups"
            onClick={(ev) => {
              ev.preventDefault();
              navigate('/backups');
            }}
            data-testid="overview-latest-backup"
            className={`p-4 flex flex-col justify-between transition-colors hover:border-[var(--border-strong)] ${PANEL_CLS}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--fg-muted)]">
                {t('overview.kpi.latestBackup')}
              </span>
              <span className="text-xs font-medium text-[var(--accent)]">
                {t('overview.manageBackups')}
              </span>
            </div>
            <p className="mt-1 text-[13px] font-semibold text-[var(--fg-primary)] truncate">
              {latestBackup
                ? `${fmtRelative(latestBackup.created_at)} · ${formatBytes(latestBackup.size_bytes)}`
                : t('overview.kpi.noBackupYet')}
            </p>
          </a>
        ) : null}
      </div>

      {/* Events 24h Chart + Host Resource Meters */}
      <div className="grid gap-4 lg:grid-cols-3">
        <section className={`p-4 lg:col-span-2 ${PANEL_CLS}`}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t('overview.events24hTitle')}</h2>
            <span className="text-xs text-[var(--fg-muted)] tabular-nums">
              {t('overview.events24hTotal', { count: totalEvents24h })}
            </span>
          </div>
          <HourlyBarChart
            data={hourlyBars}
            title={t('overview.events24hTitle')}
            emptyText={t('overview.events24hEmpty')}
          />
        </section>

        <section className={`p-4 flex flex-col justify-between ${PANEL_CLS}`}>
          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{t('overview.hostTitle')}</h2>
              <a
                href="#/system"
                onClick={(ev) => {
                  ev.preventDefault();
                  navigate('/system');
                }}
                className="inline-flex min-h-10 lg:min-h-7 items-center text-[13px] font-medium text-[var(--accent)] hover:underline"
              >
                {t('overview.viewMetrics')}
              </a>
            </div>
            {m ? (
              <div className="space-y-3.5">
                <MeterBar
                  label="CPU"
                  valueText={`${m.cpu_percent.toFixed(1)}%`}
                  percent={m.cpu_percent}
                  subText={`Load 1m: ${m.load1.toFixed(2)}`}
                />
                <MeterBar
                  label="RAM"
                  valueText={`${(m.mem_used_mb / 1024).toFixed(1)} / ${(m.mem_total_mb / 1024).toFixed(1)} GB (${Math.round(memPct)}%)`}
                  percent={memPct}
                  subText={t('system.swap', { mb: m.swap_used_mb })}
                />
                <MeterBar
                  label={t('system.disk')}
                  valueText={`${m.disk_used_gb.toFixed(1)} / ${m.disk_total_gb.toFixed(1)} GB (${Math.round(diskPct)}%)`}
                  percent={diskPct}
                />
              </div>
            ) : (
              <p className="py-8 text-center text-[13px] text-[var(--fg-muted)]">
                {t('overview.hostEmpty')}
              </p>
            )}
          </div>
          {m ? (
            <p className="mt-3 pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--fg-muted)]">
              {t('system.lastSample', { time: fmtRelative(m.at) })}
            </p>
          ) : null}
        </section>
      </div>

      {/* Version Distribution + Open Alerts + Recent Activity */}
      <div className="grid gap-4 lg:grid-cols-3">
        <section className={`p-4 ${PANEL_CLS}`}>
          <h2 className="mb-3 text-sm font-semibold">{t('overview.versionsTitle')}</h2>
          {overview.versions.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-[var(--fg-muted)]">
              {t('overview.versionsEmpty')}
            </p>
          ) : (
            <div className="space-y-3">
              {overview.versions.map((ver) => {
                const pct =
                  totalVersionDevices > 0
                    ? clampPercent((ver.count / totalVersionDevices) * 100)
                    : 0;
                return (
                  <div key={ver.app_version} className="space-y-1">
                    <div className="flex items-center justify-between text-[13px] tabular-nums">
                      <span className="font-mono font-medium text-[var(--fg-primary)]">
                        v{ver.app_version}
                      </span>
                      <span className="text-xs text-[var(--fg-muted)]">
                        {ver.count} ({Math.round(pct)}%)
                      </span>
                    </div>
                    <svg
                      viewBox="0 0 200 6"
                      preserveAspectRatio="none"
                      className="h-2 w-full rounded-sm overflow-hidden"
                      role="img"
                      aria-label={`v${ver.app_version}: ${ver.count}`}
                    >
                      <rect x="0" y="0" width="200" height="6" fill="var(--bg-subtle)" />
                      <rect
                        x="0"
                        y="0"
                        width={Math.round((pct / 100) * 200 * 10) / 10}
                        height="6"
                        fill="var(--accent)"
                      />
                    </svg>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div className="lg:col-span-2 grid gap-4 md:grid-cols-2">
          {renderOpenAlertsSection()}
          {renderRecentActivitySection()}
        </div>
      </div>
    </div>
  );
}
