import type { InputHTMLAttributes, Ref } from 'react';
import { WarningCircle } from '@phosphor-icons/react';

export interface LabeledInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  srOnlyLabel?: boolean;
  /** React 19 passes ref as a plain prop; it lands on the input through ...rest. */
  ref?: Ref<HTMLInputElement>;
}

export function LabeledInput({
  id,
  label,
  error,
  hint,
  srOnlyLabel = false,
  className = '',
  'aria-describedby': describedByProp,
  ...rest
}: LabeledInputProps) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  const describedByIds = [
    describedByProp,
    hint && !error ? hintId : undefined,
    error ? errorId : undefined,
  ]
    .filter(Boolean)
    .join(' ');

  const borderClass = error
    ? 'border-[var(--color-destructive)]'
    : 'border-[var(--color-border-input)]';

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className={
          srOnlyLabel
            ? 'sr-only'
            : 'text-body font-semibold text-[var(--color-text-primary)]'
        }
      >
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedByIds || undefined}
        className={`min-h-[48px] w-full rounded-[var(--radius-md)] border ${borderClass} bg-[var(--color-surface)] px-3.5 py-2 text-lead text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] disabled:opacity-60 disabled:cursor-not-allowed ${className}`}
        {...rest}
      />
      {hint && !error ? (
        <p id={hintId} className="text-meta text-[var(--color-text-secondary)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="inline-flex items-center gap-1.5 text-meta font-semibold text-[var(--color-destructive-text)]"
        >
          <WarningCircle size={16} weight="fill" aria-hidden="true" className="shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
