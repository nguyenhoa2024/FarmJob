import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { isAdmin } from '../lib/permissions.ts';
import { formatBytes } from '../lib/version.ts';
import type { Backup } from '../types/api.ts';
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  TableSkeleton,
} from '../components/ui.tsx';
import { IconDatabase, IconPlus, IconRefresh } from '../components/icons.tsx';

export function BackupsScreen() {
  const {
    session,
    navigate,
    t,
    tError,
    fmtDateTime,
    fmtRelative,
    pushToast,
    subscribeSseReconnect,
  } = useApp();

  const allowed = isAdmin(session?.user.role);

  const [backups, setBackups] = useState<Backup[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<unknown>(null);

  const loadBackups = useCallback(
    async (silent = false) => {
      if (!allowed) return;
      if (!silent) setLoading(true);
      setLoadErr(null);
      try {
        const res = await apiClient.getBackups();
        setBackups(res.items);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        setLoadErr(err);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [allowed],
  );

  useEffect(() => {
    void loadBackups(false);
  }, [loadBackups]);

  useEffect(() => {
    return subscribeSseReconnect(() => {
      void loadBackups(true);
    });
  }, [subscribeSseReconnect, loadBackups]);

  if (!allowed) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold tracking-tight">{t('backups.title')}</h1>
        <div className={PANEL_CLS}>
          <EmptyState
            title={t('common.forbiddenTitle')}
            description={t('common.forbiddenDesc')}
            action={
              <Button onClick={() => navigate('/overview')}>
                {t('common.backToOverview')}
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  const handleCreateBackup = async () => {
    setCreateErr(null);
    setCreating(true);
    try {
      const created = await apiClient.createBackup();
      setBackups((prev) => [created, ...prev.filter((b) => b.name !== created.name)]);
      pushToast({ kind: 'success', message: t('backups.createdToast') });
    } catch (err) {
      setCreateErr(err);
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('backups.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('backups.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            disabled={creating}
            onClick={() => void handleCreateBackup()}
            data-testid="create-backup-btn"
          >
            <IconPlus width={14} height={14} />
            <span>{creating ? t('backups.creatingBtn') : t('backups.createBtn')}</span>
          </Button>
          <Button
            disabled={creating}
            onClick={() => void loadBackups(false)}
            aria-label={t('common.refresh')}
          >
            <IconRefresh width={14} height={14} />
          </Button>
        </div>
      </div>

      {/* CLI Restore operational note (non-error status note) */}
      <div
        data-testid="backups-restore-note"
        className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3 text-[13px] text-[var(--fg-secondary)]"
      >
        {t('backups.restoreCliNote')}
      </div>

      {/* Progress state while online SQLite backup & verification runs */}
      {creating ? (
        <div
          role="status"
          data-testid="backup-progress-banner"
          className="flex items-center gap-2.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-[13px] text-[var(--accent)]"
        >
          <IconDatabase width={16} height={16} className="shrink-0 animate-pulse" />
          <span>{t('backups.progressNotice')}</span>
        </div>
      ) : null}

      {/* Create error (e.g. 409 BACKUP_RUNNING) */}
      {createErr ? (
        <ErrorState
          message={tError(createErr)}
          requestId={createErr instanceof ApiError ? createErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void handleCreateBackup()}
        />
      ) : null}

      {/* Load error */}
      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void loadBackups(false)}
        />
      ) : null}

      {/* Backups List */}
      <section className={PANEL_CLS}>
        {loading && backups.length === 0 ? (
          <TableSkeleton rows={4} cols={3} />
        ) : backups.length === 0 ? (
          <EmptyState
            title={t('backups.emptyTitle')}
            description={t('backups.emptyDesc')}
          />
        ) : (
          <>
            {/* Mobile row list (< 768px) */}
            <div className="divide-y divide-[var(--border-subtle)] md:hidden">
              {backups.map((b) => (
                <div key={b.name} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-[13px] font-medium text-[var(--fg-primary)] break-all">
                      {b.name}
                    </span>
                    <Badge tone="neutral">{formatBytes(b.size_bytes)}</Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-[var(--fg-muted)] tabular-nums">
                    <span>
                      {fmtDateTime(b.created_at)} ({fmtRelative(b.created_at)})
                    </span>
                    <CopyButton
                      value={b.name}
                      copyLabel={t('common.copy')}
                      copiedLabel={t('common.copied')}
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table (md+) */}
            <div className="hidden md:block overflow-x-auto max-w-full">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                      {t('backups.col.name')}
                    </th>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                      {t('backups.col.size')}
                    </th>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                      {t('backups.col.createdAt')}
                    </th>
                    <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
                      {t('common.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {backups.map((b) => (
                    <tr key={b.name} className="hover:bg-[var(--bg-hover)]">
                      <td className="px-4 py-3 font-mono font-medium text-[var(--fg-primary)]">
                        {b.name}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono tabular-nums text-[var(--fg-secondary)]">
                        {formatBytes(b.size_bytes)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                        {fmtDateTime(b.created_at)} ({fmtRelative(b.created_at)})
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <CopyButton
                          value={b.name}
                          copyLabel={t('common.copy')}
                          copiedLabel={t('common.copied')}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
