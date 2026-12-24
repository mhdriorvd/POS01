import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  Clock,
  Image as ImageIcon,
  SpeakerHigh,
  SpeakerSimpleSlash,
  Warning,
  WarningCircle,
} from '@phosphor-icons/react';
import type { KdsStatus, OrderStatus } from '../../../shared/types';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
import {
  ApiError,
  formatQty,
  type OccupiedTableSummaryDto,
  type PaidOrderResultDto,
  type QrQueuePendingOrderDto,
  type StockShortageItemDto,
} from '../../lib/api';
import { formatRupiah, countLabel } from '../../lib/format';
import { PosDrawer } from './PosDrawer';

const REJECT_PRESETS = [
  'Payment not received',
  'Ran out of stock',
  'Guest request',
] as const;

const PROOF_DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;

function getSafeProofUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (PROOF_DATA_IMAGE_RE.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || trimmed.includes('\\')) {
      return null;
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
  } catch {
    return null;
  }
  return null;
}

function parseTimestampMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:\d{2}$/.test(normalized) ? normalized : `${normalized}Z`;
  const parsed = Date.parse(withZone);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatCountdownMmSs(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function extractStockShortages(err: ApiError): StockShortageItemDto[] {
  const rawList = err.details?.shortages;
  if (!Array.isArray(rawList)) return [];
  const items: StockShortageItemDto[] = [];
  for (const entry of rawList) {
    if (typeof entry !== 'object' || entry === null) continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.name !== 'string') continue;
    items.push({
      ingredientId: typeof obj.ingredientId === 'string' ? obj.ingredientId : obj.name,
      name: obj.name,
      neededQty: typeof obj.neededQty === 'number' ? obj.neededQty : 0,
      availableQty: typeof obj.availableQty === 'number' ? obj.availableQty : 0,
      baseUnit: typeof obj.baseUnit === 'string' ? obj.baseUnit : '',
    });
  }
  return items;
}

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  DRAFT: 'Draft',
  AWAITING_PAYMENT: 'Awaiting payment',
  AWAITING_VERIFICATION: 'Awaiting verification',
  PAID: 'Paid',
  IN_PROGRESS: 'Being made',
  READY: 'Ready to serve',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  VOIDED: 'Cancelled',
  REFUNDED: 'Refunded',
};

const KDS_STATUS_LABELS: Record<KdsStatus, string> = {
  QUEUED: 'Queued',
  PREPARING: 'Making',
  READY: 'Ready',
};

function stationLabel(station: 'BAR' | 'KITCHEN'): string {
  return station === 'BAR' ? 'Bar (drinks)' : 'Kitchen (food)';
}

type DrawerTab = 'pending' | 'tables';

interface StockDepletedState {
  orderId: string;
  orderNumber: string;
  message: string;
  shortages: StockShortageItemDto[];
}

interface RejectTargetState {
  orderId: string;
  orderNumber: string;
}

interface ProofPreviewState {
  orderId: string;
  orderNumber: string;
  url: string | null;
  loading: boolean;
  error: string | null;
}

export interface QrQueueDrawerProps {
  open: boolean;
  onClose: () => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  pendingOrders: QrQueuePendingOrderDto[];
  occupiedTables: OccupiedTableSummaryDto[];
  loading?: boolean;
  error?: string | null;
  isOnline: boolean;
  chimeMuted: boolean;
  onToggleChime: () => void;
  onRefresh: () => void;
  onLoadProof?: (orderId: string) => Promise<string | null>;
  onConfirmOrder: (
    orderId: string,
    opts?: { allowNegativeStock?: boolean },
  ) => Promise<PaidOrderResultDto | void>;
  onRejectOrder: (orderId: string, reason: string) => Promise<void>;
  onReleaseTable: (tableId: string) => Promise<void>;
  nowMs?: number;
}

