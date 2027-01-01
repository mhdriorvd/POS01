import { useSyncExternalStore } from 'react';
import { getUpdateReady, subscribeUpdateReady } from '../lib/pwa';

/**
 * Shown once a new version of the app has been downloaded and is waiting. It never reloads on its
 * own: a cashier may be mid-order, so the person picks the moment with Reload.
 *
 * Below lg the screens stack (headers of 120 to 320px, and on the cashier screen Pay and the Total
 * row are full-width rows at the page bottom), so any fixed spot covers something. There it is an
 * ordinary full-width bar above the page, pushing the page down. From lg up it is a card fixed at
 * the bottom-left, 280px in: the admin sidebar is at most 264px wide, the cashier's Pay button is
 * bottom-right, and the print-error toast is top-left. One element, so one Reload button.
 */
export function UpdateNotice() {
  const apply = useSyncExternalStore(subscribeUpdateReady, getUpdateReady, getUpdateReady);
  if (!apply) return null;

  return (
    <div
      role="status"
      className="flex w-full items-center justify-between gap-3 border-b border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-2 text-[var(--color-text-primary)] lg:fixed lg:bottom-[calc(16px+env(safe-area-inset-bottom))] lg:left-[280px] lg:z-50 lg:w-auto lg:max-w-[28rem] lg:justify-start lg:rounded-[var(--radius-md)] lg:border-b-0 lg:py-2 lg:pl-4 lg:pr-2 lg:shadow-[var(--shadow-modal)]"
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
