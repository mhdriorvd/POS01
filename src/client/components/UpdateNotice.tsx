import { useSyncExternalStore } from 'react';
import { getUpdateReady, subscribeUpdateReady } from '../lib/pwa';

/**
 * Shown once a new version of the app has been downloaded and is waiting. It never reloads on its
 * own: a cashier may be mid-order, so the person picks the moment with Reload. From lg up it sits
 * bottom-left, clear of the cashier's Pay button (bottom-right) and the print-error toast
 * (top-left). Below lg the screens stack: on the cashier screen Pay and the Total row are
 * full-width rows at the page bottom, so the notice goes top-right instead, 328px down. That
 * clears every header measured at 390px wide: POS 121px, admin inventory 153px, KDS 247px (sticky)
 * and the admin dashboard 321px, the tallest. A header that grows past 328px needs a bigger offset.
 */
export function UpdateNotice() {
  const apply = useSyncExternalStore(subscribeUpdateReady, getUpdateReady, getUpdateReady);
  if (!apply) return null;

  return (
    <div
      role="status"
      className="fixed right-4 top-[calc(328px+env(safe-area-inset-top))] lg:left-4 lg:right-auto lg:top-auto lg:bottom-[calc(16px+env(safe-area-inset-bottom))] z-50 flex max-w-[min(28rem,calc(100vw-2rem))] items-center gap-3 rounded-[var(--radius-md)] bg-[var(--color-surface)] py-2 pl-4 pr-2 text-[var(--color-text-primary)] shadow-[var(--shadow-modal)]"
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
