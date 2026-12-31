import type { ReactNode } from 'react';
import type { PaymentMethod } from '../../../shared/types';
import { OFFLINE_BLOCKED_METHODS, PAYMENT_METHOD_LABELS, renderMethodIcon } from './CheckoutModal';

export interface PaymentMethodTilesProps {
  /** Every method on offer for this order, default first, as `listPaymentMethods` returns them. */
  methods: PaymentMethod[];
  selected: PaymentMethod;
  isOnline: boolean;
  onSelect: (method: PaymentMethod) => void;
}

/** Short names for the narrow tiles; methods without one fall back to the checkout modal's name. */
const SHORT_LABELS: Partial<Record<PaymentMethod, string>> = {
  CASH: 'Cash',
  QRIS_POS: 'QRIS',
  CARD: 'Card',
};

/**
 * The delivery app whose settlement a method is. Its tile reads `In app` (the order was already paid
 * in that app), named in full as `Paid in GoFood app`, so it does not repeat the channel picked above.
 */
const SETTLEMENT_APPS: Partial<Record<PaymentMethod, string>> = {
  GOFOOD_SETTLEMENT: 'GoFood',
  GRABFOOD_SETTLEMENT: 'GrabFood',
  SHOPEEFOOD_SETTLEMENT: 'ShopeeFood',
};

function tileLabels(method: PaymentMethod): { label: string; fullLabel: string } {
  const app = SETTLEMENT_APPS[method];
  if (app) return { label: 'In app', fullLabel: `Paid in ${app} app` };
  const label = SHORT_LABELS[method] ?? PAYMENT_METHOD_LABELS[method];
  return { label, fullLabel: label };
}

// Icon (18) + label (14) + hint (14) + two gaps + the 2px borders = 54px, so a blocked tile fits the
// 56px row without growing it. The 2px side padding keeps a long label inside the ring.
const TILE_CLASS =
  'pressable flex min-h-[56px] w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-md)] border-2 px-0.5 text-center';

/**
 * Cash green, QRIS red, Card blue (owner's call 2026-12-30): a light tint with dark text of the same
 * hue, and the picked tile filled with white text. Both carry a soft top-to-bottom gradient (owner:
 * "warna terlalu polos"), the plain colour stays as the fallback; hover drops the idle gradient for the
 * flat hover tint. Other methods (In app) keep the neutral look.
 */
const METHOD_TONES: Partial<Record<PaymentMethod, { idle: string; picked: string }>> = {
  CASH: {
    idle: 'border-transparent bg-[var(--color-pay-cash-tint)] bg-[image:var(--gradient-pay-cash-tint)] text-[var(--color-pay-cash-text)] hover:bg-none hover:bg-[var(--color-pay-cash-tint-hover)]',
    picked: 'border-[var(--color-pay-cash)] bg-[var(--color-pay-cash)] bg-[image:var(--gradient-pay-cash)] text-[var(--color-on-pay)] shadow-[var(--shadow-pay-gloss)]',
  },
  QRIS_POS: {
    idle: 'border-transparent bg-[var(--color-pay-qris-tint)] bg-[image:var(--gradient-pay-qris-tint)] text-[var(--color-pay-qris-text)] hover:bg-none hover:bg-[var(--color-pay-qris-tint-hover)]',
    picked: 'border-[var(--color-pay-qris)] bg-[var(--color-pay-qris)] bg-[image:var(--gradient-pay-qris)] text-[var(--color-on-pay)] shadow-[var(--shadow-pay-gloss)]',
  },
  CARD: {
    idle: 'border-transparent bg-[var(--color-pay-card-tint)] bg-[image:var(--gradient-pay-card-tint)] text-[var(--color-pay-card-text)] hover:bg-none hover:bg-[var(--color-pay-card-tint-hover)]',
    picked: 'border-[var(--color-pay-card)] bg-[var(--color-pay-card)] bg-[image:var(--gradient-pay-card)] text-[var(--color-on-pay)] shadow-[var(--shadow-pay-gloss)]',
  },
};

function tileTone(method: PaymentMethod, selected: boolean, disabled: boolean): string {
  const tone = METHOD_TONES[method];
  if (selected) {
    return tone?.picked ?? 'border-[var(--color-accent)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]';
  }
  if (disabled) {
    return 'border-transparent bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]';
  }
  if (tone) return tone.idle;
  return 'border-transparent bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]';
}

function TileFace({
  icon,
  label,
  fullLabel,
  hint,
}: {
  icon: ReactNode;
  label: string;
  fullLabel: string;
  hint?: string;
}) {
  return (
    <>
      {icon}
      <span
        title={fullLabel}
        className="max-w-full truncate text-body font-semibold leading-[1.125rem]"
      >
        {label}
      </span>
      {hint ? (
        <span className="text-caption font-normal leading-[0.875rem] text-[var(--color-warning-text)]">
          {hint}
        </span>
      ) : null}
    </>
  );
}

/**
 * The cart's payment method choice: one row of equal tiles, the default first (Cash, QRIS, Card on
 * Dine in and Takeaway; In app, Cash, QRIS on a delivery-app order; Cash, QRIS on a delivery with no
 * settlement). A method that needs a connection is disabled while offline, with the reason on the
 * tile.
 */
export function PaymentMethodTiles({
  methods,
  selected,
  isOnline,
  onSelect,
}: PaymentMethodTilesProps) {
  return (
    <div
      role="group"
      aria-label="Payment method"
      className="grid grid-flow-col auto-cols-fr gap-2"
    >
      {methods.map((method) => {
        const blocked = !isOnline && OFFLINE_BLOCKED_METHODS.has(method);
        const { label, fullLabel } = tileLabels(method);
        const renamed = label !== fullLabel;
        return (
          <button
            key={method}
            type="button"
            aria-label={renamed ? fullLabel : undefined}
            title={renamed ? fullLabel : undefined}
            disabled={blocked}
            aria-pressed={selected === method}
            onClick={() => onSelect(method)}
            className={`${TILE_CLASS} ${tileTone(method, selected === method, blocked)}`}
          >
            <TileFace
              icon={renderMethodIcon(method)}
              label={label}
              fullLabel={fullLabel}
              hint={blocked ? 'Online only' : undefined}
            />
          </button>
        );
      })}
    </div>
  );
}
