import { useCallback, useState } from 'react';
import { onDataChanged, useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import type { SyncRun, SyncStatus } from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  Skeleton,
  runStateTone,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

export function SyncStatusScreen() {
  const { navigate, t, tError, fmtDateTime, fmtRelative } = useApp();
  const [status, setStatus] = useState<SyncStatus | null>(null);

  const fetchStatus = useCallback(
    (signal: AbortSignal) => apiClient.getSyncStatus(signal),
    [],
  );

  const { loading, loadErr, reload } = useLiveLoad(
    true,
    fetchStatus,
    setStatus,
    onDataChanged(['sync', 'devices', 'accounts', 'pages', 'integrations']),
  );

  const renderRunSummary = (title: string, run: SyncRun | null) => (
    <section className={`p-4 space-y-2.5 ${PANEL_CLS}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[var(--fg-primary)]">{title}</h2>
        {run ? (
          <Badge tone={runStateTone(run.state)}>
            {t(`syncHistory.state.${run.state}` as TranslationKey)}
          </Badge>
        ) : null}
      </div>
      {!run ? (
        <p className="text-[13px] text-[var(--fg-muted)]">{t('sync.noRunsYet')}</p>
      ) : (
        <div className="space-y-1.5 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[var(--fg-primary)]">
              {t(`syncHistory.kind.${run.kind}` as TranslationKey)} · {run.file_name ?? run.integration_id ?? run.id}
            </span>
            <span className="text-xs text-[var(--fg-muted)] tabular-nums" title={fmtDateTime(run.started_at)}>
              {fmtRelative(run.started_at)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-[var(--fg-secondary)]">
            <span>+{run.created}</span>
            <span>~{run.updated}</span>
            <span>={run.unchanged}</span>
            <span>-{run.skipped}</span>
            <span className={run.failed > 0 ? 'text-[var(--status-err)] font-semibold' : ''}>
              !{run.failed}
            </span>
          </div>
          <div>
            <a
              href={`#/sync-history?run_id=${encodeURIComponent(run.id)}`}
              onClick={(ev) => {
                ev.preventDefault();
                navigate(`/sync-history?run_id=${encodeURIComponent(run.id)}`);
              }}
              className="text-xs font-medium text-[var(--accent)] hover:underline"
            >
              {t('sync.viewHistory')}
            </a>
          </div>
        </div>
      )}
    </section>
  );

  if (loading && !status) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4" role="status" aria-busy="true">
        <Skeleton className="h-6 w-48" />
        <div className="grid gap-4 md:grid-cols-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className={`p-4 ${PANEL_CLS}`}>
              <Skeleton className="h-24 w-full" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (loadErr && !status) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
        <h1 className="text-lg font-semibold tracking-tight">{t('sync.title')}</h1>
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

  if (!status) return null;

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('sync.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('sync.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => navigate('/sync-history')}>{t('sync.viewHistory')}</Button>
          <Button onClick={() => reload()} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      {/* Freshness Cards */}
      <div className={`grid grid-cols-1 gap-4 ${status.devices ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
        {status.devices ? (
          <section className={`p-4 space-y-3 ${PANEL_CLS}`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{t('sync.card.phones')}</h2>
              <a
                href="#/devices"
                onClick={(ev) => {
                  ev.preventDefault();
                  navigate('/devices');
                }}
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                {t('overview.viewAllPhones')}
              </a>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-[13px]">
              <div>
                <dt className="text-xs text-[var(--fg-muted)]">{t('sync.totalRecords')}</dt>
                <dd className="mt-0.5 text-xl font-semibold tabular-nums">
                  {status.devices.total}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--fg-muted)]">{t('sync.neverSeen')}</dt>
                <dd className="mt-0.5 text-xl font-semibold tabular-nums">
                  {status.devices.never_seen}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--fg-muted)]">{t('status.ONLINE')}</dt>
                <dd className="mt-0.5 font-semibold tabular-nums text-[var(--status-ok)]">
                  {status.devices.online}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--fg-muted)]">{t('status.OFFLINE')}</dt>
                <dd className="mt-0.5 font-semibold tabular-nums text-[var(--fg-secondary)]">
                  {status.devices.offline}
                </dd>
              </div>
            </dl>
            <p className="border-t border-[var(--border-subtle)] pt-2 text-xs text-[var(--fg-muted)] tabular-nums">
              {t('sync.lastSeen')}:{' '}
              {status.devices.last_seen_at
                ? `${fmtRelative(status.devices.last_seen_at)} (${fmtDateTime(status.devices.last_seen_at)})`
                : t('common.never')}
            </p>
          </section>
        ) : null}

        <section className={`p-4 space-y-3 ${PANEL_CLS}`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t('sync.card.accounts')}</h2>
            <a
              href="#/accounts"
              onClick={(ev) => {
                ev.preventDefault();
                navigate('/accounts');
              }}
              className="text-xs font-medium text-[var(--accent)] hover:underline"
            >
              {t('overview.viewAllAccounts')}
            </a>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-[13px]">
            <div>
              <dt className="text-xs text-[var(--fg-muted)]">{t('sync.totalRecords')}</dt>
              <dd className="mt-0.5 text-xl font-semibold tabular-nums">
                {status.accounts.total}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--fg-muted)]">{t('sync.neverSynced')}</dt>
              <dd className="mt-0.5 text-xl font-semibold tabular-nums">
                {status.accounts.never_synced}
              </dd>
            </div>
          </dl>
          <p className="border-t border-[var(--border-subtle)] pt-2 text-xs text-[var(--fg-muted)] tabular-nums">
            {t('sync.lastSynced')}:{' '}
            {status.accounts.last_synced_at
              ? `${fmtRelative(status.accounts.last_synced_at)} (${fmtDateTime(status.accounts.last_synced_at)})`
              : t('common.never')}
          </p>
        </section>

        <section className={`p-4 space-y-3 ${PANEL_CLS}`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t('sync.card.pages')}</h2>
            <a
              href="#/pages"
              onClick={(ev) => {
                ev.preventDefault();
                navigate('/pages');
              }}
              className="text-xs font-medium text-[var(--accent)] hover:underline"
            >
              {t('overview.viewAllPages')}
            </a>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-[13px]">
            <div>
              <dt className="text-xs text-[var(--fg-muted)]">{t('sync.totalRecords')}</dt>
              <dd className="mt-0.5 text-xl font-semibold tabular-nums">
                {status.pages.total}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--fg-muted)]">{t('sync.neverSynced')}</dt>
              <dd className="mt-0.5 text-xl font-semibold tabular-nums">
                {status.pages.never_synced}
              </dd>
            </div>
          </dl>
          <p className="border-t border-[var(--border-subtle)] pt-2 text-xs text-[var(--fg-muted)] tabular-nums">
            {t('sync.lastSynced')}:{' '}
            {status.pages.last_synced_at
              ? `${fmtRelative(status.pages.last_synced_at)} (${fmtDateTime(status.pages.last_synced_at)})`
              : t('common.never')}
          </p>
        </section>
      </div>

      {/* Latest Import, Latest API Sync, Failed 24h */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {renderRunSummary(t('sync.lastImportTitle'), status.last_import)}
        {renderRunSummary(t('sync.lastApiTitle'), status.last_api)}

        <a
          href="#/sync-history?state=FAILED"
          onClick={(ev) => {
            ev.preventDefault();
            navigate('/sync-history?state=FAILED');
          }}
          className={`block p-4 space-y-2 transition-colors hover:border-[var(--border-strong)] ${PANEL_CLS}`}
        >
          <h2 className="text-sm font-semibold text-[var(--fg-primary)]">
            {t('sync.failed24hTitle')}
          </h2>
          <p
            className={`text-2xl font-semibold tabular-nums ${
              status.failed_24h > 0
                ? 'text-[var(--status-err)]'
                : 'text-[var(--fg-primary)]'
            }`}
          >
            {status.failed_24h}
          </p>
          <p className="text-xs font-medium text-[var(--accent)]">
            {t('sync.viewHistory')}
          </p>
        </a>
      </div>

      {/* Running Syncs */}
      <section className={PANEL_CLS}>
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">{t('sync.runningTitle')}</h2>
            <Badge tone={status.running.length > 0 ? 'accent' : 'neutral'}>
              {status.running.length}
            </Badge>
          </div>
        </div>
        {status.running.length === 0 ? (
          <EmptyState title={t('sync.runningEmpty')} />
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {status.running.map((run) => (
              <div
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[13px]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="accent">{t('syncHistory.state.RUNNING')}</Badge>
                  <span className="font-medium">
                    {t(`syncHistory.source.${run.source}` as TranslationKey)} ·{' '}
                    {t(`syncHistory.kind.${run.kind}` as TranslationKey)}
                  </span>
                  <span className="font-mono text-xs text-[var(--fg-muted)]">
                    {run.file_name ?? run.integration_id ?? run.id}
                  </span>
                </div>
                <span className="text-xs text-[var(--fg-muted)] tabular-nums">
                  {fmtDateTime(run.started_at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
