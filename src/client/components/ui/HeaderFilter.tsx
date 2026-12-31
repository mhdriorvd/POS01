import { FunnelSimple } from '@phosphor-icons/react';

/**
 * A table column title that is also a filter: tapping it opens the native dropdown.
 * The select sits invisibly over the title, so keyboard, screen readers, and phones get a real select.
 */
export function HeaderFilter<T extends string>({
  title,
  label,
  value,
  allValue,
  options,
  onChange,
}: {
  title: string;
  label: string;
  value: T;
  allValue: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const active = value !== allValue;
  const activeLabel = options.find((option) => option.value === value)?.label ?? '';
  return (
    <span className="relative inline-flex min-h-[40px] items-center">
      <span
        aria-hidden="true"
        className={[
          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] px-2 py-1',
          active
            ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
            : 'text-[var(--color-text-secondary)]',
        ].join(' ')}
      >
        <span>{active ? `${title}: ${activeLabel.replace(/ \(\d+\)$/, '')}` : title}</span>
        <FunnelSimple size={16} weight="bold" />
      </span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -inset-0.5 rounded-[var(--radius-sm)] peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-[var(--color-focus-ring)]"
      />
    </span>
  );
}
