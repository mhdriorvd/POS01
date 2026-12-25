import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowsClockwise,
  CashRegister,
  ClockCounterClockwise,
  FloppyDisk,
  Monitor,
  Printer,
  ShieldCheck,
  SignOut,
  Wallet,
} from '@phosphor-icons/react';

export interface PosRailProps {
  isOwner: boolean;
  pendingOfflineCount: number;
  onOpenDrafts: () => void;
  onOpenHistory: () => void;
  onOpenShift: () => void;
  onOpenOffline: () => void;
  onOpenPrinter: () => void;
  onLogout?: () => void;
}

const ITEM_BASE_CLASS =
  'pressable relative flex min-h-[56px] w-full flex-col items-center justify-center gap-1 rounded-[var(--radius-md)] px-1 text-[0.75rem] leading-tight';
const ITEM_CLASS = `${ITEM_BASE_CLASS} font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-text-primary)]`;
const ACTIVE_ITEM_CLASS = `${ITEM_BASE_CLASS} bg-[var(--color-surface-active)] font-bold text-[var(--color-accent)]`;
const DESTRUCTIVE_ITEM_CLASS = `${ITEM_BASE_CLASS} font-semibold bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg-hover)]`;

interface RailButtonProps {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  ariaLabel?: string;
}

function RailButton({ label, icon, onClick, ariaLabel }: RailButtonProps) {
  return (
    <button type="button" aria-label={ariaLabel} onClick={onClick} className={ITEM_CLASS}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

/**
 * Labeled icon rail for the cashier screen from lg up. Opens the same modals as the ☰ drawer,
 * which stays the navigation below lg.
 */
export function PosRail({
  isOwner,
  pendingOfflineCount,
  onOpenDrafts,
  onOpenHistory,
  onOpenShift,
  onOpenOffline,
  onOpenPrinter,
  onLogout,
}: PosRailProps) {
  return (
    <nav
      aria-label="Cashier rail"
      className="hidden w-[76px] shrink-0 flex-col justify-between gap-2 overflow-y-auto bg-[var(--color-surface)] px-1.5 py-3 lg:flex"
    >
      <div className="flex flex-col gap-1">
        {/* The cashier screen is the page the rail sits on, so its item only marks the place. */}
        <button type="button" aria-current="page" className={ACTIVE_ITEM_CLASS}>
          <CashRegister size={22} weight="fill" aria-hidden="true" />
          <span>Cashier</span>
        </button>
        <RailButton
          label="Drafts"
          icon={<FloppyDisk size={22} weight="regular" aria-hidden="true" />}
          onClick={onOpenDrafts}
        />
        <RailButton
          label="History"
          icon={<ClockCounterClockwise size={22} weight="regular" aria-hidden="true" />}
          onClick={onOpenHistory}
        />
        <RailButton
          label="Shift"
          icon={<Wallet size={22} weight="regular" aria-hidden="true" />}
          onClick={onOpenShift}
        />
        <RailButton
          label="Offline"
          ariaLabel={pendingOfflineCount > 0 ? `Offline orders (${pendingOfflineCount})` : undefined}
          icon={
            <span className="relative inline-flex">
              <ArrowsClockwise size={22} weight="regular" aria-hidden="true" />
              {pendingOfflineCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute -right-2.5 -top-1.5 inline-flex min-w-[18px] items-center justify-center rounded-[var(--radius-pill)] bg-[var(--color-warning-bg)] px-1 text-[0.6875rem] font-bold leading-[18px] tabular-nums text-[var(--color-warning-text)]"
                >
                  {pendingOfflineCount}
                </span>
              ) : null}
            </span>
          }
          onClick={onOpenOffline}
        />
        <Link to="/kds" className={ITEM_CLASS}>
          <Monitor size={22} weight="regular" aria-hidden="true" />
          <span>KDS</span>
        </Link>
        {isOwner ? (
          <Link to="/admin/inventory" className={ITEM_CLASS}>
            <ShieldCheck size={22} weight="regular" aria-hidden="true" />
            <span>Admin</span>
          </Link>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <RailButton
          label="Printer"
          icon={<Printer size={22} weight="regular" aria-hidden="true" />}
          onClick={onOpenPrinter}
        />
        {onLogout ? (
          <button type="button" onClick={onLogout} className={DESTRUCTIVE_ITEM_CLASS}>
            <SignOut size={22} weight="regular" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        ) : null}
      </div>
    </nav>
  );
}
