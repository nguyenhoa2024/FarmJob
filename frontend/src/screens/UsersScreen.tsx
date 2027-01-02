import { useCallback, useState, type FormEvent } from 'react';
import { useLiveLoad, usePageInRange } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canManageUsers } from '../lib/permissions.ts';
import { useIsMobileLayout } from '../lib/useIsMobile.ts';
import type { Role, User } from '../types/api.ts';
import { Dialog } from '../components/Dialog.tsx';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  SELECT_CLS,
  Pagination,
  TableSkeleton,
} from '../components/ui.tsx';
import { IconPlus, IconRefresh } from '../components/icons.tsx';

const PAGE_SIZE = 25;

export function UsersScreen() {
  const {
    session,
    navigate,
    t,
    tError,
    fmtDateTime,
    pushToast,
  } = useApp();

  const isMobile = useIsMobileLayout();
  const allowed = canManageUsers(session?.user.role);

  const [users, setUsers] = useState<User[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // Create user modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<Role>('operator');
  const [createErr, setCreateErr] = useState<unknown>(null);
  const [creating, setCreating] = useState(false);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<User | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetValidationKey, setResetValidationKey] = useState<'password.tooShort' | null>(
    null,
  );
  const [resetErr, setResetErr] = useState<unknown>(null);
  const [resetSaving, setResetSaving] = useState(false);

  // Disable user confirmation modal
  const [disableTarget, setDisableTarget] = useState<User | null>(null);

  const fetchUsers = useCallback(
    (signal: AbortSignal) => apiClient.getUsers({ page, page_size: PAGE_SIZE }, signal),
    [page],
  );
  const { loading, loadErr, reload, ready, view } = useLiveLoad(
    allowed,
    fetchUsers,
    (res) => {
      setUsers(res.items);
      setTotal(res.total);
    },
    (patch) => (patch.activities.some((a) => /^(user|auth)\./.test(a.action)) ? 1000 : null),
  );

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  usePageInRange(ready, page, totalPages, setPage);

  // passwords must not outlive their dialog
  const closeCreate = () => {
    setCreateOpen(false);
    setNewPassword('');
    setCreateErr(null);
  };
  const closeReset = () => {
    setResetTarget(null);
    setResetPassword('');
    setResetValidationKey(null);
    setResetErr(null);
  };

  if (!allowed) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
        <h1 className="text-lg font-semibold tracking-tight">{t('users.title')}</h1>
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

  const handleCreateUser = async (ev: FormEvent) => {
    ev.preventDefault();
    setCreateErr(null);
    setCreating(true);
    try {
      await apiClient.createUser({
        username: newUsername.trim(),
        password: newPassword,
        role: newRole,
      });
      // the newest user is first
      if (page === 1) reload(true);
      else setPage(1);
      setCreateOpen(false);
      setNewUsername('');
      setNewPassword('');
      setNewRole('operator');
      pushToast({ kind: 'success', message: t('users.createdToast') });
    } catch (err) {
      setCreateErr(err);
    } finally {
      setCreating(false);
    }
  };

  const handleRoleChange = async (user: User, role: Role) => {
    if (user.role === role) return;
    setBusyUserId(user.id);
    try {
      const updated = await apiClient.patchUser(user.id, { role });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      pushToast({ kind: 'success', message: t('users.updatedToast') });
    } catch (err) {
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleDisabled = async (user: User, nextDisabled: boolean) => {
    setBusyUserId(user.id);
    try {
      const updated = await apiClient.patchUser(user.id, { disabled: nextDisabled });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      setDisableTarget(null);
      pushToast({ kind: 'success', message: t('users.updatedToast') });
    } catch (err) {
      setDisableTarget(null);
      pushToast({
        kind: 'error',
        message: tError(err),
        requestId: err instanceof ApiError ? err.requestId : null,
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleResetPassword = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!resetTarget) return;
    setResetValidationKey(null);
    setResetErr(null);
    if (resetPassword.length < 10) {
      setResetValidationKey('password.tooShort');
      return;
    }
    setResetSaving(true);
    try {
      const updated = await apiClient.patchUser(resetTarget.id, {
        password: resetPassword,
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setResetTarget(null);
      setResetPassword('');
      pushToast({ kind: 'success', message: t('users.updatedToast') });
    } catch (err) {
      setResetErr(err);
    } finally {
      setResetSaving(false);
    }
  };

  const resetErrorMsg = resetValidationKey
    ? t(resetValidationKey)
    : resetErr
      ? tError(resetErr)
      : null;

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('users.title')}</h1>
          <p className="text-[13px] text-[var(--fg-muted)]">{t('users.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            onClick={() => {
              setCreateErr(null);
              setCreateOpen(true);
            }}
          >
            <IconPlus width={14} height={14} />
            <span>{t('users.createBtn')}</span>
          </Button>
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

      <div className={PANEL_CLS} {...view}>
        {loading && users.length === 0 ? (
          <TableSkeleton rows={4} cols={isMobile ? 2 : 5} />
        ) : isMobile ? (
          /* Mobile List of Rows (< 768px) */
          <div className="divide-y divide-[var(--border-subtle)]" data-testid="users-mobile-list">
            {users.map((u) => {
              const isSelf = session?.user.id === u.id;
              const busy = busyUserId === u.id || !ready; // rows of the previous page are only shown
              return (
                <div key={u.id} className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-semibold text-[var(--fg-primary)] truncate">
                        {u.username}
                      </span>
                      {isSelf ? (
                        <Badge tone="accent">{t('users.youBadge')}</Badge>
                      ) : null}
                    </div>
                    <Badge tone={u.disabled ? 'danger' : 'success'}>
                      {u.disabled ? t('users.statusDisabled') : t('users.statusActive')}
                    </Badge>
                  </div>

                  <div className="text-xs text-[var(--fg-muted)] space-y-0.5 tabular-nums">
                    <div>
                      {t('users.col.lastLogin')}:{' '}
                      {u.last_login_at ? fmtDateTime(u.last_login_at) : t('common.never')}
                    </div>
                    <div>
                      {t('users.col.createdAt')}: {fmtDateTime(u.created_at)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <select
                      aria-label={`${t('users.col.role')} ${u.username}`}
                      disabled={busy}
                      value={u.role}
                      onChange={(e) =>
                        void handleRoleChange(u, e.target.value as Role)
                      }
                      className={SELECT_CLS}
                    >
                      <option value="admin">{t('role.admin')}</option>
                      <option value="operator">{t('role.operator')}</option>
                      <option value="viewer">{t('role.viewer')}</option>
                    </select>

                    <Button
                      disabled={busy}
                      onClick={() => {
                        setResetTarget(u);
                        setResetPassword('');
                        setResetValidationKey(null);
                        setResetErr(null);
                      }}
                    >
                      {t('users.resetPasswordBtn')}
                    </Button>

                    {u.disabled ? (
                      <Button
                        disabled={busy}
                        onClick={() => void handleToggleDisabled(u, false)}
                      >
                        {t('users.enableBtn')}
                      </Button>
                    ) : (
                      <Button
                        variant="danger"
                        disabled={busy}
                        onClick={() => setDisableTarget(u)}
                      >
                        {t('users.disableBtn')}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Desktop Dense 13px Table (>= 768px) */
          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs uppercase tracking-wider text-[var(--fg-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold whitespace-nowrap">
                    {t('users.col.username')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('users.col.role')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('users.col.status')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('users.col.lastLogin')}
                  </th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                    {t('users.col.createdAt')}
                  </th>
                  <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
                    {t('common.actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {users.map((u) => {
                  const isSelf = session?.user.id === u.id;
                  const busy = busyUserId === u.id || !ready; // rows of the previous page are only shown
                  return (
                    <tr key={u.id} className="hover:bg-[var(--bg-hover)]">
                      <td className="px-4 py-2.5 whitespace-nowrap font-medium text-[var(--fg-primary)]">
                        <span>{u.username}</span>
                        {isSelf ? (
                          <Badge tone="accent" className="ml-1.5">
                            {t('users.youBadge')}
                          </Badge>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <select
                          aria-label={`${t('users.col.role')} ${u.username}`}
                          disabled={busy}
                          value={u.role}
                          onChange={(e) =>
                            void handleRoleChange(u, e.target.value as Role)
                          }
                          className={SELECT_CLS}
                        >
                          <option value="admin">{t('role.admin')}</option>
                          <option value="operator">{t('role.operator')}</option>
                          <option value="viewer">{t('role.viewer')}</option>
                        </select>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone={u.disabled ? 'danger' : 'success'}>
                          {u.disabled
                            ? t('users.statusDisabled')
                            : t('users.statusActive')}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                        {u.last_login_at
                          ? fmtDateTime(u.last_login_at)
                          : t('common.never')}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-[var(--fg-muted)]">
                        {fmtDateTime(u.created_at)}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            compact
                            disabled={busy}
                            onClick={() => {
                              setResetTarget(u);
                              setResetPassword('');
                              setResetValidationKey(null);
                              setResetErr(null);
                            }}
                          >
                            {t('users.resetPasswordBtn')}
                          </Button>
                          {u.disabled ? (
                            <Button
                              compact
                              disabled={busy}
                              onClick={() => void handleToggleDisabled(u, false)}
                            >
                              {t('users.enableBtn')}
                            </Button>
                          ) : (
                            <Button
                              compact
                              variant="danger"
                              disabled={busy}
                              onClick={() => setDisableTarget(u)}
                            >
                              {t('users.disableBtn')}
                            </Button>
                          )}
                        </div>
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
      </div>

      {/* Create User Modal */}
      <Dialog
        open={createOpen}
        title={t('users.createTitle')}
        closeLabel={t('common.close')}
        busy={creating}
        onClose={closeCreate}
      >
        <form onSubmit={(e) => void handleCreateUser(e)} className="space-y-3">
          {createErr ? (
            <div
              role="alert"
              className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
            >
              {tError(createErr)}
            </div>
          ) : null}

          <div>
            <label
              htmlFor="new-user-username"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('users.usernameField')}
            </label>
            <input
              id="new-user-username"
              type="text"
              required
              minLength={3}
              maxLength={32}
              pattern="^[a-z0-9._-]{3,32}$"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              className={INPUT_CLS}
            />
            <p className="mt-1 text-xs text-[var(--fg-muted)]">
              {t('users.usernameHint')}
            </p>
          </div>

          <div>
            <label
              htmlFor="new-user-password"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('users.passwordField')}
            </label>
            <input
              id="new-user-password"
              type="password"
              required
              minLength={10}
              maxLength={200}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label
              htmlFor="new-user-role"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('users.roleField')}
            </label>
            <select
              id="new-user-role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as Role)}
              className={`${SELECT_CLS} w-full`}
            >
              <option value="admin">{t('role.admin')}</option>
              <option value="operator">{t('role.operator')}</option>
              <option value="viewer">{t('role.viewer')}</option>
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button disabled={creating} onClick={closeCreate}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={creating}>
              {creating ? t('common.saving') : t('common.create')}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Reset Password Modal */}
      <Dialog
        open={resetTarget !== null}
        title={t('users.resetPasswordTitle', {
          username: resetTarget?.username ?? '',
        })}
        description={t('users.resetPasswordDesc')}
        closeLabel={t('common.close')}
        busy={resetSaving}
        onClose={closeReset}
      >
        <form onSubmit={(e) => void handleResetPassword(e)} className="space-y-3">
          {resetErrorMsg ? (
            <div
              role="alert"
              className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
            >
              {resetErrorMsg}
            </div>
          ) : null}
          <div>
            <label
              htmlFor="reset-user-pw"
              className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
            >
              {t('users.newPasswordField')}
            </label>
            <input
              id="reset-user-pw"
              type="password"
              required
              minLength={10}
              maxLength={200}
              autoComplete="new-password"
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              className={INPUT_CLS}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button disabled={resetSaving} onClick={closeReset}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={resetSaving}>
              {resetSaving ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Disable Confirmation Modal */}
      <Dialog
        open={disableTarget !== null}
        title={t('users.disableConfirmTitle')}
        description={t('users.disableConfirmDesc', {
          username: disableTarget?.username ?? '',
        })}
        closeLabel={t('common.close')}
        busy={busyUserId !== null}
        onClose={() => setDisableTarget(null)}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            disabled={busyUserId !== null}
            onClick={() => setDisableTarget(null)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={busyUserId !== null}
            onClick={() => {
              if (disableTarget) {
                void handleToggleDisabled(disableTarget, true);
              }
            }}
          >
            {t('users.disableBtn')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
