import type { RefObject } from 'react';
import {
  ArrowsClockwise,
  List,
  MagnifyingGlass,
  QrCode,
  Warning,
  X,
} from '@phosphor-icons/react';

export interface PosTopBarProps {
  outletName: string;
  cashierName: string;
  shiftOpen: boolean;
  searchQuery: string;
  onSearchChange: (value: string) => void;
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

/** First letter of the first two words, uppercased; `?` when the name has no letters. */
export function cashierInitials(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .slice(0, 2)
    .map((word) => Array.from(word)[0].toUpperCase())
    .join('');
  return letters === '' ? '?' : letters;
}

export function PosTopBar({
  outletName,
  cashierName,
  shiftOpen,
  searchQuery,
  onSearchChange,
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

      <div className="min-w-[7rem] flex-1 lg:min-w-0 lg:max-w-[14rem] lg:flex-initial">
        <h1 className="truncate text-[1.0625rem] font-bold leading-tight text-[var(--color-text-primary)]">
          {outletName}
        </h1>
        <p className="truncate whitespace-nowrap text-[0.8125rem] leading-tight text-[var(--color-text-muted)]">
          {shiftOpen ? (
            `${cashierName} · Shift open`
          ) : (
            <>
              {cashierName} ·{' '}
              <span className="font-medium text-[var(--color-warning-text)]">Shift closed</span>
            </>
          )}
        </p>
      </div>

      {/* Search: its own full-width row below lg, between the outlet and the buttons from lg up. */}
      <div className="relative order-last flex w-full items-center lg:order-none lg:w-auto lg:min-w-[9rem] lg:flex-1">
        <label htmlFor="pos-search" className="sr-only">
          Search menu or scan a barcode
        </label>
        <MagnifyingGlass
          size={20}
          weight="regular"
          aria-hidden="true"
          className="pointer-events-none absolute left-3.5 text-[var(--color-text-secondary)]"
        />
        <input
          id="pos-search"
          type="search"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search menu…"
          autoComplete="off"
          className={`min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] pl-11 ${
            searchQuery.length > 0 ? 'pr-12' : 'pr-3.5'
          } text-[1rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]`}
        />
        {searchQuery.length > 0 ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onSearchChange('')}
            className="pressable absolute right-0 inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <X size={18} weight="bold" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <button
        ref={qrTriggerRef}
        type="button"
        aria-expanded={qrDrawerOpen}
        onClick={onOpenQrQueue}
        className="pressable inline-flex min-h-[48px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-2.5 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
      >
        <QrCode size={18} weight="regular" aria-hidden="true" />
        <span>Incoming QR{qrQueueCount > 0 ? ` (${qrQueueCount})` : ''}</span>
      </button>

      <button
        type="button"
        aria-live="polite"
        aria-label={
          isOnline
            ? pendingOfflineCount > 0
              ? `Offline queue (${pendingOfflineCount} waiting to sync)`
              : 'Online. View offline queue'
            : `Offline (${pendingOfflineCount} queued). View offline queue`
        }
        onClick={onOpenOfflineQueue}
        className={`pressable inline-flex min-h-[48px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-pill)] px-3 text-[0.875rem] font-semibold tabular-nums ${
          allSynced
            ? 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
            : 'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
        }`}
      >
        {allSynced ? (
          <>
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--color-status-online-dot)]"
            />
            <span>Online</span>
          </>
        ) : isOnline ? (
          <>
            <ArrowsClockwise size={16} weight="bold" aria-hidden="true" className="shrink-0" />
            <span>{syncingOutbox ? 'Syncing...' : `Queue (${pendingOfflineCount})`}</span>
          </>
        ) : (
          <>
            <Warning size={16} weight="fill" aria-hidden="true" className="shrink-0" />
            <span>Offline ({pendingOfflineCount} queued)</span>
          </>
        )}
      </button>

      <button
        type="button"
        aria-label={`Switch cashier (${cashierName})`}
        onClick={onSwitchCashier}
        className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] text-[0.875rem] font-bold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
      >
        {cashierInitials(cashierName)}
      </button>
    </header>
  );
}
