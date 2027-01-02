import { useCallback, useState } from 'react';
import { useLiveLoad, usePageInRange } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canAckAlerts } from '../lib/permissions.ts';
import { buildRoute } from '../lib/router.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { Alert, AlertState, AlertType } from '../types/api.ts';
import {
  Badge,
  Button,
  CollapsibleFilterBar,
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
    devicesEnabled,
    notifyAlertAcked,
    t,
    tError,
    fmtDateTime,
    pushToast,
  } = useApp();

  const isMobile = useIsMobileLayout();

  const stateRaw = route.query.get('state') ?? '';
  const stateParam: AlertState | '' =
    stateRaw === 'OPEN' || stateRaw === 'ACKED' || stateRaw === 'RESOLVED'
      ? stateRaw
      : '';
  const typeRaw = route.query.get('type') ?? '';
  const typeParam: AlertType | '' =
    (typeRaw === 'DEVICE_OFFLINE' && devicesEnabled) ||
    typeRaw === 'HOST_CPU' ||
    typeRaw === 'HOST_MEMORY' ||
    typeRaw === 'HOST_DISK'
      ? (typeRaw as AlertType)
      : '';
  const pageParam = Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1);
  const sizeRaw = Number.parseInt(route.query.get('page_size') ?? '25', 10) || 25;
  const pageSizeParam = [10, 25, 50, 100].includes(sizeRaw) ? sizeRaw : 25;
  const highlightId = route.query.get('highlight') ?? '';

  const [items, setItems] = useState<Alert[]>([]);
  const [total, setTotal] = useState(0);
  const [ackingId, setAckingId] = useState<string | null>(null);

  const updateUrl = useCallback(
    (
      overrides: Partial<{
        state: AlertState | '';
        type: AlertType | '';
        page: number;
        page_size: number;
      }>,
      replace = false,
    ) => {
      const nextState = overrides.state !== undefined ? overrides.state : stateParam;
      const nextType = overrides.type !== undefined ? overrides.type : typeParam;
      const nextPage = overrides.page !== undefined ? overrides.page : pageParam;
      const nextSize =
        overrides.page_size !== undefined ? overrides.page_size : pageSizeParam;

      navigate(
        buildRoute('/alerts', {
          state: nextState || undefined,
          type: nextType || undefined,
          page: nextPage > 1 ? nextPage : undefined,
          page_size: nextSize !== 25 ? nextSize : undefined,
        }),
        { replace },
      );
    },
    [stateParam, typeParam, pageParam, pageSizeParam, navigate],
  );

  const fetchPage = useCallback(
    (signal: AbortSignal) =>
      apiClient.getAlerts(
        {
          state: stateParam || undefined,
          type: typeParam || undefined,
          page: pageParam,
          page_size: pageSizeParam,
        },
        signal,
      ),
    [stateParam, typeParam, pageParam, pageSizeParam],
  );
  const { loading, loadErr, reload, ready, view } = useLiveLoad(
    true,
    fetchPage,
    (res) => {
      setItems(res.items);
      setTotal(res.total);
    },
    (patch) => (patch.alerts.size > 0 ? 300 : null),
  );

  const handleAck = async (id: string) => {
    setAckingId(id);
    try {
      const updated = await apiClient.ackAlert(id);
      setItems((prev) => prev.map((row) => (row.id === id ? updated : row)));
      notifyAlertAcked(id);
      reload(true);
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
  const activeFilterCount = [stateParam, typeParam].filter(Boolean).length;
  const fromIdx = total === 0 ? 0 : (pageParam - 1) * pageSizeParam + 1;
  const toIdx = Math.min(total, pageParam * pageSizeParam);
  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));
  usePageInRange(ready, pageParam, totalPages, (p) => updateUrl({ page: p }, true));

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('alerts.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('alerts.subtitle')}</p>
        </div>
        <Button onClick={() => reload()} className="self-start sm:self-auto">
          <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {/* Collapsible Filters */}
      <CollapsibleFilterBar
        activeCount={activeFilterCount}
        toggleLabel={t('common.filters')}
        resetLabel={t('common.resetFilters')}
        onReset={() => navigate('/alerts')}
      >
        <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center">
          <select
            aria-label={t('alerts.filterState')}
            value={stateParam}
            onChange={(e) =>
              updateUrl({ state: e.target.value as AlertState | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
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
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('alerts.filterType')}: {t('common.all')}
            </option>
            {devicesEnabled ? (
              <option value="DEVICE_OFFLINE">{t('alerts.type.DEVICE_OFFLINE')}</option>
            ) : null}
            <option value="HOST_CPU">{t('alerts.type.HOST_CPU')}</option>
            <option value="HOST_MEMORY">{t('alerts.type.HOST_MEMORY')}</option>
            <option value="HOST_DISK">{t('alerts.type.HOST_DISK')}</option>
          </select>
        </div>
      </CollapsibleFilterBar>

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
        />
      ) : null}

      <div className={PANEL_CLS} {...view}>
        {loading && items.length === 0 ? (
          <TableSkeleton rows={5} cols={isMobile ? 2 : 6} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('alerts.emptyTitle')}
            description={t('alerts.emptyDesc')}
            action={
              activeFilterCount > 0 ? (
                <Button onClick={() => navigate('/alerts')}>
                  {t('common.resetFilters')}
                </Button>
              ) : undefined
            }
          />
        ) : isMobile ? (
          /* Mobile & Tablet List of Rows (< 1024px) */
          <div className="divide-y divide-[var(--border-subtle)]" data-testid="alerts-mobile-list">
            {items.map((al) => {
              let stateTone: 'danger' | 'warning' | 'neutral' = 'neutral';
              if (al.state === 'OPEN') stateTone = 'danger';
              else if (al.state === 'ACKED') stateTone = 'warning';
              const isHighlighted = highlightId !== '' && al.id === highlightId;

              return (
                <div
                  key={al.id}
                  data-highlighted={isHighlighted ? 'true' : undefined}
                  className={`p-3.5 space-y-2 hover:bg-[var(--bg-hover)] ${
                    isHighlighted ? 'bg-[var(--accent-soft)]' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={al.severity === 'critical' ? 'danger' : 'warning'}>
                        {t(`alerts.severity.${al.severity}`)}
                      </Badge>
                      <Badge tone={stateTone}>{t(`alerts.state.${al.state}`)}</Badge>
                    </div>
                    {al.value !== null ? (
                      <span className="font-mono text-[13px] font-semibold tabular-nums text-[var(--fg-primary)]">
                        {Math.round(al.value * 10) / 10}%
                      </span>
                    ) : null}
                  </div>

                  <p className="text-[13px] font-semibold text-[var(--fg-primary)]">
                    {t(`alerts.type.${al.type}`)}
                  </p>

                  <div className="text-xs text-[var(--fg-muted)] space-y-0.5 tabular-nums">
                    <div>
                      {t('alerts.col.target')}:{' '}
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
                        <span className="text-[var(--fg-secondary)]">
                          {al.device_name || al.device_id || t('alerts.hostTarget')}
                        </span>
                      )}
                    </div>
                    <div>
                      {t('alerts.col.openedAt')}: {fmtDateTime(al.opened_at)}
                    </div>
                    {al.acked_by ? (
                      <div>
                        {t('alerts.col.ackedBy')}: {al.acked_by} ({fmtDateTime(al.acked_at)})
                      </div>
                    ) : null}
                  </div>

                  {allowAck && al.state === 'OPEN' ? (
                    <div className="pt-1">
                      <Button
                        disabled={ackingId === al.id}
                        onClick={() => void handleAck(al.id)}
                      >
                        {t('alerts.ackBtn')}
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          /* Desktop Dense 13px Table (>= 768px) */
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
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
                  const isHighlighted = highlightId !== '' && al.id === highlightId;

                  return (
                    <tr
                      key={al.id}
                      data-highlighted={isHighlighted ? 'true' : undefined}
                      className={`hover:bg-[var(--bg-hover)] ${
                        isHighlighted ? 'bg-[var(--accent-soft)]' : ''
                      }`}
                    >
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
                          <span className="text-[var(--fg-secondary)]">
                            {al.device_name || al.device_id || t('alerts.hostTarget')}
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
