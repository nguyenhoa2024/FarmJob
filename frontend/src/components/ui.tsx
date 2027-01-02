import { useApp } from '../context/AppContext.tsx';
import {
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import {
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconFilter,
  IconRefresh,
} from './icons.tsx';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  compact?: boolean;
}

export function Button({
  variant = 'secondary',
  compact = false,
  className = '',
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  const sizeCls = compact
    ? 'min-h-10 lg:min-h-8 px-2.5 text-xs'
    : 'min-h-10 lg:min-h-8 px-3 text-[13px]';

  let variantCls =
    'bg-[var(--bg-surface)] text-[var(--fg-primary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)]';

  if (variant === 'primary') {
    variantCls =
      'bg-[var(--accent-solid)] text-white border border-transparent hover:bg-[var(--accent-solid-hover)]';
  } else if (variant === 'danger') {
    variantCls =
      'bg-[var(--status-err-bg)] text-[var(--status-err)] border border-[var(--status-err-border)] hover:opacity-90';
  } else if (variant === 'ghost') {
    variantCls =
      'bg-transparent text-[var(--fg-secondary)] border border-transparent hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]';
  }

  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap ${sizeCls} ${variantCls} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent';

export function Badge({
  tone = 'neutral',
  children,
  className = '',
  ...rest
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
} & HTMLAttributes<HTMLSpanElement>) {
  let cls =
    'bg-[var(--bg-subtle)] text-[var(--fg-secondary)] border-[var(--border-subtle)]';
  if (tone === 'success') {
    cls =
      'bg-[var(--status-ok-bg)] text-[var(--status-ok)] border-[var(--status-ok-border)]';
  } else if (tone === 'warning') {
    cls =
      'bg-[var(--status-warn-bg)] text-[var(--status-warn)] border-[var(--status-warn-border)]';
  } else if (tone === 'danger') {
    cls =
      'bg-[var(--status-err-bg)] text-[var(--status-err)] border-[var(--status-err-border)]';
  } else if (tone === 'accent') {
    cls =
      'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]';
  }

  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium leading-snug border whitespace-nowrap ${cls} ${className}`}
      {...rest}
    >
      {children}
    </span>
  );
}

export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded bg-[var(--bg-subtle)] ${className}`}
    />
  );
}

