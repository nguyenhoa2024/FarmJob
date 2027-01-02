import { useCallback, useState, type FormEvent } from 'react';
import { onDataChanged, useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canManageGroups } from '../lib/permissions.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { Group } from '../types/api.ts';
import { Dialog } from '../components/Dialog.tsx';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  TableSkeleton,
} from '../components/ui.tsx';
import { IconEdit, IconPlus, IconRefresh, IconTrash } from '../components/icons.tsx';

export function DeviceGroupsScreen() {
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
  const allowManage = canManageGroups(session?.user.role);

  const [groups, setGroups] = useState<Group[]>([]);
  const [formTarget, setFormTarget] = useState<Group | 'new' | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [formErr, setFormErr] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Group | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchGroups = useCallback(
    (signal: AbortSignal) => apiClient.getGroups('device', signal),
    [],
  );

  const { loading, loadErr, reload } = useLiveLoad(
    devicesEnabled,
    fetchGroups,
    (res) => setGroups(res.items),
    onDataChanged(['groups', 'devices']),
  );

  if (!devicesEnabled) return null;

  const openCreate = () => {
    setFormTarget('new');
    setNameInput('');
    setNoteInput('');
    setFormErr(null);
  };

  const openEdit = (g: Group) => {
    setFormTarget(g);
    setNameInput(g.name);
    setNoteInput(g.note);
    setFormErr(null);
  };

  const handleSave = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!formTarget) return;
    setSaving(true);
    setFormErr(null);
    try {
      if (formTarget === 'new') {
        const created = await apiClient.createGroup({
          kind: 'device',
          name: nameInput.trim(),
          note: noteInput,
        });
        setGroups((prev) =>
          [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
        );
        pushToast({ kind: 'success', message: t('groups.createdToast') });
      } else {
        const updated = await apiClient.patchGroup(formTarget.id, {
          name: nameInput.trim(),
          note: noteInput,
        });
        setGroups((prev) =>
          prev
            .map((g) => (g.id === updated.id ? updated : g))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
        pushToast({ kind: 'success', message: t('groups.updatedToast') });
      }
      setFormTarget(null);
    } catch (err) {
      setFormErr(err);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiClient.deleteGroup(deleteTarget.id);
      setGroups((prev) => prev.filter((g) => g.id !== deleteTarget.id));
      setDeleteTarget(null);
      pushToast({ kind: 'success', message: t('groups.deletedToast') });
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('groups.deviceTitle')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('groups.deviceSubtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {allowManage ? (
            <Button variant="primary" onClick={openCreate}>
              <IconPlus width={14} height={14} />
              <span>{t('groups.createBtn')}</span>
            </Button>
          ) : null}
          <Button onClick={() => reload()} aria-label={t('common.refresh')}>
            <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
        />
      ) : null}

      <div className={PANEL_CLS}>
        {loading && groups.length === 0 ? (
          <TableSkeleton rows={4} cols={isMobile ? 2 : 4} />
        ) : groups.length === 0 ? (
          <EmptyState
            title={t('groups.emptyTitle')}
            description={t('groups.emptyDesc')}
            action={
              allowManage ? (
                <Button variant="primary" onClick={openCreate}>
                  <IconPlus width={14} height={14} />
                  <span>{t('groups.createBtn')}</span>
                </Button>
              ) : undefined
            }
          />
        ) : isMobile ? (
          <div className="divide-y divide-[var(--border-subtle)]">
            {groups.map((g) => (
              <div key={g.id} className="p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--fg-primary)]">
                    {g.name}
                  </span>
                  <a
                    href={`#/devices?group_id=${encodeURIComponent(g.id)}`}
                    onClick={(ev) => {
                      ev.preventDefault();
                      navigate(`/devices?group_id=${encodeURIComponent(g.id)}`);
                    }}
                    className="inline-flex min-h-10 items-center text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    <Badge tone="accent">
                      {t('groups.viewMembers', { count: g.members })}
                    </Badge>
                  </a>
                </div>
                {g.note ? (
                  <p className="text-xs text-[var(--fg-muted)]">{g.note}</p>
                ) : null}
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--fg-muted)] tabular-nums">
                  <span>{fmtDateTime(g.updated_at)}</span>
                  {allowManage ? (
                    <div className="flex items-center gap-1.5">
                      <Button compact onClick={() => openEdit(g)}>
                        {t('common.edit')}
                      </Button>
                      <Button
                        compact
                        variant="danger"
                        onClick={() => setDeleteTarget(g)}
                      >
                        {t('common.delete')}
                      </Button>
                    </div>
                  ) : null}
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
                    {t('groups.col.name')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('groups.col.members')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold">{t('groups.col.note')}</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('groups.col.updatedAt')}
                  </th>
                  {allowManage ? (
                    <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
                      {t('common.actions')}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {groups.map((g) => (
                  <tr key={g.id} className="hover:bg-[var(--bg-hover)]">
                    <td className="px-4 py-2.5 font-medium text-[var(--fg-primary)] whitespace-nowrap">
                      {g.name}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <a
                        href={`#/devices?group_id=${encodeURIComponent(g.id)}`}
                        onClick={(ev) => {
                          ev.preventDefault();
                          navigate(`/devices?group_id=${encodeURIComponent(g.id)}`);
                        }}
                        className="font-mono font-medium text-[var(--accent)] hover:underline tabular-nums"
                      >
                        {t('groups.viewMembers', { count: g.members })}
                      </a>
                    </td>
                    <td className="px-3 py-2.5 text-[var(--fg-secondary)]">
                      {g.note || t('common.none')}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                      {fmtDateTime(g.updated_at)}
                    </td>
                    {allowManage ? (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button compact onClick={() => openEdit(g)}>
                            <IconEdit width={13} height={13} />
                            <span>{t('common.edit')}</span>
                          </Button>
                          <Button
                            compact
                            variant="danger"
                            onClick={() => setDeleteTarget(g)}
                          >
                            <IconTrash width={13} height={13} />
                            <span>{t('common.delete')}</span>
                          </Button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Group Dialog */}
      <Dialog
        open={formTarget !== null}
        title={formTarget === 'new' ? t('groups.createTitle') : t('groups.editTitle')}
        closeLabel={t('common.close')}
        busy={saving}
        onClose={() => setFormTarget(null)}
      >
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          {formErr ? (
            <div
              role="alert"
              className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
            >
              {tError(formErr)}
            </div>
          ) : null}
          <div>
            <label
              htmlFor="dev-group-name"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('groups.nameLabel')}
            </label>
            <input
              id="dev-group-name"
              type="text"
              required
              minLength={1}
              maxLength={60}
              placeholder={t('groups.namePlaceholder')}
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label
              htmlFor="dev-group-note"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('groups.noteLabel')}
            </label>
            <textarea
              id="dev-group-note"
              rows={3}
              maxLength={500}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              className={`${INPUT_CLS} py-2`}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button disabled={saving} onClick={() => setFormTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={saving || !nameInput.trim()}>
              {saving ? t('common.saving') : formTarget === 'new' ? t('common.create') : t('common.save')}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Delete Group Confirm Dialog */}
      <Dialog
        open={deleteTarget !== null}
        title={t('groups.deleteTitle', { name: deleteTarget?.name ?? '' })}
        description={t('groups.deleteDesc')}
        closeLabel={t('common.close')}
        busy={deleting}
        onClose={() => setDeleteTarget(null)}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button disabled={deleting} onClick={() => setDeleteTarget(null)}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" disabled={deleting} onClick={() => void handleDelete()}>
            {deleting ? t('common.deleting') : t('common.delete')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
