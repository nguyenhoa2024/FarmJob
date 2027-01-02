import { useEffect, useState, type FormEvent } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import type { Group } from '../types/api.ts';
import { Dialog } from './Dialog.tsx';
import { Badge, Button, EmptyState, INPUT_CLS } from './ui.tsx';
import { IconEdit, IconPlus, IconTrash } from './icons.tsx';

export function AccountGroupsDialog({
  open,
  groups,
  onClose,
  onChanged,
}: {
  open: boolean;
  groups: Group[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t, tError, pushToast } = useApp();

  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editNote, setEditNote] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  useEffect(() => {
    if (!open) {
      setNewName('');
      setNewNote('');
      setEditingId(null);
      setConfirmDeleteId(null);
      setErr(null);
    }
  }, [open]);

  const handleCreate = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await apiClient.createGroup({
        kind: 'account',
        name: newName.trim(),
        note: newNote,
      });
      setNewName('');
      setNewNote('');
      pushToast({ kind: 'success', message: t('groups.createdToast') });
      onChanged();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!editingId || !editName.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await apiClient.patchGroup(editingId, {
        name: editName.trim(),
        note: editNote,
      });
      setEditingId(null);
      pushToast({ kind: 'success', message: t('groups.updatedToast') });
      onChanged();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    setErr(null);
    try {
      await apiClient.deleteGroup(id);
      setConfirmDeleteId(null);
      pushToast({ kind: 'success', message: t('groups.deletedToast') });
      onChanged();
    } catch (e) {
      setErr(e);
      pushToast({
        kind: 'error',
        message: tError(e),
        requestId: e instanceof ApiError ? e.requestId : null,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      title={t('groups.accountTitle')}
      description={t('groups.accountSubtitle')}
      closeLabel={t('common.close')}
      busy={busy}
      onClose={onClose}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        {err ? (
          <div
            role="alert"
            className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2 text-[13px] text-[var(--status-err)]"
          >
            {tError(err)}
          </div>
        ) : null}

        {/* Create new account group */}
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 space-y-2.5"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              required
              minLength={1}
              maxLength={60}
              aria-label={t('groups.nameLabel')}
              placeholder={t('groups.namePlaceholder')}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className={INPUT_CLS}
            />
            <input
              type="text"
              maxLength={500}
              aria-label={t('groups.noteLabel')}
              placeholder={t('groups.noteLabel')}
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              className={INPUT_CLS}
            />
          </div>
          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              compact
              disabled={busy || !newName.trim()}
            >
              <IconPlus width={13} height={13} />
              <span>{t('groups.createBtn')}</span>
            </Button>
          </div>
        </form>

        {/* Groups list */}
        <div className="rounded-md border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] max-h-80 overflow-y-auto">
          {groups.length === 0 ? (
            <EmptyState title={t('groups.emptyTitle')} description={t('groups.emptyDesc')} />
          ) : (
            groups.map((g) => (
              <div key={g.id} className="p-3 space-y-2">
                {editingId === g.id ? (
                  <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-2">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        minLength={1}
                        maxLength={60}
                        aria-label={t('groups.nameLabel')}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className={INPUT_CLS}
                      />
                      <input
                        type="text"
                        maxLength={500}
                        aria-label={t('groups.noteLabel')}
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        className={INPUT_CLS}
                      />
                    </div>
                    <div className="flex justify-end gap-1.5">
                      <Button compact disabled={busy} onClick={() => setEditingId(null)}>
                        {t('common.cancel')}
                      </Button>
                      <Button
                        compact
                        type="submit"
                        variant="primary"
                        disabled={busy || !editName.trim()}
                      >
                        {t('common.save')}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-[var(--fg-primary)] truncate">
                          {g.name}
                        </span>
                        <Badge tone="neutral">
                          {t('groups.viewMembers', { count: g.members })}
                        </Badge>
                      </div>
                      {g.note ? (
                        <p className="mt-0.5 text-xs text-[var(--fg-muted)] break-words">
                          {g.note}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {confirmDeleteId === g.id ? (
                        <>
                          <Button
                            compact
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            {t('common.cancel')}
                          </Button>
                          <Button
                            compact
                            variant="danger"
                            disabled={busy}
                            onClick={() => void handleDelete(g.id)}
                          >
                            {t('common.confirm')}
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            compact
                            disabled={busy}
                            onClick={() => {
                              setEditingId(g.id);
                              setEditName(g.name);
                              setEditNote(g.note);
                              setConfirmDeleteId(null);
                            }}
                          >
                            <IconEdit width={13} height={13} />
                            <span>{t('common.edit')}</span>
                          </Button>
                          <Button
                            compact
                            variant="danger"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(g.id)}
                          >
                            <IconTrash width={13} height={13} />
                            <span>{t('common.delete')}</span>
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </Dialog>
  );
}
