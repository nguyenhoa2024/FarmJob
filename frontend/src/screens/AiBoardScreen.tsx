import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import type { AiTask, AiTaskPriority, AiTaskState } from '../types/api.ts';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  Skeleton,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

const STATE_ORDER: AiTaskState[] = [
  'RUNNING',
  'TESTING',
  'REVIEW',
  'WAITING_REVIEW',
  'FIX_REQUIRED',
  'BLOCKED',
  'HANDOFF',
  'READY',
  'TODO',
  'DONE',
];

function priorityTone(p: AiTaskPriority): 'danger' | 'warning' | 'neutral' {
  if (p === 'P0') return 'danger';
  if (p === 'P1') return 'warning';
  return 'neutral';
}

function stateBadgeTone(
  s: AiTaskState,
): 'accent' | 'success' | 'warning' | 'danger' | 'neutral' {
  if (s === 'RUNNING' || s === 'TESTING' || s === 'REVIEW' || s === 'WAITING_REVIEW') {
    return 'accent';
  }
  if (s === 'DONE') return 'success';
  if (s === 'BLOCKED' || s === 'FIX_REQUIRED') return 'danger';
  if (s === 'HANDOFF') return 'warning';
  return 'neutral';
}

export function AiBoardScreen() {
  const {
    t,
    tError,
    fmtDateTime,
    fmtRelative,
    subscribeSseReconnect,
  } = useApp();

  const [available, setAvailable] = useState<boolean | null>(null);
  const [tasks, setTasks] = useState<AiTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ msg: string; reqId: string | null } | null>(null);

  const loadTasks = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await apiClient.getAiTasks();
        setAvailable(res.available);
        setTasks(res.items);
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
    void loadTasks(false);
  }, [loadTasks]);

  useEffect(() => {
    return subscribeSseReconnect(() => {
      void loadTasks(true);
    });
  }, [subscribeSseReconnect, loadTasks]);

  const nowMs = Date.now();
  const activeCount = tasks.filter(
    (x) =>
      x.state === 'RUNNING' ||
      x.state === 'TESTING' ||
      x.state === 'REVIEW' ||
      x.state === 'WAITING_REVIEW',
  ).length;
  const blockedCount = tasks.filter(
    (x) => x.state === 'BLOCKED' || x.state === 'FIX_REQUIRED' || x.state === 'HANDOFF',
  ).length;
  const doneCount = tasks.filter((x) => x.state === 'DONE').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('ai.title')}</h1>
          <p className="text-xs text-[var(--fg-muted)]">{t('ai.subtitle')}</p>
        </div>
        <Button onClick={() => void loadTasks(false)} className="self-start sm:self-auto">
          <IconRefresh width={14} height={14} />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {error ? (
        <ErrorState
          message={error.msg}
          requestId={error.reqId}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void loadTasks(false)}
        />
      ) : loading && available === null ? (
        <div className="space-y-3" role="status" aria-busy="true">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : available === false ? (
        <section data-testid="ai-unavailable-state" className={PANEL_CLS}>
          <EmptyState
            title={t('ai.unavailableTitle')}
            description={t('ai.unavailableDesc')}
            action={
              <Button onClick={() => void loadTasks(false)}>
                <IconRefresh width={14} height={14} />
                <span>{t('common.retry')}</span>
              </Button>
            }
          />
        </section>
      ) : tasks.length === 0 ? (
        <section className={PANEL_CLS}>
          <EmptyState title={t('ai.emptyTitle')} description={t('ai.emptyDesc')} />
        </section>
      ) : (
        <>
          {/* Summary Strip */}
          <div className={`flex flex-wrap items-center gap-3 px-4 py-2.5 text-xs ${PANEL_CLS}`}>
            <span className="font-semibold text-[var(--fg-primary)] tabular-nums">
              {t('ai.summaryTotal', { count: tasks.length })}
            </span>
            <Badge tone="accent">{t('ai.summaryActive', { count: activeCount })}</Badge>
            <Badge tone={blockedCount > 0 ? 'danger' : 'neutral'}>
              {t('ai.summaryBlocked', { count: blockedCount })}
            </Badge>
            <Badge tone="success">{t('ai.summaryDone', { count: doneCount })}</Badge>
          </div>

          {/* Tasks Grouped by State */}
          <div className="space-y-4">
            {STATE_ORDER.map((st) => {
              const group = tasks.filter((item) => item.state === st);
              if (group.length === 0) return null;

              return (
                <section key={st} className={PANEL_CLS} data-task-state-group={st}>
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <Badge tone={stateBadgeTone(st)}>{t(`ai.state.${st}`)}</Badge>
                    </div>
                    <span className="font-mono text-xs font-semibold tabular-nums text-[var(--fg-muted)]">
                      {group.length}
                    </span>
                  </div>

                  <div className="divide-y divide-[var(--border-subtle)]">
                    {group.map((task) => {
                      const leaseExpired =
                        task.lease_expires_at !== null &&
                        new Date(task.lease_expires_at).getTime() < nowMs &&
                        task.state !== 'DONE';

                      return (
                        <article key={task.id} className="p-4 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="font-mono text-xs font-semibold text-[var(--accent)]">
                                {task.id}
                              </span>
                              <Badge tone={priorityTone(task.priority)}>
                                {task.priority}
                              </Badge>
                              <h2 className="text-sm font-semibold text-[var(--fg-primary)]">
                                {task.title}
                              </h2>
                            </div>
                            <span className="font-mono text-xs text-[var(--fg-muted)] tabular-nums">
                              {t('ai.field.generation')}: #{task.generation}
                            </span>
                          </div>

                          <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                              <dt className="text-[var(--fg-muted)]">
                                {t('ai.field.owner')}
                              </dt>
                              <dd className="font-medium text-[var(--fg-primary)]">
                                {task.owner ?? t('ai.field.unassigned')}
                              </dd>
                            </div>

                            <div>
                              <dt className="text-[var(--fg-muted)]">
                                {t('ai.field.reviewer')}
                              </dt>
                              <dd className="font-medium text-[var(--fg-primary)]">
                                {task.reviewer ?? t('ai.field.unassigned')}
                              </dd>
                            </div>

                            <div>
                              <dt className="text-[var(--fg-muted)]">
                                {t('ai.field.lease')}
                              </dt>
                              <dd className="flex flex-wrap items-center gap-1.5 tabular-nums text-[var(--fg-secondary)]">
                                <span>{fmtDateTime(task.lease_expires_at)}</span>
                                {leaseExpired ? (
                                  <Badge tone="warning">
                                    {t('ai.field.leaseExpired')}
                                  </Badge>
                                ) : null}
                              </dd>
                            </div>

                            <div>
                              <dt className="text-[var(--fg-muted)]">
                                {t('ai.field.lastSeen')}
                              </dt>
                              <dd className="tabular-nums text-[var(--fg-secondary)]">
                                {task.last_seen_at
                                  ? fmtRelative(task.last_seen_at)
                                  : t('common.none')}
                              </dd>
                            </div>
                          </dl>

                          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--fg-muted)]">
                            {task.branch ? (
                              <span>
                                {t('ai.field.branch')}:{' '}
                                <code className="font-mono text-[var(--fg-secondary)]">
                                  {task.branch}
                                </code>
                              </span>
                            ) : null}
                            {task.commit_sha ? (
                              <span>
                                {t('ai.field.commit')}:{' '}
                                <code className="font-mono text-[var(--fg-secondary)]">
                                  {task.commit_sha.slice(0, 10)}
                                </code>
                              </span>
                            ) : null}
                            {task.depends_on.length > 0 ? (
                              <span>
                                {t('ai.field.dependsOn')}:{' '}
                                <code className="font-mono text-[var(--fg-secondary)]">
                                  {task.depends_on.join(', ')}
                                </code>
                              </span>
                            ) : null}
                          </div>

                          {task.blocked_reason ? (
                            <div className="rounded border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2 text-xs text-[var(--status-err)]">
                              <span className="font-semibold">
                                {t('ai.field.blockedReason')}:{' '}
                              </span>
                              <span>{task.blocked_reason}</span>
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
