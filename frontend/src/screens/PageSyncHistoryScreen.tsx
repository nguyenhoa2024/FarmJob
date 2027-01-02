import { useCallback, useState } from 'react';
import { onDataChanged, useLiveLoad, usePageInRange } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { buildRoute } from '../lib/router.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { PageSyncItem, PageSyncRun, SyncRunStatus } from '../types/api.ts';
import { Dialog } from '../components/Dialog.tsx';
import { FilterChips, type FilterChip } from '../components/FilterChips.tsx';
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
  syncRunStatusTone,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

const SYNC_RUN_STATUSES: SyncRunStatus[] = ['ACCEPTED', 'DUPLICATE', 'FAILED'];

export function PageSyncHistoryScreen() {
  const { route, navigate, t, tError, fmtDateTime, pushToast } = useApp();
  const isMobile = useIsMobileLayout();

  const statusRaw = route.query.get('status') ?? '';
  const statusParam: SyncRunStatus | '' =
    SYNC_RUN_STATUSES.includes(statusRaw as SyncRunStatus) ? (statusRaw as SyncRunStatus) : '';
  const pageParam = Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1);
  const sizeRaw = Number.parseInt(route.query.get('page_size') ?? '25', 10) || 25;
  const pageSizeParam = [10, 25, 50, 100].includes(sizeRaw) ? sizeRaw : 25;

  const [items, setItems] = useState<PageSyncRun[]>([]);
  const [total, setTotal] = useState(0);

  const [detailRun, setDetailRun] = useState<(PageSyncRun & { items: PageSyncItem[] }) | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const updateUrl = useCallback(
    (
      overrides: Partial<{
        status: SyncRunStatus | '';
        page: number;
        page_size: number;
      }>,
      replace = false,
    ) => {
      const nextStatus = overrides.status !== undefined ? overrides.status : statusParam;
      const nextPage = overrides.page !== undefined ? overrides.page : pageParam;
      const nextSize =
        overrides.page_size !== undefined ? overrides.page_size : pageSizeParam;

      navigate(
        buildRoute('/page-sync-history', {
          status: nextStatus || undefined,
          page: nextPage > 1 ? nextPage : undefined,
          page_size: nextSize !== 25 ? nextSize : undefined,
        }),
        { replace },
      );
    },
    [statusParam, pageParam, pageSizeParam, navigate],
  );

  const fetchPage = useCallback(
    (signal: AbortSignal) =>
      apiClient.getPageSyncRuns(
        {
          status: statusParam || undefined,
          page: pageParam,
          page_size: pageSizeParam,
        },
        signal,
      ),
    [statusParam, pageParam, pageSizeParam],
  );

  const { loading, loadErr, reload, ready, view } = useLiveLoad(
    true,
    fetchPage,
    (res) => {
      setItems(res.items);
      setTotal(res.total);
    },
    onDataChanged(['sync', 'devices']),
  );

  const openDetail = async (id: string) => {
    setDetailLoading(true);
    setDetailRun(null);
    try {
      const run = await apiClient.getPageSyncRunDetail(id);
      setDetailRun(run);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setDetailLoading(false);
    }
  };

  const filterChips: FilterChip[] = [];
  if (statusParam) {
    filterChips.push({
      key: 'status',
      label: t('pageSyncHistory.filter.status'),
      value: statusParam,
      onRemove: () => updateUrl({ status: '', page: 1 }),
    });
  }

  const fromIdx = total === 0 ? 0 : (pageParam - 1) * pageSizeParam + 1;
  const toIdx = Math.min(total, pageParam * pageSizeParam);
  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));
  usePageInRange(ready, pageParam, totalPages, (p) => updateUrl({ page: p }, true));

  const actionTone = (action: string) => {
    if (action === 'CREATED') return 'success' as const;
    if (action === 'UPDATED') return 'accent' as const;
    if (action === 'REMOVED') return 'danger' as const;
    return 'neutral' as const;
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('pageSyncHistory.title')}</h1>
        </div>
        <Button onClick={() => reload()} className="self-start sm:self-auto">
          <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      <CollapsibleFilterBar
        activeCount={filterChips.length}
        toggleLabel={t('common.filters')}
        resetLabel={t('common.resetFilters')}
        onReset={() => navigate('/page-sync-history')}
      >
        <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center">
          <select
            aria-label={t('pageSyncHistory.filter.status')}
            value={statusParam}
            onChange={(e) =>
              updateUrl({ status: e.target.value as SyncRunStatus | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('pageSyncHistory.filter.status')}: {t('common.all')}
            </option>
            {SYNC_RUN_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
      </CollapsibleFilterBar>

      <FilterChips
        chips={filterChips}
        resetLabel={t('common.resetFilters')}
        removeAriaFormatter={(label) => t('common.removeFilter', { label })}
        onResetAll={() => navigate('/page-sync-history')}
      />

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
          <TableSkeleton rows={5} cols={isMobile ? 2 : 9} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('pageSyncHistory.emptyTitle')}
            description={t('pageSyncHistory.emptyDesc')}
            action={
              filterChips.length > 0 ? (
                <Button onClick={() => navigate('/page-sync-history')}>
                  {t('common.resetFilters')}
                </Button>
              ) : undefined
            }
          />
        ) : isMobile ? (
          <div className="divide-y divide-[var(--border-subtle)]">
            {items.map((run) => (
              <div
                key={run.id}
                className="p-3.5 space-y-2 hover:bg-[var(--bg-hover)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge tone={syncRunStatusTone(run.status)}>{run.status}</Badge>
                  <span className="text-xs text-[var(--fg-muted)] tabular-nums">
                    {fmtDateTime(run.received_at)}
                  </span>
                </div>
                <p className="text-[13px] font-medium text-[var(--fg-primary)]">
                  {run.account_uid} {run.account_name ? `(${run.account_name})` : ''}
                </p>
                <p className="font-mono text-xs text-[var(--fg-secondary)] tabular-nums">
                  {t('pageSyncHistory.col.total')}: {run.total_pages} · +{run.new_pages} ~{run.updated_pages} -{run.removed_pages}
                </p>
                <Button compact onClick={() => void openDetail(run.id)}>
                  {t('pageSyncHistory.detail.title')}
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                    {t('pageSyncHistory.col.receivedAt')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pageSyncHistory.col.status')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pageSyncHistory.col.device')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pageSyncHistory.col.account')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pageSyncHistory.col.total')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pageSyncHistory.col.new')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pageSyncHistory.col.updated')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pageSyncHistory.col.removed')}
                  </th>
                  <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
                    {t('common.actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((run) => (
                  <tr key={run.id} className="hover:bg-[var(--bg-hover)]">
                    <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                      {fmtDateTime(run.received_at)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge tone={syncRunStatusTone(run.status)}>{run.status}</Badge>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs text-[var(--fg-secondary)]">
                      {run.device_id.slice(0, 8)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-[var(--fg-primary)]">
                      {run.account_uid} {run.account_name ? <span className="text-[var(--fg-muted)]">({run.account_name})</span> : null}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums font-medium">
                      {run.total_pages}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-secondary)]">
                      +{run.new_pages}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-secondary)]">
                      ~{run.updated_pages}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-secondary)]">
                      -{run.removed_pages}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <Button compact onClick={() => void openDetail(run.id)}>
                        {t('pageSyncHistory.detail.title')}
                      </Button>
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
          onPageSizeChange={(nextSize) => updateUrl({ page_size: nextSize, page: 1 })}
        />
      </div>

      {/* Sync Run Detail Dialog */}
      <Dialog
        open={detailRun !== null || detailLoading}
        title={t('pageSyncHistory.detail.title')}
        closeLabel={t('common.close')}
        onClose={() => setDetailRun(null)}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-3">
          {detailLoading ? (
            <TableSkeleton rows={4} cols={2} />
          ) : detailRun ? (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                <dt className="text-[var(--fg-muted)]">{t('pageSyncHistory.col.syncId')}</dt>
                <dd className="font-mono text-xs">{detailRun.sync_id}</dd>
                <dt className="text-[var(--fg-muted)]">{t('pageSyncHistory.col.device')}</dt>
                <dd className="font-mono text-xs">{detailRun.device_id}</dd>
                <dt className="text-[var(--fg-muted)]">{t('pageSyncHistory.col.account')}</dt>
                <dd>{detailRun.account_uid} {detailRun.account_name ? `(${detailRun.account_name})` : ''}</dd>
                <dt className="text-[var(--fg-muted)]">{t('pageSyncHistory.col.status')}</dt>
                <dd><Badge tone={syncRunStatusTone(detailRun.status)}>{detailRun.status}</Badge></dd>
                <dt className="text-[var(--fg-muted)]">{t('pageSyncHistory.col.total')}</dt>
                <dd className="tabular-nums">
                  {detailRun.total_pages} (+{detailRun.new_pages} ~{detailRun.updated_pages} -{detailRun.removed_pages})
                </dd>
                <dt className="text-[var(--fg-muted)]">{t('pageSyncHistory.col.receivedAt')}</dt>
                <dd className="tabular-nums">{fmtDateTime(detailRun.received_at)}</dd>
              </dl>

              {detailRun.items.length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold text-[var(--fg-muted)] uppercase tracking-wider mb-1">
                    {t('pageSyncHistory.detail.items')} ({detailRun.items.length})
                  </h3>
                  <div className="rounded-md border border-[var(--border-subtle)] overflow-x-auto max-h-72 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--fg-muted)] sticky top-0">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Page UID</th>
                          <th className="px-3 py-2 font-semibold">Name</th>
                          <th className="px-3 py-2 font-semibold">Action</th>
                          <th className="px-3 py-2 font-semibold">Source</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {detailRun.items.map((item) => (
                          <tr key={item.id}>
                            <td className="px-3 py-2 font-mono text-[var(--fg-primary)]">
                              {item.page_uid}
                            </td>
                            <td className="px-3 py-2 max-w-40 truncate text-[var(--fg-secondary)]">
                              {item.page_name ?? '—'}
                            </td>
                            <td className="px-3 py-2">
                              <Badge tone={actionTone(item.action)}>{item.action}</Badge>
                            </td>
                            <td className="px-3 py-2 text-[var(--fg-muted)]">
                              {item.source}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
