import { useCallback, useEffect, useState } from 'react';
import { onDataChanged, useLiveLoad, usePageInRange } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { buildRoute } from '../lib/router.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { DataKind, RowError, RunState, SyncRun } from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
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
  runStateTone,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

export function SyncHistoryScreen() {
  const { route, navigate, t, tError, fmtDateTime } = useApp();
  const isMobile = useIsMobileLayout();

  const sourceRaw = route.query.get('source') ?? '';
  const sourceParam: 'import' | 'api' | '' =
    sourceRaw === 'import' || sourceRaw === 'api' ? sourceRaw : '';
  const kindRaw = route.query.get('kind') ?? '';
  const kindParam: DataKind | '' =
    kindRaw === 'accounts' || kindRaw === 'pages' ? kindRaw : '';
  const stateRaw = route.query.get('state') ?? '';
  const stateParam: RunState | '' =
    stateRaw === 'RUNNING' ||
    stateRaw === 'SUCCESS' ||
    stateRaw === 'PARTIAL' ||
    stateRaw === 'FAILED'
      ? stateRaw
      : '';
  const highlightRunId = route.query.get('run_id') ?? '';
  const pageParam = Math.max(1, Number.parseInt(route.query.get('page') ?? '1', 10) || 1);
  const sizeRaw = Number.parseInt(route.query.get('page_size') ?? '25', 10) || 25;
  const pageSizeParam = [10, 25, 50, 100].includes(sizeRaw) ? sizeRaw : 25;

  const [runs, setRuns] = useState<SyncRun[]>([]);
  const [total, setTotal] = useState(0);

  // Row errors modal
  const [errorsRunId, setErrorsRunId] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<RowError[]>([]);
  const [rowErrorsTotal, setRowErrorsTotal] = useState(0);
  const [rowErrorsPage, setRowErrorsPage] = useState(1);
  const [rowErrorsLoading, setRowErrorsLoading] = useState(false);
  const [rowErrorsErr, setRowErrorsErr] = useState<unknown>(null);

  const updateUrl = useCallback(
    (
      overrides: Partial<{
        source: 'import' | 'api' | '';
        kind: DataKind | '';
        state: RunState | '';
        page: number;
        page_size: number;
      }>,
      replace = false,
    ) => {
      const nextSource = overrides.source !== undefined ? overrides.source : sourceParam;
      const nextKind = overrides.kind !== undefined ? overrides.kind : kindParam;
      const nextState = overrides.state !== undefined ? overrides.state : stateParam;
      const nextPage = overrides.page !== undefined ? overrides.page : pageParam;
      const nextSize =
        overrides.page_size !== undefined ? overrides.page_size : pageSizeParam;

      navigate(
        buildRoute('/sync-history', {
          source: nextSource || undefined,
          kind: nextKind || undefined,
          state: nextState || undefined,
          page: nextPage > 1 ? nextPage : undefined,
          page_size: nextSize !== 25 ? nextSize : undefined,
        }),
        { replace },
      );
    },
    [sourceParam, kindParam, stateParam, pageParam, pageSizeParam, navigate],
  );

  const fetchRuns = useCallback(
    (signal: AbortSignal) =>
      apiClient.getSyncRuns(
        {
          source: sourceParam || undefined,
          kind: kindParam || undefined,
          state: stateParam || undefined,
          page: pageParam,
          page_size: pageSizeParam,
        },
        signal,
      ),
    [sourceParam, kindParam, stateParam, pageParam, pageSizeParam],
  );

  const { loading, loadErr, reload, ready, view } = useLiveLoad(
    true,
    fetchRuns,
    (res) => {
      setRuns(res.items);
      setTotal(res.total);
    },
    onDataChanged(['sync']),
  );

  useEffect(() => {
    if (!errorsRunId) return;
    const ac = new AbortController();
    setRowErrorsLoading(true);
    setRowErrorsErr(null);
    void apiClient
      .getSyncRunErrors(errorsRunId, { page: rowErrorsPage, page_size: 25 }, ac.signal)
      .then((res) => {
        if (!ac.signal.aborted) {
          setRowErrors(res.items);
          setRowErrorsTotal(res.total);
        }
      })
      .catch((err) => {
        if (!ac.signal.aborted) setRowErrorsErr(err);
      })
      .finally(() => {
        if (!ac.signal.aborted) setRowErrorsLoading(false);
      });
    return () => ac.abort();
  }, [errorsRunId, rowErrorsPage]);

  const filterChips: FilterChip[] = [];
  if (sourceParam) {
    filterChips.push({
      key: 'source',
      label: t('syncHistory.filterSource'),
      value: t(`syncHistory.source.${sourceParam}` as TranslationKey),
      onRemove: () => updateUrl({ source: '', page: 1 }),
    });
  }
  if (kindParam) {
    filterChips.push({
      key: 'kind',
      label: t('syncHistory.filterKind'),
      value: t(`syncHistory.kind.${kindParam}` as TranslationKey),
      onRemove: () => updateUrl({ kind: '', page: 1 }),
    });
  }
  if (stateParam) {
    filterChips.push({
      key: 'state',
      label: t('syncHistory.filterState'),
      value: t(`syncHistory.state.${stateParam}` as TranslationKey),
      onRemove: () => updateUrl({ state: '', page: 1 }),
    });
  }

  const fromIdx = total === 0 ? 0 : (pageParam - 1) * pageSizeParam + 1;
  const toIdx = Math.min(total, pageParam * pageSizeParam);
  const totalPages = Math.max(1, Math.ceil(total / pageSizeParam));
  usePageInRange(ready, pageParam, totalPages, (p) => updateUrl({ page: p }, true));

  const errTotalPages = Math.max(1, Math.ceil(rowErrorsTotal / 25));

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('syncHistory.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('syncHistory.subtitle')}</p>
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
        onReset={() => navigate('/sync-history')}
      >
        <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center">
          <select
            aria-label={t('syncHistory.filterSource')}
            value={sourceParam}
            onChange={(e) =>
              updateUrl({ source: e.target.value as 'import' | 'api' | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('syncHistory.filterSource')}: {t('common.all')}
            </option>
            <option value="import">{t('syncHistory.source.import')}</option>
            <option value="api">{t('syncHistory.source.api')}</option>
          </select>

          <select
            aria-label={t('syncHistory.filterKind')}
            value={kindParam}
            onChange={(e) =>
              updateUrl({ kind: e.target.value as DataKind | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('syncHistory.filterKind')}: {t('common.all')}
            </option>
            <option value="accounts">{t('syncHistory.kind.accounts')}</option>
            <option value="pages">{t('syncHistory.kind.pages')}</option>
          </select>

          <select
            aria-label={t('syncHistory.filterState')}
            value={stateParam}
            onChange={(e) =>
              updateUrl({ state: e.target.value as RunState | '', page: 1 })
            }
            className={`${SELECT_CLS} w-full md:w-auto`}
          >
            <option value="">
              {t('syncHistory.filterState')}: {t('common.all')}
            </option>
            <option value="RUNNING">{t('syncHistory.state.RUNNING')}</option>
            <option value="SUCCESS">{t('syncHistory.state.SUCCESS')}</option>
            <option value="PARTIAL">{t('syncHistory.state.PARTIAL')}</option>
            <option value="FAILED">{t('syncHistory.state.FAILED')}</option>
          </select>
        </div>
      </CollapsibleFilterBar>

      <FilterChips
        chips={filterChips}
        resetLabel={t('common.resetFilters')}
        removeAriaFormatter={(label) => t('common.removeFilter', { label })}
        onResetAll={() => navigate('/sync-history')}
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
        {loading && runs.length === 0 ? (
          <TableSkeleton rows={5} cols={isMobile ? 2 : 7} />
        ) : runs.length === 0 ? (
          <EmptyState
            title={t('syncHistory.emptyTitle')}
            description={t('syncHistory.emptyDesc')}
            action={
              filterChips.length > 0 ? (
                <Button onClick={() => navigate('/sync-history')}>
                  {t('common.resetFilters')}
                </Button>
              ) : undefined
            }
          />
        ) : isMobile ? (
          <div className="divide-y divide-[var(--border-subtle)]">
            {runs.map((run) => {
              const highlighted = highlightRunId !== '' && run.id === highlightRunId;
              return (
                <div
                  key={run.id}
                  data-sync-run-row={run.id}
                  data-highlighted={highlighted ? 'true' : undefined}
                  className={`p-3.5 space-y-2 ${highlighted ? 'bg-[var(--accent-soft)]' : ''}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={runStateTone(run.state)}>
                        {t(`syncHistory.state.${run.state}` as TranslationKey)}
                      </Badge>
                      <Badge tone="neutral">
                        {t(`syncHistory.source.${run.source}` as TranslationKey)}
                      </Badge>
                      <Badge tone="neutral">
                        {t(`syncHistory.kind.${run.kind}` as TranslationKey)}
                      </Badge>
                    </div>
                    <span className="text-xs text-[var(--fg-muted)] tabular-nums">
                      {fmtDateTime(run.started_at)}
                    </span>
                  </div>
                  <p className="text-[13px] font-medium text-[var(--fg-primary)]">
                    {run.file_name ?? run.integration_id ?? run.id}
                  </p>
                  <p className="font-mono text-xs text-[var(--fg-secondary)] tabular-nums">
                    {run.actor_name} · +{run.created} ~{run.updated} ={run.unchanged} -{run.skipped} !{run.failed}
                  </p>
                  {run.error_code ? (
                    <p className="font-mono text-xs text-[var(--status-err)]">
                      {run.error_code}
                    </p>
                  ) : null}
                  {run.failed > 0 ? (
                    <Button
                      compact
                      onClick={() => {
                        setErrorsRunId(run.id);
                        setRowErrorsPage(1);
                      }}
                    >
                      {t('syncHistory.viewErrors', { count: run.failed })}
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                    {t('syncHistory.col.startedAt')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('syncHistory.col.source')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('syncHistory.col.kind')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('syncHistory.col.state')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('syncHistory.col.actor')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('syncHistory.col.origin')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('syncHistory.col.counts')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('syncHistory.col.errorCode')}
                  </th>
                  <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
                    {t('common.actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {runs.map((run) => {
                  const highlighted = highlightRunId !== '' && run.id === highlightRunId;
                  return (
                    <tr
                      key={run.id}
                      data-sync-run-row={run.id}
                      data-highlighted={highlighted ? 'true' : undefined}
                      className={`hover:bg-[var(--bg-hover)] ${
                        highlighted ? 'bg-[var(--accent-soft)]' : ''
                      }`}
                    >
                      <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                        {fmtDateTime(run.started_at)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone="neutral">
                          {t(`syncHistory.source.${run.source}` as TranslationKey)}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {t(`syncHistory.kind.${run.kind}` as TranslationKey)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone={runStateTone(run.state)}>
                          {t(`syncHistory.state.${run.state}` as TranslationKey)}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-[var(--fg-primary)]">
                        {run.actor_name}
                      </td>
                      <td className="px-3 py-2.5 max-w-44 truncate font-mono text-xs text-[var(--fg-secondary)]">
                        {run.file_name ?? run.integration_id ?? run.id}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs tabular-nums text-[var(--fg-secondary)]">
                        +{run.created} / ~{run.updated} /{' '}
                        <span className={run.failed > 0 ? 'text-[var(--status-err)] font-semibold' : ''}>
                          !{run.failed}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs text-[var(--status-err)]">
                        {run.error_code ?? t('common.none')}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {run.failed > 0 ? (
                          <Button
                            compact
                            onClick={() => {
                              setErrorsRunId(run.id);
                              setRowErrorsPage(1);
                            }}
                          >
                            {t('syncHistory.viewErrors', { count: run.failed })}
                          </Button>
                        ) : (
                          <span className="text-xs text-[var(--fg-muted)]">
                            {t('common.none')}
                          </span>
                        )}
                      </td>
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
          onPageSizeChange={(nextSize) => updateUrl({ page_size: nextSize, page: 1 })}
        />
      </div>

      {/* Row Errors Dialog */}
      <Dialog
        open={errorsRunId !== null}
        title={t('syncHistory.errorsModalTitle', { id: errorsRunId ?? '' })}
        closeLabel={t('common.close')}
        onClose={() => setErrorsRunId(null)}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-3" data-testid="sync-run-errors-dialog">
          {rowErrorsErr ? (
            <ErrorState
              message={tError(rowErrorsErr)}
              requestId={rowErrorsErr instanceof ApiError ? rowErrorsErr.requestId : null}
              retryLabel={t('common.retry')}
              requestIdLabel={t('common.requestId')}
              onRetry={() => setRowErrorsPage((p) => p)}
            />
          ) : rowErrorsLoading ? (
            <TableSkeleton rows={4} cols={3} />
          ) : rowErrors.length === 0 ? (
            <EmptyState title={t('syncHistory.errorsEmpty')} />
          ) : (
            <div className="rounded-md border border-[var(--border-subtle)] overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--fg-muted)]">
                  <tr>
                    <th className="px-3 py-2 font-semibold">{t('import.col.line')}</th>
                    <th className="px-3 py-2 font-semibold">{t('import.col.uid')}</th>
                    <th className="px-3 py-2 font-semibold">{t('import.col.reason')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {rowErrors.map((e, idx) => (
                    <tr key={`${e.line}-${idx}`}>
                      <td className="px-3 py-2 font-mono tabular-nums text-[var(--fg-muted)]">
                        {e.line}
                      </td>
                      <td className="px-3 py-2 font-mono text-[var(--fg-primary)]">
                        {e.uid ?? t('common.none')}
                      </td>
                      <td className="px-3 py-2 text-[var(--status-err)]">
                        {t(`rowError.${e.code}` as TranslationKey)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {rowErrorsTotal > 25 ? (
            <Pagination
              page={rowErrorsPage}
              pageSize={25}
              total={rowErrorsTotal}
              summaryText={t('pagination.summary', {
                from: (rowErrorsPage - 1) * 25 + 1,
                to: Math.min(rowErrorsTotal, rowErrorsPage * 25),
                total: rowErrorsTotal,
              })}
              pageOfText={t('pagination.pageOf', {
                page: rowErrorsPage,
                totalPages: errTotalPages,
              })}
              prevLabel={t('pagination.prev')}
              nextLabel={t('pagination.next')}
              onPageChange={setRowErrorsPage}
            />
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
