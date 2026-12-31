import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowsSplit,
  CheckCircle,
  CreditCard,
  DeviceMobile,
  Money,
  QrCode,
  Warning,
  WarningCircle,
} from '@phosphor-icons/react';
import type {
  DeliveryChannelCode,
  OrderType,
  PaymentMethod,
} from '../../../shared/types';
import { formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { Numpad } from '../../components/ui/Numpad';

export interface CheckoutPaymentSubmission {
  method: PaymentMethod;
  amountRp: number;
  tenderRp?: number;
  referenceNo?: string;
}

export interface CheckoutModalProps {
  open: boolean;
  totalRp: number;
  orderType: OrderType;
  deliveryChannel?: DeliveryChannelCode | null;
  /**
   * The method the modal opens on. The cashier picks the method here, not in the cart, so the cashier
   * screen passes the order type's default; one this order does not offer opens on that default too.
   */
  initialMethod?: PaymentMethod | null;
  /** The cafe's static QRIS image (Settings). Shown, with the amount, while QRIS is chosen. */
  qrisImageUrl?: string | null;
  isOnline: boolean;
  submitting?: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (payments: CheckoutPaymentSubmission[]) => void | Promise<void>;
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  QRIS_POS: 'Static QRIS',
  QRIS_TABLE: 'Table QRIS',
  CARD: 'Debit/credit card',
  TRANSFER: 'Bank transfer',
  GOFOOD_SETTLEMENT: 'GoFood settlement',
  GRABFOOD_SETTLEMENT: 'GrabFood settlement',
  SHOPEEFOOD_SETTLEMENT: 'ShopeeFood settlement',
};

/**
 * What a method tile shows under its icon: short enough that three tiles share one row. The tile's
 * accessible name stays the full `PAYMENT_METHOD_LABELS` value, which contains this text.
 */
const PAYMENT_METHOD_TILE_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  QRIS_POS: 'QRIS',
  QRIS_TABLE: 'Table QRIS',
  CARD: 'Card',
  TRANSFER: 'Transfer',
  GOFOOD_SETTLEMENT: 'GoFood',
  GRABFOOD_SETTLEMENT: 'GrabFood',
  SHOPEEFOOD_SETTLEMENT: 'ShopeeFood',
};

/**
 * Methods that need a connection: the complement of `OFFLINE_ALLOWED_PAYMENT_METHODS` in
 * offlineDb.ts. Transfer is on no cashier list, but stays here so an older choice can never be
 * queued offline.
 */
export const OFFLINE_BLOCKED_METHODS: ReadonlySet<PaymentMethod> = new Set<PaymentMethod>([
  'QRIS_POS',
  'QRIS_TABLE',
  'TRANSFER',
]);

/** What the cashier takes at the counter (Dine in, Takeaway), in the order the modal lists them. */
const COUNTER_METHODS: PaymentMethod[] = ['CASH', 'QRIS_POS', 'CARD'];
/** What a delivery driver pays with besides the app's settlement: no card on a delivery order. */
const DELIVERY_METHODS: PaymentMethod[] = ['CASH', 'QRIS_POS'];
const OJOL_SETTLEMENT_METHODS: PaymentMethod[] = [
  'GOFOOD_SETTLEMENT',
  'GRABFOOD_SETTLEMENT',
  'SHOPEEFOOD_SETTLEMENT',
];

export function resolveDefaultSettlementMethod(
  orderType: OrderType,
  deliveryChannel?: DeliveryChannelCode | null,
): PaymentMethod | null {
  if (orderType !== 'DELIVERY') return null;
  if (deliveryChannel === 'GOFOOD') return 'GOFOOD_SETTLEMENT';
  if (deliveryChannel === 'GRABFOOD') return 'GRABFOOD_SETTLEMENT';
  if (deliveryChannel === 'SHOPEEFOOD') return 'SHOPEEFOOD_SETTLEMENT';
  return null;
}