export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="divide-y divide-[var(--border-subtle)]" role="status" aria-busy="true">
      {Array.from({ length: rows }).map((_, rIdx) => (
        <div
          key={rIdx}
          className="grid gap-3 px-4 py-3"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: cols }).map((__, cIdx) => (
            <Skeleton key={cIdx} className="h-4 w-4/5" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      <p className="text-sm font-medium text-[var(--fg-primary)]">{title}</p>
      {description ? (
        <p className="mt-1.5 max-w-md text-[13px] text-[var(--fg-muted)]">{description}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  message,
  requestId,
  retryLabel,
  requestIdLabel,
  onRetry,
}: {
  message: string;
  requestId?: string | null;
  retryLabel: string;
  requestIdLabel: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] p-4 text-sm text-[var(--status-err)]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-medium">{message}</p>
          {requestId ? (
            <p className="mt-1 font-mono text-xs opacity-85">
              {requestIdLabel}: {requestId}
            </p>
          ) : null}
        </div>
        {onRetry ? (
          <Button onClick={onRetry}>
            <IconRefresh width={14} height={14} />
            {retryLabel}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function CopyButton({
  value,
  copyLabel,
  copiedLabel,
  compact = true,
}: {
  value: string;
  copyLabel: string;
  copiedLabel: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <Button compact={compact} onClick={() => void handleCopy()} aria-label={copyLabel}>
      {copied ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
      <span>{copied ? copiedLabel : copyLabel}</span>
    </Button>
  );
}

export function InlineCopyButton({
  value,
  copyLabel,
  copiedLabel,
}: {
  value: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={copied ? copiedLabel : copyLabel}
      aria-label={copied ? copiedLabel : copyLabel}
      className="inline-flex min-h-10 min-w-10 lg:min-h-6 lg:min-w-6 shrink-0 items-center justify-center rounded text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
    >
      {copied ? (
        <IconCheck width={13} height={13} className="text-[var(--status-ok)]" />
      ) : (
        <IconCopy width={13} height={13} />
      )}
    </button>
  );
}

export function accessStatusTone(
  status: 'AUTHORIZED' | 'PENDING' | 'EXPIRED' | 'REVOKED',
): BadgeTone {
  if (status === 'AUTHORIZED') return 'success';
  if (status === 'PENDING') return 'warning';
  if (status === 'EXPIRED') return 'warning';
  return 'danger';
}

export function runStateTone(
  state: 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED',
): BadgeTone {
  if (state === 'SUCCESS') return 'success';
  if (state === 'RUNNING') return 'accent';
  if (state === 'PARTIAL') return 'warning';
  return 'danger';
}

export function integrationStateTone(
  state: 'CONNECTED' | 'EXPIRED' | 'ERROR' | 'DISCONNECTED',
): BadgeTone {
  if (state === 'CONNECTED') return 'success';
  if (state === 'EXPIRED') return 'warning';
  if (state === 'ERROR') return 'danger';
  return 'neutral';
}

export function jobStatusTone(status: string): BadgeTone {
  if (status === 'SUCCESS') return 'success';
  if (status === 'RUNNING' || status === 'CLAIMED') return 'accent';
  if (status === 'CREATED' || status === 'QUEUED') return 'neutral';
  if (status === 'RETRYING') return 'warning';
  if (status === 'FAILED' || status === 'EXPIRED') return 'danger';
  if (status === 'CANCELLED' || status === 'SKIPPED') return 'neutral';
  return 'neutral';
}

export function syncRunStatusTone(status: string): BadgeTone {
  if (status === 'ACCEPTED') return 'success';
  if (status === 'DUPLICATE') return 'warning';
  if (status === 'FAILED') return 'danger';
  return 'neutral';
}

export function checkStatusTone(
  status: string,
): BadgeTone {
  if (status === 'LIVE') return 'success';
  if (status === 'DIE') return 'danger';
  if (status === 'PERMISSION_DENIED' || status === 'INVALID_UID') return 'danger';
  if (status === 'RATE_LIMITED' || status === 'NO_INTERNET') return 'warning';
  return 'neutral';
}

export function CollapsibleFilterBar({
  activeCount,
  toggleLabel,
  resetLabel,
  onReset,
  children,
}: {
  activeCount: number;
  toggleLabel: string;
  resetLabel: string;
  onReset: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className={`p-3 ${PANEL_CLS}`}>
      {/* Mobile collapsible trigger (< 768px) */}
      <div className="flex items-center justify-between gap-2 md:hidden">
        <Button
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((prev) => !prev)}
          data-testid="mobile-filters-toggle"
        >
          <IconFilter width={14} height={14} />
          <span>{toggleLabel}</span>
          {activeCount > 0 ? <Badge tone="accent">{activeCount}</Badge> : null}
          <IconChevronDown
            width={14}
            height={14}
            className={mobileOpen ? 'rotate-180 transition-transform' : 'transition-transform'}
          />
        </Button>

        {activeCount > 0 ? (
          <Button variant="ghost" onClick={onReset}>
            {resetLabel}
          </Button>
        ) : null}
      </div>

      {/* Filter fields: collapsed by default on mobile, always inline on md+ */}
      <div className={`${mobileOpen ? 'mt-3 block' : 'hidden'} md:block`}>
        {children}
        {activeCount > 0 ? (
          <div className="mt-2.5 hidden md:flex md:justify-end">
            <Button compact variant="ghost" onClick={onReset}>
              {resetLabel}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  summaryText,
  pageOfText,
  prevLabel,
  nextLabel,
  perPageFormatter,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  summaryText: string;
  pageOfText: string;
  prevLabel: string;
  nextLabel: string;
  perPageFormatter?: (size: number) => string;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const { t } = useApp();
  const canPrev = page > 1;
  const canNext = page < totalPages;

  return (
    <div className="flex flex-col gap-2.5 border-t border-[var(--border-subtle)] px-4 py-3 text-xs text-[var(--fg-muted)] sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-3 tabular-nums">
        <span className="text-[13px] text-[var(--fg-secondary)]">{summaryText}</span>
        {onPageSizeChange && perPageFormatter ? (
          <select
            aria-label={t('pagination.size')}
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="min-h-10 lg:min-h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 pr-7 text-[13px] text-[var(--fg-primary)]"
          >
            {[10, 25, 50, 100].map((sz) => (
              <option key={sz} value={sz}>
                {perPageFormatter(sz)}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <span className="tabular-nums text-[13px] text-[var(--fg-secondary)]">
          {pageOfText}
        </span>
        <Button
          compact
          disabled={!canPrev}
          onClick={() => onPageChange(page - 1)}
          aria-label={prevLabel}
        >
          <IconChevronLeft width={14} height={14} />
          <span>{prevLabel}</span>
        </Button>
        <Button
          compact
          disabled={!canNext}
          onClick={() => onPageChange(page + 1)}
          aria-label={nextLabel}
        >
          <span>{nextLabel}</span>
          <IconChevronRight width={14} height={14} />
        </Button>
      </div>
    </div>
  );
}

export const INPUT_CLS =
  'min-h-10 lg:min-h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] hover:border-[var(--border-strong)] disabled:opacity-60 disabled:bg-[var(--bg-subtle)]';

export const SELECT_CLS =
  'min-h-10 lg:min-h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 pr-8 text-[13px] text-[var(--fg-primary)] hover:border-[var(--border-strong)] disabled:opacity-60';

export const PANEL_CLS =
  'rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]';
