import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient, triggerCsvDownload } from '../lib/api.ts';
import { canExportActivity } from '../lib/permissions.ts';
import { buildRoute } from '../lib/router.ts';
import type { Activity, ActorType } from '../types/api.ts';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  Pagination,
  SELECT_CLS,
  TableSkeleton,
} from '../components/ui.tsx';
import { IconDownload, IconRefresh, IconSearch } from '../components/icons.tsx';

function isoToLocalInput(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToUtcIso(localVal: string): string {
  if (!localVal) return '';
  const d = new Date(localVal);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString();
}

export function ActivityScreen() {
  const {
    route,
    navigate,
    session,
    t,
    tError,
    fmtDateTime,
    pushToast,
    subscribeSseBatch,
    subscribeSseReconnect,
  } = useApp();

  const qParam = route.query.get('q') ?? '';
  const actorRaw = route.query.get('actor_type') ?? '';
  const actorParam: ActorType | '' =
    actorRaw === 'user' || actorRaw === 'device' || actorRaw === 'system'
      ? actorRaw
      : '';
  const actionParam = route.query.get('action') ?? '';
  const deviceIdParam = route.query.get('device_id') ?? '';
  const fromParam = route.query.get('from') ?? '';
  const toParam = route.query.get('to') ?? '';
  const pageParam = Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1);
  const sizeRaw = Number.parseInt(route.query.get('page_size') ?? '25', 10) || 25;
  const pageSizeParam = [10, 25, 50, 100].includes(sizeRaw) ? sizeRaw : 25;

  const [qInput, setQInput] = useState(qParam);
  const [actionInput, setActionInput] = useState(actionParam);
  const [deviceIdInput, setDeviceIdInput] = useState(deviceIdParam);

  useEffect(() => setQInput(qParam), [qParam]);
  useEffect(() => setActionInput(actionParam), [actionParam]);
  useEffect(() => setDeviceIdInput(deviceIdParam), [deviceIdParam]);

  const [items, setItems] = useState<Activity[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ msg: string; reqId: string | null } | null>(null);
  const [exporting, setExporting] = useState(false);

  const updateUrl = useCallback(
    (
      overrides: Partial<{
        q: string;
        actor_type: ActorType | '';
        action: string;
        device_id: string;
        from: string;
        to: string;
        page: number;
        page_size: number;
      }>,
      replace = false,
    ) => {
      const nextQ = overrides.q !== undefined ? overrides.q : qParam;
      const nextActor =
        overrides.actor_type !== undefined ? overrides.actor_type : actorParam;
      const nextAction = overrides.action !== undefined ? overrides.action : actionParam;
      const nextDev =
        overrides.device_id !== undefined ? overrides.device_id : deviceIdParam;
      const nextFrom = overrides.from !== undefined ? overrides.from : fromParam;
      const nextTo = overrides.to !== undefined ? overrides.to : toParam;
      const nextPage = overrides.page !== undefined ? overrides.page : pageParam;
      const nextSize =
        overrides.page_size !== undefined ? overrides.page_size : pageSizeParam;

      navigate(
        buildRoute('/activity', {
          q: nextQ || undefined,
          actor_type: nextActor || undefined,
          action: nextAction || undefined,
          device_id: nextDev || undefined,
          from: nextFrom || undefined,
          to: nextTo || undefined,
          page: nextPage > 1 ? nextPage : undefined,
          page_size: nextSize !== 25 ? nextSize : undefined,
        }),
        { replace },
      );
    },
    [
      qParam,
      actorParam,
      actionParam,
      deviceIdParam,
      fromParam,
      toParam,
      pageParam,
      pageSizeParam,
      navigate,
    ],
  );

  // Debounce text filters -> URL
  useEffect(() => {
    const tQ = qInput.trim();
    const tAct = actionInput.trim();
    const tDev = deviceIdInput.trim();
    if (tQ === qParam && tAct === actionParam && tDev === deviceIdParam) return;
    const handle = window.setTimeout(() => {
      updateUrl({ q: tQ, action: tAct, device_id: tDev, page: 1 }, true);
    }, 240);
    return () => window.clearTimeout(handle);
  }, [qInput, actionInput, deviceIdInput, qParam, actionParam, deviceIdParam, updateUrl]);

  const fetchActivity = useCallback(
    async (silent = false, signal?: AbortSignal) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await apiClient.getActivity(
          {
            q: qParam || undefined,
            actor_type: actorParam || undefined,
            action: actionParam || undefined,
            device_id: deviceIdParam || undefined,
            from: fromParam || undefined,
            to: toParam || undefined,
            page: pageParam,
            page_size: pageSizeParam,
          },
          signal,
        );
        setItems(res.items);
        setTotal(res.total);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (err instanceof ApiError && err.status === 401) return;
        setError({
          msg: tError(err),
          reqId: err instanceof ApiError ? err.requestId : null,
        });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [
      qParam,
      actorParam,
      actionParam,
      deviceIdParam,
      fromParam,
      toParam,
      pageParam,
      pageSizeParam,
      tError,
    ],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchActivity(false, ctrl.signal);
    return () => ctrl.abort();
  }, [fetchActivity]);

  useEffect(() => {
    return subscribeSseReconnect(() => {
      void fetchActivity(true);
    });
  }, [subscribeSseReconnect, fetchActivity]);

  useEffect(() => {
    return subscribeSseBatch((patch) => {
      if (patch.activities.length === 0 || pageParam !== 1) return;
      const matching = patch.activities.filter((act) => {
        if (actorParam && act.actor_type !== actorParam) return false;
        if (actionParam && !act.action.toLowerCase().includes(actionParam.toLowerCase())) {
          return false;
        }
        if (deviceIdParam && act.device_id !== deviceIdParam) return false;
        if (qParam) {
          const needle = qParam.toLowerCase();
          const hay = `${act.actor_name} ${act.action} ${act.target_id ?? ''}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });
      if (matching.length === 0) return;
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const fresh = matching.filter((x) => !seen.has(x.id));
        if (fresh.length === 0) return prev;
        setTotal((tot) => tot + fresh.length);
        return [...fresh.reverse(), ...prev].slice(0, pageSizeParam);
      });
    });
  }, [
    subscribeSseBatch,
    pageParam,
    pageSizeParam,
    actorParam,
    actionParam,
    deviceIdParam,
    qParam,
  ]);

  const handleExport = async () => {
    setExporting(true);
    try {
      const { csvText, filename } = await apiClient.exportActivityCsv({
        q: qParam || undefined,
        actor_type: actorParam || undefined,
        action: actionParam || undefined,
        device_id: deviceIdParam || undefined,
        from: fromParam || undefined,
        to: toParam || undefined,
      });
      triggerCsvDownload(csvText, filename);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setExporting(false);
    }
  };

  const allowExport = canExportActivity(session?.user.role);
  const hasFilters =
    Boolean(qParam) ||
    Boolean(actorParam) ||
    Boolean(actionParam) ||
    Boolean(deviceIdParam) ||
    Boolean(fromParam) ||
    Boolean(toParam);

  const fromIdx = total === 0 ? 0 : (pageParam - 1) * pageSizeParam + 1;
  const toIdx = Math.min(total, pageParam * pageSizeParam);
  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('activity.title')}</h1>
          <p className="text-xs text-[var(--fg-muted)]">{t('activity.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {allowExport ? (
            <Button disabled={exporting} onClick={() => void handleExport()}>
              <IconDownload width={14} height={14} />
              <span>{exporting ? t('common.exporting') : t('common.exportCsv')}</span>
            </Button>
          ) : null}
          <Button onClick={() => void fetchActivity(false)} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} />
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className={`p-3 space-y-2.5 ${PANEL_CLS}`}>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative sm:col-span-2">
            <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-[var(--fg-muted)]">
              <IconSearch width={14} height={14} />
            </span>
            <input
              type="search"
              maxLength={100}
              aria-label={t('activity.searchPlaceholder')}
              placeholder={t('activity.searchPlaceholder')}
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              className={`${INPUT_CLS} pl-8`}
            />
          </div>

          <select
            aria-label={t('activity.filterActorType')}
            value={actorParam}
            onChange={(e) =>
              updateUrl({ actor_type: e.target.value as ActorType | '', page: 1 })
            }
            className={SELECT_CLS}
          >
            <option value="">
              {t('activity.filterActorType')}: {t('common.all')}
            </option>
            <option value="user">{t('activity.actor.user')}</option>
            <option value="device">{t('activity.actor.device')}</option>
            <option value="system">{t('activity.actor.system')}</option>
          </select>

          <input
            type="text"
            maxLength={64}
            aria-label={t('activity.filterAction')}
            placeholder={t('activity.actionPlaceholder')}
            value={actionInput}
            onChange={(e) => setActionInput(e.target.value)}
            className={INPUT_CLS}
          />

          <input
            type="text"
            aria-label={t('activity.filterDeviceId')}
            placeholder={t('activity.deviceIdPlaceholder')}
            value={deviceIdInput}
            onChange={(e) => setDeviceIdInput(e.target.value)}
            className={INPUT_CLS}
          />

          <div className="flex items-center gap-1.5 sm:col-span-2 lg:col-span-1">
            {hasFilters ? (
              <Button
                compact
                variant="ghost"
                className="w-full"
                onClick={() => {
                  setQInput('');
                  setActionInput('');
                  setDeviceIdInput('');
                  navigate('/activity');
                }}
              >
                {t('common.resetFilters')}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:w-1/2">
          <div>
            <label
              htmlFor="activity-from"
              className="mb-1 block text-[11px] font-medium text-[var(--fg-muted)]"
            >
              {t('activity.filterFrom')}
            </label>
            <input
              id="activity-from"
              type="datetime-local"
              value={isoToLocalInput(fromParam)}
              onChange={(e) =>
                updateUrl({ from: localInputToUtcIso(e.target.value), page: 1 })
              }
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label
              htmlFor="activity-to"
              className="mb-1 block text-[11px] font-medium text-[var(--fg-muted)]"
            >
              {t('activity.filterTo')}
            </label>
            <input
              id="activity-to"
              type="datetime-local"
              value={isoToLocalInput(toParam)}
              onChange={(e) =>
                updateUrl({ to: localInputToUtcIso(e.target.value), page: 1 })
              }
              className={INPUT_CLS}
            />
          </div>
        </div>
      </div>

      {error ? (
        <ErrorState
          message={error.msg}
          requestId={error.reqId}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void fetchActivity(false)}
        />
      ) : null}

      <div className={PANEL_CLS}>
        {loading && items.length === 0 ? (
          <TableSkeleton rows={6} cols={5} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('activity.emptyTitle')}
            description={t('activity.emptyDesc')}
          />
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--fg-muted)]">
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
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('activity.col.target')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold">
                    {t('activity.col.details')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('common.requestId')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((act) => (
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
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {act.device_id ? (
                        <a
                          href={`#/devices/${encodeURIComponent(act.device_id)}`}
                          onClick={(ev) => {
                            ev.preventDefault();
                            navigate(`/devices/${encodeURIComponent(act.device_id!)}`);
                          }}
                          className="font-mono text-[var(--accent)] hover:underline"
                        >
                          {act.device_id}
                        </a>
                      ) : act.target_id ? (
                        <span className="font-mono text-[var(--fg-secondary)]">
                          {act.target_type ? `${act.target_type}:` : ''}
                          {act.target_id}
                        </span>
                      ) : (
                        <span className="text-[var(--fg-muted)]">{t('common.none')}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {Object.entries(act.details ?? {}).map(([k, v]) => (
                          <span
                            key={k}
                            className="inline-block rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--fg-secondary)]"
                          >
                            {k}={String(v)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[11px] text-[var(--fg-muted)]">
                      {act.request_id ?? t('common.none')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          page={pageParam}
          pageSize={pageSizeParam}
          total={total}
          summaryText={
            total === 0
              ? t('pagination.empty')
              : t('pagination.summary', { from: fromIdx, to: toIdx, total })
          }
          pageOfText={t('pagination.pageOf', { page: pageParam, totalPages })}
          prevLabel={t('pagination.prev')}
          nextLabel={t('pagination.next')}
          perPageFormatter={(sz) => t('pagination.perPage', { size: sz })}
          onPageChange={(nextPage) => updateUrl({ page: nextPage })}
          onPageSizeChange={(nextSize) =>
            updateUrl({ page_size: nextSize, page: 1 })
          }
        />
      </div>
    </div>
  );
}