/**
 * The payment methods offered for an order, default first. Dine in and Takeaway: Cash, QRIS, Card.
 * Delivery: the chosen delivery app's settlement (`GoFood settlement`, `GrabFood settlement` or
 * `ShopeeFood settlement`), Cash and QRIS; a channel with no settlement (none chosen yet, or the
 * cafe courier) offers Cash and QRIS. The checkout modal and its split-payment legs both read this
 * list.
 */
export function listPaymentMethods(
  orderType: OrderType,
  deliveryChannel?: DeliveryChannelCode | null,
): PaymentMethod[] {
  if (orderType !== 'DELIVERY') return [...COUNTER_METHODS];
  const settlement = resolveDefaultSettlementMethod(orderType, deliveryChannel);
  return settlement ? [settlement, ...DELIVERY_METHODS] : [...DELIVERY_METHODS];
}

/**
 * The second split-payment leg's starting method: Card where the order offers it (as before), else
 * the first offered method other than the first leg's. Offline it skips the methods that need a
 * connection, falling back to the first leg's method (Cash and Cash on a cafe courier order) rather
 * than opening on an error.
 */
function resolveSecondLegMethod(
  methods: PaymentMethod[],
  firstLeg: PaymentMethod,
  isOnline: boolean,
): PaymentMethod {
  const usable = isOnline ? methods : methods.filter((method) => !OFFLINE_BLOCKED_METHODS.has(method));
  if (usable.includes('CARD')) return 'CARD';
  return usable.find((method) => method !== firstLeg) ?? firstLeg;
}

/** How the offline notice names a method the order still takes: lower case inside the sentence. */
function offlineMethodName(method: PaymentMethod): string {
  if (method === 'CASH') return 'cash';
  if (method === 'CARD') return 'card/EDC';
  return PAYMENT_METHOD_LABELS[method];
}

/**
 * The offline notice, naming only what this order takes without a connection: cash and card/EDC at
 * the counter, the app settlement and cash on a delivery-app order, cash alone on any other delivery.
 */
export function describeOfflineMethods(methods: PaymentMethod[]): string {
  const names = methods
    .filter((method) => !OFFLINE_BLOCKED_METHODS.has(method))
    .map(offlineMethodName);
  const list =
    names.length <= 1
      ? (names[0] ?? 'cash')
      : names.length === 2
        ? `${names[0]} and ${names[1]}`
        : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
  const verb = names.length <= 1 ? 'is' : 'are';
  return `Offline mode is on. Only ${list} ${verb} available. The order is saved to the local queue.`;
}

/** The method preselected for an order: the channel's settlement on a delivery-app order, else Cash. */
export function resolveDefaultPaymentMethod(
  orderType: OrderType,
  deliveryChannel?: DeliveryChannelCode | null,
): PaymentMethod {
  return resolveDefaultSettlementMethod(orderType, deliveryChannel) ?? 'CASH';
}

export function computeQuickCashTenders(totalRp: number): number[] {
  if (totalRp <= 0) return [];
  const candidates = [
    Math.ceil(totalRp / 10000) * 10000,
    Math.ceil(totalRp / 50000) * 50000,
    Math.ceil(totalRp / 100000) * 100000,
    Math.ceil((totalRp + 1) / 10000) * 10000,
    Math.ceil((totalRp + 1) / 50000) * 50000,
    Math.ceil((totalRp + 1) / 100000) * 100000,
    Math.ceil((totalRp + 1) / 5000) * 5000,
    Math.ceil(totalRp / 10000) * 10000 + 10000,
  ];
  const uniqueAbove = new Set<number>();
  for (const amount of candidates) {
    if (amount > totalRp) {
      uniqueAbove.add(amount);
    }
    if (uniqueAbove.size >= 3) {
      break;
    }
  }
  return Array.from(uniqueAbove).sort((a, b) => a - b).slice(0, 3);
}

