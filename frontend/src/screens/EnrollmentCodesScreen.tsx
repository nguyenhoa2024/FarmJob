import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLiveLoad, usePageInRange } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { parseWhole } from '../lib/numbers.ts';
import { canManageEnrollmentCodes } from '../lib/permissions.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { EnrollmentCode, EnrollmentCodeCreated } from '../types/api.ts';
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  Pagination,
  TableSkeleton,
} from '../components/ui.tsx';
import { IconPlus, IconRefresh } from '../components/icons.tsx';

const PAGE_SIZE = 25;

export function EnrollmentCodesScreen() {
  const {
    session,
    devicesEnabled,
    navigate,
    t,
    tError,
    fmtDateTime,
    pushToast,
  } = useApp();

  const isMobile = useIsMobileLayout();
  const allowed = canManageEnrollmentCodes(session?.user.role);

  const [codes, setCodes] = useState<EnrollmentCode[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);

  const [label, setLabel] = useState('');
  const [ttlInput, setTtlInput] = useState('60');
  const [creating, setCreating] = useState(false);
  const [revealedCode, setRevealedCode] = useState<EnrollmentCodeCreated | null>(null);

  const parsedTtl = parseWhole(ttlInput, 5, 1440);

  const fetchCodes = useCallback(
    (signal: AbortSignal) => apiClient.getEnrollmentCodes({ page, page_size: PAGE_SIZE }, signal),
    [page],
  );
  const { loading, loadErr, reload, ready, view } = useLiveLoad(
    devicesEnabled && allowed,
    fetchCodes,
    (res) => {
      setCodes(res.items);
      setTotal(res.total);
    },
    (patch) => (patch.activities.some((a) => /^(enrollment\.|device\.enrolled$)/.test(a.action)) ? 300 : null),
  );
  // codes expire while the page is open
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  usePageInRange(ready, page, totalPages, setPage);

  if (!devicesEnabled) {
    return null;
  }

  if (!allowed) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
        <h1 className="text-lg font-semibold tracking-tight">{t('enrollment.title')}</h1>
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

  const handleCreate = async (ev: FormEvent) => {
    ev.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) return;
    if (parsedTtl === null) {
      pushToast({ kind: 'error', message: t('settings.validationWholeNumber') });
      return;
    }
    setCreating(true);
    try {
      const created = await apiClient.createEnrollmentCode(trimmed, parsedTtl);
      setRevealedCode(created);
      setLabel('');
      // the newest code is first
      if (page === 1) reload(true);
      else setPage(1);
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

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('enrollment.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('enrollment.subtitle')}</p>
        </div>
        <Button onClick={() => reload()} className="self-start sm:self-auto">
          <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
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
              <p className="text-[13px] text-[var(--fg-secondary)]">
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
              <p className="text-xs text-[var(--fg-muted)] tabular-nums">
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
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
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
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('enrollment.ttlField')}
            </label>
            <input
              id="enroll-ttl"
              type="number"
              required
              min={5}
              max={1440}
              value={ttlInput}
              onChange={(e) => setTtlInput(e.target.value)}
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
        <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center text-xs text-[var(--fg-muted)]">
          <span>{t('enrollment.ttlHint')}:</span>
          <div className="grid grid-cols-4 gap-1.5 sm:flex sm:items-center">
            {[15, 60, 240, 1440].map((preset) => {
              const active = parsedTtl === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTtlInput(String(preset))}
                  className={`min-h-10 lg:min-h-7 rounded border px-2.5 text-xs font-mono cursor-pointer ${
                    active
                      ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {preset}m
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
        />
      ) : null}

      {/* Issued Codes List */}
      <section className={PANEL_CLS} {...view}>
        <div className="border-b border-[var(--border-subtle)] px-4 py-3">
          <h2 className="text-sm font-semibold">{t('enrollment.listTitle')}</h2>
        </div>

        {loading && codes.length === 0 ? (
          <TableSkeleton rows={4} cols={isMobile ? 2 : 5} />
        ) : codes.length === 0 ? (
          <EmptyState title={t('enrollment.empty')} />
        ) : isMobile ? (
          <div className="divide-y divide-[var(--border-subtle)]">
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
                <div key={c.id} className="p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[var(--fg-primary)]">
                      {c.label}
                    </span>
                    <Badge tone={badgeTone}>{stateLabel}</Badge>
                  </div>
                  <p className="text-xs text-[var(--fg-muted)] tabular-nums">
                    {c.created_by} · {t('enrollment.col.expiresAt')}:{' '}
                    {fmtDateTime(c.expires_at)}
                  </p>
                  {c.device_id ? (
                    <a
                      href={`#/devices/${encodeURIComponent(c.device_id)}`}
                      onClick={(ev) => {
                        ev.preventDefault();
                        navigate(`/devices/${encodeURIComponent(c.device_id!)}`);
                      }}
                      className="inline-flex min-h-10 items-center font-mono text-[13px] text-[var(--accent)] hover:underline"
                    >
                      {c.device_id}
                    </a>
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
        {total > PAGE_SIZE ? (
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            summaryText={t('pagination.summary', {
              from: (page - 1) * PAGE_SIZE + 1,
              to: Math.min(total, page * PAGE_SIZE),
              total,
            })}
            pageOfText={t('pagination.pageOf', { page: page, totalPages })}
            prevLabel={t('pagination.prev')}
            nextLabel={t('pagination.next')}
            onPageChange={setPage}
          />
        ) : null}
      </section>
    </div>
  );
}
