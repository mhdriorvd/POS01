import { ArrowsClockwise, WarningCircle, X } from '@phosphor-icons/react';
import type { PrintJobFailure } from './printQueue';

export interface PrintErrorToastProps {
  failedJobs: PrintJobFailure[];
  onRetry: (jobId: string) => void;
  onDismiss: (jobId: string) => void;
  onDismissAll: () => void;
}

/**
 * Non-blocking print failure toast (RF-4.3). Anchored to the top-left of the viewport on both POS
 * and KDS: on a 1280x800 landscape tablet that is inside the POS catalog column, clear of the cart
 * footer with `Bayar` (bottom-right), and above the KDS ticket grid whose action buttons sit at the
 * bottom of each card. No overlay and no focus trap.
 */
export function PrintErrorToast({
  failedJobs,
  onRetry,
  onDismiss,
  onDismissAll,
}: PrintErrorToastProps) {
  if (failedJobs.length === 0) return null;

  const latest = failedJobs[failedJobs.length - 1];
  const extraCount = failedJobs.length - 1;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed left-4 top-[calc(12px+env(safe-area-inset-top))] z-50 flex max-w-[min(28rem,calc(100vw-2rem))] flex-col gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3.5 text-[var(--color-destructive-text)] shadow-[var(--shadow-modal)]"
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
        {failedJobs.length > 1 ? (
          <button
            type="button"
            onClick={onDismissAll}
            className="pressable inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-surface)] px-4 text-[0.875rem] font-bold text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg)]"
          >
            Tutup semua
          </button>
        ) : null}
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
