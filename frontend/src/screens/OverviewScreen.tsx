import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canAckAlerts } from '../lib/permissions.ts';
import { clampPercent } from '../lib/version.ts';
import type { Alert, Overview } from '../types/api.ts';
import { HourlyBarChart, MeterBar } from '../components/SvgCharts.tsx';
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
    navigate,
    t,
    tError,
    fmtShortTime,
    fmtRelative,
    pushToast,
    subscribeSseBatch,
    subscribeSseReconnect,
  } = useApp();

  const [overview, setOverview] = useState<Overview | null>(null);
  const [openAlerts, setOpenAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ msg: string; reqId: string | null } | null>(null);
  const [ackingId, setAckingId] = useState<string | null>(null);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const [ov, alertsRes] = await Promise.all([
          apiClient.getOverview(),
          apiClient.getAlerts({ state: 'OPEN', page: 1, page_size: 6 }),
        ]);
        setOverview(ov);
        setOpenAlerts(alertsRes.items);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        setError({
          msg: tError(err),
          reqId: err instanceof ApiError ? err.requestId : null,
        });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [tError],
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

  const allowAck = canAckAlerts(session?.user.role);

  if (loading && !overview) {
    return (
      <div className="space-y-5" role="status" aria-busy="true">
        <div className="flex items-center justify-between">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className={`p-3.5 ${PANEL_CLS}`}>
              <Skeleton className="h-3 w-20" />
              <Skeleton className="mt-2.5 h-7 w-14" />
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <div className={`p-4 lg:col-span-2 ${PANEL_CLS}`}>
            <Skeleton className="h-44 w-full" />
          </div>
          <div className={`p-4 ${PANEL_CLS}`}>
            <Skeleton className="h-44 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (error && !overview) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold">{t('overview.title')}</h1>
        <ErrorState
          message={error.msg}
          requestId={error.reqId}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void loadData(false)}
        />
      </div>
    );
  }

  if (!overview) return null;

  const approvedCount = overview.devices.online + overview.devices.offline;
  const onlinePct =
    approvedCount > 0
      ? clampPercent((overview.devices.online / approvedCount) * 100)
      : 0;

  const totalEvents24h = overview.events_24h.reduce((sum, b) => sum + b.count, 0);
  const hourlyBars = overview.events_24h.map((b) => ({
    label: fmtShortTime(b.hour),
    count: b.count,
  }));

  const totalVersionDevices = overview.versions.reduce((sum, v) => sum + v.count, 0);
  const m = overview.metrics;
  const memPct =
    m && m.mem_total_mb > 0 ? (m.mem_used_mb / m.mem_total_mb) * 100 : 0;
  const diskPct =
    m && m.disk_total_gb > 0 ? (m.disk_used_gb / m.disk_total_gb) * 100 : 0;

  const kpis: Array<{
    label: string;
    value: number;
    hint?: string;
    to: string;
    tone?: 'ok' | 'warn' | 'err';
  }> = [
    {
      label: t('overview.kpi.total'),
      value: overview.devices.total,
      hint: t('overview.kpi.totalHint'),
      to: '/devices',
    },
    {
      label: t('overview.kpi.online'),
      value: overview.devices.online,
      to: '/devices?status=ONLINE',
      tone: 'ok',
    },
    {
      label: t('overview.kpi.offline'),
      value: overview.devices.offline,
      to: '/devices?status=OFFLINE&approval=APPROVED',
      tone: overview.devices.offline > 0 ? 'warn' : undefined,
    },
    {
      label: t('overview.kpi.pending'),
      value: overview.devices.pending,
      to: '/devices?approval=PENDING',
      tone: overview.devices.pending > 0 ? 'warn' : undefined,
    },
    {
      label: t('overview.kpi.outdated'),
      value: overview.devices.outdated,
      to: '/devices?outdated=true',
      tone: overview.devices.outdated > 0 ? 'warn' : undefined,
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
      {/* Page Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('overview.title')}</h1>
          <p className="text-xs text-[var(--fg-muted)]">{t('overview.subtitle')}</p>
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
                <p className="mt-1 text-[11px] text-[var(--fg-muted)] truncate">
                  {item.hint}
                </p>
              ) : null}
            </a>
          );
        })}
      </div>

      {/* Online / Offline Ratio Bar */}
      <section className={`p-4 ${PANEL_CLS}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[var(--fg-primary)]">
            {t('overview.availabilityTitle')}
          </span>
          <span className="tabular-nums text-[var(--fg-secondary)]">
            {t('overview.onlineRatio', {
              online: overview.devices.online,
              offline: overview.devices.offline,
            })}{' '}
            ({Math.round(onlinePct)}%)
          </span>
        </div>
        <svg
          viewBox="0 0 400 8"
          preserveAspectRatio="none"
          className="mt-2 h-2 w-full rounded-sm overflow-hidden"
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
                className="inline-flex min-h-10 lg:min-h-6 items-center text-xs font-medium text-[var(--accent)] hover:underline"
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
                  label="Disk"
                  valueText={`${m.disk_used_gb.toFixed(1)} / ${m.disk_total_gb.toFixed(1)} GB (${Math.round(diskPct)}%)`}
                  percent={diskPct}
                />
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-[var(--fg-muted)]">
                {t('overview.hostEmpty')}
              </p>
            )}
          </div>
          {m ? (
            <p className="mt-3 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--fg-muted)]">
              {t('system.lastSample', { time: fmtRelative(m.at) })}
            </p>
          ) : null}
        </section>
      </div>

      {/* Version Distribution + Open Alerts */}
      <div className="grid gap-4 lg:grid-cols-3">
        <section className={`p-4 ${PANEL_CLS}`}>
          <h2 className="mb-3 text-sm font-semibold">{t('overview.versionsTitle')}</h2>
          {overview.versions.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--fg-muted)]">
              {t('overview.versionsEmpty')}
            </p>
          ) : (
            <div className="space-y-2.5">
              {overview.versions.map((ver) => {
                const pct =
                  totalVersionDevices > 0
                    ? clampPercent((ver.count / totalVersionDevices) * 100)
                    : 0;
                return (
                  <div key={ver.app_version} className="space-y-1">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="font-mono font-medium text-[var(--fg-primary)]">
                        v{ver.app_version}
                      </span>
                      <span className="text-[var(--fg-muted)]">
                        {ver.count} ({Math.round(pct)}%)
                      </span>
                    </div>
                    <svg
                      viewBox="0 0 200 6"
                      preserveAspectRatio="none"
                      className="h-1.5 w-full rounded-sm overflow-hidden"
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

        <section className={`lg:col-span-2 flex flex-col ${PANEL_CLS}`}>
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
              className="text-xs font-medium text-[var(--accent)] hover:underline"
            >
              {t('overview.viewAllAlerts')}
            </a>
          </div>

          {openAlerts.length === 0 ? (
            <EmptyState title={t('overview.openAlertsEmpty')} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--fg-muted)]">
                  <tr>
                    <th className="px-4 py-2 font-semibold">{t('alerts.col.severity')}</th>
                    <th className="px-4 py-2 font-semibold">{t('alerts.col.type')}</th>
                    <th className="px-4 py-2 font-semibold">{t('alerts.col.target')}</th>
                    <th className="px-4 py-2 font-semibold">{t('alerts.col.openedAt')}</th>
                    {allowAck ? (
                      <th className="px-4 py-2 text-right font-semibold">
                        {t('common.actions')}
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {openAlerts.map((al) => (
                    <tr key={al.id} className="hover:bg-[var(--bg-hover)]">
                      <td className="px-4 py-2.5">
                        <Badge tone={al.severity === 'critical' ? 'danger' : 'warning'}>
                          {t(`alerts.severity.${al.severity}`)}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 font-medium text-[var(--fg-primary)] whitespace-nowrap">
                        {t(`alerts.type.${al.type}`)}
                        {al.value !== null ? (
                          <span className="ml-1.5 font-mono text-[var(--fg-muted)] tabular-nums">
                            ({Math.round(al.value * 10) / 10}%)
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {al.device_id ? (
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
                          <span className="text-[var(--fg-secondary)]">
                            {t('alerts.hostTarget')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[var(--fg-muted)] tabular-nums whitespace-nowrap">
                        {fmtRelative(al.opened_at)}
                      </td>
                      {allowAck ? (
                        <td className="px-4 py-2 text-right">
                          <Button
                            compact
                            disabled={ackingId === al.id}
                            onClick={() => void handleAck(al.id)}
                          >
                            {t('alerts.ackBtn')}
                          </Button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
