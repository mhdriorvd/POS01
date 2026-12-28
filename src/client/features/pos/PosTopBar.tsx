import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ArrowsClockwise,
  BellRinging,
  CaretDown,
  ClockCounterClockwise,
  MagnifyingGlass,
  Printer,
  QrCode,
  SignOut,
  UserSwitch,
  Wallet,
  WifiHigh,
  WifiSlash,
  X,
} from '@phosphor-icons/react';
import { COUNT_BADGE_BASE_CLASS } from './countBadge';

export interface PosTopBarProps {
  outletName: string;
  /** The outlet logo from the settings; the name shows as text when it is missing or fails. */
  outletLogoUrl?: string | null;
  cashierName: string;
  shiftOpen: boolean;
  /** The menu search: it filters within the selected category or label chip. */
  searchQuery: string;
  onSearchChange: (value: string) => void;
  qrQueueCount: number;
  qrDrawerOpen: boolean;
  qrTriggerRef: RefObject<HTMLButtonElement | null>;
  onOpenQrQueue: () => void;
  readyOrdersCount: number;
  readyDrawerOpen: boolean;
  readyTriggerRef: RefObject<HTMLButtonElement | null>;
  onOpenReadyOrders: () => void;
  isOnline: boolean;
  pendingOfflineCount: number;
  syncingOutbox: boolean;
  onOpenOfflineQueue: () => void;
  onSwitchCashier: () => void;
  onOpenShift: () => void;
  onOpenPrinter: () => void;
  onOpenHistory: () => void;
  onLogout?: () => void;
}

/** Over the corner of a round 48px top bar icon. */
const COUNT_BADGE_CLASS = `${COUNT_BADGE_BASE_CLASS} -right-1 -top-1`;

const ICON_BUTTON_CLASS =
  'pressable relative inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-pill)]';

const MENU_ITEM_CLASS =
  'flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-[0.875rem]';

function connectionLabel(isOnline: boolean, pendingOfflineCount: number, syncing: boolean): string {
  if (!isOnline) return `Offline (${pendingOfflineCount} queued). View offline queue`;
  if (pendingOfflineCount === 0) return 'Online. View offline queue';
  const waiting = `Offline queue (${pendingOfflineCount} waiting to sync)`;
  return syncing ? `${waiting}. Syncing now` : waiting;
}

interface ProfileMenuItem {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
}

interface ProfileMenuProps {
  cashierName: string;
  items: ProfileMenuItem[];
}

/**
 * The user name opens a menu button pattern: focus goes to the first item on open (the last with
 * ArrowUp), arrows wrap, and Home and End jump. Escape closes it wherever focus is while it is
 * open, with focus back on the name; Tab from an item closes it and focus moves on from the name;
 * a tap outside closes it. Choosing an item puts focus back on the name first, so a dialog the
 * item opens returns focus there when it closes.
 */
