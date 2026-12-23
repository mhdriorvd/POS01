import { useEffect, useMemo, useState } from 'react';
import {
  Bank,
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
  isOnline: boolean;
  submitting?: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (payments: CheckoutPaymentSubmission[]) => void | Promise<void>;
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Tunai',
  QRIS_POS: 'QRIS Statis',
  QRIS_TABLE: 'QRIS Meja',
  CARD: 'Kartu Debit/Kredit',
  TRANSFER: 'Transfer Bank',
  GOFOOD_SETTLEMENT: 'Settlement GoFood',
  GRABFOOD_SETTLEMENT: 'Settlement GrabFood',
  SHOPEEFOOD_SETTLEMENT: 'Settlement ShopeeFood',
};

const OFFLINE_BLOCKED_METHODS = new Set<PaymentMethod>(['QRIS_POS', 'QRIS_TABLE', 'TRANSFER']);

const PRIMARY_METHODS: PaymentMethod[] = ['CASH', 'QRIS_POS', 'CARD', 'TRANSFER'];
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
  return method === 'CARD' || method === 'TRANSFER';
}

function renderMethodIcon(method: PaymentMethod) {
  if (method === 'CASH') return <Money size={18} weight="regular" aria-hidden="true" />;
  if (method === 'QRIS_POS' || method === 'QRIS_TABLE') {
    return <QrCode size={18} weight="regular" aria-hidden="true" />;
  }
  if (method === 'CARD') return <CreditCard size={18} weight="regular" aria-hidden="true" />;
  if (method === 'TRANSFER') return <Bank size={18} weight="regular" aria-hidden="true" />;
  return <DeviceMobile size={18} weight="regular" aria-hidden="true" />;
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
  isOnline,
  submitting = false,
  error = '',
  onClose,
  onConfirm,
}: CheckoutModalProps) {
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>('CASH');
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
    const defaultSettlement = resolveDefaultSettlementMethod(orderType, deliveryChannel);
    const initialMethod: PaymentMethod = defaultSettlement ?? 'CASH';
    setSelectedMethod(initialMethod);
    setCashTenderStr(totalRp > 0 ? String(totalRp) : '0');
    setReferenceNo('');
    setSplitMode(false);
    const half = Math.floor(totalRp / 2);
    setLeg1({
      method: initialMethod,
      amountStr: String(half),
      tenderStr: '',
      referenceNo: '',
    });
    setLeg2({
      method: 'CARD',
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
  const availableMethods = useMemo(() => {
    const methods: PaymentMethod[] = [...PRIMARY_METHODS];
    const defaultSettlement = resolveDefaultSettlementMethod(orderType, deliveryChannel);
    if (orderType === 'DELIVERY' || defaultSettlement) {
      methods.push(...OJOL_SETTLEMENT_METHODS);
    }
    return methods;
  }, [orderType, deliveryChannel]);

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
        error: 'Nominal kedua metode pembayaran harus lebih dari Rp0.',
      };
    }
    if (sum !== totalRp) {
      const diff = totalRp - sum;
      const detail =
        diff > 0
          ? `kurang ${formatRupiah(diff)}`
          : `lebih ${formatRupiah(Math.abs(diff))}`;
      return {
        valid: false,
        sum,
        amount1,
        amount2,
        tender1,
        tender2,
        error: `Total pembayaran terpisah harus sama dengan ${formatRupiah(totalRp)} (${detail}).`,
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
        error: 'Metode QRIS dan Transfer Bank tidak tersedia saat offline.',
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
        error: 'Uang tunai diterima pada metode 1 kurang dari nominal bagiannya.',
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
        error: 'Uang tunai diterima pada metode 2 kurang dari nominal bagiannya.',
      };
    }

    return { valid: true, sum, amount1, amount2, tender1, tender2, error: '' };
  }, [leg1, leg2, totalRp, isOnline]);

  const singleValidationError = useMemo(() => {
    if (totalRp === 0) return '';
    if (!isOnline && OFFLINE_BLOCKED_METHODS.has(selectedMethod)) {
      return 'Metode ini memerlukan koneksi internet.';
    }
    if (selectedMethod === 'CASH' && singleCashTenderRp < totalRp) {
      return `Uang tunai diterima kurang ${formatRupiah(totalRp - singleCashTenderRp)}.`;
    }
    return '';
  }, [totalRp, isOnline, selectedMethod, singleCashTenderRp]);

  const isSingleCashMode = totalRp > 0 && !splitMode && selectedMethod === 'CASH';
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
      title="Pembayaran pesanan"
      onClose={onClose}
      maxWidthClass={isSingleCashMode ? 'max-w-3xl' : 'max-w-xl'}
      footer={
        <>
          <Button variant="secondary" disabled={submitting} onClick={onClose}>
            Batal
          </Button>
          {isSingleCashMode ? null : (
            <Button variant="primary" disabled={!canSubmit} onClick={handleSubmit}>
              {submitting
                ? 'Memproses pembayaran...'
                : totalRp === 0
                  ? 'Selesaikan pesanan Rp0'
                  : 'Selesaikan pembayaran'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-3">
          <div>
            <p className="text-[0.8125rem] font-medium text-[var(--color-text-secondary)]">
              Total tagihan
            </p>
            <p className="text-[1.375rem] font-extrabold leading-tight tabular-nums text-[var(--color-text-primary)]">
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
              className={`pressable inline-flex min-h-[48px] items-center rounded-[var(--radius-md)] border px-4 text-[0.875rem] font-semibold ${
                splitMode
                  ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                  : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
              }`}
            >
              Bayar terpisah
            </button>
          ) : null}
        </div>

        {!isOnline ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
          >
            <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              Mode offline aktif. Hanya Tunai, Kartu/EDC, dan Settlement Ojol yang tersedia.
              Pesanan disimpan ke antrean lokal.
            </span>
          </div>
        ) : null}

        {totalRp === 0 ? (
          <div className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] p-4 text-[0.9375rem] text-[var(--color-text-primary)]">
            <CheckCircle
              size={22}
              weight="fill"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-[var(--color-accent-pay)]"
            />
            <p className="leading-relaxed">
              Total tagihan Rp0 (terpotong penuh oleh kupon atau diskon). Tidak ada pembayaran
              yang perlu diterima.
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
                    <h3 className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
                      Metode {idx}
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setState((prev) => ({
                          ...prev,
                          amountStr: String(Math.max(0, totalRp - otherAmount)),
                        }))
                      }
                      className="pressable inline-flex min-h-[48px] items-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.8125rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                    >
                      Isi sisa
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor={`split-method-${idx}`}
                        className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
                      >
                        Metode pembayaran {idx}
                      </label>
                      <select
                        id={`split-method-${idx}`}
                        aria-label={`Metode pembayaran ${idx}`}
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
                        className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.9375rem] font-semibold text-[var(--color-text-primary)]"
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
                              {disabledOffline ? ' (Perlu koneksi online)' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <LabeledInput
                      id={`split-amount-${idx}`}
                      label={`Nominal metode ${idx} (Rp)`}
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
                        label={`Uang diterima metode ${idx} (Rp)`}
                        type="text"
                        inputMode="numeric"
                        value={state.tenderStr}
                        placeholder={String(legAmount)}
                        hint={
                          legChange >= 0
                            ? `Kembalian: ${formatRupiah(legChange)}`
                            : `Kurang: ${formatRupiah(Math.abs(legChange))}`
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

                  {state.method === 'CARD' || state.method === 'TRANSFER' ? (
                    <LabeledInput
                      id={`split-ref-${idx}`}
                      label={`No. referensi EDC metode ${idx}`}
                      value={state.referenceNo}
                      placeholder="Opsional"
                      onChange={(event) =>
                        setState((prev) => ({ ...prev, referenceNo: event.target.value }))
                      }
                    />
                  ) : null}
                </div>
              );
            })}

            <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-3 text-[0.9375rem]">
              <span className="font-medium text-[var(--color-text-secondary)]">
                Total teralokasi
              </span>
              <span className="font-bold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(splitValidation.sum)} / {formatRupiah(totalRp)}
              </span>
            </div>
          </div>
        ) : (
          <div className={isSingleCashMode ? 'grid grid-cols-1 gap-5 md:grid-cols-2' : 'space-y-4'}>
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
                  Metode pembayaran
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {availableMethods.map((method) => {
                    const isSelected = selectedMethod === method;
                    const disabledOffline =
                      !isOnline && OFFLINE_BLOCKED_METHODS.has(method);
                    return (
                      <button
                        key={method}
                        type="button"
                        disabled={disabledOffline}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setLocalError('');
                          setSelectedMethod(method);
                          if (!methodSupportsReference(method)) {
                            setReferenceNo('');
                          }
                        }}
                        className={`pressable flex min-h-[56px] flex-col items-start justify-center gap-0.5 rounded-[var(--radius-md)] border px-3 py-2 text-left ${
                          disabledOffline
                            ? 'border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)] opacity-70'
                            : isSelected
                              ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                              : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-receipt)]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 text-[0.875rem] font-bold">
                          {renderMethodIcon(method)}
                          <span>{PAYMENT_METHOD_LABELS[method]}</span>
                        </span>
                        {disabledOffline ? (
                          <span className="text-[0.8125rem] font-normal text-[var(--color-warning-text)]">
                            Perlu koneksi online
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedMethod === 'CASH' ? (
                <div className="space-y-2">
                  <p className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
                    Nominal cepat
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCashTenderStr(String(totalRp))}
                      className="pressable min-h-[48px] rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                    >
                      Uang pas ({formatRupiah(totalRp)})
                    </button>
                    {quickCashTenders.map((amount) => (
                      <button
                        key={amount}
                        type="button"
                        onClick={() => setCashTenderStr(String(amount))}
                        className="pressable min-h-[48px] rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        {formatRupiah(amount)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {selectedMethod === 'CARD' || selectedMethod === 'TRANSFER' ? (
                <LabeledInput
                  id="checkout-reference-no"
                  label="Nomor referensi EDC (opsional)"
                  value={referenceNo}
                  placeholder="Contoh: 004281"
                  onChange={(event) => setReferenceNo(event.target.value)}
                />
              ) : null}

              {selectedMethod === 'QRIS_POS' ? (
                <p className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-3 text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
                  Pastikan pelanggan sudah menyelesaikan pemindaian QRIS statis sebelum menekan
                  tombol selesai.
                </p>
              ) : null}

              {OJOL_SETTLEMENT_METHODS.includes(selectedMethod) ? (
                <p className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-3 text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
                  Pembayaran dicatat sebagai piutang settlement platform ojol terkait.
                </p>
              ) : null}
            </div>

            {isSingleCashMode ? (
              <div className="space-y-3">
                <div className="rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[0.875rem] font-medium text-[var(--color-text-secondary)]">
                      Uang diterima
                    </span>
                    <span className="text-[1.125rem] font-bold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(singleCashTenderRp)}
                    </span>
                  </div>
                  <div className="my-2 border-t border-dashed border-[var(--color-border-control)]" />
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
                      {singleCashDiffRp >= 0 ? 'Kembalian' : 'Kurang bayar'}
                    </span>
                    <span
                      className={`text-[1.375rem] font-extrabold tabular-nums ${
                        singleCashDiffRp >= 0
                          ? 'text-[var(--color-accent-pay)]'
                          : 'text-[var(--color-destructive-text)]'
                      }`}
                    >
                      {formatRupiah(Math.abs(singleCashDiffRp))}
                    </span>
                  </div>
                </div>

                <Numpad
                  value={cashTenderStr}
                  onChange={setCashTenderStr}
                  onSubmit={handleSubmit}
                  submitLabel={
                    submitting ? 'Memproses pembayaran...' : 'Selesaikan pembayaran'
                  }
                  disabled={submitting}
                  submitDisabled={!canSubmit}
                  maxLength={9}
                />
              </div>
            ) : null}
          </div>
        )}

        {displayError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
          >
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{displayError}</span>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
