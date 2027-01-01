import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canManageEnrollmentCodes } from '../lib/permissions.ts';
import type { EnrollmentCode, EnrollmentCodeCreated } from '../types/api.ts';
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  TableSkeleton,
} from '../components/ui.tsx';
import { IconPlus, IconRefresh } from '../components/icons.tsx';

export function EnrollmentCodesScreen() {
  const {
    session,
    navigate,
    t,
    tError,
    fmtDateTime,
    pushToast,
    subscribeSseReconnect,
  } = useApp();

  const allowed = canManageEnrollmentCodes(session?.user.role);

  const [codes, setCodes] = useState<EnrollmentCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ msg: string; reqId: string | null } | null>(null);

  const [label, setLabel] = useState('');
  const [ttlMinutes, setTtlMinutes] = useState(60);
  const [creating, setCreating] = useState(false);
  const [revealedCode, setRevealedCode] = useState<EnrollmentCodeCreated | null>(null);

  const loadCodes = useCallback(
    async (silent = false) => {
      if (!allowed) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await apiClient.getEnrollmentCodes();
        setCodes(res.items);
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
    [allowed, tError],
  );

  useEffect(() => {
    void loadCodes(false);
  }, [loadCodes]);

  useEffect(() => {
    return subscribeSseReconnect(() => {
      void loadCodes(true);
    });
  }, [subscribeSseReconnect, loadCodes]);

  if (!allowed) {
    return (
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
    );
  }

  const handleCreate = async (ev: FormEvent) => {
    ev.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) return;
    setCreating(true);
    try {
      const created = await apiClient.createEnrollmentCode(trimmed, ttlMinutes);
      setRevealedCode(created);
      setLabel('');
      const { code: _plainCode, ...meta } = created;
      void _plainCode;
      setCodes((prev) => [meta, ...prev]);
      pushToast({ kind: 'success', message: t('enrollment.createdToast') });
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setCreating(false);
    }
  };

  const nowMs = Date.now();

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('enrollment.title')}</h1>
          <p className="text-xs text-[var(--fg-muted)]">{t('enrollment.subtitle')}</p>
        </div>
        <Button onClick={() => void loadCodes(false)} className="self-start sm:self-auto">
          <IconRefresh width={14} height={14} />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {/* One-time plain code reveal */}
      {revealedCode ? (
        <section
          role="region"
          aria-label={t('enrollment.createdTitle')}
          className="rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] p-4"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5 min-w-0">
              <p className="text-sm font-semibold text-[var(--fg-primary)]">
                {t('enrollment.createdTitle')} — {revealedCode.label}
              </p>
              <p className="text-xs text-[var(--fg-secondary)]">
                {t('enrollment.createdWarning')}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code
                  data-testid="revealed-enrollment-code"
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-sm font-semibold tracking-wide text-[var(--fg-primary)] select-all break-all"
                >
                  {revealedCode.code}
                </code>
                <CopyButton
                  value={revealedCode.code}
                  copyLabel={t('common.copy')}
                  copiedLabel={t('common.copied')}
                  compact={false}
                />
              </div>
              <p className="text-[11px] text-[var(--fg-muted)] tabular-nums">
                {t('enrollment.col.expiresAt')}: {fmtDateTime(revealedCode.expires_at)}
              </p>
            </div>
            <Button onClick={() => setRevealedCode(null)}>
              {t('enrollment.dismissCode')}
            </Button>
          </div>
        </section>
      ) : null}

      {/* Create Form */}
      <section className={`p-4 ${PANEL_CLS}`}>
        <h2 className="mb-3 text-sm font-semibold">{t('enrollment.createTitle')}</h2>
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end"
        >
          <div className="sm:col-span-6">
            <label
              htmlFor="enroll-label"
              className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]"
            >
              {t('enrollment.labelField')}
            </label>
            <input
              id="enroll-label"
              type="text"
              required
              minLength={1}
              maxLength={80}
              placeholder={t('enrollment.labelPlaceholder')}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="enroll-ttl"
              className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]"
            >
              {t('enrollment.ttlField')}
            </label>
            <input
              id="enroll-ttl"
              type="number"
              required
              min={5}
              max={1440}
              value={ttlMinutes}
              onChange={(e) =>
                setTtlMinutes(
                  Math.max(5, Math.min(1440, Number.parseInt(e.target.value, 10) || 60)),
                )
              }
              className={`${INPUT_CLS} tabular-nums`}
            />
          </div>

          <div className="sm:col-span-3">
            <Button
              type="submit"
              variant="primary"
              disabled={creating || !label.trim()}
              className="w-full"
            >
              <IconPlus width={14} height={14} />
              <span>{t('enrollment.createBtn')}</span>
            </Button>
          </div>
        </form>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
          <span>{t('enrollment.ttlHint')}:</span>
          {[15, 60, 240, 1440].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setTtlMinutes(preset)}
              className={`min-h-10 min-w-10 lg:min-h-6 lg:min-w-0 rounded border px-2 font-mono cursor-pointer ${
                ttlMinutes === preset
                  ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {preset}m
            </button>
          ))}
        </div>
      </section>

      {error ? (
        <ErrorState
          message={error.msg}
          requestId={error.reqId}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void loadCodes(false)}
        />
      ) : null}

      {/* Issued Codes List */}
      <section className={PANEL_CLS}>
        <div className="border-b border-[var(--border-subtle)] px-4 py-3">
          <h2 className="text-sm font-semibold">{t('enrollment.listTitle')}</h2>
        </div>

        {loading && codes.length === 0 ? (
          <TableSkeleton rows={4} cols={5} />
        ) : codes.length === 0 ? (
          <EmptyState title={t('enrollment.empty')} />
        ) : (
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                    {t('enrollment.col.label')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('enrollment.col.state')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('enrollment.col.createdBy')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('enrollment.col.createdAt')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('enrollment.col.expiresAt')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('enrollment.col.device')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {codes.map((c) => {
                  const isUsed = Boolean(c.used_at);
                  const isExpired = !isUsed && new Date(c.expires_at).getTime() <= nowMs;
                  let badgeTone: 'success' | 'neutral' | 'warning' = 'success';
                  let stateLabel = t('enrollment.state.active');
                  if (isUsed) {
                    badgeTone = 'neutral';
                    stateLabel = t('enrollment.state.used');
                  } else if (isExpired) {
                    badgeTone = 'warning';
                    stateLabel = t('enrollment.state.expired');
                  }

                  return (
                    <tr key={c.id} className="hover:bg-[var(--bg-hover)]">
                      <td className="px-4 py-2.5 font-medium text-[var(--fg-primary)] whitespace-nowrap">
                        {c.label}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone={badgeTone}>{stateLabel}</Badge>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-[var(--fg-secondary)]">
                        {c.created_by}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                        {fmtDateTime(c.created_at)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                        {fmtDateTime(c.expires_at)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {c.device_id ? (
                          <a
                            href={`#/devices/${encodeURIComponent(c.device_id)}`}
                            onClick={(ev) => {
                              ev.preventDefault();
                              navigate(`/devices/${encodeURIComponent(c.device_id!)}`);
                            }}
                            className="font-mono text-[var(--accent)] hover:underline"
                          >
                            {c.device_id}
                          </a>
                        ) : (
                          <span className="text-[var(--fg-muted)]">{t('common.none')}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
