import { useEffect, useState } from 'react';
import { Warning, WarningCircle } from '@phosphor-icons/react';
import type { PaymentMethod, RestockDecision } from '../../../shared/types';
import { formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { PAYMENT_METHOD_LABELS } from './CheckoutModal';

export interface VoidRefundSubmission {
  ownerPin: string;
  reason: string;
  restockDecision: RestockDecision;
  refundMethod: PaymentMethod;
}

export interface VoidRefundModalProps {
  open: boolean;
  orderNumber: string;
  totalRp: number;
  defaultRefundMethod?: PaymentMethod;
  isOnline?: boolean;
  hasActiveShift?: boolean;
  submitting?: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (input: VoidRefundSubmission) => void | Promise<void>;
}

const REFUND_METHODS: PaymentMethod[] = [
  'CASH',
  'QRIS_POS',
  'QRIS_TABLE',
  'CARD',
  'TRANSFER',
  'GOFOOD_SETTLEMENT',
  'GRABFOOD_SETTLEMENT',
  'SHOPEEFOOD_SETTLEMENT',
];

function resolveSafeRefundMethod(method: PaymentMethod): PaymentMethod {
  return REFUND_METHODS.includes(method) ? method : 'CASH';
}

export function VoidRefundModal({
  open,
  orderNumber,
  totalRp,
  defaultRefundMethod = 'CASH',
  isOnline = true,
  hasActiveShift = true,
  submitting = false,
  error = '',
  onClose,
  onSubmit,
}: VoidRefundModalProps) {
  const [ownerPin, setOwnerPin] = useState('');
  const [reason, setReason] = useState('');
  const [restockDecision, setRestockDecision] = useState<RestockDecision | null>(null);
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>(() =>
    resolveSafeRefundMethod(defaultRefundMethod),
  );
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (!open) return;
    setOwnerPin('');
    setReason('');
    setRestockDecision(null);
    setRefundMethod(resolveSafeRefundMethod(defaultRefundMethod));
    setLocalError('');
  }, [open, orderNumber, defaultRefundMethod]);

  const isZeroAmount = totalRp === 0;
  const cashBlockedNoShift = !isZeroAmount && refundMethod === 'CASH' && !hasActiveShift;
  const submitDisabled = !isOnline || submitting || cashBlockedNoShift;

  const handleSubmit = () => {
    if (submitDisabled) return;
    setLocalError('');

    if (!/^\d{4,8}$/.test(ownerPin.trim())) {
      setLocalError('PIN Owner / Supervisor harus 4 sampai 8 digit angka.');
      return;
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      setLocalError('Alasan pembatalan wajib diisi.');
      return;
    }
    if (!restockDecision) {
      setLocalError('Pilih apakah pesanan belum dibuat atau sudah dibuat.');
      return;
    }

    void onSubmit({
      ownerPin: ownerPin.trim(),
      reason: cleanReason,
      restockDecision,
      refundMethod,
    });
  };

  const displayError = error || localError;

  return (
    <Modal
      open={open}
      title={`Batal & Refund ${orderNumber}`}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      footer={
        <>
          <Button variant="secondary" disabled={submitting} onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="danger"
            disabled={submitDisabled}
            onClick={handleSubmit}
          >
            {submitting ? 'Memproses...' : 'Konfirmasi batal & refund'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-3">
          <div>
            <p className="text-[0.8125rem] font-medium text-[var(--color-text-secondary)]">
              Nomor pesanan
            </p>
            <p className="font-mono-code text-[1rem] font-bold text-[var(--color-text-primary)]">
              {orderNumber}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[0.8125rem] font-medium text-[var(--color-text-secondary)]">
              Nominal refund
            </p>
            <p className="text-[1.125rem] font-extrabold tabular-nums text-[var(--color-destructive-text)]">
              {formatRupiah(totalRp)}
            </p>
          </div>
        </div>

        {!isOnline ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
          >
            <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>Pembatalan dan refund memerlukan koneksi internet.</span>
          </div>
        ) : null}

        <LabeledInput
          id="void-owner-pin"
          label="PIN Owner / Supervisor"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={8}
          disabled={!isOnline || submitting}
          value={ownerPin}
          onChange={(event) => setOwnerPin(event.target.value.replace(/[^\d]/g, ''))}
          placeholder="4 sampai 8 digit angka"
        />

        <LabeledInput
          id="void-reason"
          label="Alasan pembatalan"
          disabled={!isOnline || submitting}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Contoh: Salah input menu"
          maxLength={500}
        />

        <fieldset className="space-y-2" disabled={!isOnline || submitting}>
          <legend className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
            Keputusan stok bahan
          </legend>

          <label
            className={`flex min-h-[56px] items-start gap-3 rounded-[var(--radius-md)] border p-3 ${
              restockDecision === 'RESTOCK'
                ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)]'
                : 'border-[var(--color-border-control)] bg-[var(--color-surface)]'
            }`}
          >
            <input
              type="radio"
              name="void-restock-decision"
              value="RESTOCK"
              checked={restockDecision === 'RESTOCK'}
              onChange={() => setRestockDecision('RESTOCK')}
              className="mt-1 h-5 w-5 accent-[var(--color-accent-pay)]"
            />
            <span className="flex flex-col">
              <span className="text-[0.9375rem] font-semibold text-[var(--color-text-primary)]">
                Belum dibuat (kembalikan stok)
              </span>
              <span className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                Stok bahan baku dan sub-resep dikembalikan otomatis ke inventory.
              </span>
            </span>
          </label>

          <label
            className={`flex min-h-[56px] items-start gap-3 rounded-[var(--radius-md)] border p-3 ${
              restockDecision === 'WASTE'
                ? 'border-2 border-[var(--color-destructive)] bg-[var(--color-destructive-bg)]'
                : 'border-[var(--color-border-control)] bg-[var(--color-surface)]'
            }`}
          >
            <input
              type="radio"
              name="void-restock-decision"
              value="WASTE"
              checked={restockDecision === 'WASTE'}
              onChange={() => setRestockDecision('WASTE')}
              className="mt-1 h-5 w-5 accent-[var(--color-destructive)]"
            />
            <span className="flex flex-col">
              <span className="text-[0.9375rem] font-semibold text-[var(--color-text-primary)]">
                Sudah dibuat (catat sebagai Waste)
              </span>
              <span className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                Bahan yang terpakai tidak dikembalikan dan dicatat sebagai kerugian Waste.
              </span>
            </span>
          </label>
        </fieldset>

        {isZeroAmount ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] p-3 text-[0.875rem] font-medium text-[var(--color-text-secondary)]"
          >
            <span>
              Pesanan bernilai Rp0 (kupon 100%). Tidak ada pengembalian dana tunai atau
              non-tunai dan tidak memerlukan shift kasir aktif.
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="void-refund-method"
              className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
            >
              Metode pengembalian dana
            </label>
            <select
              id="void-refund-method"
              disabled={!isOnline || submitting}
              value={refundMethod}
              onChange={(event) => setRefundMethod(event.target.value as PaymentMethod)}
              className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.9375rem] font-semibold text-[var(--color-text-primary)] disabled:opacity-60"
            >
              {REFUND_METHODS.map((method) => (
                <option key={method} value={method}>
                  {PAYMENT_METHOD_LABELS[method]}
                </option>
              ))}
            </select>
          </div>
        )}

        {cashBlockedNoShift ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
          >
            <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              Shift kasir belum dibuka. Buka shift terlebih dahulu untuk refund tunai atau
              pilih metode non-tunai.
            </span>
          </div>
        ) : null}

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
