import { useEffect, useState, type FormEvent } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { Dialog } from './Dialog.tsx';
import { Button, INPUT_CLS } from './ui.tsx';

export function ConfirmDeleteDialog({
  open,
  title,
  description,
  confirmWord = 'DELETE',
  busy = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmWord?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}) {
  const { t } = useApp();
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (!open) setTyped('');
  }, [open]);

  const matches = typed.trim() === confirmWord;

  const handleSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!matches || busy) return;
    void onConfirm();
  };

  return (
    <Dialog
      open={open}
      title={title}
      description={description}
      closeLabel={t('common.close')}
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label
            htmlFor="confirm-delete-input"
            className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
          >
            {t('common.deleteConfirmPrompt', { word: confirmWord })}
          </label>
          <input
            id="confirm-delete-input"
            type="text"
            autoComplete="off"
            placeholder={confirmWord}
            disabled={busy}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className={`${INPUT_CLS} font-mono`}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="danger" disabled={!matches || busy}>
            {busy ? t('common.deleting') : t('common.delete')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
