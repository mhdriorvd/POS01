import { Backspace } from '@phosphor-icons/react';
import { Button } from './Button';

export interface NumpadProps {
  value: string;
  onChange: (nextValue: string) => void;
  onSubmit: () => void;
  submitLabel?: string;
  maxLength?: number;
  disabled?: boolean;
  submitDisabled?: boolean;
  /** `pay` only when the submit key settles a payment (cash checkout). */
  submitVariant?: 'primary' | 'pay';
}

const DIGIT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function Numpad({
  value,
  onChange,
  onSubmit,
  submitLabel = 'Apply',
  maxLength,
  disabled = false,
  submitDisabled = false,
  submitVariant = 'primary',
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
    'pressable inline-flex min-h-[56px] min-w-[56px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-60 disabled:cursor-not-allowed';
  const digitCellClasses = `${baseCellClasses} text-[1.125rem] font-bold`;
  const clearCellClasses = `${baseCellClasses} text-[0.875rem] font-semibold`;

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
      <Button
        variant={submitVariant}
        size="lg"
        fullWidth
        disabled={disabled || submitDisabled}
        onClick={onSubmit}
      >
        {submitLabel}
      </Button>
    </div>
  );
}
