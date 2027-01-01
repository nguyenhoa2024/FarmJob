import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canAckAlerts } from '../lib/permissions.ts';
import { buildRoute } from '../lib/router.ts';
import type { Alert, AlertState, AlertType } from '../types/api.ts';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  Pagination,
  SELECT_CLS,
  TableSkeleton,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

export function AlertsScreen() {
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

  const stateRaw = route.query.get('state') ?? '';
  const stateParam: AlertState | '' =
    stateRaw === 'OPEN' || stateRaw === 'ACKED' || stateRaw === 'RESOLVED'
      ? stateRaw
      : '';
  const typeRaw = route.query.get('type') ?? '';
  const typeParam: AlertType | '' =
    typeRaw === 'DEVICE_OFFLINE' ||
    typeRaw === 'HOST_CPU' ||
    typeRaw === 'HOST_MEMORY' ||
    typeRaw === 'HOST_DISK'
      ? typeRaw
      : '';
  const pageParam = Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1);
  const sizeRaw = Number.parseInt(route.query.get('page_size') ?? '25', 10) || 25;
  const pageSizeParam = [10, 25, 50, 100].includes(sizeRaw) ? sizeRaw : 25;

  const [items, setItems] = useState<Alert[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ msg: string; reqId: string | null } | null>(null);
  const [ackingId, setAckingId] = useState<string | null>(null);

  const updateUrl = useCallback(
    (overrides: Partial<{ state: AlertState | ''; type: AlertType | ''; page: number; page_size: number }>) => {
      const nextState = overrides.state !== undefined ? overrides.state : stateParam;
      const nextType = overrides.type !== undefined ? overrides.type : typeParam;
      const nextPage = overrides.page !== undefined ? overrides.page : pageParam;
      const nextSize = overrides.page_size !== undefined ? overrides.page_size : pageSizeParam;

      navigate(
        buildRoute('/alerts', {
          state: nextState || undefined,
          type: nextType || undefined,
          page: nextPage > 1 ? nextPage : undefined,
          page_size: nextSize !== 25 ? nextSize : undefined,
        }),
      );
    },
    [stateParam, typeParam, pageParam, pageSizeParam, navigate],
  );

  const fetchAlerts = useCallback(
    async (silent = false, signal?: AbortSignal) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await apiClient.getAlerts(
          {
            state: stateParam || undefined,
            type: typeParam || undefined,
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
    [stateParam, typeParam, pageParam, pageSizeParam, tError],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchAlerts(false, ctrl.signal);
    return () => ctrl.abort();
  }, [fetchAlerts]);

  useEffect(() => {
    return subscribeSseReconnect(() => {
      void fetchAlerts(true);
    });
  }, [subscribeSseReconnect, fetchAlerts]);

  useEffect(() => {
    return subscribeSseBatch((patch) => {
      if (patch.alerts.size === 0) return;
      setItems((prev) => {
        const next = prev.map((row) => patch.alerts.get(row.id) ?? row);
        return next;
      });
    });
  }, [subscribeSseBatch]);

  const handleAck = async (id: string) => {
    setAckingId(id);
    try {
      const updated = await apiClient.ackAlert(id);
      setItems((prev) => prev.map((row) => (row.id === id ? updated : row)));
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
  const hasFilters = Boolean(stateParam) || Boolean(typeParam);
  const fromIdx = total === 0 ? 0 : (pageParam - 1) * pageSizeParam + 1;
  const toIdx = Math.min(total, pageParam * pageSizeParam);
  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('alerts.title')}</h1>
          <p className="text-xs text-[var(--fg-muted)]">{t('alerts.subtitle')}</p>
        </div>
        <Button onClick={() => void fetchAlerts(false)} className="self-start sm:self-auto">
          <IconRefresh width={14} height={14} />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {/* Filters */}
      <div className={`p-3 flex flex-wrap items-center gap-2.5 ${PANEL_CLS}`}>
        <select
          aria-label={t('alerts.filterState')}
          value={stateParam}
          onChange={(e) =>
            updateUrl({ state: e.target.value as AlertState | '', page: 1 })
          }
          className={SELECT_CLS}
        >
          <option value="">
            {t('alerts.filterState')}: {t('common.all')}
          </option>
          <option value="OPEN">{t('alerts.state.OPEN')}</option>
          <option value="ACKED">{t('alerts.state.ACKED')}</option>
          <option value="RESOLVED">{t('alerts.state.RESOLVED')}</option>
        </select>

        <select
          aria-label={t('alerts.filterType')}
          value={typeParam}
          onChange={(e) =>
            updateUrl({ type: e.target.value as AlertType | '', page: 1 })
          }
          className={SELECT_CLS}
        >
          <option value="">
            {t('alerts.filterType')}: {t('common.all')}
          </option>
          <option value="DEVICE_OFFLINE">{t('alerts.type.DEVICE_OFFLINE')}</option>
          <option value="HOST_CPU">{t('alerts.type.HOST_CPU')}</option>
          <option value="HOST_MEMORY">{t('alerts.type.HOST_MEMORY')}</option>
          <option value="HOST_DISK">{t('alerts.type.HOST_DISK')}</option>
        </select>

        {hasFilters ? (
          <Button compact variant="ghost" onClick={() => navigate('/alerts')}>
            {t('common.resetFilters')}
          </Button>
        ) : null}
      </div>

      {error ? (
        <ErrorState
          message={error.msg}
          requestId={error.reqId}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void fetchAlerts(false)}
        />
      ) : null}

      <div className={PANEL_CLS}>
        {loading && items.length === 0 ? (
          <TableSkeleton rows={5} cols={6} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('alerts.emptyTitle')}
            description={t('alerts.emptyDesc')}
          />
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                    {t('alerts.col.severity')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('alerts.col.state')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('alerts.col.type')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('alerts.col.target')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('alerts.col.value')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('alerts.col.openedAt')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('alerts.col.ackedBy')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('alerts.col.resolvedAt')}
                  </th>
                  {allowAck ? (
                    <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
                      {t('common.actions')}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((al) => {
                  let stateTone: 'danger' | 'warning' | 'neutral' = 'neutral';
                  if (al.state === 'OPEN') stateTone = 'danger';
                  else if (al.state === 'ACKED') stateTone = 'warning';

                  return (
                    <tr key={al.id} className="hover:bg-[var(--bg-hover)]">
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <Badge tone={al.severity === 'critical' ? 'danger' : 'warning'}>
                          {t(`alerts.severity.${al.severity}`)}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone={stateTone}>{t(`alerts.state.${al.state}`)}</Badge>
                      </td>
                      <td className="px-3 py-2.5 font-medium text-[var(--fg-primary)] whitespace-nowrap">
                        {t(`alerts.type.${al.type}`)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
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
                      <td className="px-3 py-2.5 whitespace-nowrap font-mono tabular-nums text-[var(--fg-secondary)]">
                        {al.value !== null
                          ? `${Math.round(al.value * 10) / 10}%`
                          : t('common.none')}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                        {fmtDateTime(al.opened_at)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-[var(--fg-secondary)]">
                        {al.acked_by
                          ? `${al.acked_by} (${fmtDateTime(al.acked_at)})`
                          : t('common.none')}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                        {fmtDateTime(al.resolved_at)}
                      </td>
                      {allowAck ? (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {al.state === 'OPEN' ? (
                            <Button
                              compact
                              disabled={ackingId === al.id}
                              onClick={() => void handleAck(al.id)}
                            >
                              {t('alerts.ackBtn')}
                            </Button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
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
