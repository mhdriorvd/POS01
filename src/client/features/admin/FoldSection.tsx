import { useEffect, useId, useState, type ReactNode } from 'react';
import { CaretDown } from '@phosphor-icons/react';

/**
 * A folded part of the menu form (Base, Additional, Codes, Delivery channel prices). Closed it shows
 * one summary line; `forceOpen` keeps it open while something inside needs an answer.
 */
export function FoldSection({
  title,
  summary,
  forceOpen = false,
  defaultOpen = false,
  children,
}: {
  title: string;
  summary: string;
  forceOpen?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(forceOpen || defaultOpen);
  const bodyId = useId();
  // Once something needed an answer here, stay open after it is answered instead of jumping shut.
  useEffect(() => {
    if (forceOpen) setOpened(true);
  }, [forceOpen]);
  const open = opened || forceOpen;
  return (
    <div className="border-t border-[var(--color-border-divider)] pt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => {
          if (!forceOpen) setOpened(!opened);
        }}
        className="flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-lead font-bold">{title}</span>
          <span className="block truncate text-meta text-[var(--color-text-secondary)]">{summary}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-body font-semibold text-[var(--color-ink)]">
          {open ? 'Hide' : 'Edit'}
          <CaretDown
            size={16}
            weight="bold"
            aria-hidden="true"
            className={open ? 'rotate-180 transition-transform' : 'transition-transform'}
          />
        </span>
      </button>
      {open ? (
        <div id={bodyId} className="space-y-2 pt-2">
          {children}
        </div>
      ) : null}
    </div>
  );
}
