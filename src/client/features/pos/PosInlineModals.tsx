import { useEffect, useState } from 'react';
import {
  CheckCircle,
  ClockCounterClockwise,
  Printer,
  Trash,
  Warning,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import type { ReceiptPrintData } from '../../../shared/escpos';
import type { OrderStatus, OrderType, PaymentMethod } from '../../../shared/types';
import {
  ApiError,
  catalogApi,
  ordersApi,
  type CouponDto,
  type NegativeStockIngredientDto,
  type OrderRecordDto,
  type TableDto,
} from '../../lib/api';
import { formatDateTimeWib, formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { Numpad } from '../../components/ui/Numpad';
import { StateView } from '../../components/ui/StateView';
import type { PosCartItem } from './CartPanel';
import { PAYMENT_METHOD_LABELS } from './CheckoutModal';
import type { AppliedPosCoupon } from './posCatalog';

export interface ReceiptModalState {
  mode: 'online' | 'offline';
  orderNumber: string;
  totalRp: number;
  changeRp: number;
  paymentSummary: string;
  hasStockAnomaly?: boolean;
  negativeStockIngredients?: NegativeStockIngredientDto[];
  printData?: ReceiptPrintData;
}

const REFUNDABLE_STATUSES = new Set<OrderStatus>([
  'PAID',
  'IN_PROGRESS',
  'READY',
  'COMPLETED',
]);

const ORDER_STATUS_META: Record<
  OrderStatus,
  { label: string; className: string; kind: 'ok' | 'warn' | 'bad' | 'neutral' }
> = {
  DRAFT: {
    label: 'Draft',
    className: 'bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]',
    kind: 'neutral',
  },
  AWAITING_PAYMENT: {
    label: 'Awaiting payment',
    className: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
    kind: 'warn',
  },
  AWAITING_VERIFICATION: {
    label: 'Needs verification',
    className: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
    kind: 'warn',
  },
  PAID: {
    label: 'Paid',
    className: 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
    kind: 'ok',
  },
  IN_PROGRESS: {
    label: 'In progress',
    className: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
    kind: 'warn',
  },
  READY: {
    label: 'Ready',
    className: 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
    kind: 'ok',
  },
  COMPLETED: {
    label: 'Completed',
    className: 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
    kind: 'ok',
  },
  CANCELLED: {
    label: 'Cancelled',
    className: 'bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]',
    kind: 'bad',
  },
  VOIDED: {
    label: 'Voided',
    className: 'bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]',
    kind: 'bad',
  },
  REFUNDED: {
    label: 'Refunded',
    className: 'bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]',
    kind: 'bad',
  },
};

const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  DINE_IN: 'Dine in',
  TAKEAWAY: 'Takeaway',
  DELIVERY: 'Delivery',
};

function StatusBadge({ status }: { status: OrderStatus }) {
  const meta = ORDER_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.8125rem] font-semibold ${meta.className}`}
    >
      {meta.kind === 'ok' ? (
        <CheckCircle size={14} weight="fill" aria-hidden="true" />
      ) : meta.kind === 'warn' ? (
        <Warning size={14} weight="fill" aria-hidden="true" />
      ) : meta.kind === 'bad' ? (
        <XCircle size={14} weight="fill" aria-hidden="true" />
      ) : (
        <ClockCounterClockwise size={14} weight="regular" aria-hidden="true" />
      )}
      <span>{meta.label}</span>
    </span>
  );
}

export interface PosInlineModalsProps {
  orderType: OrderType;
  isOnline: boolean;
  qtyEditItem: PosCartItem | null;
  qtyInputValue: string;
  onQtyInputChange: (value: string) => void;
  onQtySubmit: () => void;
  onCloseQtyModal: () => void;
  customerModalOpen: boolean;
  customerDraft: string;
  onCustomerDraftChange: (value: string) => void;
  onSaveCustomer: () => void;
  onCloseCustomerModal: () => void;
  orderNotesModalOpen: boolean;
  orderNotesDraft: string;
  onOrderNotesDraftChange: (value: string) => void;
  onSaveOrderNotes: () => void;
  onCloseOrderNotesModal: () => void;
  editItemTarget: PosCartItem | null;
  editItemNoteDraft: string;
  onEditItemNoteDraftChange: (value: string) => void;
  onSaveItemNote: () => void;
  onCloseEditItemModal: () => void;
  clearConfirmOpen: boolean;
  onConfirmClearCart: () => void;
  onCloseClearConfirm: () => void;
  couponModalOpen: boolean;
  coupons: CouponDto[];
  appliedCoupon: AppliedPosCoupon | null;
  couponCodeDraft: string;
  couponError: string;
  onCouponCodeDraftChange: (value: string) => void;
  onApplyCoupon: (rawCode: string) => void;
  onRemoveCoupon: () => void;
  onCloseCouponModal: () => void;
  qrTableModalOpen: boolean;
  tables: TableDto[];
  selectedTable: TableDto | null;
  onCloseQrTableModal: () => void;
  historyModalOpen: boolean;
  historyRefreshToken: number;
  onCloseHistoryModal: () => void;
  onRequestVoidRefund: (order: OrderRecordDto) => void;
  receiptModal: ReceiptModalState | null;
  onCloseReceiptModal: () => void;
  onReprintReceipt: (receipt: ReceiptModalState) => void;
}

export function PosInlineModals({
  orderType,
  isOnline,
  qtyEditItem,
  qtyInputValue,
  onQtyInputChange,
  onQtySubmit,
  onCloseQtyModal,
  customerModalOpen,
  customerDraft,
  onCustomerDraftChange,
  onSaveCustomer,
  onCloseCustomerModal,
  orderNotesModalOpen,
  orderNotesDraft,
  onOrderNotesDraftChange,
  onSaveOrderNotes,
  onCloseOrderNotesModal,
  editItemTarget,
  editItemNoteDraft,
  onEditItemNoteDraftChange,
  onSaveItemNote,
  onCloseEditItemModal,
  clearConfirmOpen,
  onConfirmClearCart,
  onCloseClearConfirm,
  couponModalOpen,
  coupons,
  appliedCoupon,
  couponCodeDraft,
  couponError,
  onCouponCodeDraftChange,
  onApplyCoupon,
  onRemoveCoupon,
  onCloseCouponModal,
  qrTableModalOpen,
  tables,
  selectedTable,
  onCloseQrTableModal,
  historyModalOpen,
  historyRefreshToken,
  onCloseHistoryModal,
  onRequestVoidRefund,
  receiptModal,
  onCloseReceiptModal,
  onReprintReceipt,
}: PosInlineModalsProps) {
  const posCoupons = coupons.filter((c) => c.isActive && c.channelScope !== 'QR');
  const activeTables = tables.filter((t) => t.isActive);

  // QR Meja quick modal state
  const [qrTableId, setQrTableId] = useState<string>('');
  const [qrSvgText, setQrSvgText] = useState('');
  const [qrBlobUrl, setQrBlobUrl] = useState('');
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState('');

  useEffect(() => {
    if (!qrTableModalOpen) {
      setQrTableId('');
      setQrSvgText('');
      setQrError('');
      return;
    }
    const firstActiveId = tables.find((t) => t.isActive)?.id ?? '';
    setQrTableId((prev) => {
      if (prev && tables.some((t) => t.isActive && t.id === prev)) {
        return prev;
      }
      return selectedTable?.id ?? firstActiveId;
    });
  }, [qrTableModalOpen, selectedTable?.id, tables]);

  useEffect(() => {
    if (!qrTableModalOpen || !qrTableId || !isOnline) {
      setQrSvgText('');
      setQrLoading(false);
      return;
    }
    let cancelled = false;
    setQrLoading(true);
    setQrError('');
    catalogApi
      .fetchTableQrSvg(qrTableId)
      .then((svg) => {
        if (!cancelled) {
          setQrSvgText(svg);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setQrSvgText('');
          setQrError(
            err instanceof ApiError
              ? err.message
              : "Couldn't load the table QR code from the server.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setQrLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [qrTableModalOpen, qrTableId, isOnline]);

  useEffect(() => {
    if (!qrSvgText) {
      setQrBlobUrl('');
      return;
    }
    const blob = new Blob([qrSvgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    setQrBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [qrSvgText]);

  const activeQrTable = activeTables.find((t) => t.id === qrTableId) ?? null;

  // Order history modal state
  const [historyOrders, setHistoryOrders] = useState<OrderRecordDto[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  useEffect(() => {
    if (!historyModalOpen || !isOnline) {
      if (!isOnline) {
        setHistoryLoading(false);
        setHistoryError('');
      }
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError('');
    ordersApi
      .listOrders({ limit: 30 })
      .then((res) => {
        if (!cancelled) {
          setHistoryOrders(res.orders);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setHistoryError(
            err instanceof ApiError
              ? err.message
              : "Couldn't load transaction history from the server.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setHistoryLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [historyModalOpen, isOnline, historyRefreshToken]);

  return (
    <>
      <Modal
        open={qtyEditItem !== null}
        title={qtyEditItem ? `Change quantity: ${qtyEditItem.name}` : 'Change quantity'}
        onClose={onCloseQtyModal}
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <div className="rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface-receipt)] px-4 py-3 text-center text-[1.375rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
            {qtyInputValue || '0'}
          </div>
          <Numpad
            value={qtyInputValue}
            onChange={onQtyInputChange}
            onSubmit={onQtySubmit}
            submitLabel="Save quantity"
            maxLength={3}
          />
        </div>
      </Modal>

      <Modal
        open={customerModalOpen}
        title={orderType === 'TAKEAWAY' ? 'Name or queue no.' : 'Customer name'}
        onClose={onCloseCustomerModal}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseCustomerModal}>
              Cancel
            </Button>
            <Button variant="primary" onClick={onSaveCustomer}>
              Save name
            </Button>
          </>
        }
      >
        <LabeledInput
          id="pos-customer-name-input"
          label="Customer name (optional)"
          value={customerDraft}
          onChange={(event) => onCustomerDraftChange(event.target.value)}
          placeholder="e.g. Budi"
        />
      </Modal>

      <Modal
        open={orderNotesModalOpen}
        title="Order note"
        onClose={onCloseOrderNotesModal}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseOrderNotesModal}>
              Cancel
            </Button>
            <Button variant="primary" onClick={onSaveOrderNotes}>
              Save note
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="pos-order-notes-input"
            className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
          >
            Note for the whole order
          </label>
          <textarea
            id="pos-order-notes-input"
            rows={3}
            value={orderNotesDraft}
            onChange={(event) => onOrderNotesDraftChange(event.target.value)}
            placeholder="e.g. Serve together, sauce on the side"
            className="w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] p-3 text-[0.9375rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]"
          />
        </div>
      </Modal>

      <Modal
        open={editItemTarget !== null}
        title={editItemTarget ? `Note: ${editItemTarget.name}` : 'Edit item'}
        onClose={onCloseEditItemModal}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseEditItemModal}>
              Cancel
            </Button>
            <Button variant="primary" onClick={onSaveItemNote}>
              Save changes
            </Button>
          </>
        }
      >
        <LabeledInput
          id="pos-item-note-input"
          label="Item note"
          value={editItemNoteDraft}
          onChange={(event) => onEditItemNoteDraftChange(event.target.value)}
          placeholder="e.g. Less sugar, ice on the side"
        />
      </Modal>

      <Modal
        open={clearConfirmOpen}
        title="Clear the cart?"
        onClose={onCloseClearConfirm}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseClearConfirm}>
              Cancel
            </Button>
            <Button variant="danger" onClick={onConfirmClearCart}>
              <Trash size={18} weight="regular" aria-hidden="true" />
              <span>Clear now</span>
            </Button>
          </>
        }
      >
        <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
          Every item in the cart will be removed and the applied coupon released.
        </p>
      </Modal>

      <Modal
        open={couponModalOpen}
        title="Apply coupon"
        onClose={onCloseCouponModal}
        maxWidthClass="max-w-md"
        footer={
          <>
            {appliedCoupon ? (
              <Button variant="danger" onClick={onRemoveCoupon}>
                <Trash size={18} weight="regular" aria-hidden="true" />
                <span>Remove coupon</span>
              </Button>
            ) : null}
            <Button variant="secondary" onClick={onCloseCouponModal}>
              Close
            </Button>
            <Button variant="primary" onClick={() => onApplyCoupon(couponCodeDraft)}>
              Use coupon
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <LabeledInput
            id="pos-coupon-code"
            label="Coupon code"
            value={couponCodeDraft}
            error={couponError}
            onChange={(event) => onCouponCodeDraftChange(event.target.value.toUpperCase())}
            placeholder="e.g. NGOPI10"
          />
          {posCoupons.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                Active coupon
              </p>
              <div className="flex flex-wrap gap-2">
                {posCoupons.map((coupon) => (
                  <button
                    key={coupon.id}
                    type="button"
                    onClick={() => onApplyCoupon(coupon.code)}
                    className="pressable inline-flex min-h-[48px] items-center rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
                  >
                    {coupon.code}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </Modal>

      {/* QR Meja Quick Modal */}
      <Modal
        open={qrTableModalOpen}
        title="Table QR"
        onClose={onCloseQrTableModal}
        maxWidthClass="max-w-md"
        footer={
          <Button variant="secondary" onClick={onCloseQrTableModal}>
            Close
          </Button>
        }
      >
        {activeTables.length === 0 ? (
          <StateView
            status="empty"
            title="No active tables yet."
            description="Add tables under Tables & QR in Admin to show QR codes."
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="pos-qr-table-select"
                className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
              >
                Choose table
              </label>
              <select
                id="pos-qr-table-select"
                value={qrTableId}
                onChange={(event) => setQrTableId(event.target.value)}
                className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3 text-[0.9375rem] font-semibold text-[var(--color-text-primary)]"
              >
                {activeTables.map((table) => (
                  <option key={table.id} value={table.id}>
                    {table.label} ({table.area || 'Main'})
                  </option>
                ))}
              </select>
            </div>

            {!isOnline ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
              >
                <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>
                  Loading table QR codes needs an internet connection.
                </span>
              </div>
            ) : qrLoading ? (
              <StateView status="loading" title="Loading table QR code..." />
            ) : qrError ? (
              <StateView
                status="error"
                title="Couldn't load the QR code."
                description={qrError}
              />
            ) : activeQrTable && qrBlobUrl ? (
              <div className="flex flex-col items-center gap-3 text-center">
                <div className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4">
                  <img
                    src={qrBlobUrl}
                    alt={`QR code for ${activeQrTable.label}`}
                    width={240}
                    height={240}
                    className="h-[240px] w-[240px] object-contain"
                  />
                </div>
                <div className="space-y-0.5">
                  <p className="text-[1rem] font-bold text-[var(--color-text-primary)]">
                    {activeQrTable.label}
                  </p>
                  <p className="font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
                    Code: {activeQrTable.code}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </Modal>

      {/* Riwayat Transaksi Modal */}
      <Modal
        open={historyModalOpen}
        title="Transaction history"
        onClose={onCloseHistoryModal}
        maxWidthClass="max-w-2xl"
        footer={
          <Button variant="secondary" onClick={onCloseHistoryModal}>
            Close
          </Button>
        }
      >
        {!isOnline ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
          >
            <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              Transaction history and voids/refunds need an internet connection.
            </span>
          </div>
        ) : historyLoading ? (
          <StateView status="loading" title="Loading transaction history..." />
        ) : historyError ? (
          <StateView
            status="error"
            title="Couldn't load transaction history."
            description={historyError}
          />
        ) : historyOrders.length === 0 ? (
          <StateView
            status="empty"
            title="No transactions recorded yet."
            description="Paid orders show up here."
          />
        ) : (
          <ul className="space-y-3">
            {historyOrders.map((order) => {
              const canRefund =
                REFUNDABLE_STATUSES.has(order.status) && !order.refund;
              const paymentLabel =
                order.payments.length > 0
                  ? order.payments
                      .map((p) => PAYMENT_METHOD_LABELS[p.method as PaymentMethod] ?? p.method)
                      .join(' + ')
                  : 'Rp0 (coupon)';

              return (
                <li
                  key={order.id}
                  className="space-y-2.5 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-code text-[1rem] font-bold text-[var(--color-text-primary)]">
                          {order.orderNumber}
                        </span>
                        <StatusBadge status={order.status} />
                      </div>
                      <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                        {formatDateTimeWib(order.createdAt)} | {ORDER_TYPE_LABELS[order.orderType]} |{' '}
                        {paymentLabel}
                      </p>
                    </div>
                    <p className="text-[1.0625rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(order.totalRp)}
                    </p>
                  </div>

                  {order.refund ? (
                    <p className="text-[0.8125rem] font-medium text-[var(--color-destructive-text)]">
                      Refund: {order.refund.reason} (
                      {order.refund.restockDecision === 'WASTE' ? 'Waste' : 'Restock'})
                    </p>
                  ) : null}

                  <div className="flex justify-end">
                    <Button
                      variant="danger"
                      disabled={!isOnline || !canRefund}
                      onClick={() => onRequestVoidRefund(order)}
                    >
                      <Warning size={18} weight="fill" aria-hidden="true" />
                      <span>Void & refund</span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Modal>

      {/* Receipt Confirmation Modal */}
      <Modal
        open={receiptModal !== null}
        title={
          receiptModal?.mode === 'offline'
            ? 'Saved to the offline queue'
            : 'Payment complete'
        }
        onClose={onCloseReceiptModal}
        maxWidthClass="max-w-md"
        footer={
          receiptModal ? (
            <>
              <Button
                variant="secondary"
                onClick={() => onReprintReceipt(receiptModal)}
              >
                <Printer size={18} weight="regular" aria-hidden="true" />
                <span>Reprint receipt</span>
              </Button>
              <Button variant="primary" onClick={onCloseReceiptModal}>
                New order
              </Button>
            </>
          ) : null
        }
      >
        {receiptModal ? (
          <div className="space-y-4">
            <div
              className={`flex items-center gap-3 rounded-[var(--radius-md)] border p-4 ${
                receiptModal.mode === 'offline'
                  ? 'border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                  : 'border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
              }`}
            >
              {receiptModal.mode === 'offline' ? (
                <Warning size={28} weight="fill" aria-hidden="true" className="shrink-0" />
              ) : (
                <CheckCircle size={28} weight="fill" aria-hidden="true" className="shrink-0" />
              )}
              <div>
                <p className="text-[0.8125rem] font-medium">Receipt number</p>
                <p className="font-mono-code text-[1.25rem] font-extrabold text-[var(--color-text-primary)]">
                  {receiptModal.orderNumber}
                </p>
              </div>
            </div>

            <dl className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4 text-[0.9375rem]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--color-text-secondary)]">Payment method</dt>
                <dd className="font-semibold text-[var(--color-text-primary)]">
                  {receiptModal.paymentSummary}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--color-text-secondary)]">Transaction total</dt>
                <dd className="font-bold tabular-nums text-[var(--color-text-primary)]">
                  {formatRupiah(receiptModal.totalRp)}
                </dd>
              </div>
              {receiptModal.changeRp > 0 ? (
                <>
                  <div
                    aria-hidden="true"
                    className="my-2 border-t border-dashed border-[var(--color-border-divider)]"
                  />
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-[1rem] font-bold text-[var(--color-text-primary)]">
                      Change
                    </dt>
                    <dd className="text-[1.375rem] font-extrabold tabular-nums text-[var(--color-status-online-text)]">
                      {formatRupiah(receiptModal.changeRp)}
                    </dd>
                  </div>
                </>
              ) : null}
            </dl>

            {receiptModal.mode === 'offline' ? (
              <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
                The transaction is saved on this device and will be sent to the server automatically once the internet is back.
              </p>
            ) : null}

            {receiptModal.hasStockAnomaly &&
            receiptModal.negativeStockIngredients &&
            receiptModal.negativeStockIngredients.length > 0 ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] text-[var(--color-warning-text)]"
              >
                <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>
                  Negative stock warning:{' '}
                  {receiptModal.negativeStockIngredients
                    .map((item) => `${item.name} (${item.balanceAfter} ${item.baseUnit})`)
                    .join(', ')}
                  . Adjust the stock in Admin soon.
                </span>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </>
  );
}