function ProfileMenu({ cashierName, items }: ProfileMenuProps) {
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const [initialFocus, setInitialFocus] = useState<'first' | 'last'>('first');
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const focusItem = (index: number) => {
    const count = items.length;
    if (count === 0) return;
    itemRefs.current[(index + count) % count]?.focus();
  };

  const openMenu = (focus: 'first' | 'last') => {
    setInitialFocus(focus);
    setOpen(true);
  };

  const closeToButton = () => {
    buttonRef.current?.focus();
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    // Focus moves once per opening, not whenever the item callbacks change between renders.
    focusItem(initialFocus === 'first' ? 0 : items.length - 1);
  }, [open, initialFocus]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    // Escape closes the open menu wherever focus is, as the cart's order menu does; the menu's own
    // handler already ran (and prevented the default) when focus was inside it.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        closeToButton();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleButtonKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openMenu('first');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu('last');
    }
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const current = itemRefs.current.findIndex((item) => item === document.activeElement);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusItem(current + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusItem(current - 1);
        break;
      case 'Home':
        event.preventDefault();
        focusItem(0);
        break;
      case 'End':
        event.preventDefault();
        focusItem(items.length - 1);
        break;
      case 'Escape':
        event.preventDefault();
        closeToButton();
        break;
      case 'Tab':
        // No preventDefault: the browser moves focus on from the name.
        closeToButton();
        break;
      default:
        break;
    }
  };

  return (
    <div ref={containerRef} className="relative flex min-w-0">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Profile (${cashierName})`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={cashierName}
        onClick={() => (open ? setOpen(false) : openMenu('first'))}
        onKeyDown={handleButtonKeyDown}
        className="pressable inline-flex min-h-[48px] min-w-[48px] max-w-[12rem] shrink items-center overflow-hidden justify-center gap-1.5 rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] pl-4 pr-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
      >
        <span className="truncate">{cashierName}</span>
        <CaretDown size={14} weight="bold" aria-hidden="true" className="shrink-0" />
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Profile"
          onKeyDown={handleMenuKeyDown}
          className="absolute right-0 top-full z-30 mt-1.5 w-56 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-1.5 shadow-[var(--shadow-modal)]"
        >
          {items.map((item, index) => (
            <Fragment key={item.label}>
              {item.destructive ? (
                <div
                  role="separator"
                  className="mx-1.5 my-1 h-px bg-[var(--color-border-divider)]"
                />
              ) : null}
              <button
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  closeToButton();
                  item.onSelect();
                }}
                className={`${MENU_ITEM_CLASS} ${
                  item.destructive
                    ? 'font-semibold text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg)]'
                    : 'font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The outlet logo, or the outlet name as text when there is no logo or it fails to load. */
function OutletBrand({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [logoUrl]);

  if (logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt={name}
        onError={() => setFailed(true)}
        className="mb-0.5 block h-6 w-auto max-w-[11rem] object-contain object-left"
      />
    );
  }
  return <>{name}</>;
}

export function PosTopBar({
  outletName,
  outletLogoUrl = null,
  cashierName,
  shiftOpen,
  searchQuery,
  onSearchChange,
  qrQueueCount,
  qrDrawerOpen,
  qrTriggerRef,
  onOpenQrQueue,
  readyOrdersCount,
  readyDrawerOpen,
  readyTriggerRef,
  onOpenReadyOrders,
  isOnline,
  pendingOfflineCount,
  syncingOutbox,
  onOpenOfflineQueue,
  onSwitchCashier,
  onOpenShift,
  onOpenPrinter,
  onOpenHistory,
  onLogout,
}: PosTopBarProps) {
  const allSynced = isOnline && pendingOfflineCount === 0;
  const qrLabel =
    qrQueueCount > 0 ? `Incoming QR orders (${qrQueueCount})` : 'Incoming QR orders';
  const readyLabel =
    readyOrdersCount > 0 ? `Ready orders (${readyOrdersCount})` : 'Ready orders';
  const connectionName = connectionLabel(isOnline, pendingOfflineCount, syncingOutbox);

  const profileItems: ProfileMenuItem[] = [
    {
      label: 'Switch cashier',
      icon: <UserSwitch size={18} weight="regular" aria-hidden="true" />,
      onSelect: onSwitchCashier,
    },
    {
      label: 'Shift',
      icon: <Wallet size={18} weight="regular" aria-hidden="true" />,
      onSelect: onOpenShift,
    },
  ];
  if (onLogout) {
    profileItems.push({
      label: 'Sign out',
      icon: <SignOut size={18} weight="regular" aria-hidden="true" />,
      onSelect: onLogout,
      destructive: true,
    });
  }

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-2 lg:h-14 lg:flex-nowrap lg:gap-x-0 lg:px-0 lg:py-1">
      {/* From lg the bar follows the columns below: the brand sits over the category column (xl),
          the search over the menu with the same 16px inset, the icons over the cart. */}
      <div className="min-w-0 max-w-[18rem] shrink lg:px-4 xl:w-[208px] xl:max-w-none xl:shrink-0">
        <h1
          title={outletName}
          className="truncate text-[1.0625rem] font-bold leading-tight text-[var(--color-text-primary)]"
        >
          <OutletBrand name={outletName} logoUrl={outletLogoUrl?.trim() || null} />
        </h1>
        {shiftOpen ? null : (
          <p className="truncate whitespace-nowrap text-[0.8125rem] font-medium leading-tight text-[var(--color-warning-text)]">
            Shift closed
          </p>
        )}
      </div>

      {/* Below lg the search fills the middle up to 560px, centred; from lg it spans the menu column. */}
      <div
        role="search"
        className="relative mx-auto flex min-w-[160px] max-w-[560px] flex-1 items-center md:min-w-[200px] lg:mx-0 lg:max-w-none lg:px-4"
      >
        <label htmlFor="pos-search" className="sr-only">
          Search menu or scan a barcode
        </label>
        <MagnifyingGlass
          size={20}
          weight="regular"
          aria-hidden="true"
          className="pointer-events-none absolute left-3.5 text-[var(--color-text-secondary)] lg:left-[1.875rem]"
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
          } text-[1rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] [&::-webkit-search-cancel-button]:appearance-none`}
        />
        {searchQuery.length > 0 ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onSearchChange('')}
            className="pressable absolute right-0 inline-flex min-h-[48px] lg:right-4 min-w-[48px] items-center justify-center rounded-[var(--radius-md)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <X size={18} weight="bold" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2 lg:w-[31.5%] lg:min-w-[360px] lg:max-w-[440px] lg:justify-end lg:px-4">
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
          aria-label="Printer settings"
          title="Printer settings"
          onClick={onOpenPrinter}
          className={`${ICON_BUTTON_CLASS} bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]`}
        >
          <Printer size={24} weight="regular" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label="History"
          title="History"
          onClick={onOpenHistory}
          className={`${ICON_BUTTON_CLASS} bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]`}
        >
          <ClockCounterClockwise size={24} weight="regular" aria-hidden="true" />
        </button>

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
          ref={readyTriggerRef}
          type="button"
          aria-label={readyLabel}
          aria-expanded={readyDrawerOpen}
          title={readyLabel}
          onClick={onOpenReadyOrders}
          className={`${ICON_BUTTON_CLASS} bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]`}
        >
          <BellRinging size={24} weight="regular" aria-hidden="true" />
          {readyOrdersCount > 0 ? (
            <span aria-hidden="true" className={COUNT_BADGE_CLASS}>
              {readyOrdersCount}
            </span>
          ) : null}
        </button>

        <ProfileMenu cashierName={cashierName} items={profileItems} />
      </div>
    </header>
  );
}
