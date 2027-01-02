import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { apiClient } from '../lib/api.ts';
import type { Account } from '../types/api.ts';
import { IconChevronDown, IconClose, IconSearch } from './icons.tsx';
import { INPUT_CLS } from './ui.tsx';

export interface AccountOption {
  id: string;
  uid: string;
  name: string;
}

export interface AccountPickerProps {
  id?: string;
  label?: string;
  value: AccountOption | null;
  onChange: (next: AccountOption | null) => void;
  /** When set, includes a special option for "none" (unassigned) in filter mode */
  allowUnassignedToken?: boolean;
  unassignedSelected?: boolean;
  onSelectUnassigned?: () => void;
  placeholder?: string;
  disabled?: boolean;
  testId?: string;
}

/**
 * Server-backed searchable account picker. Queries GET /accounts?q=...&page=1&page_size=10
 * on open and as the user types instead of loading all accounts into memory.
 */
export function AccountPicker({
  id,
  label,
  value,
  onChange,
  allowUnassignedToken = false,
  unassignedSelected = false,
  onSelectUnassigned,
  placeholder,
  disabled = false,
  testId = 'account-picker',
}: AccountPickerProps) {
  const { t } = useApp();
  const autoId = useId();
  const inputId = id ?? autoId;
  const listboxId = `${inputId}-listbox`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Account[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      void apiClient
        .getAccounts({ q: query.trim() || undefined, page: 1, page_size: 10 }, ac.signal)
        .then((res) => {
          if (!ac.signal.aborted) {
            setResults(res.items);
            setActiveIdx(-1);
          }
        })
        .catch(() => {
          if (!ac.signal.aborted) setResults([]);
        })
        .finally(() => {
          if (!ac.signal.aborted) setLoading(false);
        });
    }, query.trim() ? 180 : 0);

    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    searchInputRef.current?.focus();
    const onDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const displayText = unassignedSelected
    ? t('common.noAccount')
    : value
      ? `${value.name} (${value.uid})`
      : placeholder ?? t('accountPicker.noneOption');

  const handleSelectAccount = (acc: Account) => {
    onChange({ id: acc.id, uid: acc.uid, name: acc.name });
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={rootRef} className="relative" data-testid={testId}>
      <div className="flex items-center gap-1">
        <button
          id={inputId}
          type="button"
          disabled={disabled}
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          onClick={() => setOpen((prev) => !prev)}
          className={`${INPUT_CLS} flex items-center justify-between gap-2 text-left cursor-pointer`}
        >
          <span
            className={`truncate ${
              value || unassignedSelected
                ? 'text-[var(--fg-primary)]'
                : 'text-[var(--fg-muted)]'
            }`}
          >
            {displayText}
          </span>
          <IconChevronDown
            width={14}
            height={14}
            className="shrink-0 text-[var(--fg-muted)]"
          />
        </button>

        {(value || unassignedSelected) && !disabled ? (
          <button
            type="button"
            aria-label={t('accountPicker.clear')}
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
            className="inline-flex min-h-10 min-w-10 lg:min-h-8 lg:min-w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <IconClose width={14} height={14} />
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="absolute left-0 right-0 z-40 mt-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 shadow-lg min-w-64">
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-[var(--fg-muted)]">
              <IconSearch width={14} height={14} />
            </span>
            <input
              ref={searchInputRef}
              type="search"
              aria-label={t('accountPicker.placeholder')}
              placeholder={t('accountPicker.placeholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(ev) => {
                if (ev.key === 'ArrowDown') {
                  ev.preventDefault();
                  setActiveIdx((i) => Math.min(results.length - 1, i + 1));
                } else if (ev.key === 'ArrowUp') {
                  ev.preventDefault();
                  setActiveIdx((i) => Math.max(0, i - 1));
                } else if (ev.key === 'Enter' && activeIdx >= 0 && results[activeIdx]) {
                  ev.preventDefault();
                  handleSelectAccount(results[activeIdx]!);
                }
              }}
              className={`${INPUT_CLS} pl-8`}
            />
          </div>

          <div
            id={listboxId}
            role="listbox"
            className="mt-1.5 max-h-56 overflow-y-auto divide-y divide-[var(--border-subtle)]"
          >
            {allowUnassignedToken && onSelectUnassigned ? (
              <button
                type="button"
                role="option"
                aria-selected={unassignedSelected}
                onClick={() => {
                  onSelectUnassigned();
                  setOpen(false);
                  setQuery('');
                }}
                className="flex min-h-10 lg:min-h-8 w-full items-center justify-between px-2.5 py-1.5 text-left text-[13px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <span>{t('common.noAccount')}</span>
              </button>
            ) : (
              <button
                type="button"
                role="option"
                aria-selected={value === null}
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                  setQuery('');
                }}
                className="flex min-h-10 lg:min-h-8 w-full items-center justify-between px-2.5 py-1.5 text-left text-[13px] text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <span>{t('accountPicker.noneOption')}</span>
              </button>
            )}

            {loading ? (
              <p className="px-2.5 py-3 text-xs text-[var(--fg-muted)]">
                {t('accountPicker.searching')}
              </p>
            ) : results.length === 0 ? (
              <p className="px-2.5 py-3 text-xs text-[var(--fg-muted)]">
                {t('accountPicker.empty')}
              </p>
            ) : (
              results.map((acc, idx) => {
                const selected = value?.id === acc.id;
                const focused = idx === activeIdx;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => handleSelectAccount(acc)}
                    className={`flex min-h-10 lg:min-h-8 w-full flex-col items-start px-2.5 py-1.5 text-left cursor-pointer ${
                      focused || selected
                        ? 'bg-[var(--accent-soft)] text-[var(--fg-primary)]'
                        : 'hover:bg-[var(--bg-hover)] text-[var(--fg-primary)]'
                    }`}
                  >
                    <span className="text-[13px] font-medium truncate max-w-full">
                      {acc.name}
                    </span>
                    <span className="font-mono text-xs text-[var(--fg-muted)]">
                      {acc.uid}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
