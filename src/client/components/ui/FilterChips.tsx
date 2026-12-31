export interface FilterChip<T extends string> {
  value: T;
  label: string;
  count: number;
}

/**
 * A row of filter chips with a count each, the first usually "All". The chosen chip is pressed
 * (aria-pressed), so the list above a table always shows what it is narrowed to.
 *
 * `regular`: 44px chips, the chosen one solid brown. No page uses it since the Stock page moved to
 * compact (2026-12-31).
 * `compact` (every admin filter row: Menu & recipes, Add-ons, Tables & QR, Stock; owner's call
 * 2026-12-31): 36px pills, so the row reads as a filter
 * and not as a second row of page tabs. The chosen one is a brown tint with a brown ring and brown
 * bold text; the tint alone is too faint to be the only marker. The tap area still reaches 48px.
 */
export function FilterChips<T extends string>({
  chips,
  value,
  onChange,
  label,
  size = 'regular',
}: {
  chips: readonly FilterChip<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  size?: 'regular' | 'compact';
}) {
  const compact = size === 'compact';
  return (
    <div
      role="group"
      aria-label={label}
      data-size={size}
      className={compact ? 'flex flex-wrap gap-x-2 gap-y-3' : 'flex flex-wrap gap-2'}
    >
      {chips.map((chip) => {
        const active = chip.value === value;
        return (
          <button
            key={chip.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(chip.value)}
            className={[
              compact
                ? 'pressable relative inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-pill)] px-3 text-body before:absolute before:inset-x-0 before:-inset-y-1.5'
                : 'pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] px-3.5 text-body',
              active
                ? compact
                  ? 'bg-[var(--color-surface-active)] font-bold text-[var(--color-ink)] shadow-[inset_0_0_0_1.5px_var(--color-ink)]'
                  : 'bg-[var(--color-ink)] font-bold text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]'
                : 'bg-[var(--color-surface-subtle)] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
            ].join(' ')}
          >
            <span>{chip.label}</span>
            <span
              className={`tabular-nums ${
                active ? (compact ? '' : 'opacity-80') : 'text-[var(--color-text-secondary)]'
              }`}
            >
              {chip.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
