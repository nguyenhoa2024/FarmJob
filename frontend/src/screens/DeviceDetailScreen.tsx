import { useCallback, useState, type FormEvent } from 'react';
import { hasDataChange, useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canModifyDevice, canSeeDeviceIp } from '../lib/permissions.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import {
  batteryToPercent,
  formatBattery,
  formatDiskMb,
} from '../lib/version.ts';
import { formatDurationSeconds } from '../lib/importUtils.ts';
import type { Activity, Connection, Device, Group, Heartbeat } from '../types/api.ts';
import { Dialog } from '../components/Dialog.tsx';
import { TimeSeriesChart } from '../components/SvgCharts.tsx';
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  Pagination,
  SELECT_CLS,
  Skeleton,
} from '../components/ui.tsx';
import { IconChevronLeft, IconRefresh } from '../components/icons.tsx';

export function DeviceDetailScreen({ deviceId }: { deviceId: string }) {
  const {
    session,
    devicesEnabled,
    navigate,
    t,
    tError,
    fmtDateTime,
    fmtShortTime,
    fmtRelative,
    pushToast,
  } = useApp();

  const isMobile = useIsMobileLayout();

  const [device, setDevice] = useState<Device | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [heartbeats, setHeartbeats] = useState<Heartbeat[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [connectionsTotal, setConnectionsTotal] = useState(0);
  const [connectionsPage, setConnectionsPage] = useState(1);
  const connectionsPageSize = 10;

  const [activities, setActivities] = useState<Activity[]>([]);
  const [activityTotal, setActivityTotal] = useState(0);
  const [activityPage, setActivityPage] = useState(1);
  const activityPageSize = 15;

  // Dialog states
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editGroupId, setEditGroupId] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editErr, setEditErr] = useState<unknown>(null);

  const [confirmAction, setConfirmAction] = useState<'approve' | 'revoke' | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const fetchAll = useCallback(
    (signal: AbortSignal) =>
      Promise.all([
        apiClient.getDevice(deviceId, signal),
        apiClient.getDeviceHeartbeats(deviceId, 100, signal),
        apiClient.getDeviceConnections(
          deviceId,
          { page: connectionsPage, page_size: connectionsPageSize },
          signal,
        ),
        apiClient.getActivity(
          { device_id: deviceId, page: activityPage, page_size: activityPageSize },
          signal,
        ),
        apiClient.getGroups('device', signal),
      ]),
    [deviceId, connectionsPage, activityPage],
  );

  const { loading, loadErr, reload, view } = useLiveLoad(
    devicesEnabled,
    fetchAll,
    ([dev, hb, conns, act, grpRes]) => {
      setDevice(dev);
      setHeartbeats(hb.items);
      setConnections(conns.items);
      setConnectionsTotal(conns.total);
      setActivities(act.items);
      setActivityTotal(act.total);
      setGroups(grpRes.items);
    },
    (patch) => {
      const updated = patch.devices.get(deviceId);
      if (updated) setDevice(updated);
      if (
        updated ||
        hasDataChange(patch, ['devices', 'groups']) ||
        patch.activities.some((a) => a.device_id === deviceId)
      ) {
        return 600;
      }
      return null;
    },
  );

  if (!devicesEnabled) {
    return null;
  }

  const openEditDialog = () => {
    if (!device) return;
    setEditName(device.name);
    setEditNote(device.note);
    setEditGroupId(device.group_id ?? '');
    setEditErr(null);
    setEditOpen(true);
  };

  const handleSaveEdit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!device) return;
    setEditErr(null);
    setEditSaving(true);
    try {
      const updated = await apiClient.patchDevice(device.id, {
        name: editName.trim(),
        note: editNote,
        group_id: editGroupId === '' ? null : editGroupId,
      });
      setDevice(updated);
      setEditOpen(false);
      pushToast({ kind: 'success', message: t('deviceDetail.savedToast') });
    } catch (err) {
      setEditErr(err);
    } finally {
      setEditSaving(false);
    }
  };

  const handleConfirmApproveOrRevoke = async () => {
    if (!device || !confirmAction) return;
    setActionBusy(true);
    try {
      const updated =
        confirmAction === 'approve'
          ? await apiClient.approveDevice(device.id)
          : await apiClient.revokeDevice(device.id);
      setDevice(updated);
      pushToast({
        kind: 'success',
        message:
          confirmAction === 'approve'
            ? t('deviceDetail.approvedToast')
            : t('deviceDetail.revokedToast'),
      });
      setConfirmAction(null);
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
      setConfirmAction(null);
    } finally {
      setActionBusy(false);
    }
  };

  const role = session?.user.role;
  const allowModify = canModifyDevice(role);
  const showIp = canSeeDeviceIp(role);

  if (loading && !device) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4" role="status" aria-busy="true">
        <Skeleton className="h-6 w-44" />
        <div className={`p-5 ${PANEL_CLS}`}>
          <Skeleton className="h-28 w-full" />
        </div>
        <div className={`p-5 ${PANEL_CLS}`}>
          <Skeleton className="h-44 w-full" />
        </div>
      </div>
    );
  }

  if (loadErr && !device) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
        <h1 className="text-lg font-semibold tracking-tight">{deviceId}</h1>
        <Button onClick={() => navigate('/devices')}>
          <IconChevronLeft width={14} height={14} />
          <span>{t('deviceDetail.back')}</span>
        </Button>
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

  if (!device) return null;

  let approvalTone: 'success' | 'warning' | 'danger' = 'success';
  if (device.approval === 'PENDING') approvalTone = 'warning';
  else if (device.approval === 'REVOKED') approvalTone = 'danger';

  const chronologicalHb = [...heartbeats].reverse();
  const batterySeries = chronologicalHb.map((h) => ({
    xLabel: fmtShortTime(h.received_at),
    value: batteryToPercent(h.battery_level),
  }));
  const diskSeries = chronologicalHb.map((h) => ({
    xLabel: fmtShortTime(h.received_at),
    value:
      h.free_disk_mb !== null && Number.isFinite(h.free_disk_mb)
        ? Math.round((h.free_disk_mb / 1024) * 100) / 100
        : null,
  }));

  const connFrom =
    connectionsTotal === 0 ? 0 : (connectionsPage - 1) * connectionsPageSize + 1;
  const connTo = Math.min(connectionsTotal, connectionsPage * connectionsPageSize);
  const connTotalPages = Math.max(1, Math.ceil(connectionsTotal / connectionsPageSize));

  const actFrom = activityTotal === 0 ? 0 : (activityPage - 1) * activityPageSize + 1;
  const actTo = Math.min(activityTotal, activityPage * activityPageSize);
  const actTotalPages = Math.max(1, Math.ceil(activityTotal / activityPageSize));

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
      {/* Top Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <a
            href="#/devices"
            onClick={(ev) => {
              ev.preventDefault();
              navigate('/devices');
            }}
            className="inline-flex min-h-10 lg:min-h-8 items-center gap-1 text-[13px] font-medium text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
          >
            <IconChevronLeft width={14} height={14} />
            <span>{t('deviceDetail.back')}</span>
          </a>
          <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
            <h1 className="text-lg font-semibold tracking-tight break-words">
              {device.name}
            </h1>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={device.status === 'ONLINE' ? 'success' : 'neutral'}>
                {t(`status.${device.status}`)}
              </Badge>
              <Badge tone={approvalTone}>{t(`approval.${device.approval}`)}</Badge>
              {device.outdated ? (
                <Badge tone="warning">{t('device.outdatedBadge')}</Badge>
              ) : null}
              {device.group_name ? (
                <Badge tone="neutral">{device.group_name}</Badge>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowModify ? (
            <>
              <Button onClick={openEditDialog}>{t('common.edit')}</Button>
              {device.approval === 'PENDING' ? (
                <Button variant="primary" onClick={() => setConfirmAction('approve')}>
                  {t('deviceDetail.approveBtn')}
                </Button>
              ) : null}
              {device.approval === 'PENDING' || device.approval === 'APPROVED' ? (
                <Button variant="danger" onClick={() => setConfirmAction('revoke')}>
                  {t('deviceDetail.revokeBtn')}
                </Button>
              ) : null}
            </>
          ) : null}
          <Button onClick={() => reload()} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      {/* Specifications Grid */}
      <section className={`p-4 ${PANEL_CLS}`}>
        <h2 className="mb-3 text-sm font-semibold">{t('deviceDetail.infoTitle')}</h2>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.installId')}
            </dt>
            <dd className="mt-1 flex items-center gap-2">
              <span className="truncate font-mono text-xs text-[var(--fg-primary)]">
                {device.install_id ?? '—'}
              </span>
              {device.install_id ? (
                <CopyButton
                  value={device.install_id}
                  copyLabel={t('common.copy')}
                  copiedLabel={t('common.copied')}
                />
              ) : null}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.group')}
            </dt>
            <dd className="mt-1 font-medium text-[var(--fg-primary)]">
              {device.group_id && device.group_name ? (
                <a
                  href={`#/devices?group_id=${encodeURIComponent(device.group_id)}`}
                  onClick={(ev) => {
                    ev.preventDefault();
                    navigate(`/devices?group_id=${encodeURIComponent(device.group_id!)}`);
                  }}
                  className="text-[var(--accent)] hover:underline"
                >
                  {device.group_name}
                </a>
              ) : (
                t('common.noGroup')
              )}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.model')}
            </dt>
            <dd className="mt-1 font-medium text-[var(--fg-primary)]">{device.model ?? '—'}</dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.osVersion')}
            </dt>
            <dd className="mt-1 font-mono text-[var(--fg-primary)]">
              {device.os_version ? `iOS ${device.os_version}` : '—'}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.appVersion')}
            </dt>
            <dd className="mt-1 font-mono text-[var(--fg-primary)]">
              {device.app_version ?? '—'}{device.app_build ? ` (${device.app_build})` : ''}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.battery')}
            </dt>
            <dd className="mt-1 font-mono tabular-nums text-[var(--fg-primary)]">
              {formatBattery(device.battery_level)}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.freeDisk')}
            </dt>
            <dd className="mt-1 font-mono tabular-nums text-[var(--fg-primary)]">
              {formatDiskMb(device.free_disk_mb)}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.network')}
            </dt>
            <dd className="mt-1 text-[var(--fg-primary)]">
              {device.network ?? t('common.none')}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.lastIp')}
            </dt>
            <dd className="mt-1 font-mono text-[var(--fg-primary)]">
              {showIp
                ? device.last_ip ?? t('common.none')
                : t('deviceDetail.field.lastIpRedacted')}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.lastSeen')}
            </dt>
            <dd className="mt-1 tabular-nums text-[var(--fg-primary)]">
              {device.last_seen_at
                ? `${fmtDateTime(device.last_seen_at)} (${fmtRelative(device.last_seen_at)})`
                : t('common.never')}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.field.createdAt')}
            </dt>
            <dd className="mt-1 tabular-nums text-[var(--fg-primary)]">
              {fmtDateTime(device.created_at)}
            </dd>
          </div>

          <div className="sm:col-span-2 lg:col-span-4">
            <dt className="text-xs text-[var(--fg-muted)]">
              {t('deviceDetail.noteLabel')}
            </dt>
            <dd className="mt-1 text-[var(--fg-primary)] whitespace-pre-wrap break-words">
              {device.note || t('common.none')}
            </dd>
          </div>
        </dl>
      </section>

      {/* Connection History */}
      <section className={PANEL_CLS} data-testid="device-connections-section" {...view}>
        <div className="border-b border-[var(--border-subtle)] px-4 py-3">
          <h2 className="text-sm font-semibold">{t('deviceDetail.connectionsTitle')}</h2>
          <p className="text-xs text-[var(--fg-muted)]">
            {t('deviceDetail.connectionsSubtitle')}
          </p>
        </div>
        {connections.length === 0 ? (
          <EmptyState title={t('deviceDetail.connectionsEmpty')} />
        ) : isMobile ? (
          <div className="divide-y divide-[var(--border-subtle)]">
            {connections.map((c, idx) => (
              <div key={`${c.started_at}-${idx}`} className="p-3.5 space-y-1.5 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium tabular-nums text-[var(--fg-primary)]">
                    {formatDurationSeconds(c.duration_seconds)}
                  </span>
                  {c.ended_at === null ? (
                    <Badge tone="success">{t('deviceDetail.conn.active')}</Badge>
                  ) : (
                    <span className="text-xs text-[var(--fg-muted)] tabular-nums">
                      {fmtDateTime(c.ended_at)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--fg-muted)] tabular-nums">
                  {t('deviceDetail.conn.startedAt')}: {fmtDateTime(c.started_at)}
                </p>
                <p className="text-xs text-[var(--fg-secondary)] font-mono">
                  v{c.app_version} · {c.network ?? t('common.none')}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                    {t('deviceDetail.conn.startedAt')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('deviceDetail.conn.endedAt')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('deviceDetail.conn.duration')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('deviceDetail.conn.appVersion')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('deviceDetail.conn.network')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {connections.map((c, idx) => (
                  <tr key={`${c.started_at}-${idx}`} className="hover:bg-[var(--bg-hover)]">
                    <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-primary)]">
                      {fmtDateTime(c.started_at)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                      {c.ended_at === null ? (
                        <Badge tone="success">{t('deviceDetail.conn.active')}</Badge>
                      ) : (
                        fmtDateTime(c.ended_at)
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono tabular-nums text-[var(--fg-secondary)]">
                      {formatDurationSeconds(c.duration_seconds)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[var(--fg-secondary)]">
                      {c.app_version}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-[var(--fg-secondary)]">
                      {c.network ?? t('common.none')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {connectionsTotal > connectionsPageSize ? (
          <Pagination
            page={connectionsPage}
            pageSize={connectionsPageSize}
            total={connectionsTotal}
            summaryText={t('pagination.summary', {
              from: connFrom,
              to: connTo,
              total: connectionsTotal,
            })}
            pageOfText={t('pagination.pageOf', {
              page: connectionsPage,
              totalPages: connTotalPages,
            })}
            prevLabel={t('pagination.prev')}
            nextLabel={t('pagination.next')}
            onPageChange={setConnectionsPage}
          />
        ) : null}
      </section>

      {/* Heartbeat History Charts */}
      <section className={`p-4 ${PANEL_CLS}`}>
        <div className="mb-3">
          <h2 className="text-sm font-semibold">{t('deviceDetail.heartbeatsTitle')}</h2>
          <p className="text-[13px] text-[var(--fg-muted)]">
            {t('deviceDetail.heartbeatsSubtitle')}
          </p>
        </div>

        {heartbeats.length === 0 ? (
          <EmptyState title={t('deviceDetail.heartbeatsEmpty')} />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded border border-[var(--border-subtle)] p-3.5">
              <p className="mb-1.5 text-[13px] font-medium text-[var(--fg-secondary)]">
                {t('deviceDetail.chartBattery')}
              </p>
              <TimeSeriesChart
                data={batterySeries}
                title={t('deviceDetail.chartBattery')}
                unit="%"
                fixedMin={0}
                fixedMax={100}
                emptyText={t('deviceDetail.heartbeatsEmpty')}
              />
            </div>

            <div className="rounded border border-[var(--border-subtle)] p-3.5">
              <p className="mb-1.5 text-[13px] font-medium text-[var(--fg-secondary)]">
                {t('deviceDetail.chartDisk')}
              </p>
              <TimeSeriesChart
                data={diskSeries}
                title={t('deviceDetail.chartDisk')}
                unit=" GB"
                fixedMin={0}
                emptyText={t('deviceDetail.heartbeatsEmpty')}
                formatValue={(v) => `${v.toFixed(1)} GB`}
              />
            </div>
          </div>
        )}
      </section>

      {/* Device Activity Log */}
      <section className={PANEL_CLS} {...view}>
        <div className="border-b border-[var(--border-subtle)] px-4 py-3">
          <h2 className="text-sm font-semibold">{t('deviceDetail.activityTitle')}</h2>
        </div>

        {activities.length === 0 ? (
          <EmptyState title={t('deviceDetail.activityEmpty')} />
        ) : isMobile ? (
          <div className="divide-y divide-[var(--border-subtle)]">
            {activities.map((act) => (
              <div key={act.id} className="p-3.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Badge tone="neutral">{t(`activity.actor.${act.actor_type}`)}</Badge>
                    <span className="text-[13px] font-medium">{act.actor_name}</span>
                  </div>
                  <span className="text-xs text-[var(--fg-muted)] tabular-nums">
                    {fmtDateTime(act.at)}
                  </span>
                </div>
                <p className="font-mono text-[13px] text-[var(--fg-primary)]">{act.action}</p>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                    {t('activity.col.at')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('activity.col.actor')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('activity.col.action')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold">{t('activity.col.details')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {activities.map((act) => (
                  <tr key={act.id} className="hover:bg-[var(--bg-hover)]">
                    <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                      {fmtDateTime(act.at)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge tone="neutral">{t(`activity.actor.${act.actor_type}`)}</Badge>
                      <span className="ml-1.5 font-medium text-[var(--fg-primary)]">
                        {act.actor_name}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[var(--fg-primary)]">
                      {act.action}
                    </td>
                    <td className="px-3 py-2.5 text-[var(--fg-secondary)]">
                      {Object.keys(act.details ?? {}).length === 0 ? (
                        <span className="text-[var(--fg-muted)]">{t('common.none')}</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {Object.entries(act.details ?? {}).map(([k, v]) => (
                            <span
                              key={k}
                              className="inline-block rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-xs"
                            >
                              {k}={String(v)}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          page={activityPage}
          pageSize={activityPageSize}
          total={activityTotal}
          summaryText={
            activityTotal === 0
              ? t('pagination.empty')
              : t('pagination.summary', {
                  from: actFrom,
                  to: actTo,
                  total: activityTotal,
                })
          }
          pageOfText={t('pagination.pageOf', {
            page: activityPage,
            totalPages: actTotalPages,
          })}
          prevLabel={t('pagination.prev')}
          nextLabel={t('pagination.next')}
          onPageChange={setActivityPage}
        />
      </section>

      {/* Edit Name / Group / Note Dialog */}
      <Dialog
        open={editOpen}
        title={t('deviceDetail.editTitle')}
        closeLabel={t('common.close')}
        busy={editSaving}
        onClose={() => setEditOpen(false)}
      >
        <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-3">
          {editErr ? (
            <div
              role="alert"
              className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
            >
              {tError(editErr)}
            </div>
          ) : null}

          <div>
            <label
              htmlFor="dev-edit-name"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('deviceDetail.nameLabel')}
            </label>
            <input
              id="dev-edit-name"
              type="text"
              required
              minLength={1}
              maxLength={80}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label
              htmlFor="dev-edit-group"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('deviceDetail.groupLabel')}
            </label>
            <select
              id="dev-edit-group"
              value={editGroupId}
              onChange={(e) => setEditGroupId(e.target.value)}
              className={`${SELECT_CLS} w-full`}
            >
              <option value="">{t('common.noGroup')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="dev-edit-note"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('deviceDetail.noteLabel')}
            </label>
            <textarea
              id="dev-edit-note"
              rows={3}
              maxLength={500}
              placeholder={t('deviceDetail.notePlaceholder')}
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              className={`${INPUT_CLS} py-2`}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button disabled={editSaving} onClick={() => setEditOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={editSaving}>
              {editSaving ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Approve / Revoke Confirm Dialog */}
      <Dialog
        open={confirmAction !== null}
        title={
          confirmAction === 'approve'
            ? t('deviceDetail.approveTitle')
            : t('deviceDetail.revokeTitle')
        }
        description={
          confirmAction === 'approve'
            ? t('deviceDetail.approveDesc', { name: device.name })
            : t('deviceDetail.revokeDesc', { name: device.name })
        }
        closeLabel={t('common.close')}
        busy={actionBusy}
        onClose={() => setConfirmAction(null)}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button disabled={actionBusy} onClick={() => setConfirmAction(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={confirmAction === 'revoke' ? 'danger' : 'primary'}
            disabled={actionBusy}
            onClick={() => void handleConfirmApproveOrRevoke()}
          >
            {confirmAction === 'approve'
              ? t('deviceDetail.approveBtn')
              : t('deviceDetail.revokeBtn')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
