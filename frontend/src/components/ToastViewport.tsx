import { IconClose } from './icons.tsx';

export interface ToastAction {
  label: string;
  href: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  kind: 'success' | 'error' | 'warning' | 'info';
  message: string;
  requestId?: string | null;
  role?: 'status' | 'alert';
  action?: ToastAction;
}

export function ToastViewport({
  toasts,
  closeLabel,
  onDismiss,
}: {
  toasts: ToastItem[];
  closeLabel: string;
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-50 flex flex-col gap-2 pointer-events-none"
    >
      {toasts.map((toast) => {
        let toneCls =
          'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--fg-primary)]';
        if (toast.kind === 'success') {
          toneCls =
            'border-[var(--status-ok-border)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]';
        } else if (toast.kind === 'warning') {
          toneCls =
            'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn)]';
        } else if (toast.kind === 'error') {
          toneCls =
            'border-[var(--status-err-border)] bg-[var(--status-err-bg)] text-[var(--status-err)]';
        }

        const ariaRole = toast.role ?? (toast.kind === 'error' ? 'alert' : 'status');

        return (
          <div
            key={toast.id}
            role={ariaRole}
            data-testid={toast.action ? 'alert-toast' : undefined}
            className={`pointer-events-auto flex items-start justify-between gap-2 rounded-md border px-3.5 py-2.5 text-[13px] shadow-md ${toneCls}`}
          >
            <div className="min-w-0">
              <p className="font-medium leading-snug">{toast.message}</p>
              {toast.requestId ? (
                <p className="mt-0.5 font-mono text-xs opacity-85">
                  ID: {toast.requestId}
                </p>
              ) : null}
              {toast.action ? (
                <a
                  href={toast.action.href}
                  data-testid="toast-action-link"
                  onClick={(ev) => {
                    ev.preventDefault();
                    toast.action!.onClick();
                  }}
                  className="mt-1 inline-flex min-h-10 lg:min-h-7 items-center text-xs font-semibold underline hover:opacity-80"
                >
                  {toast.action.label}
                </a>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label={closeLabel}
              className="inline-flex min-h-10 min-w-10 lg:min-h-7 lg:min-w-7 shrink-0 items-center justify-center rounded hover:opacity-75 cursor-pointer"
            >
              <IconClose width={14} height={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
