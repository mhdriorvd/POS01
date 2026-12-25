import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, DotsThree } from '@phosphor-icons/react';
import type { PaymentMethod } from '../../../shared/types';
import { OFFLINE_BLOCKED_METHODS, renderMethodIcon } from './CheckoutModal';

export interface PaymentMethodTilesProps {
  /** Every method on offer for this order, in `listPaymentMethods` order. */
  methods: PaymentMethod[];
  selected: PaymentMethod;
  /** Shown first: Cash, or the channel's settlement on a delivery-app order. */
  defaultMethod: PaymentMethod;
  isOnline: boolean;
  onSelect: (method: PaymentMethod) => void;
}

/** Short names for the narrow tiles; the checkout modal keeps the long ones. */
const SHORT_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  QRIS_POS: 'QRIS',
  QRIS_TABLE: 'Table QRIS',
  CARD: 'Card',
  TRANSFER: 'Transfer',
  GOFOOD_SETTLEMENT: 'GoFood',
  GRABFOOD_SETTLEMENT: 'GrabFood',
  SHOPEEFOOD_SETTLEMENT: 'ShopeeFood',
};

/** One row of four. A fifth method or more shows three and puts the rest behind the More tile. */
const MAX_TILES = 4;

// Icon (18) + label (14) + hint (14) + two gaps + the 2px borders = 54px, so a blocked tile fits the
// 56px row without growing it.
const TILE_CLASS =
  'pressable flex min-h-[56px] w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-md)] border-2 px-1 text-center';

function tileTone(selected: boolean, disabled: boolean): string {
  if (selected) {
    return 'border-[var(--color-accent)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]';
  }
  if (disabled) {
    return 'border-transparent bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]';
  }
  return 'border-transparent bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]';
}

function TileFace({
  icon,
  label,
  hint,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
}) {
  return (
    <>
      {icon}
      <span className="max-w-full text-[0.75rem] font-semibold leading-[0.875rem]">{label}</span>
      {hint ? (
        <span className="text-[0.75rem] font-normal leading-[0.875rem] text-[var(--color-warning-text)]">
          {hint}
        </span>
      ) : null}
    </>
  );
}

/**
 * The cart's payment method choice: the default first, at most four tiles in one row, the rest in a
 * More menu. A method that needs a connection is disabled while offline, with the reason on the tile.
 */
export function PaymentMethodTiles({
  methods,
  selected,
  defaultMethod,
  isOnline,
  onSelect,
}: PaymentMethodTilesProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const moreContainerRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (moreContainerRef.current && !moreContainerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        moreButtonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const ordered = methods.includes(defaultMethod)
    ? [defaultMethod, ...methods.filter((method) => method !== defaultMethod)]
    : methods;
  const hasMore = ordered.length > MAX_TILES;
  const visible = hasMore ? ordered.slice(0, MAX_TILES - 1) : ordered;
  const hidden = hasMore ? ordered.slice(MAX_TILES - 1) : [];
  const hiddenSelected = hidden.includes(selected) ? selected : null;

  const isBlocked = (method: PaymentMethod) => !isOnline && OFFLINE_BLOCKED_METHODS.has(method);

  return (
    <div
      role="group"
      aria-label="Payment method"
      className="grid grid-cols-[repeat(4,minmax(min-content,1fr))] gap-2"
    >
      {visible.map((method) => {
        const blocked = isBlocked(method);
        return (
          <button
            key={method}
            type="button"
            disabled={blocked}
            aria-pressed={selected === method}
            onClick={() => onSelect(method)}
            className={`${TILE_CLASS} ${tileTone(selected === method, blocked)}`}
          >
            <TileFace
              icon={renderMethodIcon(method)}
              label={SHORT_LABELS[method]}
              hint={blocked ? 'Online only' : undefined}
            />
          </button>
        );
      })}

      {hasMore ? (
        <div ref={moreContainerRef} className="relative flex min-w-0">
          <button
            ref={moreButtonRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-pressed={hiddenSelected !== null}
            onClick={() => setMenuOpen((prev) => !prev)}
            className={`${TILE_CLASS} ${tileTone(hiddenSelected !== null, false)}`}
          >
            <TileFace
              icon={
                hiddenSelected ? (
                  renderMethodIcon(hiddenSelected)
                ) : (
                  <DotsThree size={18} weight="bold" aria-hidden="true" />
                )
              }
              label={hiddenSelected ? SHORT_LABELS[hiddenSelected] : 'More'}
            />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              aria-label="More payment methods"
              className="absolute bottom-full right-0 z-20 mb-1.5 w-56 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-1.5 shadow-[var(--shadow-modal)]"
            >
              {hidden.map((method) => {
                const blocked = isBlocked(method);
                const checked = selected === method;
                return (
                  <button
                    key={method}
                    type="button"
                    role="menuitemradio"
                    aria-checked={checked}
                    disabled={blocked}
                    onClick={() => {
                      onSelect(method);
                      setMenuOpen(false);
                      moreButtonRef.current?.focus();
                    }}
                    className={`flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-[0.875rem] ${
                      checked
                        ? 'bg-[var(--color-surface-active)] font-bold text-[var(--color-text-primary)]'
                        : blocked
                          ? 'font-medium text-[var(--color-text-secondary)]'
                          : 'font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                    }`}
                  >
                    {renderMethodIcon(method)}
                    <span>{SHORT_LABELS[method]}</span>
                    {blocked ? (
                      <span className="ml-auto text-[0.75rem] font-normal text-[var(--color-warning-text)]">
                        Online only
                      </span>
                    ) : checked ? (
                      <Check
                        size={16}
                        weight="bold"
                        aria-hidden="true"
                        className="ml-auto shrink-0"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
