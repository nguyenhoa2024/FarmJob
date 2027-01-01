import { useState, type FormEvent } from 'react';
import { ApiError, apiClient } from '../lib/api.ts';
import { useApp } from '../context/AppContext.tsx';
import { Dialog } from './Dialog.tsx';
import { Button, INPUT_CLS } from './ui.tsx';

export function ChangePasswordDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t, tError, pushToast } = useApp();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const resetAndClose = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setErrorMsg(null);
    onClose();
  };

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    setErrorMsg(null);

    if (newPassword.length < 10) {
      setErrorMsg(t('password.tooShort'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg(t('password.mismatch'));
      return;
    }

    setSubmitting(true);
    try {
      await apiClient.changePassword(currentPassword, newPassword);
      pushToast({ kind: 'success', message: t('password.success') });
      resetAndClose();
    } catch (err) {
      setErrorMsg(tError(err));
      if (err instanceof ApiError && err.status === 401) {
        resetAndClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      title={t('password.title')}
      description={t('password.desc')}
      closeLabel={t('common.close')}
      busy={submitting}
      onClose={resetAndClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        {errorMsg ? (
          <div
            role="alert"
            className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2 text-xs text-[var(--status-err)]"
          >
            {errorMsg}
          </div>
        ) : null}

        <div>
          <label
            htmlFor="pw-current"
            className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]"
          >
            {t('password.current')}
          </label>
          <input
            id="pw-current"
            type="password"
            required
            maxLength={200}
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className={INPUT_CLS}
          />
        </div>

        <div>
          <label
            htmlFor="pw-new"
            className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]"
          >
            {t('password.new')}
          </label>
          <input
            id="pw-new"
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
            htmlFor="pw-confirm"
            className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]"
          >
            {t('password.confirm')}
          </label>
          <input
            id="pw-confirm"
            type="password"
            required
            minLength={10}
            maxLength={200}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className={INPUT_CLS}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button disabled={submitting} onClick={resetAndClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
