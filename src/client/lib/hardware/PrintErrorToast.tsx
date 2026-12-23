import { ArrowsClockwise, WarningCircle, X } from '@phosphor-icons/react';
import type { PrintJobFailure } from './printQueue';

export interface PrintErrorToastProps {
  failedJobs: PrintJobFailure[];
  onRetry: (jobId: string) => void;
  onDismiss: (jobId: string) => void;
}

export function PrintErrorToast({
  failedJobs,
  onRetry,
  onDismiss,
}: PrintErrorToastProps) {
  if (failedJobs.length === 0) return null;

  const latest = failedJobs[failedJobs.length - 1];
  const extraCount = failedJobs.length - 1;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed right-4 bottom-[calc(20px+env(safe-area-inset-bottom))] z-50 flex max-w-md flex-col gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3.5 text-[var(--color-destructive-text)] shadow-[var(--shadow-modal)]"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <WarningCircle
            size={20}
            weight="fill"
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
          <div className="min-w-0 space-y-0.5">
            <p className="text-[0.875rem] font-bold leading-snug text-[var(--color-text-primary)]">
              Gagal mencetak: {latest.label}
              {extraCount > 0 ? ` (+${extraCount} antrean lain)` : ''}
            </p>
            <p className="break-words text-[0.8125rem] leading-snug text-[var(--color-destructive-text)]">
              {latest.error}
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label={`Tutup peringatan cetak ${latest.label}`}
          onClick={() => onDismiss(latest.jobId)}
          className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-destructive)] bg-[var(--color-surface)] text-[var(--color-destructive-text)] hover:bg-[#FEE2E2]"
        >
          <X size={18} weight="bold" aria-hidden="true" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => onRetry(latest.jobId)}
          className="pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] border border-transparent bg-[var(--color-destructive)] px-4 text-[0.875rem] font-bold text-[#FFFFFF] hover:bg-[#991B1B]"
        >
          <ArrowsClockwise size={18} weight="bold" aria-hidden="true" />
          <span>Coba cetak ulang</span>
        </button>
      </div>
    </div>
  );
}
