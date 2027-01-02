import { useCallback, useState, type FormEvent } from 'react';
import { onDataChanged, useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canDeletePages, canEditPages } from '../lib/permissions.ts';
import type { AccessStatus, Change, ManagedPage } from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { AccountPicker, type AccountOption } from '../components/AccountPicker.tsx';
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
  SELECT_CLS,
  Skeleton,
  accessStatusTone,
} from '../components/ui.tsx';
import { IconChevronLeft, IconEdit, IconRefresh, IconTrash } from '../components/icons.tsx';

export function PageDetailScreen({ pageId }: { pageId: string }) {
  const {
    session,
    navigate,
    t,
    tError,
    fmtDateTime,
    fmtRelative,
    pushToast,
  } = useApp();

  const role = session?.user.role;
  const allowEdit = canEditPages(role);
  const allowDelete = canDeletePages(role);

  const [pageItem, setPageItem] = useState<ManagedPage | null>(null);
  const [history, setHistory] = useState<Change[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const historyPageSize = 15;

  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editAccount, setEditAccount] = useState<AccountOption | null>(null);
  const [editStatus, setEditStatus] = useState<AccessStatus>('PENDING');
  const [editNote, setEditNote] = useState('');
  const [editErr, setEditErr] = useState<unknown>(null);
  const [editSaving, setEditSaving] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const fetchAll = useCallback(
    (signal: AbortSignal) =>
      Promise.all([
        apiClient.getPage(pageId, signal),
        apiClient.getPageHistory(
          pageId,
          { page: historyPage, page_size: historyPageSize },
          signal,
        ),
      ]),
    [pageId, historyPage],
  );

  const { loading, loadErr, reload } = useLiveLoad(
    true,
    fetchAll,
    ([pg, hist]) => {
      setPageItem(pg);
      setHistory(hist.items);
      setHistoryTotal(hist.total);
    },
    onDataChanged(['pages', 'accounts']),
  );

  const openEdit = () => {
    if (!pageItem) return;
    setEditName(pageItem.name);
    setEditAccount(
      pageItem.account_id
        ? {
            id: pageItem.account_id,
            uid: pageItem.account_uid ?? '',
            name: pageItem.account_name ?? pageItem.account_id,
          }
        : null,
    );
    setEditStatus(pageItem.status);
    setEditNote(pageItem.note);
    setEditErr(null);
    setEditOpen(true);
  };

  const handleSave = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!pageItem) return;
    setEditSaving(true);
    setEditErr(null);
    try {
      const updated = await apiClient.patchPage(pageItem.id, {
        name: editName.trim(),
        account_id: editAccount?.id ?? null,
        status: editStatus,
        note: editNote,
      });
      setPageItem(updated);
      setEditOpen(false);
      pushToast({ kind: 'success', message: t('pages.updatedToast') });
      reload(true);
    } catch (err) {
      setEditErr(err);
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!pageItem) return;
    setDeleting(true);
    try {
      await apiClient.deletePage(pageItem.id);
      pushToast({ kind: 'success', message: t('pages.deletedToast') });
      navigate('/pages', { replace: true });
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

  if (loading && !pageItem) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4" role="status" aria-busy="true">
        <Skeleton className="h-6 w-48" />
        <div className={`p-5 ${PANEL_CLS}`}>
          <Skeleton className="h-28 w-full" />
        </div>
      </div>
    );
  }

  if (loadErr && !pageItem) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
        <h1 className="text-lg font-semibold tracking-tight">{pageId}</h1>
        <Button onClick={() => navigate('/pages')}>
          <IconChevronLeft width={14} height={14} />
          <span>{t('pages.detail.back')}</span>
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

  if (!pageItem) return null;

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <a
            href="#/pages"
            onClick={(ev) => {
              ev.preventDefault();
              navigate('/pages');
            }}
            className="inline-flex min-h-10 lg:min-h-8 items-center gap-1 text-[13px] font-medium text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
          >
            <IconChevronLeft width={14} height={14} />
            <span>{t('pages.detail.back')}</span>
          </a>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight break-words">
              {pageItem.name}
            </h1>
            <Badge tone={accessStatusTone(pageItem.status)}>
              {t(`accessStatus.${pageItem.status}` as TranslationKey)}
            </Badge>
            <Badge tone="neutral">
              {t(`source.${pageItem.source}` as TranslationKey)}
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
        <h2 className="mb-3 text-sm font-semibold">{t('pages.detail.infoTitle')}</h2>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-[var(--fg-muted)]">{t('pages.col.uid')}</dt>
            <dd className="mt-1 flex items-center gap-2">
              <span className="font-mono text-[var(--fg-primary)]">{pageItem.uid}</span>
              <CopyButton
                value={pageItem.uid}
                copyLabel={t('common.copy')}
                copiedLabel={t('common.copied')}
              />
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">{t('common.syncedAt')}</dt>
            <dd className="mt-1 tabular-nums text-[var(--fg-primary)]">
              {pageItem.synced_at ? fmtDateTime(pageItem.synced_at) : t('common.never')}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">{t('common.createdAt')}</dt>
            <dd className="mt-1 tabular-nums text-[var(--fg-primary)]">
              {fmtDateTime(pageItem.created_at)}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-[var(--fg-muted)]">{t('common.updatedAt')}</dt>
            <dd className="mt-1 tabular-nums text-[var(--fg-primary)]">
              {fmtDateTime(pageItem.updated_at)} ({fmtRelative(pageItem.updated_at)})
            </dd>
          </div>

          <div className="sm:col-span-2 lg:col-span-4">
            <dt className="text-xs text-[var(--fg-muted)]">{t('common.note')}</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--fg-primary)]">
              {pageItem.note || t('common.none')}
            </dd>
          </div>
        </dl>
      </section>

      {/* Linked Managing Account */}
      <section className={PANEL_CLS} data-testid="page-linked-account">
        <div className="border-b border-[var(--border-subtle)] px-4 py-3">
          <h2 className="text-sm font-semibold">{t('pages.detail.linkedAccountTitle')}</h2>
        </div>
        {pageItem.account_id ? (
          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[var(--fg-primary)]">
                {pageItem.account_name ?? pageItem.account_id}
              </p>
              {pageItem.account_uid ? (
                <p className="font-mono text-xs text-[var(--fg-muted)]">
                  UID: {pageItem.account_uid}
                </p>
              ) : null}
            </div>
            <Button
              onClick={() => navigate(`/accounts/${encodeURIComponent(pageItem.account_id!)}`)}
            >
              {t('pages.detail.openAccount')}
            </Button>
          </div>
        ) : (
          <EmptyState title={t('pages.detail.linkedAccountEmpty')} />
        )}
      </section>

      {/* Change History */}
      <ChangeHistoryPanel
        title={t('pages.detail.historyTitle')}
        emptyTitle={t('pages.detail.historyEmpty')}
        items={history}
        total={historyTotal}
        page={historyPage}
        pageSize={historyPageSize}
        onPageChange={setHistoryPage}
      />

      {/* Edit Dialog */}
      <Dialog
        open={editOpen}
        title={t('pages.editTitle')}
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
              htmlFor="page-detail-name"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.name')}
            </label>
            <input
              id="page-detail-name"
              type="text"
              required
              minLength={1}
              maxLength={120}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label
              htmlFor="page-detail-account"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.account')}
            </label>
            <AccountPicker
              id="page-detail-account"
              label={t('pages.field.account')}
              value={editAccount}
              onChange={setEditAccount}
              disabled={editSaving}
              testId="page-detail-account-picker"
            />
          </div>
          <div>
            <label
              htmlFor="page-detail-status"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.status')}
            </label>
            <select
              id="page-detail-status"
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
          <div>
            <label
              htmlFor="page-detail-note"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('pages.field.note')}
            </label>
            <textarea
              id="page-detail-note"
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
        title={t('pages.deleteTitle', { name: pageItem.name })}
        description={t('pages.deleteDesc')}
        busy={deleting}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
