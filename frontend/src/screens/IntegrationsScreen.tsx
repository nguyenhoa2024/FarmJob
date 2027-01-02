import { useCallback, useState } from 'react';
import { onDataChanged, useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canManageIntegrations } from '../lib/permissions.ts';
import type { Integration, IntegrationsResponse } from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { AccountPicker, type AccountOption } from '../components/AccountPicker.tsx';
import { Dialog } from '../components/Dialog.tsx';
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  ErrorState,
  PANEL_CLS,
  Skeleton,
  integrationStateTone,
} from '../components/ui.tsx';
import { IconLink, IconRefresh } from '../components/icons.tsx';

export function IntegrationsScreen() {
  const {
    route,
    session,
    navigate,
    t,
    tError,
    fmtDateTime,
    fmtRelative,
    pushToast,
  } = useApp();

  const allowed = canManageIntegrations(session?.user.role);
  const resultParam = route.query.get('result');
  const [dismissedResult, setDismissedResult] = useState(false);

  const [data, setData] = useState<IntegrationsResponse | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  // Link account dialog
  const [linkTarget, setLinkTarget] = useState<Integration | null>(null);
  const [linkAccount, setLinkAccount] = useState<AccountOption | null>(null);
  const [linkSaving, setLinkSaving] = useState(false);

  // Disconnect confirm dialog
  const [disconnectTarget, setDisconnectTarget] = useState<Integration | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  const fetchIntegrations = useCallback(
    (signal: AbortSignal) => apiClient.getIntegrations(signal),
    [],
  );

  const { loading, loadErr, reload } = useLiveLoad(
    allowed,
    fetchIntegrations,
    setData,
    onDataChanged(['integrations', 'sync']),
  );

  if (!allowed) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
        <h1 className="text-lg font-semibold tracking-tight">{t('integrations.title')}</h1>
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

  const handleConnect = async () => {
    setConnecting(true);
    try {
      const { url } = await apiClient.authorizeMetaIntegration();
      window.location.assign(url);
    } catch (err) {
      setConnecting(false);
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    }
  };

  const openLinkDialog = (item: Integration) => {
    setLinkTarget(item);
    setLinkAccount(
      item.account_id
        ? { id: item.account_id, uid: '', name: item.account_name ?? item.account_id }
        : null,
    );
  };

  const handleSaveLink = async () => {
    if (!linkTarget) return;
    setLinkSaving(true);
    try {
      await apiClient.patchIntegration(linkTarget.id, {
        account_id: linkAccount?.id ?? null,
      });
      setLinkTarget(null);
      pushToast({ kind: 'success', message: t('integrations.linkedToast') });
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setLinkSaving(false);
    }
  };

  const handleSync = async (item: Integration) => {
    setSyncingId(item.id);
    try {
      const run = await apiClient.syncIntegration(item.id);
      pushToast({
        kind: 'success',
        message: t('integrations.syncStartedToast', { id: run.id }),
        action: {
          label: t('sync.viewHistory'),
          href: `#/sync-history?run_id=${encodeURIComponent(run.id)}`,
          onClick: () => navigate(`/sync-history?run_id=${encodeURIComponent(run.id)}`),
        },
      });
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setSyncingId(null);
    }
  };

  const handleDisconnect = async () => {
    if (!disconnectTarget) return;
    setDisconnecting(true);
    try {
      await apiClient.disconnectIntegration(disconnectTarget.id);
      setDisconnectTarget(null);
      pushToast({ kind: 'success', message: t('integrations.disconnectedToast') });
      reload(true);
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
      setDisconnectTarget(null);
    } finally {
      setDisconnecting(false);
    }
  };

  const showResultBanner =
    !dismissedResult &&
    (resultParam === 'connected' || resultParam === 'denied' || resultParam === 'failed');

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('integrations.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('integrations.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data?.configured ? (
            <Button
              variant="primary"
              disabled={connecting}
              onClick={() => void handleConnect()}
              data-testid="integrations-connect-btn"
            >
              <IconLink width={14} height={14} />
              <span>
                {connecting ? t('integrations.connecting') : t('integrations.connectBtn')}
              </span>
            </Button>
          ) : null}
          <Button onClick={() => reload()} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      {/* Return result banner from Meta OAuth callback */}
      {showResultBanner ? (
        <div
          role="status"
          data-testid="integrations-oauth-result"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-4 py-3 text-[13px] ${
            resultParam === 'connected'
              ? 'border-[var(--status-ok-border)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
              : resultParam === 'denied'
                ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn)]'
                : 'border-[var(--status-err-border)] bg-[var(--status-err-bg)] text-[var(--status-err)]'
          }`}
        >
          <span>{t(`integrations.result.${resultParam}` as TranslationKey)}</span>
          <Button
            compact
            variant="ghost"
            onClick={() => {
              setDismissedResult(true);
              navigate('/integrations', { replace: true });
            }}
          >
            {t('common.close')}
          </Button>
        </div>
      ) : null}

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
        />
      ) : loading && !data ? (
        <div className={`p-5 ${PANEL_CLS}`} role="status" aria-busy="true">
          <Skeleton className="h-32 w-full" />
        </div>
      ) : data ? (
        <>
          {/* Setup instructions when not configured */}
          {!data.configured ? (
            <section
              data-testid="integrations-setup-panel"
              className={`p-5 space-y-4 ${PANEL_CLS}`}
            >
              <div>
                <h2 className="text-sm font-semibold text-[var(--fg-primary)]">
                  {t('integrations.notConfiguredTitle')}
                </h2>
                <p className="mt-1 text-[13px] text-[var(--fg-muted)]">
                  {t('integrations.notConfiguredDesc')}
                </p>
              </div>

              {data.missing.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    {t('integrations.missingVars')}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {data.missing.map((v) => (
                      <Badge key={v} tone="warning">
                        <code className="font-mono">{v}</code>
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}

              {data.redirect_uri ? (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    {t('integrations.redirectUriLabel')}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <code
                      data-testid="integrations-redirect-uri"
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 font-mono text-xs text-[var(--fg-primary)] break-all"
                    >
                      {data.redirect_uri}
                    </code>
                    <CopyButton
                      value={data.redirect_uri}
                      copyLabel={t('common.copy')}
                      copiedLabel={t('common.copied')}
                    />
                  </div>
                </div>
              ) : null}

              <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                  {t('integrations.setupStepsTitle')}
                </p>
                <ol className="list-decimal space-y-1.5 pl-5 text-[13px] text-[var(--fg-secondary)]">
                  <li>{t('integrations.setupStep1')}</li>
                  <li>{t('integrations.setupStep2')}</li>
                  <li>{t('integrations.setupStep3')}</li>
                </ol>
              </div>
            </section>
          ) : data.redirect_uri ? (
            <div className={`px-4 py-3 flex flex-wrap items-center justify-between gap-2 ${PANEL_CLS}`}>
              <div className="min-w-0">
                <p className="text-xs text-[var(--fg-muted)]">
                  {t('integrations.redirectUriLabel')}
                </p>
                <code className="font-mono text-xs text-[var(--fg-primary)] break-all">
                  {data.redirect_uri}
                </code>
              </div>
              <CopyButton
                value={data.redirect_uri}
                copyLabel={t('common.copy')}
                copiedLabel={t('common.copied')}
              />
            </div>
          ) : null}

          {/* Existing Meta Connections */}
          <section className={PANEL_CLS} data-testid="integrations-list">
            {data.items.length === 0 ? (
              <EmptyState
                title={t('integrations.emptyTitle')}
                description={t('integrations.emptyDesc')}
                action={
                  data.configured ? (
                    <Button variant="primary" onClick={() => void handleConnect()}>
                      <IconLink width={14} height={14} />
                      <span>{t('integrations.connectBtn')}</span>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {data.items.map((item) => (
                  <article
                    key={item.id}
                    data-integration-row={item.id}
                    className="p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-[var(--fg-primary)]">
                          {item.name}
                        </h3>
                        <Badge tone={integrationStateTone(item.state)}>
                          {t(`integrations.state.${item.state}` as TranslationKey)}
                        </Badge>
                        <span className="font-mono text-xs text-[var(--fg-muted)]">
                          {item.external_id}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--fg-secondary)]">
                        <span>
                          {t('integrations.col.linkedAccount')}:{' '}
                          {item.account_id ? (
                            <a
                              href={`#/accounts/${encodeURIComponent(item.account_id)}`}
                              onClick={(ev) => {
                                ev.preventDefault();
                                navigate(`/accounts/${encodeURIComponent(item.account_id!)}`);
                              }}
                              className="font-medium text-[var(--accent)] hover:underline"
                            >
                              {item.account_name ?? item.account_id}
                            </a>
                          ) : (
                            <span className="text-[var(--fg-muted)]">{t('common.noAccount')}</span>
                          )}
                        </span>
                        <span className="tabular-nums">
                          {t('integrations.col.pagesCount')}: <strong>{item.pages_count}</strong>
                        </span>
                        <span className="tabular-nums">
                          {t('integrations.col.lastSync')}:{' '}
                          {item.last_sync_at ? fmtRelative(item.last_sync_at) : t('common.never')}
                        </span>
                        {item.expires_at ? (
                          <span className="tabular-nums">
                            {t('integrations.expiresAt')}: {fmtDateTime(item.expires_at)}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-[var(--fg-muted)]">
                          {t('integrations.scopesLabel')}:
                        </span>
                        {item.scopes.map((sc) => (
                          <code
                            key={sc}
                            className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-xs text-[var(--fg-secondary)]"
                          >
                            {sc}
                          </code>
                        ))}
                      </div>

                      {item.last_error ? (
                        <p className="font-mono text-xs text-[var(--status-err)]">
                          {item.last_error}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button compact onClick={() => openLinkDialog(item)}>
                        {t('integrations.linkAccountBtn')}
                      </Button>
                      {item.state === 'CONNECTED' ? (
                        <Button
                          compact
                          variant="primary"
                          disabled={syncingId === item.id}
                          onClick={() => void handleSync(item)}
                        >
                          <IconRefresh
                            width={13}
                            height={13}
                            className={syncingId === item.id ? 'animate-spin' : ''}
                          />
                          <span>{t('integrations.syncBtn')}</span>
                        </Button>
                      ) : null}
                      {item.state !== 'DISCONNECTED' ? (
                        <Button
                          compact
                          variant="danger"
                          onClick={() => setDisconnectTarget(item)}
                        >
                          {t('integrations.disconnectBtn')}
                        </Button>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* Link to Account Dialog */}
      <Dialog
        open={linkTarget !== null}
        title={t('integrations.linkDialogTitle')}
        description={t('integrations.linkDialogDesc')}
        closeLabel={t('common.close')}
        busy={linkSaving}
        onClose={() => setLinkTarget(null)}
      >
        <div className="space-y-4">
          <AccountPicker
            label={t('integrations.col.linkedAccount')}
            value={linkAccount}
            onChange={setLinkAccount}
            disabled={linkSaving}
            testId="integration-link-account-picker"
          />
          <div className="flex justify-end gap-2">
            <Button disabled={linkSaving} onClick={() => setLinkTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={linkSaving}
              onClick={() => void handleSaveLink()}
            >
              {linkSaving ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Disconnect Confirm Dialog */}
      <Dialog
        open={disconnectTarget !== null}
        title={t('integrations.disconnectTitle', { name: disconnectTarget?.name ?? '' })}
        description={t('integrations.disconnectDesc')}
        closeLabel={t('common.close')}
        busy={disconnecting}
        onClose={() => setDisconnectTarget(null)}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button disabled={disconnecting} onClick={() => setDisconnectTarget(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={disconnecting}
            onClick={() => void handleDisconnect()}
          >
            {t('integrations.disconnectBtn')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
