import { useEffect, useRef, type ReactNode } from 'react';

export interface ContextMenuItem {
  key: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  onClick: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (rect.right > vw) el.style.left = `${Math.max(4, x - rect.width)}px`;
    if (rect.bottom > vh) el.style.top = `${Math.max(4, y - rect.height)}px`;
  }, [x, y]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="fixed z-50 min-w-48 max-w-72 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl py-1"
      style={{ left: x, top: y }}
    >
      {items.map((item) =>
        item.divider ? (
          <div key={item.key} className="my-1 border-t border-[var(--border-subtle)]" />
        ) : (
          <button
            key={item.key}
            type="button"
            disabled={item.disabled}
            onClick={() => { item.onClick(); onClose(); }}
            className={`flex w-full items-center gap-2 px-3 py-1.5 text-[13px] text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              item.danger
                ? 'text-[var(--status-err)] hover:bg-[var(--status-err-bg)]'
                : 'text-[var(--fg-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {item.icon ? <span className="shrink-0 w-4 h-4 flex items-center justify-center">{item.icon}</span> : null}
            <span className="truncate">{item.label}</span>
          </button>
        )
      )}
    </div>
  );
}
