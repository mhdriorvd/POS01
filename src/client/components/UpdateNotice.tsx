import { useSyncExternalStore } from 'react';
import { getUpdateReady, subscribeUpdateReady } from '../lib/pwa';

/**
 * Shown once a new version of the app has been downloaded and is waiting. It never reloads on its
 * own: a cashier may be mid-order, so the person picks the moment with Reload. From lg up it sits
 * bottom-left, clear of the cashier's Pay button (bottom-right) and the print-error toast
 * (top-left). Below lg the cashier screen is one column and Pay is a full-width row at the page
 * bottom (20px padding + 56px button), so the notice floats 88px up to stay above it.
 */
export function UpdateNotice() {
  const apply = useSyncExternalStore(subscribeUpdateReady, getUpdateReady, getUpdateReady);
  if (!apply) return null;

  return (
    <div
      role="status"
      className="fixed left-4 bottom-[calc(88px+env(safe-area-inset-bottom))] lg:bottom-[calc(16px+env(safe-area-inset-bottom))] z-50 flex max-w-[min(28rem,calc(100vw-2rem))] items-center gap-3 rounded-[var(--radius-md)] bg-[var(--color-surface)] py-2 pl-4 pr-2 text-[var(--color-text-primary)] shadow-[var(--shadow-modal)]"
    >
      <p className="text-body font-semibold leading-snug">New version ready</p>
      <button
        type="button"
        onClick={apply}
        className="pressable inline-flex min-h-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-ink)] px-4 text-body font-bold text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]"
      >
        Reload
      </button>
    </div>
  );
}
