import { IconClose } from './icons.tsx';
import { Button } from './ui.tsx';

export interface FilterChip {
  key: string;
  label: string;
  value: string;
  onRemove: () => void;
}

export function FilterChips({
  chips,
  resetLabel,
  removeAriaFormatter,
  onResetAll,
}: {
  chips: FilterChip[];
  resetLabel: string;
  removeAriaFormatter: (label: string) => string;
  onResetAll: () => void;
}) {
  if (chips.length === 0) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      data-testid="active-filter-chips"
    >
      {chips.map((chip) => (
        <span
          key={chip.key}
          data-filter-chip={chip.key}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] pl-2.5 pr-1 py-0.5 text-xs text-[var(--fg-primary)]"
        >
          <span className="text-[var(--fg-muted)]">{chip.label}:</span>
          <span className="font-medium">{chip.value}</span>
          <button
            type="button"
            onClick={chip.onRemove}
            aria-label={removeAriaFormatter(`${chip.label}: ${chip.value}`)}
            className="inline-flex min-h-8 min-w-8 lg:min-h-6 lg:min-w-6 items-center justify-center rounded hover:bg-[var(--bg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <IconClose width={12} height={12} />
          </button>
        </span>
      ))}
      <Button compact variant="ghost" onClick={onResetAll}>
        {resetLabel}
      </Button>
    </div>
  );
}
