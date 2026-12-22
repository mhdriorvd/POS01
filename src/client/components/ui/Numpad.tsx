import { Backspace } from '@phosphor-icons/react';
import { Button } from './Button';

export interface NumpadProps {
  value: string;
  onChange: (nextValue: string) => void;
  onSubmit: () => void;
  submitLabel?: string;
  maxLength?: number;
  disabled?: boolean;
}

const DIGIT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function Numpad({
  value,
  onChange,
  onSubmit,
  submitLabel = 'Terapkan',
  maxLength,
  disabled = false,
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

  const cellClasses =
    'pressable inline-flex min-h-[56px] min-w-[56px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[1.125rem] font-bold tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-60 disabled:cursor-not-allowed';

  return (
    <div role="group" className="flex flex-col gap-3" aria-label="Papan angka">
      <div className="grid grid-cols-3 gap-2">
        {DIGIT_KEYS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={disabled}
            onClick={() => appendDigit(digit)}
            className={cellClasses}
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={handleClear}
          className={`${cellClasses} text-[0.875rem] font-semibold`}
        >
          Bersihkan
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => appendDigit('0')}
          className={cellClasses}
        >
          0
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-label="Hapus satu digit"
          onClick={handleBackspace}
          className={cellClasses}
        >
          <Backspace size={22} weight="regular" aria-hidden="true" />
        </button>
      </div>
      <Button
        variant="primary"
        size="lg"
        fullWidth
        disabled={disabled}
        onClick={onSubmit}
      >
        {submitLabel}
      </Button>
    </div>
  );
}
