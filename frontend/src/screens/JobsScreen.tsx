import { useCallback, useState } from 'react';
import { onDataChanged, useLiveLoad, usePageInRange } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { buildRoute } from '../lib/router.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { Job, JobStatus } from '../types/api.ts';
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
  jobStatusTone,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

const JOB_STATUSES: JobStatus[] = [
  'CREATED', 'QUEUED', 'CLAIMED', 'RUNNING',
  'SUCCESS', 'FAILED', 'RETRYING', 'SKIPPED', 'CANCELLED', 'EXPIRED',
];

export function JobsScreen() {
  const { route, navigate, t, tError, fmtDateTime, pushToast } = useApp();
  const isMobile = useIsMobileLayout();

  const statusRaw = route.query.get('status') ?? '';
  const statusParam: JobStatus | '' =
    JOB_STATUSES.includes(statusRaw as JobStatus) ? (statusRaw as JobStatus) : '';
  const actionParam = route.query.get('action') ?? '';
  const pageParam = Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1);
  const sizeRaw = Number.parseInt(route.query.get('page_size') ?? '25', 10) || 25;
  const pageSizeParam = [10, 25, 50, 100].includes(sizeRaw) ? sizeRaw : 25;

  const [items, setItems] = useState<Job[]>([]);
  const [total, setTotal] = useState(0);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [detailJob, setDetailJob] = useState<Job | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const updateUrl = useCallback(
    (
      overrides: Partial<{
        status: JobStatus | '';
        action: string;
        page: number;
        page_size: number;
      }>,
      replace = false,
    ) => {
      const nextStatus = overrides.status !== undefined ? overrides.status : statusParam;
      const nextAction = overrides.action !== undefined ? overrides.action : actionParam;
      const nextPage = overrides.page !== undefined ? overrides.page : pageParam;
      const nextSize =
        overrides.page_size !== undefined ? overrides.page_size : pageSizeParam;

      navigate(
        buildRoute('/jobs', {
          status: nextStatus || undefined,
          action: nextAction || undefined,
          page: nextPage > 1 ? nextPage : undefined,
          page_size: nextSize !== 25 ? nextSize : undefined,
        }),
        { replace },
      );
    },
    [statusParam, actionParam, pageParam, pageSizeParam, navigate],
  );

  const fetchPage = useCallback(
    (signal: AbortSignal) =>
      apiClient.getJobs(
        {
          status: statusParam || undefined,
          action: actionParam || undefined,
          page: pageParam,
          page_size: pageSizeParam,
        },
        signal,
      ),
    [statusParam, actionParam, pageParam, pageSizeParam],
  );

  const { loading, loadErr, reload, ready, view } = useLiveLoad(
    true,
    fetchPage,
    (res) => {
      setItems(res.items);
      setTotal(res.total);
    },
    onDataChanged(['jobs']),
  );

  const handleCancel = async (id: string) => {
    setCancellingId(id);
    try {
      const updated = await apiClient.cancelJob(id);
      setItems((prev) => prev.map((j) => (j.id === id ? updated : j)));
      pushToast({ kind: 'success', message: t('jobs.cancelledToast') });
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setCancellingId(null);
    }
  };

  const openDetail = async (id: string) => {
    setDetailLoading(true);
    setDetailJob(null);
    try {
      const job = await apiClient.getJob(id);
      setDetailJob(job);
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
      label: t('jobs.filter.status'),
      value: statusParam,
      onRemove: () => updateUrl({ status: '', page: 1 }),
    });
  }
  if (actionParam) {
    filterChips.push({
      key: 'action',
      label: t('jobs.filter.action'),
      value: actionParam,
      onRemove: () => updateUrl({ action: '', page: 1 }),
    });
  }

  const fromIdx = total === 0 ? 0 : (pageParam - 1) * pageSizeParam + 1;
  const toIdx = Math.min(total, pageParam * pageSizeParam);
  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));
  usePageInRange(ready, pageParam, totalPages, (p) => updateUrl({ page: p }, true));

  const canCancel = (j: Job) =>
    j.status === 'CREATED' || j.status === 'QUEUED';

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('jobs.title')}</h1>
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
        onReset={() => navigate('/jobs')}
      >
        <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center">
          <select
            aria-label={t('jobs.filter.status')}
            value={statusParam}
            onChange={(e) =>
              updateUrl({ status: e.target.value as JobStatus | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('jobs.filter.status')}: {t('common.all')}
            </option>
            {JOB_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
      </CollapsibleFilterBar>

      <FilterChips
        chips={filterChips}
        resetLabel={t('common.resetFilters')}
        removeAriaFormatter={(label) => t('common.removeFilter', { label })}
        onResetAll={() => navigate('/jobs')}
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
          <TableSkeleton rows={5} cols={isMobile ? 2 : 8} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('jobs.emptyTitle')}
            description={t('jobs.emptyDesc')}
            action={
              filterChips.length > 0 ? (
                <Button onClick={() => navigate('/jobs')}>
                  {t('common.resetFilters')}
                </Button>
              ) : undefined
            }
          />
        ) : isMobile ? (
          <div className="divide-y divide-[var(--border-subtle)]">
            {items.map((job) => (
              <div
                key={job.id}
                className="p-3.5 space-y-2 hover:bg-[var(--bg-hover)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge tone={jobStatusTone(job.status)}>{job.status}</Badge>
                  <span className="text-xs text-[var(--fg-muted)] tabular-nums">
                    {fmtDateTime(job.created_at)}
                  </span>
                </div>
                <p className="text-[13px] font-semibold text-[var(--fg-primary)]">
                  {job.action}
                </p>
                <p className="text-xs text-[var(--fg-secondary)]">
                  {job.account_uid ?? job.device_id ?? '—'}
                </p>
                <div className="flex gap-2 pt-1">
                  <Button compact onClick={() => void openDetail(job.id)}>
                    {t('jobs.detail.title')}
                  </Button>
                  {canCancel(job) ? (
                    <Button
                      compact
                      disabled={cancellingId === job.id}
                      onClick={() => void handleCancel(job.id)}
                    >
                      {t('jobs.cancelBtn')}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                    {t('jobs.col.action')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('jobs.col.status')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('jobs.col.device')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('jobs.col.account')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('jobs.col.priority')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('jobs.col.retries')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('jobs.col.created')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('jobs.col.completed')}
                  </th>
                  <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
                    {t('common.actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((job) => (
                  <tr
                    key={job.id}
                    className="hover:bg-[var(--bg-hover)]"
                  >
                    <td className="px-4 py-2.5 whitespace-nowrap font-medium text-[var(--fg-primary)]">
                      {job.action}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge tone={jobStatusTone(job.status)}>{job.status}</Badge>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs text-[var(--fg-secondary)]">
                      {job.device_id ? job.device_id.slice(0, 8) : '—'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs text-[var(--fg-secondary)]">
                      {job.account_uid ?? '—'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                      {job.priority}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                      {job.retry_count}/{job.max_retries}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                      {fmtDateTime(job.created_at)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                      {fmtDateTime(job.completed_at)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                      <Button compact onClick={() => void openDetail(job.id)}>
                        {t('jobs.detail.title')}
                      </Button>
                      {canCancel(job) ? (
                        <Button
                          compact
                          disabled={cancellingId === job.id}
                          onClick={() => void handleCancel(job.id)}
                        >
                          {t('jobs.cancelBtn')}
                        </Button>
                      ) : null}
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

      {/* Job Detail Dialog */}
      <Dialog
        open={detailJob !== null || detailLoading}
        title={t('jobs.detail.title')}
        closeLabel={t('common.close')}
        onClose={() => setDetailJob(null)}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-3">
          {detailLoading ? (
            <TableSkeleton rows={4} cols={2} />
          ) : detailJob ? (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                <dt className="text-[var(--fg-muted)]">ID</dt>
                <dd className="font-mono text-xs">{detailJob.id}</dd>
                <dt className="text-[var(--fg-muted)]">{t('jobs.col.action')}</dt>
                <dd className="font-medium">{detailJob.action}</dd>
                <dt className="text-[var(--fg-muted)]">{t('jobs.col.status')}</dt>
                <dd><Badge tone={jobStatusTone(detailJob.status)}>{detailJob.status}</Badge></dd>
                <dt className="text-[var(--fg-muted)]">{t('jobs.col.device')}</dt>
                <dd className="font-mono text-xs">{detailJob.device_id ?? '—'}</dd>
                <dt className="text-[var(--fg-muted)]">{t('jobs.col.account')}</dt>
                <dd className="font-mono text-xs">{detailJob.account_uid ?? '—'}</dd>
                <dt className="text-[var(--fg-muted)]">{t('jobs.col.priority')}</dt>
                <dd>{detailJob.priority}</dd>
                <dt className="text-[var(--fg-muted)]">{t('jobs.col.retries')}</dt>
                <dd>{detailJob.retry_count}/{detailJob.max_retries}</dd>
                <dt className="text-[var(--fg-muted)]">{t('jobs.col.created')}</dt>
                <dd className="tabular-nums">{fmtDateTime(detailJob.created_at)}</dd>
                {detailJob.completed_at ? (
                  <>
                    <dt className="text-[var(--fg-muted)]">{t('jobs.col.completed')}</dt>
                    <dd className="tabular-nums">{fmtDateTime(detailJob.completed_at)}</dd>
                  </>
                ) : null}
                {detailJob.result_code ? (
                  <>
                    <dt className="text-[var(--fg-muted)]">Result</dt>
                    <dd className="font-mono text-xs">{detailJob.result_code}</dd>
                  </>
                ) : null}
                {detailJob.error_code ? (
                  <>
                    <dt className="text-[var(--fg-muted)]">Error</dt>
                    <dd className="font-mono text-xs text-[var(--status-err)]">{detailJob.error_code}</dd>
                  </>
                ) : null}
              </dl>

              {Object.keys(detailJob.payload).length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold text-[var(--fg-muted)] uppercase tracking-wider mb-1">
                    {t('jobs.detail.payload')}
                  </h3>
                  <pre className="rounded-md bg-[var(--bg-subtle)] p-3 text-xs font-mono overflow-x-auto max-h-48">
                    {JSON.stringify(detailJob.payload, null, 2)}
                  </pre>
                </div>
              ) : null}

              {detailJob.attempts && detailJob.attempts.length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold text-[var(--fg-muted)] uppercase tracking-wider mb-1">
                    {t('jobs.detail.attempts')}
                  </h3>
                  <div className="rounded-md border border-[var(--border-subtle)] overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--fg-muted)]">
                        <tr>
                          <th className="px-3 py-2 font-semibold">#</th>
                          <th className="px-3 py-2 font-semibold">{t('jobs.col.status')}</th>
                          <th className="px-3 py-2 font-semibold">{t('jobs.col.created')}</th>
                          <th className="px-3 py-2 font-semibold">Error</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {detailJob.attempts.map((a) => (
                          <tr key={a.id}>
                            <td className="px-3 py-2 tabular-nums">{a.attempt}</td>
                            <td className="px-3 py-2">
                              <Badge tone={jobStatusTone(a.status)}>{a.status}</Badge>
                            </td>
                            <td className="px-3 py-2 tabular-nums text-[var(--fg-muted)]">
                              {fmtDateTime(a.started_at)}
                            </td>
                            <td className="px-3 py-2 font-mono text-[var(--status-err)]">
                              {a.error_message ?? a.error_code ?? '—'}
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
