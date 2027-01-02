import { useCallback, useState, type FormEvent } from 'react';
import { onDataChanged, useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canDeleteAccounts, canEditAccounts } from '../lib/permissions.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type {
  AccessStatus,
  Account,
  Change,
  Group,
  ManagedPage,
} from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { ChangeHistoryPanel } from '../components/ChangeHistoryPanel.tsx';
import { ConfirmDeleteDialog } from '../components/ConfirmDeleteDialog.tsx';
import { Dialog } from '../components/Dialog.tsx';
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  Pagination,
  SELECT_CLS,
  Skeleton,
  accessStatusTone,
} from '../components/ui.tsx';
import { IconChevronLeft, IconEdit, IconRefresh, IconTrash } from '../components/icons.tsx';

export function AccountDetailScreen({ accountId }: { accountId: string }) {
  const {
    session,
    navigate,
    t,
    tError,
    fmtDateTime,
    fmtRelative,
    pushToast,
  } = useApp();

  const isMobile = useIsMobileLayout();
  const role = session?.user.role;
  const allowEdit = canEditAccounts(role);
  const allowDelete = canDeleteAccounts(role);

  const [account, setAccount] = useState<Account | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [linkedPages, setLinkedPages] = useState<ManagedPage[]>([]);
  const [pagesTotal, setPagesTotal] = useState(0);
  const [pagesPage, setPagesPage] = useState(1);
  const pagesPageSize = 10;

  const [history, setHistory] = useState<Change[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const historyPageSize = 15;

  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editGroupId, setEditGroupId] = useState('');
  const [editStatus, setEditStatus] = useState<AccessStatus>('PENDING');
  const [editNote, setEditNote] = useState('');
  const [editErr, setEditErr] = useState<unknown>(null);
  const [editSaving, setEditSaving] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const fetchAll = useCallback(
    (signal: AbortSignal) =>
      Promise.all([
        apiClient.getAccount(accountId, signal),
        apiClient.getPages(
          { account_id: accountId, page: pagesPage, page_size: pagesPageSize },
          signal,
        ),
        apiClient.getAccountHistory(
          accountId,
          { page: historyPage, page_size: historyPageSize },
          signal,
        ),
        apiClient.getGroups('account', signal),
      ]),
    [accountId, pagesPage, historyPage],
  );

  const { loading, loadErr, reload } = useLiveLoad(
    true,
    fetchAll,
    ([acc, pgRes, histRes, grpRes]) => {
      setAccount(acc);
      setLinkedPages(pgRes.items);
      setPagesTotal(pgRes.total);
      setHistory(histRes.items);
      setHistoryTotal(histRes.total);
      setGroups(grpRes.items);
    },
    onDataChanged(['accounts', 'pages', 'groups']),
  );

  const openEdit = () => {
    if (!account) return;
    setEditName(account.name);
    setEditGroupId(account.group_id ?? '');
    setEditStatus(account.status);
    setEditNote(account.note);
    setEditErr(null);
    setEditOpen(true);
  };

  const handleSave = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!account) return;
    setEditSaving(true);
    setEditErr(null);
    try {
      const updated = await apiClient.patchAccount(account.id, {
        name: editName.trim(),
        group_id: editGroupId === '' ? null : editGroupId,
        status: editStatus,
        note: editNote,
      });
      setAccount(updated);
      setEditOpen(false);
      pushToast({ kind: 'success', message: t('accounts.updatedToast') });
      reload(true);
    } catch (err) {
      setEditErr(err);
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!account) return;
    setDeleting(true);
    try {
      await apiClient.deleteAccount(account.id);
      pushToast({ kind: 'success', message: t('accounts.deletedToast') });
      navigate('/accounts', { replace: true });
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
      setDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  if (loading && !account) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4" role="status" aria-busy="true">
        <Skeleton className="h-6 w-48" />
        <div className={`p-5 ${PANEL_CLS}`}>
          <Skeleton className="h-28 w-full" />
        </div>
      </div>
    );
  }

  if (loadErr && !account) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
        <h1 className="text-lg font-semibold tracking-tight">{accountId}</h1>
        <Button onClick={() => navigate('/accounts')}>
          <IconChevronLeft width={14} height={14} />
          <span>{t('accounts.detail.back')}</span>
        </Button>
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

  if (!account) return null;

  const pgFrom = pagesTotal === 0 ? 0 : (pagesPage - 1) * pagesPageSize + 1;
  const pgTo = Math.min(pagesTotal, pagesPage * pagesPageSize);
  const pgTotalPages = Math.max(1, Math.ceil(pagesTotal / pagesPageSize));

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <a
            href="#/accounts"
            onClick={(ev) => {
              ev.preventDefault();
              navigate('/accounts');
            }}
            className="inline-flex min-h-10 lg:min-h-8 items-center gap-1 text-[13px] font-medium text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
          >
            <IconChevronLeft width={14} height={14} />
            <span>{t('accounts.detail.back')}</span>
          </a>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight break-words">
              {account.name}
            </h1>
            <Badge tone={accessStatusTone(account.status)}>
              {t(`accessStatus.${account.status}` as TranslationKey)}
            </Badge>
            <Badge tone="neutral">
              {t(`source.${account.source}` as TranslationKey)}
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowEdit ? (
            <Button onClick={openEdit}>
              <IconEdit width={14} height={14} />
              <span>{t('common.edit')}</span>
            </Button>
          ) : null}
          {allowDelete ? (
            <Button variant="danger" onClick={() => setDeleteOpen(true)}>
              <IconTrash width={14} height={14} />
              <span>{t('common.delete')}</span>
            </Button>
          ) : null}
          <Button onClick={() => reload()} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      {/* Metadata Card */}
      <section className={`p-4 ${PANEL_CLS}`}>
        <h2 className="mb-3 text-sm font-semibold">{t('accounts.detail.infoTitle')}</h2>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-[var(--fg-muted)]">{t('accounts.col.uid')}</dt>
            <dd className="mt-1 flex items-center gap-2">
              <span className="font-mono text-[var(--fg-primary)]">{account.uid}</span>
              <CopyButton
                value={account.uid}
                copyLabel={t('common.copy')}
                copiedLabel={t('common.copied')}
              />
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">{t('accounts.col.group')}</dt>
            <dd className="mt-1 font-medium text-[var(--fg-primary)]">
              {account.group_id && account.group_name ? (
                <a
                  href={`#/accounts?group_id=${encodeURIComponent(account.group_id)}`}
                  onClick={(ev) => {
                    ev.preventDefault();
                    navigate(`/accounts?group_id=${encodeURIComponent(account.group_id!)}`);
                  }}
                  className="text-[var(--accent)] hover:underline"
                >
                  {account.group_name}
                </a>
              ) : (
                t('common.noGroup')
              )}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">{t('common.syncedAt')}</dt>
            <dd className="mt-1 tabular-nums text-[var(--fg-primary)]">
              {account.synced_at ? fmtDateTime(account.synced_at) : t('common.never')}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">{t('common.updatedAt')}</dt>
            <dd className="mt-1 tabular-nums text-[var(--fg-primary)]">
              {fmtDateTime(account.updated_at)} ({fmtRelative(account.updated_at)})
            </dd>
          </div>

          <div className="sm:col-span-2 lg:col-span-4">
            <dt className="text-xs text-[var(--fg-muted)]">{t('common.note')}</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--fg-primary)]">
              {account.note || t('common.none')}
            </dd>
          </div>
        </dl>
      </section>

      {/* Linked Pages */}
      <section className={PANEL_CLS} data-testid="account-linked-pages">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">{t('accounts.detail.linkedPagesTitle')}</h2>
            <Badge tone="neutral">{pagesTotal}</Badge>
          </div>
          <a
            href={`#/pages?account_id=${encodeURIComponent(account.id)}`}
            onClick={(ev) => {
              ev.preventDefault();
              navigate(`/pages?account_id=${encodeURIComponent(account.id)}`);
            }}
            className="inline-flex min-h-10 lg:min-h-7 items-center text-[13px] font-medium text-[var(--accent)] hover:underline"
          >
            {t('accounts.detail.viewAllLinkedPages')}
          </a>
        </div>

        {linkedPages.length === 0 ? (
          <EmptyState title={t('accounts.detail.linkedPagesEmpty')} />
        ) : isMobile ? (
          <div className="divide-y divide-[var(--border-subtle)]">
            {linkedPages.map((pg) => (
              <div key={pg.id} className="p-3.5 space-y-1.5">
                <a
                  href={`#/pages/${encodeURIComponent(pg.id)}`}
                  onClick={(ev) => {
                    ev.preventDefault();
                    navigate(`/pages/${encodeURIComponent(pg.id)}`);
                  }}
                  className="inline-flex min-h-10 items-center text-sm font-semibold text-[var(--accent)] hover:underline"
                >
                  {pg.name}
                </a>
                <p className="font-mono text-xs text-[var(--fg-muted)]">{pg.uid}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={accessStatusTone(pg.status)}>
                    {t(`accessStatus.${pg.status}` as TranslationKey)}
                  </Badge>
                  <Badge tone="neutral">
                    {t(`source.${pg.source}` as TranslationKey)}
                  </Badge>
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
                    {t('pages.col.uid')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pages.col.name')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pages.col.status')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pages.col.source')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('pages.col.updatedAt')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {linkedPages.map((pg) => (
                  <tr key={pg.id} className="hover:bg-[var(--bg-hover)]">
                    <td className="px-4 py-2.5 font-mono text-xs text-[var(--fg-primary)]">
                      {pg.uid}
                    </td>
                    <td className="px-3 py-2.5">
                      <a
                        href={`#/pages/${encodeURIComponent(pg.id)}`}
                        onClick={(ev) => {
                          ev.preventDefault();
                          navigate(`/pages/${encodeURIComponent(pg.id)}`);
                        }}
                        className="font-medium text-[var(--accent)] hover:underline"
                      >
                        {pg.name}
                      </a>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge tone={accessStatusTone(pg.status)}>
                        {t(`accessStatus.${pg.status}` as TranslationKey)}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge tone="neutral">
                        {t(`source.${pg.source}` as TranslationKey)}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                      {fmtRelative(pg.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pagesTotal > pagesPageSize ? (
          <Pagination
            page={pagesPage}
            pageSize={pagesPageSize}
            total={pagesTotal}
            summaryText={t('pagination.summary', { from: pgFrom, to: pgTo, total: pagesTotal })}
            pageOfText={t('pagination.pageOf', { page: pagesPage, totalPages: pgTotalPages })}
            prevLabel={t('pagination.prev')}
            nextLabel={t('pagination.next')}
            onPageChange={setPagesPage}
          />
        ) : null}
      </section>

      {/* Change History */}
      <ChangeHistoryPanel
        title={t('accounts.detail.historyTitle')}
        emptyTitle={t('accounts.detail.historyEmpty')}
        items={history}
        total={historyTotal}
        page={historyPage}
        pageSize={historyPageSize}
        onPageChange={setHistoryPage}
      />

      {/* Edit Dialog */}
      <Dialog
        open={editOpen}
        title={t('accounts.editTitle')}
        closeLabel={t('common.close')}
        busy={editSaving}
        onClose={() => setEditOpen(false)}
      >
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          {editErr ? (
            <div
              role="alert"
              className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
            >
              {tError(editErr)}
            </div>
          ) : null}
          <div>
            <label
              htmlFor="acc-detail-name"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('accounts.field.name')}
            </label>
            <input
              id="acc-detail-name"
              type="text"
              required
              minLength={1}
              maxLength={120}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className={INPUT_CLS}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="acc-detail-group"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('accounts.field.group')}
              </label>
              <select
                id="acc-detail-group"
                value={editGroupId}
                onChange={(e) => setEditGroupId(e.target.value)}
                className={`${SELECT_CLS} w-full`}
              >
                <option value="">{t('common.noGroup')}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="acc-detail-status"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('accounts.field.status')}
              </label>
              <select
                id="acc-detail-status"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as AccessStatus)}
                className={`${SELECT_CLS} w-full`}
              >
                <option value="AUTHORIZED">{t('accessStatus.AUTHORIZED')}</option>
                <option value="PENDING">{t('accessStatus.PENDING')}</option>
                <option value="EXPIRED">{t('accessStatus.EXPIRED')}</option>
                <option value="REVOKED">{t('accessStatus.REVOKED')}</option>
              </select>
            </div>
          </div>
          <div>
            <label
              htmlFor="acc-detail-note"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('accounts.field.note')}
            </label>
            <textarea
              id="acc-detail-note"
              rows={3}
              maxLength={500}
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              className={`${INPUT_CLS} py-2`}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button disabled={editSaving} onClick={() => setEditOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={editSaving}>
              {editSaving ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDeleteDialog
        open={deleteOpen}
        title={t('accounts.deleteTitle', { name: account.name })}
        description={t('accounts.deleteDesc')}
        busy={deleting}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
