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
      setLocalError('The owner / supervisor PIN must be 4 to 8 digits.');
      return;
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      setLocalError('Enter a reason for the void.');
      return;
    }
    if (!restockDecision) {
      setLocalError('Choose whether the order was already made or not.');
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
      title={`Void & refund ${orderNumber}`}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      footer={
        <>
          <Button variant="secondary" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={submitDisabled}
            onClick={handleSubmit}
          >
            <Warning size={18} weight="fill" aria-hidden="true" />
            <span>{submitting ? 'Processing...' : 'Confirm void & refund'}</span>
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-3">
          <div>
            <p className="text-[0.8125rem] font-medium text-[var(--color-text-secondary)]">
              Order number
            </p>
            <p className="font-mono-code text-[1rem] font-bold text-[var(--color-text-primary)]">
              {orderNumber}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[0.8125rem] font-medium text-[var(--color-text-secondary)]">
              Refund amount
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
            <span>Voids and refunds need an internet connection.</span>
          </div>
        ) : null}

        <LabeledInput
          id="void-owner-pin"
          label="Owner / supervisor PIN"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={8}
          disabled={!isOnline || submitting}
          value={ownerPin}
          onChange={(event) => setOwnerPin(event.target.value.replace(/[^\d]/g, ''))}
          placeholder="4 to 8 digits"
        />

        <LabeledInput
          id="void-reason"
          label="Void reason"
          disabled={!isOnline || submitting}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="e.g. Wrong menu entered"
          maxLength={500}
        />

        <fieldset className="space-y-2" disabled={!isOnline || submitting}>
          <legend className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
            Ingredient stock decision
          </legend>

          <label
            className={`flex min-h-[56px] items-start gap-3 rounded-[var(--radius-md)] border-2 p-3 ${
              restockDecision === 'RESTOCK'
                ? 'border-[var(--color-ink)] bg-[var(--color-surface-active)]'
                : 'border-transparent bg-[var(--color-surface-subtle)]'
            }`}
          >
            <input
              type="radio"
              name="void-restock-decision"
              value="RESTOCK"
              checked={restockDecision === 'RESTOCK'}
              onChange={() => setRestockDecision('RESTOCK')}
              className="mt-1 h-5 w-5 accent-[var(--color-ink)]"
            />
            <span className="flex flex-col">
              <span className="text-[0.9375rem] font-semibold text-[var(--color-text-primary)]">
                Not made yet (return to stock)
              </span>
              <span className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                Ingredient and sub-recipe stock goes back to inventory automatically.
              </span>
            </span>
          </label>

          <label
            className={`flex min-h-[56px] items-start gap-3 rounded-[var(--radius-md)] border-2 p-3 ${
              restockDecision === 'WASTE'
                ? 'border-[var(--color-ink)] bg-[var(--color-surface-active)]'
                : 'border-transparent bg-[var(--color-surface-subtle)]'
            }`}
          >
            <input
              type="radio"
              name="void-restock-decision"
              value="WASTE"
              checked={restockDecision === 'WASTE'}
              onChange={() => setRestockDecision('WASTE')}
              className="mt-1 h-5 w-5 accent-[var(--color-ink)]"
            />
            <span className="flex flex-col">
              <span className="text-[0.9375rem] font-semibold text-[var(--color-text-primary)]">
                Already made (record as waste)
              </span>
              <span className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                Used ingredients don't go back to stock and are recorded as waste.
              </span>
            </span>
          </label>
        </fieldset>

        {isZeroAmount ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-3 text-[0.875rem] font-medium text-[var(--color-text-secondary)]"
          >
            <span>
              This order is Rp0 (100% coupon). There is no cash or non-cash refund, and no open cashier shift is needed.
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="void-refund-method"
              className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
            >
              Refund method
            </label>
            <select
              id="void-refund-method"
              disabled={!isOnline || submitting}
              value={refundMethod}
              onChange={(event) => setRefundMethod(event.target.value as PaymentMethod)}
              className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3 text-[0.9375rem] font-semibold text-[var(--color-text-primary)] disabled:opacity-60"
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
              The cashier shift isn't open. Open a shift first for a cash refund, or choose a non-cash method.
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
