import { useRef, useState } from 'react';
import { MagnifyingGlass, X } from '@phosphor-icons/react';

interface ExpandingSearchProps {
  id: string;
  /** Read by screen readers; the field shows only the magnifier until it opens. */
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  /** Width once open: a CSS length, e.g. '100%' or 'min(100%, 24rem)'. */
  openWidth?: string;
  /** 'end' keeps the right edge still, so the field grows to the left. */
  align?: 'start' | 'end';
  /**
   * 'fill' takes the free space and opens inside it. 'inline' sits in its parent row like any
   * other control, so the controls after it slide along as it opens; openWidth is then a share of
   * that row.
   */
  layout?: 'fill' | 'inline';
  /** Placeholder colour once open. The pale text token is for the cashier screen only. */
  placeholderClassName?: string;
}

// px, not rem: the height is 48px, and a larger browser font must not stretch the closed circle.
const CLOSED_WIDTH = '48px';

/**
 * A search field that rests as a 48px magnifier and widens in place when it is clicked or reached
 * with Tab. It stays open while it holds a query, so a filtered list always shows why. Esc clears
 * the query first, then closes the field.
 */
export function ExpandingSearch({
  id,
  label,
  placeholder,
  value,
  onChange,
  openWidth = '100%',
  align = 'start',
  layout = 'fill',
  placeholderClassName = 'placeholder:text-[var(--color-text-secondary)]',
}: ExpandingSearchProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const open = focused || value.length > 0;

  return (
    <div
      className={
        layout === 'inline'
          ? 'contents'
          : `flex min-w-0 flex-1 ${align === 'end' ? 'justify-end' : 'justify-start'}`
      }
    >
      <div
        role="search"
        data-open={open ? 'true' : 'false'}
        style={{ width: open ? openWidth : CLOSED_WIDTH }}
        className="relative flex max-w-full shrink-0 items-center transition-[width] duration-200 ease-out motion-reduce:transition-none"
      >
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <MagnifyingGlass
          size={20}
          weight="regular"
          aria-hidden="true"
          className={`pointer-events-none absolute left-3.5 ${
            open ? 'text-[var(--color-text-secondary)]' : 'text-[var(--color-text-primary)]'
          }`}
        />
        <input
          ref={inputRef}
          id={id}
          type="search"
          value={value}
          title={open ? undefined : label}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (value) onChange('');
            else inputRef.current?.blur();
          }}
          placeholder={placeholder}
          autoComplete="off"
          className={[
            'min-h-[48px] w-full min-w-0 border text-lead text-[var(--color-text-primary)]',
            // Closed it is a circle like the other icon buttons; open, a field with the input corners.
            'transition-[border-radius,background-color] duration-200 ease-out motion-reduce:transition-none',
            '[&::-webkit-search-cancel-button]:appearance-none',
            // Closed, the 48px box holds only the magnifier: no padding, so nothing spills past it.
            !open ? 'px-0' : value.length > 0 ? 'pl-11 pr-12' : 'pl-11 pr-3.5',
            open
              ? `rounded-[var(--radius-md)] border-[var(--color-border-input)] bg-[var(--color-surface)] ${placeholderClassName}`
              : 'cursor-pointer rounded-[var(--radius-pill)] border-transparent bg-[var(--color-surface-subtle)] caret-transparent placeholder:text-transparent hover:bg-[var(--color-surface-subtle-hover)]',
          ].join(' ')}
        />
        {value.length > 0 ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              onChange('');
              inputRef.current?.focus();
            }}
            className="pressable absolute right-0 inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <X size={18} weight="bold" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
