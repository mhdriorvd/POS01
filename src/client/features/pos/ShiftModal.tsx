import { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle,
  Tray,
  Warning,
  WarningCircle,
} from '@phosphor-icons/react';
import type {
  CashMovementDto,
  CashMovementType,
  ShiftDto,
  ShiftSummaryDto,
} from '../../lib/api';
import { formatDateTimeWib, formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { Numpad } from '../../components/ui/Numpad';

type ShiftTab = 'summary' | 'cash' | 'close';

const OPENING_PRESETS = [0, 200000, 300000, 500000] as const;

export interface ShiftModalProps {
  open: boolean;
  isOnline: boolean;
  activeShift: ShiftDto | null;
  shiftSummary: ShiftSummaryDto | null;
  cashMovements: CashMovementDto[];
  cashierName?: string;
  onClose: () => void;
  onOpenShift: (openingCashRp: number) => Promise<void>;
  onRecordCashMovement: (payload: {
    type: CashMovementType;
    amountRp: number;
    note: string;
  }) => Promise<void>;
  onCloseShift: (actualCashRp: number, notes?: string) => Promise<ShiftDto>;
}

function parseNonNegativeInt(raw: string): number | null {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  const parsed = Number.parseInt(digits, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function ShiftModal({
  open,
  isOnline,
  activeShift,
  shiftSummary,
  cashMovements,
  cashierName,
  onClose,
  onOpenShift,
  onRecordCashMovement,
  onCloseShift,
}: ShiftModalProps) {
  const [tab, setTab] = useState<ShiftTab>('summary');
  const [openingCashStr, setOpeningCashStr] = useState('0');
  const [movementType, setMovementType] = useState<CashMovementType>('CASH_IN');
  const [movementAmountStr, setMovementAmountStr] = useState('');
  const [movementNote, setMovementNote] = useState('');
  const [actualCashStr, setActualCashStr] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successNotice, setSuccessNotice] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab('summary');
    setOpeningCashStr('300000');
    setMovementType('CASH_IN');
    setMovementAmountStr('');
    setMovementNote('');
    setActualCashStr('');
    setCloseNotes('');
    setError('');
    setSuccessNotice('');
  }, [open, activeShift?.id]);

  const expectedCashRp = shiftSummary?.expectedCashRp ?? activeShift?.openingCashRp ?? 0;
  const actualCashRp = parseNonNegativeInt(actualCashStr);
  const varianceRp = actualCashRp !== null ? actualCashRp - expectedCashRp : null;

  const handleOpenShift = async () => {
    if (!isOnline || submitting) return;
    const parsed = parseNonNegativeInt(openingCashStr);
    if (parsed === null) {
      setError('Enter a valid opening cash amount.');
      return;
    }
    setSubmitting(true);
    setError('');
    setSuccessNotice('');
    try {
      await onOpenShift(parsed);
      setSuccessNotice('Cashier shift opened.');
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open the cashier shift.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordMovement = async () => {
    if (!isOnline || submitting) return;
    const amountRp = parseNonNegativeInt(movementAmountStr);
    if (amountRp === null || amountRp <= 0) {
      setError('The cash amount must be more than Rp0.');
      return;
    }
    const cleanNote = movementNote.trim();
    if (!cleanNote) {
      setError('Enter a note for the cash in or out.');
      return;
    }
    setSubmitting(true);
    setError('');
    setSuccessNotice('');
    try {
      await onRecordCashMovement({
        type: movementType,
        amountRp,
        note: cleanNote,
      });
      setMovementAmountStr('');
      setMovementNote('');
      setSuccessNotice(
        movementType === 'CASH_IN'
          ? 'Cash in recorded.'
          : 'Cash out recorded.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't record the cash movement.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseShift = async () => {
    if (!isOnline || submitting) return;
    if (actualCashRp === null) {
      setError('Enter the counted cash in the drawer.');
      return;
    }
    setSubmitting(true);
    setError('');
    setSuccessNotice('');
    try {
      await onCloseShift(actualCashRp, closeNotes.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't close the cashier shift.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title={activeShift ? 'Cashier shift open' : 'Open cashier shift'}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <Button variant="secondary" disabled={submitting} onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4">
        {!isOnline ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
          >
            <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              Opening or closing a shift and cash in/out need an internet connection.
            </span>
          </div>
        ) : null}

        {!activeShift ? (
          <div className="space-y-4">
            <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
              Enter the opening cash in the drawer
              {cashierName ? ` (${cashierName})` : ''} before you start taking payments.
            </p>

            <div className="rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] px-4 py-3 text-center">
              <p className="text-[0.8125rem] font-medium text-[var(--color-text-secondary)]">
                Opening drawer cash
              </p>
              <p className="text-[1.375rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(parseNonNegativeInt(openingCashStr) ?? 0)}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {OPENING_PRESETS.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  disabled={!isOnline || submitting}
                  onClick={() => setOpeningCashStr(String(amount))}
                  className="pressable min-h-[48px] rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-60"
                >
                  {formatRupiah(amount)}
                </button>
              ))}
            </div>

            <Numpad
              value={openingCashStr}
              onChange={setOpeningCashStr}
              onSubmit={() => void handleOpenShift()}
              submitLabel={submitting ? 'Opening shift...' : 'Open shift'}
              disabled={!isOnline || submitting}
              maxLength={9}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <div
              role="tablist"
              aria-label="Cashier shift menu"
              className="grid grid-cols-3 gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1"
            >
              {[
                { key: 'summary' as const, label: 'Summary' },
                { key: 'cash' as const, label: 'Cash in / out' },
                { key: 'close' as const, label: 'Close shift' },
              ].map((item) => {
                const isActive = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setError('');
                      setSuccessNotice('');
                      setTab(item.key);
                    }}
                    className={`pressable min-h-[48px] rounded-[var(--radius-sm)] px-2 text-[0.875rem] leading-tight ${
                      isActive
                        ? 'border border-[var(--color-border-control)] bg-[var(--color-surface)] font-bold text-[var(--color-text-primary)]'
                        : 'border border-transparent bg-transparent font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {tab === 'summary' ? (
              <div className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem] text-[var(--color-text-secondary)]">
                  {activeShift.openedAt ? (
                    <span>Opened: {formatDateTimeWib(activeShift.openedAt)}</span>
                  ) : null}
                  {shiftSummary?.openedByName ? (
                    <span>By: {shiftSummary.openedByName}</span>
                  ) : null}
                </div>

                <dl className="space-y-2 text-[0.9375rem]">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--color-text-secondary)]">Opening cash</dt>
                    <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(shiftSummary?.openingCashRp ?? activeShift.openingCashRp ?? 0)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--color-text-secondary)]">Cash sales</dt>
                    <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(shiftSummary?.cashSalesRp ?? 0)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--color-text-secondary)]">Cash in</dt>
                    <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(shiftSummary?.cashInRp ?? 0)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--color-text-secondary)]">Cash out</dt>
                    <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                      -{formatRupiah(shiftSummary?.cashOutRp ?? 0)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--color-text-secondary)]">Cash refunds</dt>
                    <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                      -{formatRupiah(shiftSummary?.cashRefundsRp ?? 0)}
                    </dd>
                  </div>

                  <div
                    aria-hidden="true"
                    className="my-2 border-t border-dashed border-[var(--color-border-control)]"
                  />

                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-[1rem] font-bold text-[var(--color-text-primary)]">
                      Expected cash in drawer
                    </dt>
                    <dd className="text-[1.375rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(expectedCashRp)}
                    </dd>
                  </div>
                </dl>
              </div>
            ) : null}

            {tab === 'cash' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!isOnline || submitting}
                    aria-pressed={movementType === 'CASH_IN'}
                    onClick={() => setMovementType('CASH_IN')}
                    className={`pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] border px-3 text-[0.875rem] font-semibold disabled:opacity-60 ${
                      movementType === 'CASH_IN'
                        ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                        : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)]'
                    }`}
                  >
                    <ArrowDownLeft size={18} weight="bold" aria-hidden="true" />
                    <span>Cash in</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isOnline || submitting}
                    aria-pressed={movementType === 'CASH_OUT'}
                    onClick={() => setMovementType('CASH_OUT')}
                    className={`pressable inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-md)] border px-3 text-[0.875rem] font-semibold disabled:opacity-60 ${
                      movementType === 'CASH_OUT'
                        ? 'border-2 border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
                        : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)]'
                    }`}
                  >
                    <ArrowUpRight size={18} weight="bold" aria-hidden="true" />
                    <span>Cash out</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <LabeledInput
                    id="shift-movement-amount"
                    label="Amount (Rp)"
                    type="text"
                    inputMode="numeric"
                    disabled={!isOnline || submitting}
                    value={movementAmountStr}
                    onChange={(event) =>
                      setMovementAmountStr(event.target.value.replace(/[^\d]/g, ''))
                    }
                    placeholder="e.g. 50000"
                    className="tabular-nums"
                  />
                  <LabeledInput
                    id="shift-movement-note"
                    label="Note"
                    disabled={!isOnline || submitting}
                    value={movementNote}
                    onChange={(event) => setMovementNote(event.target.value)}
                    placeholder="e.g. Change for small bills"
                  />
                </div>

                <Button
                  variant="primary"
                  fullWidth
                  disabled={!isOnline || submitting}
                  onClick={() => void handleRecordMovement()}
                >
                  {submitting
                    ? 'Saving...'
                    : movementType === 'CASH_IN'
                      ? 'Record cash in'
                      : 'Record cash out'}
                </Button>

                <div className="space-y-2">
                  <h3 className="text-[0.875rem] font-bold text-[var(--color-text-primary)]">
                    This shift's cash movements
                  </h3>
                  {cashMovements.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-6 text-center">
                      <Tray
                        size={28}
                        weight="regular"
                        aria-hidden="true"
                        className="text-[var(--color-text-secondary)]"
                      />
                      <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                        No cash in or out recorded this shift yet.
                      </p>
                    </div>
                  ) : (
                    <ul className="divide-y divide-[var(--color-border-divider)] rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)]">
                      {cashMovements.map((mov) => {
                        const isIn = mov.type === 'CASH_IN';
                        return (
                          <li
                            key={mov.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[0.875rem]"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-[var(--color-text-primary)]">
                                {isIn ? 'Cash in' : 'Cash out'}: {mov.note}
                              </p>
                              <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                                {formatDateTimeWib(mov.createdAt)}
                                {mov.userName ? ` | ${mov.userName}` : ''}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 font-bold tabular-nums ${
                                isIn
                                  ? 'text-[var(--color-status-online-text)]'
                                  : 'text-[var(--color-destructive-text)]'
                              }`}
                            >
                              {isIn ? '+' : '-'}
                              {formatRupiah(mov.amountRp)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}

            {tab === 'close' ? (
              <div className="space-y-4">
                <div className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-3">
                  <p className="text-[0.8125rem] font-medium text-[var(--color-text-secondary)]">
                    Expected cash in drawer
                  </p>
                  <p className="text-[1.25rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
                    {formatRupiah(expectedCashRp)}
                  </p>
                </div>

                <LabeledInput
                  id="shift-actual-cash"
                  label="Counted cash in drawer (Rp)"
                  type="text"
                  inputMode="numeric"
                  disabled={!isOnline || submitting}
                  value={actualCashStr}
                  onChange={(event) =>
                    setActualCashStr(event.target.value.replace(/[^\d]/g, ''))
                  }
                  placeholder="Count all the cash in the drawer"
                  className="tabular-nums"
                />

                {varianceRp !== null ? (
                  <div
                    role="status"
                    className={`flex items-center gap-2 rounded-[var(--radius-md)] border px-4 py-3 text-[0.9375rem] font-bold tabular-nums ${
                      varianceRp === 0
                        ? 'border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-status-online-text)]'
                        : varianceRp > 0
                          ? 'border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                          : 'border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
                    }`}
                  >
                    {varianceRp === 0 ? (
                      <>
                        <CheckCircle size={20} weight="fill" aria-hidden="true" />
                        <span>Difference Rp0 (exact)</span>
                      </>
                    ) : varianceRp > 0 ? (
                      <>
                        <Warning size={20} weight="fill" aria-hidden="true" />
                        <span>Over {formatRupiah(varianceRp)}</span>
                      </>
                    ) : (
                      <>
                        <WarningCircle size={20} weight="fill" aria-hidden="true" />
                        <span>Short {formatRupiah(Math.abs(varianceRp))}</span>
                      </>
                    )}
                  </div>
                ) : null}

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="shift-close-notes"
                    className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
                  >
                    Shift closing note (optional)
                  </label>
                  <textarea
                    id="shift-close-notes"
                    rows={2}
                    disabled={!isOnline || submitting}
                    value={closeNotes}
                    onChange={(event) => setCloseNotes(event.target.value)}
                    placeholder="e.g. Difference from rounding small change"
                    className="w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] p-3 text-[0.9375rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] disabled:opacity-60"
                  />
                </div>

                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  disabled={!isOnline || submitting || actualCashRp === null}
                  onClick={() => void handleCloseShift()}
                >
                  {submitting ? 'Closing shift...' : 'Close shift and print'}
                </Button>
              </div>
            ) : null}
          </div>
        )}

        {successNotice ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] p-3 text-[0.875rem] font-semibold text-[var(--color-status-online-text)]"
          >
            <CheckCircle size={18} weight="fill" aria-hidden="true" className="shrink-0" />
            <span>{successNotice}</span>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
          >
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
