import { Backspace } from '@phosphor-icons/react';
import { Button } from './Button';

interface NumpadBaseProps {
  value: string;
  onChange: (nextValue: string) => void;
  submitLabel?: string;
  maxLength?: number;
  disabled?: boolean;
  submitDisabled?: boolean;
  /** 52px keys instead of 56px, for a dialog that must fit without scrolling (Order payment). */
  compact?: boolean;
}

/**
 * The submit key is on unless `showSubmit` is false: a dialog that holds its action button in its
 * own footer (the cashier's Order payment) takes the keys alone, and then has no `onSubmit` to give.
 */
export type NumpadProps = NumpadBaseProps &
  ({ showSubmit?: true; onSubmit: () => void } | { showSubmit: false; onSubmit?: undefined });

const DIGIT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function Numpad({
  value,
  onChange,
  onSubmit,
  showSubmit = true,
  submitLabel = 'Apply',
  maxLength,
  disabled = false,
  submitDisabled = false,
  compact = false,
}: NumpadProps) {
  const appendDigit = (digit: string) => {
    if (disabled) {
      return;
    }
    if (maxLength !== undefined && value.length >= maxLength) {
      return;
    }
    onChange(`${value}${digit}`);
  };

  const handleClear = () => {
    if (disabled) {
      return;
    }
    onChange('');
  };

  const handleBackspace = () => {
    if (disabled) {
      return;
    }
    onChange(value.slice(0, -1));
  };

  const baseCellClasses =
    `pressable inline-flex ${compact ? 'min-h-[52px]' : 'min-h-[56px]'} min-w-[56px] items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)] disabled:opacity-60 disabled:cursor-not-allowed`;
  const digitCellClasses = `${baseCellClasses} text-title font-bold`;
  const clearCellClasses = `${baseCellClasses} text-body font-semibold`;

  return (
    <div role="group" className="flex flex-col gap-3" aria-label="Number pad">
      <div className="grid grid-cols-3 gap-2">
        {DIGIT_KEYS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={disabled}
            onClick={() => appendDigit(digit)}
            className={digitCellClasses}
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={handleClear}
          className={clearCellClasses}
        >
          Clear
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => appendDigit('0')}
          className={digitCellClasses}
        >
          0
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-label="Delete one digit"
          onClick={handleBackspace}
          className={baseCellClasses}
        >
          <Backspace size={22} weight="regular" aria-hidden="true" />
        </button>
      </div>
      {showSubmit ? (
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={disabled || submitDisabled}
          onClick={onSubmit}
        >
          {submitLabel}
        </Button>
      ) : null}
    </div>
  );
}
