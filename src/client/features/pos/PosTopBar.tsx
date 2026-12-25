import type { RefObject } from 'react';
import { ArrowsClockwise, List, QrCode, WifiHigh, WifiSlash } from '@phosphor-icons/react';

export interface PosTopBarProps {
  outletName: string;
  cashierName: string;
  shiftOpen: boolean;
  qrQueueCount: number;
  qrDrawerOpen: boolean;
  qrTriggerRef: RefObject<HTMLButtonElement | null>;
  onOpenQrQueue: () => void;
  isOnline: boolean;
  pendingOfflineCount: number;
  syncingOutbox: boolean;
  onOpenOfflineQueue: () => void;
  navOpen: boolean;
  navTriggerRef: RefObject<HTMLButtonElement | null>;
  onOpenNav: () => void;
  onSwitchCashier: () => void;
}

/** The count badge shared with the rail Offline item: amber pill, 12px bold, over the icon's corner. */
const COUNT_BADGE_CLASS =
  'pointer-events-none absolute -right-1 -top-1 inline-flex min-w-[18px] items-center justify-center rounded-[var(--radius-pill)] bg-[var(--color-warning-bg)] px-1 text-[0.75rem] font-bold leading-[18px] tabular-nums text-[var(--color-warning-text)]';

const ICON_BUTTON_CLASS =
  'pressable relative inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-pill)]';

function connectionLabel(isOnline: boolean, pendingOfflineCount: number, syncing: boolean): string {
  if (!isOnline) return `Offline (${pendingOfflineCount} queued). View offline queue`;
  if (pendingOfflineCount === 0) return 'Online. View offline queue';
  const waiting = `Offline queue (${pendingOfflineCount} waiting to sync)`;
  return syncing ? `${waiting}. Syncing now` : waiting;
}

export function PosTopBar({
  outletName,
  cashierName,
  shiftOpen,
  qrQueueCount,
  qrDrawerOpen,
  qrTriggerRef,
  onOpenQrQueue,
  isOnline,
  pendingOfflineCount,
  syncingOutbox,
  onOpenOfflineQueue,
  navOpen,
  navTriggerRef,
  onOpenNav,
  onSwitchCashier,
}: PosTopBarProps) {
  const allSynced = isOnline && pendingOfflineCount === 0;
  const qrLabel =
    qrQueueCount > 0 ? `Incoming QR orders (${qrQueueCount})` : 'Incoming QR orders';
  const connectionName = connectionLabel(isOnline, pendingOfflineCount, syncingOutbox);

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-2 bg-[var(--color-canvas)] px-4 py-2 lg:h-14 lg:flex-nowrap lg:py-1">
      <button
        ref={navTriggerRef}
        type="button"
        aria-label="Open navigation menu"
        aria-expanded={navOpen}
        onClick={onOpenNav}
        className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] lg:hidden"
      >
        <List size={22} weight="regular" aria-hidden="true" />
      </button>

      <div className="min-w-[7rem] flex-1 lg:min-w-0">
        <h1 className="truncate text-[1.0625rem] font-bold leading-tight text-[var(--color-text-primary)]">
          {outletName}
        </h1>
        <p
          className={`truncate whitespace-nowrap text-[0.8125rem] leading-tight ${
            shiftOpen
              ? 'text-[var(--color-text-muted)]'
              : 'font-medium text-[var(--color-warning-text)]'
          }`}
        >
          {shiftOpen ? 'Shift open' : 'Shift closed'}
        </p>
      </div>

      <button
        ref={qrTriggerRef}
        type="button"
        aria-label={qrLabel}
        aria-expanded={qrDrawerOpen}
        title={qrLabel}
        onClick={onOpenQrQueue}
        className={`${ICON_BUTTON_CLASS} bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]`}
      >
        <QrCode size={24} weight="regular" aria-hidden="true" />
        {qrQueueCount > 0 ? (
          <span aria-hidden="true" className={COUNT_BADGE_CLASS}>
            {qrQueueCount}
          </span>
        ) : null}
      </button>

      <button
        type="button"
        aria-label={connectionName}
        title={connectionName}
        onClick={onOpenOfflineQueue}
        className={`${ICON_BUTTON_CLASS} ${
          allSynced
            ? 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-dot)]'
            : 'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
        }`}
      >
        {allSynced ? (
          <WifiHigh size={24} weight="bold" aria-hidden="true" />
        ) : isOnline ? (
          <ArrowsClockwise size={22} weight="bold" aria-hidden="true" />
        ) : (
          <WifiSlash size={24} weight="bold" aria-hidden="true" />
        )}
        {pendingOfflineCount > 0 ? (
          <span aria-hidden="true" className={COUNT_BADGE_CLASS}>
            {pendingOfflineCount}
          </span>
        ) : null}
      </button>
      {/* The button's name is an aria-label, which a live region does not read out, so the same
          words sit in a hidden status: going offline, queueing or syncing is announced. */}
      <span role="status" className="sr-only">
        {connectionName}
      </span>

      <button
        type="button"
        aria-label={`Switch cashier (${cashierName})`}
        title={cashierName}
        onClick={onSwitchCashier}
        className="pressable inline-flex min-h-[48px] max-w-[12rem] min-w-[48px] shrink items-center justify-center rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-4 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
      >
        <span className="truncate">{cashierName}</span>
      </button>
    </header>
  );
}