function parseNonNegativeInt(raw: string): number {
  const digitsOnly = raw.replace(/[^\d]/g, '');
  if (!digitsOnly) return 0;
  const parsed = Number.parseInt(digitsOnly, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function methodSupportsReference(method: PaymentMethod): boolean {
  return method === 'CARD';
}

/**
 * The colour of a method tile in the payment popup (owner's calls 2027-01-01): Cash light green, QRIS
 * red with a black QR, Card blue. The selected tile takes the deeper fill and a 2px ring in its
 * own colour. Methods not listed (delivery app settlement) stay neutral with the brown accent ring.
 */
const METHOD_TILE_TONES: Partial<
  Record<PaymentMethod, { idle: string; selected: string; icon: string }>
> = {
  CASH: {
    idle: 'border-transparent bg-[var(--color-pay-cash-bg)] text-[var(--color-pay-cash-text)] hover:bg-[var(--color-pay-cash-bg-active)]',
    selected: 'border-[var(--color-pay-cash-ring)] bg-[var(--color-pay-cash-bg-active)] text-[var(--color-pay-cash-text)]',
    icon: 'text-[var(--color-pay-cash-text)]',
  },
  QRIS_POS: {
    idle: 'border-transparent bg-[var(--color-pay-qris-bg)] text-[var(--color-pay-qris-icon)] hover:bg-[var(--color-pay-qris-bg-active)]',
    selected: 'border-[var(--color-pay-qris-ring)] bg-[var(--color-pay-qris-bg-active)] text-[var(--color-pay-qris-icon)]',
    icon: 'text-[var(--color-pay-qris-icon)]',
  },
  CARD: {
    idle: 'border-transparent bg-[var(--color-pay-card-bg)] text-[var(--color-pay-card-text)] hover:bg-[var(--color-pay-card-bg-active)]',
    selected: 'border-[var(--color-pay-card-ring)] bg-[var(--color-pay-card-bg-active)] text-[var(--color-pay-card-text)]',
    icon: 'text-[var(--color-pay-card-text)]',
  },
};

const NEUTRAL_TILE_TONE = {
  idle: 'border-transparent bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
  selected: 'border-[var(--color-accent)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]',
  selectedIcon: 'text-[var(--color-accent)]',
};

/** A quick cash amount; the one that matches the cash received is marked like other picks. */
function quickAmountClass(selected: boolean): string {
  return `pressable min-h-[48px] rounded-[var(--radius-md)] border-2 px-3 text-lead font-bold tabular-nums text-[var(--color-text-primary)] ${
    selected
      ? 'border-[var(--color-accent)] bg-[var(--color-surface-active)]'
      : 'border-transparent bg-[var(--color-surface-subtle)] hover:bg-[var(--color-surface-subtle-hover)]'
  }`;
}

/** The right-hand panel of a non-cash method in the payment popup: the amount, then what to do. */
const METHOD_PANEL_CLASS =
  'flex flex-col items-center gap-2 self-start rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-3 text-center';

function renderMethodIcon(method: PaymentMethod, size: number, className?: string) {
  if (method === 'CASH') {
    return <Money size={size} weight="regular" aria-hidden="true" className={className} />;
  }
  if (method === 'QRIS_POS' || method === 'QRIS_TABLE') {
    return <QrCode size={size} weight="regular" aria-hidden="true" className={className} />;
  }
  if (method === 'CARD') {
    return <CreditCard size={size} weight="regular" aria-hidden="true" className={className} />;
  }
  return <DeviceMobile size={size} weight="regular" aria-hidden="true" className={className} />;
}

interface SplitLegState {
  method: PaymentMethod;
  amountStr: string;
  tenderStr: string;
  referenceNo: string;
}

export function CheckoutModal({
  open,
  totalRp,
  orderType,
  deliveryChannel = null,
  initialMethod = null,
  qrisImageUrl = null,
  isOnline,
  submitting = false,
  error = '',
  onClose,
  onConfirm,
}: CheckoutModalProps) {
  // Read when the modal opens, not tracked: a later change to the initial method (say a re-render
  // with another one) must not wipe what the cashier has typed since.
  const initialMethodRef = useRef(initialMethod);
  initialMethodRef.current = initialMethod;
  // Read when the modal opens too: the split legs start on methods that work at that moment, and a
  // dropped connection later must not reset them.
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>('CASH');
  const [qrisImageFailed, setQrisImageFailed] = useState(false);
  useEffect(() => {
    setQrisImageFailed(false);
  }, [qrisImageUrl]);
  const [cashTenderStr, setCashTenderStr] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [splitMode, setSplitMode] = useState(false);
  const [leg1, setLeg1] = useState<SplitLegState>({
    method: 'CASH',
    amountStr: '0',
    tenderStr: '',
    referenceNo: '',
  });
  const [leg2, setLeg2] = useState<SplitLegState>({
    method: 'CARD',
    amountStr: '0',
    tenderStr: '',
    referenceNo: '',
  });
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (!open) return;
    const defaultMethod = resolveDefaultPaymentMethod(orderType, deliveryChannel);
    // A method this order no longer offers (an older choice, say) opens on the default instead.
    const requested = initialMethodRef.current;
    setSelectedMethod(
      requested && listPaymentMethods(orderType, deliveryChannel).includes(requested)
        ? requested
        : defaultMethod,
    );
    setCashTenderStr(totalRp > 0 ? String(totalRp) : '0');
    setReferenceNo('');
    setSplitMode(false);
    const half = Math.floor(totalRp / 2);
    setLeg1({
      method: defaultMethod,
      amountStr: String(half),
      tenderStr: '',
      referenceNo: '',
    });
    setLeg2({
      method: resolveSecondLegMethod(
        listPaymentMethods(orderType, deliveryChannel),
        defaultMethod,
        isOnlineRef.current,
      ),
      amountStr: String(totalRp - half),
      tenderStr: '',
      referenceNo: '',
    });
    setLocalError('');
  }, [open, totalRp, orderType, deliveryChannel]);

  useEffect(() => {
    if (!open || isOnline) return;
    if (OFFLINE_BLOCKED_METHODS.has(selectedMethod)) {
      setSelectedMethod('CASH');
    }
  }, [open, isOnline, selectedMethod]);

  const quickCashTenders = useMemo(() => computeQuickCashTenders(totalRp), [totalRp]);
  const availableMethods = useMemo(
    () => listPaymentMethods(orderType, deliveryChannel),
    [orderType, deliveryChannel],
  );

  const singleCashTenderRp = parseNonNegativeInt(cashTenderStr);
  const singleCashDiffRp = singleCashTenderRp - totalRp;

  const splitValidation = useMemo(() => {
    const amount1 = parseNonNegativeInt(leg1.amountStr);
    const amount2 = parseNonNegativeInt(leg2.amountStr);
    const sum = amount1 + amount2;
    const tender1 = leg1.tenderStr.trim() ? parseNonNegativeInt(leg1.tenderStr) : amount1;
    const tender2 = leg2.tenderStr.trim() ? parseNonNegativeInt(leg2.tenderStr) : amount2;

    if (amount1 <= 0 || amount2 <= 0) {
      return {
        valid: false,
        sum,
        amount1,
        amount2,
        tender1,
        tender2,
        error: 'Both payment amounts must be more than Rp0.',
      };
    }
    if (sum !== totalRp) {
      const diff = totalRp - sum;
      const detail =
        diff > 0
          ? `${formatRupiah(diff)} short`
          : `${formatRupiah(Math.abs(diff))} over`;
      return {
        valid: false,
        sum,
        amount1,
        amount2,
        tender1,
        tender2,
        error: `The split payments must add up to ${formatRupiah(totalRp)} (${detail}).`,
      };
    }
    if (
      !isOnline &&
      (OFFLINE_BLOCKED_METHODS.has(leg1.method) || OFFLINE_BLOCKED_METHODS.has(leg2.method))
    ) {
      return {
        valid: false,
        sum,
        amount1,
        amount2,
        tender1,
        tender2,
        error: "QRIS isn't available offline.",
      };
    }
    if (leg1.method === 'CASH' && tender1 < amount1) {
      return {
        valid: false,
        sum,
        amount1,
        amount2,
        tender1,
        tender2,
        error: 'Cash received for method 1 is less than its share.',
      };
    }
    if (leg2.method === 'CASH' && tender2 < amount2) {
      return {
        valid: false,
        sum,
        amount1,
        amount2,
        tender1,
        tender2,
        error: 'Cash received for method 2 is less than its share.',
      };
    }

    return { valid: true, sum, amount1, amount2, tender1, tender2, error: '' };
  }, [leg1, leg2, totalRp, isOnline]);

  const singleValidationError = useMemo(() => {
    if (totalRp === 0) return '';
    if (!isOnline && OFFLINE_BLOCKED_METHODS.has(selectedMethod)) {
      return 'This method needs an internet connection.';
    }
    if (selectedMethod === 'CASH' && singleCashTenderRp < totalRp) {
      return `Cash received is short by ${formatRupiah(totalRp - singleCashTenderRp)}.`;
    }
    return '';
  }, [totalRp, isOnline, selectedMethod, singleCashTenderRp]);

  const isSingleCashMode = totalRp > 0 && !splitMode && selectedMethod === 'CASH';
  // One payment: methods on the left, the chosen method's panel on the right (keypad for cash, the
  // cafe's QRIS, the card or settlement amount). The popup keeps one width and the columns at least
  // the cash column's height, so switching method never resizes it.
  const isSinglePaymentMode = totalRp > 0 && !splitMode;
  const canSubmit =
    totalRp === 0
      ? !submitting
      : splitMode
        ? !submitting && splitValidation.valid
        : !submitting && singleValidationError.length === 0;

  const displayError =
    error ||
    localError ||
    (splitMode ? splitValidation.error : singleValidationError);

  // The same `•` as the cart's `Pay • Rp…`; split mode names the total too, as it must add up to it.
  const payLabel = submitting
    ? 'Processing payment...'
    : totalRp === 0
      ? 'Complete Rp0 order'
      : `Complete payment • ${formatRupiah(totalRp)}`;

  const handleSubmit = () => {
    if (submitting) return;
    setLocalError('');

    if (totalRp === 0) {
      void onConfirm([]);
      return;
    }

    if (splitMode) {
      if (!splitValidation.valid) {
        setLocalError(splitValidation.error);
        return;
      }
      const buildLeg = (
        leg: SplitLegState,
        amountRp: number,
        tenderRp: number,
      ): CheckoutPaymentSubmission => {
        const sub: CheckoutPaymentSubmission = { method: leg.method, amountRp };
        if (leg.method === 'CASH') {
          sub.tenderRp = tenderRp;
        }
        if (methodSupportsReference(leg.method)) {
          const trimmedRef = leg.referenceNo.trim();
          if (trimmedRef) {
            sub.referenceNo = trimmedRef;
          }
        }
        return sub;
      };
      void onConfirm([
        buildLeg(leg1, splitValidation.amount1, splitValidation.tender1),
        buildLeg(leg2, splitValidation.amount2, splitValidation.tender2),
      ]);
      return;
    }

    if (singleValidationError) {
      setLocalError(singleValidationError);
      return;
    }

    const submission: CheckoutPaymentSubmission = {
      method: selectedMethod,
      amountRp: totalRp,
    };
    if (selectedMethod === 'CASH') {
      submission.tenderRp = singleCashTenderRp;
    }
    if (methodSupportsReference(selectedMethod)) {
      const trimmedRef = referenceNo.trim();
      if (trimmedRef) {
        submission.referenceNo = trimmedRef;
      }
    }
    void onConfirm([submission]);
  };

  return (
    <Modal
      open={open}
      title="Order payment"
      onClose={onClose}
      maxWidthClass="max-w-3xl"
      footer={
        <>
          <Button variant="secondary" size="lg" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="payConfirm"
            size="lg"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className="flex-1 tabular-nums"
          >
            {payLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-3">
          <div>
            <p className="text-meta font-normal text-[var(--color-text-secondary)]">
              Total due
            </p>
            <p className="text-display font-extrabold leading-tight tabular-nums text-[var(--color-text-primary)]">
              {formatRupiah(totalRp)}
            </p>
          </div>
          {totalRp > 0 ? (
            <button
              type="button"
              aria-pressed={splitMode}
              onClick={() => {
                setLocalError('');
                setSplitMode((prev) => !prev);
              }}
              className={`pressable inline-flex min-h-[48px] items-center gap-2 rounded-[var(--radius-md)] border-2 px-4 text-body font-semibold ${
                splitMode
                  ? 'border-[var(--color-ink)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                  : 'border-transparent bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]'
              }`}
            >
              <ArrowsSplit size={18} weight="regular" aria-hidden="true" />
              Split payment
            </button>
          ) : null}
        </div>

        {!isOnline ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-body font-semibold text-[var(--color-warning-text)]"
          >
            <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{describeOfflineMethods(availableMethods)}</span>
          </div>
        ) : null}

        {totalRp === 0 ? (
          <div className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] p-4 text-lead text-[var(--color-status-online-text)]">
            <CheckCircle
              size={22}
              weight="fill"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-[var(--color-status-online-dot)]"
            />
            <p className="leading-relaxed">
              Total is Rp0. No payment needed.
            </p>
          </div>
        ) : splitMode ? (
          <div className="space-y-4">
            {[
              { idx: 1, state: leg1, setState: setLeg1, otherAmount: parseNonNegativeInt(leg2.amountStr) },
              { idx: 2, state: leg2, setState: setLeg2, otherAmount: parseNonNegativeInt(leg1.amountStr) },
            ].map(({ idx, state, setState, otherAmount }) => {
              const legAmount = parseNonNegativeInt(state.amountStr);
              const legTender = state.tenderStr.trim()
                ? parseNonNegativeInt(state.tenderStr)
                : legAmount;
              const legChange = legTender - legAmount;
              return (
                <div
                  key={idx}
                  className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lead font-bold text-[var(--color-text-primary)]">
                      Method {idx}
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setState((prev) => ({
                          ...prev,
                          amountStr: String(Math.max(0, totalRp - otherAmount)),
                        }))
                      }
                      className="pressable inline-flex min-h-[48px] items-center rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-3 text-meta font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
                    >
                      Fill remaining
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor={`split-method-${idx}`}
                        className="text-body font-semibold text-[var(--color-text-primary)]"
                      >
                        Payment method {idx}
                      </label>
                      <select
                        id={`split-method-${idx}`}
                        aria-label={`Payment method ${idx}`}
                        value={state.method}
                        onChange={(event) => {
                          const nextMethod = event.target.value as PaymentMethod;
                          setState((prev) => ({
                            ...prev,
                            method: nextMethod,
                            referenceNo: methodSupportsReference(nextMethod)
                              ? prev.referenceNo
                              : '',
                          }));
                        }}
                        className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3 text-lead font-semibold text-[var(--color-text-primary)]"
                      >
                        {availableMethods.map((method) => {
                          const disabledOffline =
                            !isOnline && OFFLINE_BLOCKED_METHODS.has(method);
                          return (
                            <option
                              key={method}
                              value={method}
                              disabled={disabledOffline}
                            >
                              {PAYMENT_METHOD_LABELS[method]}
                              {disabledOffline ? ' (needs a connection)' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <LabeledInput
                      id={`split-amount-${idx}`}
                      label={`Method ${idx} amount (Rp)`}
                      type="text"
                      inputMode="numeric"
                      value={state.amountStr}
                      onChange={(event) =>
                        setState((prev) => ({
                          ...prev,
                          amountStr: event.target.value.replace(/[^\d]/g, ''),
                        }))
                      }
                      className="tabular-nums"
                    />
                  </div>

                  {state.method === 'CASH' ? (
                    <div className="space-y-1.5">
                      <LabeledInput
                        id={`split-tender-${idx}`}
                        label={`Method ${idx} cash received (Rp)`}
                        type="text"
                        inputMode="numeric"
                        value={state.tenderStr}
                        placeholder={String(legAmount)}
                        hint={
                          legChange >= 0
                            ? `Change: ${formatRupiah(legChange)}`
                            : `Short: ${formatRupiah(Math.abs(legChange))}`
                        }
                        onChange={(event) =>
                          setState((prev) => ({
                            ...prev,
                            tenderStr: event.target.value.replace(/[^\d]/g, ''),
                          }))
                        }
                        className="tabular-nums"
                      />
                    </div>
                  ) : null}

                  {methodSupportsReference(state.method) ? (
                    <LabeledInput
                      id={`split-ref-${idx}`}
                      label={`Method ${idx} EDC reference no.`}
                      value={state.referenceNo}
                      placeholder="Optional"
                      onChange={(event) =>
                        setState((prev) => ({ ...prev, referenceNo: event.target.value }))
                      }
                    />
                  ) : null}
                </div>
              );
            })}

            <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-3 text-lead">
              <span className="font-normal text-[var(--color-text-secondary)]">
                Total allocated
              </span>
              <span className="font-bold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(splitValidation.sum)} / {formatRupiah(totalRp)}
              </span>
            </div>
          </div>
        ) : (
          // 21.625rem (346px) is the cash column measured in a browser: the amount box plus the
          // compact number pad. Every other method's panel is shorter, so the frame stays the same size.
          <div
            className={
              isSinglePaymentMode
                ? 'grid grid-cols-1 gap-5 md:min-h-[21.625rem] md:grid-cols-2'
                : 'space-y-4'
            }
          >
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-body font-semibold text-[var(--color-text-primary)]">
                  Payment method
                </p>
                <div
                  className="grid gap-2"
                  style={{ gridTemplateColumns: `repeat(${availableMethods.length}, minmax(0, 1fr))` }}
                >
                  {availableMethods.map((method) => {
                    const isSelected = selectedMethod === method;
                    const disabledOffline =
                      !isOnline && OFFLINE_BLOCKED_METHODS.has(method);
                    const offlineNoteId = `checkout-method-${method}-offline`;
                    const tone = METHOD_TILE_TONES[method];
                    const tileTone = disabledOffline
                      ? 'border-transparent bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)] opacity-70'
                      : tone
                        ? isSelected
                          ? tone.selected
                          : tone.idle
                        : isSelected
                          ? NEUTRAL_TILE_TONE.selected
                          : NEUTRAL_TILE_TONE.idle;
                    const iconTone = disabledOffline
                      ? undefined
                      : tone
                        ? tone.icon
                        : isSelected
                          ? NEUTRAL_TILE_TONE.selectedIcon
                          : undefined;
                    return (
                      <button
                        key={method}
                        type="button"
                        disabled={disabledOffline}
                        aria-pressed={isSelected}
                        aria-label={PAYMENT_METHOD_LABELS[method]}
                        aria-describedby={disabledOffline ? offlineNoteId : undefined}
                        onClick={() => {
                          setLocalError('');
                          setSelectedMethod(method);
                          if (!methodSupportsReference(method)) {
                            setReferenceNo('');
                          }
                        }}
                        className={`pressable flex min-h-[80px] flex-col items-center justify-center gap-1 rounded-[var(--radius-md)] border-2 px-2 py-2 text-center text-body font-bold ${tileTone}`}
                      >
                        {renderMethodIcon(method, 28, iconTone)}
                        <span>{PAYMENT_METHOD_TILE_LABELS[method]}</span>
                        {disabledOffline ? (
                          <span
                            id={offlineNoteId}
                            className="text-meta font-normal text-[var(--color-warning-text)]"
                          >
                            Needs a connection
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedMethod === 'CASH' ? (
                <div className="space-y-2">
                  <p className="text-body font-semibold text-[var(--color-text-primary)]">
                    Quick amounts
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-label={`Exact amount, ${formatRupiah(totalRp)}`}
                      aria-pressed={cashTenderStr === String(totalRp)}
                      onClick={() => setCashTenderStr(String(totalRp))}
                      className={quickAmountClass(cashTenderStr === String(totalRp))}
                    >
                      Exact
                    </button>
                    {quickCashTenders.map((amount) => (
                      <button
                        key={amount}
                        type="button"
                        aria-pressed={cashTenderStr === String(amount)}
                        onClick={() => setCashTenderStr(String(amount))}
                        className={quickAmountClass(cashTenderStr === String(amount))}
                      >
                        {formatRupiah(amount)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {methodSupportsReference(selectedMethod) ? (
                <LabeledInput
                  id="checkout-reference-no"
                  label="EDC reference number (optional)"
                  value={referenceNo}
                  placeholder="e.g. 004281"
                  onChange={(event) => setReferenceNo(event.target.value)}
                />
              ) : null}

              {selectedMethod === 'QRIS_POS' ? (
                <p className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-3 text-body leading-relaxed text-[var(--color-text-secondary)]">
                  Press complete only after the customer has paid.
                </p>
              ) : null}

            </div>

            {selectedMethod === 'QRIS_POS' ? (
              <div
                role="group"
                aria-label="Scan to pay"
                className={METHOD_PANEL_CLASS}
              >
                <p className="text-display font-extrabold leading-tight tabular-nums text-[var(--color-text-primary)]">
                  {formatRupiah(totalRp)}
                </p>
                {qrisImageUrl && !qrisImageFailed ? (
                  <img
                    src={qrisImageUrl}
                    alt="Cafe QRIS"
                    onError={() => setQrisImageFailed(true)}
                    className="aspect-square w-full max-w-[min(17rem,calc(100dvh-25rem))] object-contain"
                  />
                ) : (
                  <p
                    role="status"
                    className="flex min-h-[8rem] w-full max-w-[17rem] items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-4 text-body leading-relaxed text-[var(--color-text-secondary)]"
                  >
                    {qrisImageUrl
                      ? "The QRIS image couldn't be loaded. Check it in Settings."
                      : "No QRIS image yet. The owner can upload the cafe's QRIS in Settings."}
                  </p>
                )}
              </div>
            ) : null}

            {methodSupportsReference(selectedMethod) ? (
              <div role="group" aria-label="Card payment" className={METHOD_PANEL_CLASS}>
                <p className="text-display font-extrabold leading-tight tabular-nums text-[var(--color-text-primary)]">
                  {formatRupiah(totalRp)}
                </p>
                <p className="text-body leading-relaxed text-[var(--color-text-secondary)]">
                  Charge this amount on the EDC machine, then press complete.
                </p>
              </div>
            ) : null}

            {OJOL_SETTLEMENT_METHODS.includes(selectedMethod) ? (
              <div role="group" aria-label="Delivery app settlement" className={METHOD_PANEL_CLASS}>
                <p className="text-display font-extrabold leading-tight tabular-nums text-[var(--color-text-primary)]">
                  {formatRupiah(totalRp)}
                </p>
                <p className="text-body leading-relaxed text-[var(--color-text-secondary)]">
                  The payment is recorded as a receivable from the delivery app's settlement.
                </p>
              </div>
            ) : null}

            {isSingleCashMode ? (
              <div className="space-y-2">
                <div className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-body font-normal text-[var(--color-text-secondary)]">
                      Cash received
                    </span>
                    <span className="text-title font-bold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(singleCashTenderRp)}
                    </span>
                  </div>
                  <div className="my-2 border-t border-dashed border-[var(--color-border-divider)]" />
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-body font-semibold text-[var(--color-text-primary)]">
                      {singleCashDiffRp >= 0 ? 'Change' : 'Still owed'}
                    </span>
                    <span
                      className={`text-heading font-extrabold tabular-nums ${
                        singleCashDiffRp > 0
                          ? 'text-[var(--color-status-online-text)]'
                          : singleCashDiffRp === 0
                            ? 'text-[var(--color-text-primary)]'
                            : 'text-[var(--color-destructive-text)]'
                      }`}
                    >
                      {formatRupiah(Math.abs(singleCashDiffRp))}
                    </span>
                  </div>
                </div>

                <Numpad
                  compact
                  value={cashTenderStr}
                  onChange={setCashTenderStr}
                  showSubmit={false}
                  disabled={submitting}
                  maxLength={9}
                />
              </div>
            ) : null}
          </div>
        )}

        {displayError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3 text-body font-semibold text-[var(--color-destructive-text)]"
          >
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{displayError}</span>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
