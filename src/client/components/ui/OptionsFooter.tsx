import type { ReactNode } from 'react';
import { Minus, Plus } from '@phosphor-icons/react';
import { Button, type ButtonSize, type ButtonVariant } from './Button';

export interface OptionsFooterProps {
  qty: number;
  onQtyChange: (next: number) => void;
  /** Highest quantity; leave out for no upper limit. */
  max?: number;
  /** The whole button text, e.g. `Add to cart • Rp30.000`. */
  label: string;
  disabled?: boolean;
  onSubmit: () => void;
  buttonVariant: ButtonVariant;
  buttonSize?: ButtonSize;
  /** Shown above the row, e.g. the cashier's validation message. */
  alert?: ReactNode;
}

const STEP_BUTTON =
  'pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-full bg-[var(--color-surface)] text-[var(--color-text-primary)] shadow-[var(--shadow-raised)] hover:bg-[var(--color-surface-subtle-hover)] disabled:opacity-50';

/**
 * The bottom bar of an options popup: the quantity stepper and the add button side by side,
 * with an optional message above them. The label may wrap to a second line.
 */
export function OptionsFooter({
  qty,
  onQtyChange,
  max,
  label,
  disabled = false,
  onSubmit,
  buttonVariant,
  buttonSize = 'md',
  alert,
}: OptionsFooterProps) {
  const atMax = max !== undefined && qty >= max;

  return (
    <div className="w-full space-y-2">
      {alert}
      <div className="flex items-center gap-3">
        <div
          role="group"
          aria-label="Quantity"
          className="flex shrink-0 items-center gap-1 rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] p-0.5"
        >
          <button
            type="button"
            aria-label="Decrease quantity"
            disabled={qty <= 1}
            onClick={() => onQtyChange(Math.max(1, qty - 1))}
            className={STEP_BUTTON}
          >
            <Minus size={18} weight="bold" aria-hidden="true" />
          </button>
          <span
            aria-live="polite"
            className="min-w-[32px] text-center text-[1.0625rem] font-bold tabular-nums text-[var(--color-text-primary)]"
          >
            {qty}
          </span>
          <button
            type="button"
            aria-label="Increase quantity"
            disabled={atMax}
            onClick={() => onQtyChange(max === undefined ? qty + 1 : Math.min(max, qty + 1))}
            className={STEP_BUTTON}
          >
            <Plus size={18} weight="bold" aria-hidden="true" />
          </button>
        </div>
        <Button
          variant={buttonVariant}
          size={buttonSize}
          disabled={disabled}
          onClick={onSubmit}
          className="min-w-0 flex-1 text-center"
        >
          {label}
        </Button>
      </div>
    </div>
  );
}