export function QrQueueDrawer({
  open,
  onClose,
  triggerRef,
  pendingOrders,
  occupiedTables,
  loading = false,
  error = null,
  isOnline,
  chimeMuted,
  onToggleChime,
  onRefresh,
  onLoadProof,
  onConfirmOrder,
  onRejectOrder,
  onReleaseTable,
  nowMs: nowMsProp,
}: QrQueueDrawerProps) {
  const customReasonId = useId();
  const [activeTab, setActiveTab] = useState<DrawerTab>('pending');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [busyTableId, setBusyTableId] = useState<string | null>(null);
  const [stockDepleted, setStockDepleted] = useState<StockDepletedState | null>(null);
  const [rejectTarget, setRejectTarget] = useState<RejectTargetState | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<string>(REJECT_PRESETS[0]);
  const [customReason, setCustomReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [proofPreview, setProofPreview] = useState<ProofPreviewState | null>(null);
  const [internalNowMs, setInternalNowMs] = useState<number>(() => Date.now());
  const subDialogOpenRef = useRef(false);
  const proofRequestSeqRef = useRef(0);

  const subDialogOpen =
    stockDepleted !== null || rejectTarget !== null || proofPreview !== null;
  subDialogOpenRef.current = subDialogOpen;

  const nowMs = nowMsProp !== undefined ? nowMsProp : internalNowMs;

  useEffect(() => {
    if (!open || nowMsProp !== undefined) return;
    setInternalNowMs(Date.now());
    const timer = window.setInterval(() => {
      setInternalNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, nowMsProp]);

  const handleDrawerClose = () => {
    if (subDialogOpenRef.current) return;
    setActionError(null);
    onClose();
  };

  const openRejectDialog = (orderId: string, orderNumber: string, preset?: string) => {
    setRejectTarget({ orderId, orderNumber });
    setSelectedPreset(preset ?? REJECT_PRESETS[0]);
    setCustomReason('');
    setRejectError('');
    setActionError(null);
  };

  const handleConfirm = async (
    order: Pick<QrQueuePendingOrderDto, 'id' | 'orderNumber'>,
    allowNegativeStock: boolean,
  ) => {
    if (!isOnline || busyOrderId !== null) return;
    setActionError(null);
    setBusyOrderId(order.id);
    try {
      await onConfirmOrder(order.id, { allowNegativeStock });
      setStockDepleted(null);
    } catch (err) {
      if (
        !allowNegativeStock &&
        err instanceof ApiError &&
        err.status === 409 &&
        err.code === 'STOCK_DEPLETED'
      ) {
        setStockDepleted({
          orderId: order.id,
          orderNumber: order.orderNumber,
          message: err.message,
          shortages: extractStockShortages(err),
        });
      } else {
        setStockDepleted(null);
        setActionError(
          err instanceof Error
            ? err.message
            : "Couldn't confirm the QR order. Please try again.",
        );
      }
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleSubmitReject = async () => {
    if (!rejectTarget || !isOnline || busyOrderId !== null) return;
    const trimmedCustom = customReason.trim();
    const finalReason =
      selectedPreset === 'OTHER' ? trimmedCustom : trimmedCustom || selectedPreset;
    if (!finalReason) {
      setRejectError('Choose a rejection reason or write your own first.');
      return;
    }

    setRejectError('');
    setActionError(null);
    setBusyOrderId(rejectTarget.orderId);
    try {
      await onRejectOrder(rejectTarget.orderId, finalReason);
      setRejectTarget(null);
      setCustomReason('');
    } catch (err) {
      setRejectError(
        err instanceof Error
          ? err.message
          : "Couldn't reject the QR order. Please try again.",
      );
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleCloseProofPreview = () => {
    proofRequestSeqRef.current += 1;
    setProofPreview(null);
  };

  const handleOpenProof = async (order: QrQueuePendingOrderDto) => {
    const inlineProofUrl = getSafeProofUrl(order.paymentProofUrl);
    if (inlineProofUrl) {
      proofRequestSeqRef.current += 1;
      setProofPreview({
        orderId: order.id,
        orderNumber: order.orderNumber,
        url: inlineProofUrl,
        loading: false,
        error: null,
      });
      return;
    }
    if (!onLoadProof) {
      setProofPreview({
        orderId: order.id,
        orderNumber: order.orderNumber,
        url: null,
        loading: false,
        error: "The payment proof isn't available yet.",
      });
      return;
    }
    if (!isOnline) {
      setProofPreview({
        orderId: order.id,
        orderNumber: order.orderNumber,
        url: null,
        loading: false,
        error: 'Loading the payment proof needs an internet connection.',
      });
      return;
    }

    const reqSeq = ++proofRequestSeqRef.current;
    setProofPreview({
      orderId: order.id,
      orderNumber: order.orderNumber,
      url: null,
      loading: true,
      error: null,
    });
    try {
      const rawUrl = await onLoadProof(order.id);
      if (reqSeq !== proofRequestSeqRef.current) return;
      const safeUrl = getSafeProofUrl(rawUrl);
      if (!safeUrl) {
        setProofPreview({
          orderId: order.id,
          orderNumber: order.orderNumber,
          url: null,
          loading: false,
          error: 'Payment proof not found or the image format is invalid.',
        });
        return;
      }
      setProofPreview({
        orderId: order.id,
        orderNumber: order.orderNumber,
        url: safeUrl,
        loading: false,
        error: null,
      });
    } catch (err) {
      if (reqSeq !== proofRequestSeqRef.current) return;
      setProofPreview({
        orderId: order.id,
        orderNumber: order.orderNumber,
        url: null,
        loading: false,
        error:
          err instanceof Error
            ? err.message
            : "Couldn't load the payment proof. Please try again.",
      });
    }
  };

  const handleRelease = async (tableId: string) => {
    if (!isOnline || busyTableId !== null) return;
    setActionError(null);
    setBusyTableId(tableId);
    try {
      await onReleaseTable(tableId);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Couldn't clear the table. Please try again.",
      );
    } finally {
      setBusyTableId(null);
    }
  };

  const pendingTabLabel = `Awaiting verification (${pendingOrders.length})`;
  const tablesTabLabel = `Occupied tables (${occupiedTables.length})`;

  const sortedPendingOrders = useMemo(() => pendingOrders, [pendingOrders]);

  return (
    <>
      <PosDrawer
        open={open}
        side="right"
        ariaLabel="Incoming QR queue"
        closeAriaLabel="Close incoming QR panel"
        onClose={handleDrawerClose}
        triggerRef={triggerRef}
        widthClass="w-[460px] max-w-[94vw]"
        suspendFocusTrap={subDialogOpen}
        headerContent={
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
            <h2 className="min-w-0 truncate text-[1.125rem] font-bold text-[var(--color-text-primary)]">
              Incoming QR queue
            </h2>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-pressed={chimeMuted}
                aria-label={
                  chimeMuted ? 'Turn on notification sound' : 'Mute notification sound'
                }
                onClick={onToggleChime}
                className={`pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] ${
                  chimeMuted
                    ? 'bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]'
                    : 'bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                }`}
              >
                {chimeMuted ? (
                  <SpeakerSimpleSlash size={20} weight="regular" aria-hidden="true" />
                ) : (
                  <SpeakerHigh size={20} weight="regular" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                aria-label="Reload QR queue"
                disabled={!isOnline || loading}
                onClick={onRefresh}
                className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-60"
              >
                <ArrowsClockwise size={20} weight="regular" aria-hidden="true" />
              </button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-4 p-4">
          {!isOnline ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-3.5 py-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
            >
              <Warning size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <p>
                Verifying QR orders and clearing tables need an internet connection. The cashier still works normally.
              </p>
            </div>
          ) : null}

          {actionError ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-3.5 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
            >
              <WarningCircle
                size={20}
                weight="fill"
                aria-hidden="true"
                className="mt-0.5 shrink-0"
              />
              <p>{actionError}</p>
            </div>
          ) : null}

          <div
            role="tablist"
            aria-label="QR queue view"
            className="grid grid-cols-2 gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'pending'}
              onClick={() => setActiveTab('pending')}
              className={`pressable min-h-[48px] rounded-[var(--radius-sm)] px-2 text-[0.8125rem] font-bold tabular-nums leading-tight ${
                activeTab === 'pending'
                  ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
                  : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface)]'
              }`}
            >
              {pendingTabLabel}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'tables'}
              onClick={() => setActiveTab('tables')}
              className={`pressable min-h-[48px] rounded-[var(--radius-sm)] px-2 text-[0.8125rem] font-bold tabular-nums leading-tight ${
                activeTab === 'tables'
                  ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
                  : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface)]'
              }`}
            >
              {tablesTabLabel}
            </button>
          </div>

          {loading && pendingOrders.length === 0 && occupiedTables.length === 0 ? (
            <StateView status="loading" title="Loading the QR queue..." />
          ) : error && pendingOrders.length === 0 && occupiedTables.length === 0 ? (
            <StateView
              status="error"
              title="Couldn't load the QR queue."
              description={error}
              actionLabel={isOnline ? 'Try again' : undefined}
              onAction={isOnline ? onRefresh : undefined}
            />
          ) : activeTab === 'pending' ? (
            sortedPendingOrders.length === 0 ? (
              <StateView
                status="empty"
                title="No QR orders waiting for verification."
                description="New orders from customers' table QR codes show up here without clearing the cashier's cart."
              />
            ) : (
              <div className="space-y-4">
                {sortedPendingOrders.map((order) => {
                  const createdMs = parseTimestampMs(order.createdAt);
                  const elapsedMin =
                    createdMs !== null ? Math.max(0, Math.floor((nowMs - createdMs) / 60_000)) : 0;
                  const expiresMs = parseTimestampMs(order.expiresAt);
                  const remainingMs = expiresMs !== null ? expiresMs - nowMs : null;
                  const isExpiringSoon = remainingMs !== null && remainingMs <= 3 * 60 * 1000;
                  const isExpired = remainingMs !== null && remainingMs <= 0;
                  const proofUrl = getSafeProofUrl(order.paymentProofUrl);
                  const hasProof = Boolean(order.hasPaymentProof || proofUrl);
                  const isBusy = busyOrderId === order.id;

                  return (
                    <article
                      key={order.id}
                      className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--color-border-divider)] pb-3">
                        <div className="min-w-0">
                          <p className="font-mono-code text-[1.125rem] font-extrabold text-[var(--color-text-primary)] tabular-nums">
                            {order.orderNumber}
                          </p>
                          <p className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
                            {order.tableLabel ?? 'Table QR'}
                            {order.tableArea ? (
                              <span className="font-normal text-[var(--color-text-secondary)]">
                                {' '}
                                ({order.tableArea})
                              </span>
                            ) : null}
                          </p>
                          {order.customerName ? (
                            <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                              Guest: {order.customerName}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex flex-col items-end gap-1.5 text-right">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--color-surface-subtle)] px-2.5 py-1 text-[0.8125rem] font-semibold text-[var(--color-text-primary)] tabular-nums">
                            <Clock size={14} weight="regular" aria-hidden="true" />
                            <span>Waiting {elapsedMin} min</span>
                          </span>
                          {remainingMs !== null ? (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.8125rem] font-semibold tabular-nums ${
                                isExpired
                                  ? 'border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
                                  : isExpiringSoon
                                    ? 'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                                    : 'bg-[var(--color-surface-receipt)] text-[var(--color-text-secondary)]'
                              }`}
                            >
                              {isExpired ? (
                                <>
                                  <Warning size={14} weight="fill" aria-hidden="true" />
                                  <span>Time is up</span>
                                </>
                              ) : (
                                <span>Pay by {formatCountdownMmSs(remainingMs)}</span>
                              )}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <ul className="space-y-2 text-[0.875rem]">
                        {order.items.map((item) => {
                          const isComboChild = item.comboParentItemId !== null;
                          const variantNames = item.variants.map((v) => v.name).join(', ');
                          return (
                            <li
                              key={item.id}
                              className={
                                isComboChild
                                  ? 'ml-4 border-l-2 border-[var(--color-border-divider)] pl-2.5 text-[var(--color-text-secondary)]'
                                  : 'text-[var(--color-text-primary)]'
                              }
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className={isComboChild ? 'font-medium' : 'font-semibold'}>
                                  <span className="tabular-nums">{item.qty}x</span>{' '}
                                  {item.productName}
                                </span>
                                {!isComboChild ? (
                                  <span className="shrink-0 font-semibold tabular-nums">
                                    {formatRupiah(item.lineTotalRp)}
                                  </span>
                                ) : null}
                              </div>
                              {variantNames ? (
                                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                                  {variantNames}
                                </p>
                              ) : null}
                              {item.notes ? (
                                <p className="mt-1 inline-block rounded-[var(--radius-xs)] bg-[var(--color-warning-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-warning-text)]">
                                  Note: {item.notes}
                                </p>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>

                      {order.notes ? (
                        <div className="rounded-[var(--radius-sm)] bg-[var(--color-warning-bg)] px-3 py-2 text-[0.8125rem] font-medium text-[var(--color-warning-text)]">
                          Order note: {order.notes}
                        </div>
                      ) : null}

                      <div className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] bg-[var(--color-surface-receipt)] px-3 py-2.5 border border-[var(--color-border-divider)]">
                        <span className="text-[0.875rem] font-semibold text-[var(--color-text-secondary)]">
                          Transfer total
                        </span>
                        <span className="text-[1.125rem] font-extrabold text-[var(--color-text-primary)] tabular-nums">
                          {formatRupiah(order.totalRp)}
                        </span>
                      </div>

                      {hasProof ? (
                        <Button
                          variant="secondary"
                          fullWidth
                          disabled={!proofUrl && !isOnline}
                          onClick={() => void handleOpenProof(order)}
                        >
                          <ImageIcon size={18} weight="regular" aria-hidden="true" />
                          <span>View payment proof</span>
                        </Button>
                      ) : null}

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Button
                          variant="pay"
                          fullWidth
                          disabled={!isOnline || isBusy}
                          onClick={() => void handleConfirm(order, false)}
                        >
                          <CheckCircle size={18} weight="bold" aria-hidden="true" />
                          <span>{isBusy ? 'Processing...' : 'Confirm paid'}</span>
                        </Button>
                        <Button
                          variant="danger"
                          fullWidth
                          disabled={!isOnline || isBusy}
                          onClick={() => openRejectDialog(order.id, order.orderNumber)}
                        >
                          <Warning size={18} weight="fill" aria-hidden="true" />
                          <span>Reject order</span>
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : occupiedTables.length === 0 ? (
            <StateView
              status="empty"
              title="No tables are occupied."
              description="Tables with active orders show up here."
            />
          ) : (
            <div className="space-y-4">
              {occupiedTables.map((table) => {
                const isBusy = busyTableId === table.id;
                return (
                  <article
                    key={table.id}
                    className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[1rem] font-bold text-[var(--color-text-primary)]">
                          {table.label}
                        </p>
                        <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                          {table.area} • {countLabel(table.capacity, 'seat')}
                        </p>
                      </div>
                      <span className="rounded-full bg-[var(--color-surface-subtle)] px-2.5 py-1 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
                        Occupied
                      </span>
                    </div>

                    {table.orders.length === 0 ? (
                      <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                        No active orders on this table.
                      </p>
                    ) : (
                      <ul className="space-y-2.5">
                        {table.orders.map((order) => (
                          <li
                            key={order.id}
                            className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-mono-code text-[0.875rem] font-bold text-[var(--color-text-primary)]">
                                  {order.orderNumber}
                                </span>
                                <span className="rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
                                  {order.source === 'QR' ? 'QR' : 'Cashier'}
                                </span>
                              </div>
                              <span className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                                {ORDER_STATUS_LABELS[order.status] ?? order.status}
                              </span>
                            </div>

                            {order.stations.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {order.stations.map((st) => (
                                  <span
                                    key={st.station}
                                    className={`inline-flex items-center gap-1 rounded-[var(--radius-xs)] px-2 py-0.5 text-[0.8125rem] font-semibold ${
                                      st.status === 'READY'
                                        ? 'border border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
                                        : st.status === 'PREPARING'
                                          ? 'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                                          : 'border border-[var(--color-border-divider)] bg-[var(--color-surface)] text-[var(--color-text-primary)]'
                                    }`}
                                  >
                                    <span>{stationLabel(st.station)}</span>
                                    <span>• {KDS_STATUS_LABELS[st.status]}</span>
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}

                    <Button
                      variant="secondary"
                      fullWidth
                      disabled={!isOnline || isBusy}
                      onClick={() => void handleRelease(table.id)}
                    >
                      <span>{isBusy ? 'Clearing...' : 'Clear table'}</span>
                    </Button>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </PosDrawer>

      <Modal
        open={stockDepleted !== null}
        title="Not enough ingredient stock"
        onClose={() => setStockDepleted(null)}
        maxWidthClass="max-w-md"
      >
        {stockDepleted ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]">
              <Warning size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <p>
                Order{' '}
                <span className="font-mono-code font-bold">{stockDepleted.orderNumber}</span>{' '}
                needs ingredients that ran out after the guest paid.
              </p>
            </div>

            {stockDepleted.shortages.length > 0 ? (
              <ul className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-3 text-[0.875rem]">
                {stockDepleted.shortages.map((item) => (
                  <li
                    key={item.ingredientId}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border-divider)] pb-2 last:border-b-0 last:pb-0"
                  >
                    <span className="font-bold text-[var(--color-text-primary)]">{item.name}</span>
                    <span className="text-[0.8125rem] font-medium text-[var(--color-destructive-text)] tabular-nums">
                      Needs {formatQty(item.neededQty)} {item.baseUnit} • Available{' '}
                      {formatQty(item.availableQty)} {item.baseUnit}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[0.875rem] text-[var(--color-text-primary)]">
                {stockDepleted.message}
              </p>
            )}

            <div className="space-y-3">
              <Button
                variant="pay"
                fullWidth
                disabled={!isOnline || busyOrderId === stockDepleted.orderId}
                onClick={() =>
                  void handleConfirm(
                    {
                      id: stockDepleted.orderId,
                      orderNumber: stockDepleted.orderNumber,
                    },
                    true,
                  )
                }
              >
                Confirm anyway (allow negative stock)
              </Button>
              <Button
                variant="danger"
                fullWidth
                disabled={!isOnline || busyOrderId === stockDepleted.orderId}
                onClick={() => {
                  const target = stockDepleted;
                  setStockDepleted(null);
                  openRejectDialog(target.orderId, target.orderNumber, 'Ran out of stock');
                }}
              >
                <Warning size={18} weight="fill" aria-hidden="true" />
                <span>Reject and refund manually</span>
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={rejectTarget !== null}
        title="Reject QR order"
        onClose={() => {
          setRejectTarget(null);
          setRejectError('');
        }}
        maxWidthClass="max-w-md"
      >
        {rejectTarget ? (
          <div className="space-y-4">
            <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
              Choose a rejection reason for order{' '}
              <span className="font-mono-code font-bold text-[var(--color-text-primary)]">
                {rejectTarget.orderNumber}
              </span>
              . The order is cancelled without deducting stock.
            </p>

            <fieldset className="space-y-2">
              <legend className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
                Rejection reason
              </legend>
              {REJECT_PRESETS.map((preset) => (
                <label
                  key={preset}
                  className={`flex min-h-[48px] items-center gap-3 rounded-[var(--radius-md)] border-2 px-3.5 text-[0.875rem] font-medium text-[var(--color-text-primary)] ${
                    selectedPreset === preset
                      ? 'border-[var(--color-ink)] bg-[var(--color-surface-active)]'
                      : 'border-transparent bg-[var(--color-surface-subtle)] hover:bg-[var(--color-surface-subtle-hover)]'
                  }`}
                >
                  <input
                    type="radio"
                    name="reject-reason"
                    value={preset}
                    checked={selectedPreset === preset}
                    onChange={() => {
                      setSelectedPreset(preset);
                      setRejectError('');
                    }}
                    className="h-4 w-4 accent-[var(--color-ink)]"
                  />
                  <span>{preset}</span>
                </label>
              ))}
              <label
                className={`flex min-h-[48px] items-center gap-3 rounded-[var(--radius-md)] border-2 px-3.5 text-[0.875rem] font-medium text-[var(--color-text-primary)] ${
                  selectedPreset === 'OTHER'
                    ? 'border-[var(--color-ink)] bg-[var(--color-surface-active)]'
                    : 'border-transparent bg-[var(--color-surface-subtle)] hover:bg-[var(--color-surface-subtle-hover)]'
                }`}
              >
                <input
                  type="radio"
                  name="reject-reason"
                  value="OTHER"
                  checked={selectedPreset === 'OTHER'}
                  onChange={() => {
                    setSelectedPreset('OTHER');
                    setRejectError('');
                  }}
                  className="h-4 w-4 accent-[var(--color-ink)]"
                />
                <span>Other reason</span>
              </label>
            </fieldset>

            <div className="space-y-1.5">
              <label
                htmlFor={customReasonId}
                className="block text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
              >
                Reason note {selectedPreset === 'OTHER' ? '(required)' : '(optional)'}
              </label>
              <textarea
                id={customReasonId}
                rows={3}
                maxLength={500}
                value={customReason}
                onChange={(e) => {
                  setCustomReason(e.target.value);
                  setRejectError('');
                }}
                placeholder="e.g. The bank hasn't confirmed the transfer."
                className="w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3 py-2 text-[0.875rem] text-[var(--color-text-primary)]"
              />
            </div>

            {rejectError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-3 py-2.5 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
              >
                <WarningCircle
                  size={18}
                  weight="fill"
                  aria-hidden="true"
                  className="mt-0.5 shrink-0"
                />
                <p>{rejectError}</p>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Button
                variant="secondary"
                fullWidth
                onClick={() => {
                  setRejectTarget(null);
                  setRejectError('');
                }}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                fullWidth
                disabled={!isOnline || busyOrderId === rejectTarget.orderId}
                onClick={() => void handleSubmitReject()}
              >
                <Warning size={18} weight="fill" aria-hidden="true" />
                <span>
                  {busyOrderId === rejectTarget.orderId ? 'Rejecting...' : 'Confirm rejection'}
                </span>
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={proofPreview !== null}
        title="Payment proof"
        onClose={handleCloseProofPreview}
        maxWidthClass="max-w-lg"
      >
        {proofPreview ? (
          <div className="space-y-3">
            <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
              Transfer proof uploaded for order{' '}
              <span className="font-mono-code font-bold text-[var(--color-text-primary)]">
                {proofPreview.orderNumber}
              </span>
              .
            </p>
            {proofPreview.loading ? (
              <div
                role="status"
                className="flex h-[min(60vh,520px)] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 text-[0.875rem] font-medium text-[var(--color-text-secondary)]"
              >
                Loading payment proof...
              </div>
            ) : proofPreview.error ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-3.5 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
              >
                <WarningCircle
                  size={18}
                  weight="fill"
                  aria-hidden="true"
                  className="mt-0.5 shrink-0"
                />
                <p>{proofPreview.error}</p>
              </div>
            ) : proofPreview.url ? (
              <div className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)]">
                {/* Same fixed box as the loading state, so the modal does not jump when the photo decodes. */}
                <img
                  src={proofPreview.url}
                  alt={`Payment proof ${proofPreview.orderNumber}`}
                  width={720}
                  height={960}
                  className="h-[min(60vh,520px)] w-full object-contain"
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </>
  );
}
