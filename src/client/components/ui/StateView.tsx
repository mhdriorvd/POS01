import { HourglassSimple, Tray, WarningCircle } from '@phosphor-icons/react';
import { Button } from './Button';

export type StateViewStatus = 'empty' | 'loading' | 'error';

export interface StateViewProps {
  status: StateViewStatus;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function StateView({
  status,
  title,
  description,
  actionLabel,
  onAction,
}: StateViewProps) {
  const isError = status === 'error';
  const isLoading = status === 'loading';

  const containerClasses = isError
    ? 'border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
    : 'border-[var(--color-border-divider)] bg-[var(--color-surface)] text-[var(--color-text-primary)]';

  return (
    <div
      role={isError ? 'alert' : isLoading ? 'status' : undefined}
      aria-live={isLoading ? 'polite' : undefined}
      className={`flex flex-col items-center justify-center gap-3 rounded-[var(--radius-md)] border px-6 py-8 text-center ${containerClasses}`}
    >
      {status === 'empty' ? (
        <Tray
          size={32}
          weight="regular"
          aria-hidden="true"
          className="text-[var(--color-text-secondary)]"
        />
      ) : null}
      {status === 'loading' ? (
        <HourglassSimple
          size={32}
          weight="regular"
          aria-hidden="true"
          className="text-[var(--color-text-secondary)]"
        />
      ) : null}
      {status === 'error' ? (
        <WarningCircle
          size={32}
          weight="fill"
          aria-hidden="true"
          className="text-[var(--color-destructive)]"
        />
      ) : null}
      <div className="space-y-1">
        <p className="text-[1rem] font-semibold leading-snug">{title}</p>
        {description ? (
          <p
            className={`text-[0.875rem] leading-relaxed ${
              isError ? 'text-[var(--color-text-primary)]' : 'text-[var(--color-text-secondary)]'
            }`}
          >
            {description}
          </p>
        ) : null}
      </div>
      {actionLabel && onAction ? (
        <Button variant="secondary" onClick={onAction} className="mt-1">
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}
