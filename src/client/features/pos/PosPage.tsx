import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { calculateOrderTotals, resolveUnitPriceRp } from '../../../shared/pricing';
import {
  DEFAULT_STAND_COUNT,
  MAX_STAND_COUNT,
  MIN_STAND_COUNT,
  standLabel,
} from '../../../shared/stands';
import type { DeliveryChannelCode, OrderType, PaymentMethod } from '../../../shared/types';
import {
  ApiError,
  catalogApi,
  ordersApi,
  posQrApi,
  settingsApi,
  shiftsApi,
  type ActiveOrderSummaryDto,
  type ActiveOrdersDto,
  type CashMovementDto,
  type CashMovementType,
  type CatalogResponseDto,
  type CouponDto,
  type OfflineOrderSyncItemDto,
  type OrderPaymentInputDto,
  type OrderRecordDto,
  type PaidOrderResultDto,
  type PublicUserDto,
  type QrQueuePendingOrderDto,
  type ShiftDto,
  type ShiftSummaryDto,
  type TableDto,
} from '../../lib/api';
import {
  androidBridge,
  openBrowserReceiptPrint,
  type AndroidHardwareBridge,
} from '../../lib/hardware/androidBridge';
import { PrinterModal } from '../../lib/hardware/PrinterModal';
import { PrintErrorToast } from '../../lib/hardware/PrintErrorToast';
import {
  createPrintQueue,
  enqueuePosPaidOrderPrint,
  loadDevicePrinterConfig,
  saveDevicePrinterConfig,
  type PrinterConfig,
  type PrintJobFailure,
} from '../../lib/hardware/printQueue';
import {
  buildReceiptPrintDataFromOffline,
  buildReceiptPrintDataFromOrder,
  buildStationTicketsFromOffline,
  buildStationTicketsFromOrder,
  resolveOfflineComboComponentStations,
} from '../../lib/hardware/receiptFormat';
import { useChimePreference } from '../../lib/chime';
import { countLabel, formatRupiah } from '../../lib/format';
import { useRealtime } from '../../lib/useRealtime';
import { isOfflineFailure, saveOfflineSession } from '../../lib/offlineSession';
import {
  cacheCatalogSnapshot,
  enqueueOfflineOrder,
  flushOfflineOutbox,
  getCachedCatalogSnapshot,
  getPendingOfflineOrders,
  type FlushOfflineOutboxResult,
  type SyncAck,
} from '../../lib/offlineDb';
import { CartPanel, type PosCartItem } from './CartPanel';
import { CatalogPanel, type NormalizedPosProduct } from './CatalogPanel';
import {
  CheckoutModal,
  PAYMENT_METHOD_LABELS,
  resolveDefaultPaymentMethod,
  type CheckoutPaymentSubmission,
} from './CheckoutModal';
import { CustomItemModal, type CustomItemSubmission } from './CustomItemModal';
import { DraftsModal } from './DraftsModal';
import { OfflineQueueModal } from './OfflineQueueModal';
import { OptionsPanel } from './OptionsPanel';
import { PosInlineModals, type ReceiptModalState } from './PosInlineModals';
import { PosTopBar } from './PosTopBar';
import { QrQueueDrawer } from './QrQueueDrawer';
import {
  busyStandNumbers,
  completeErrorMessage,
  heldDraftStands,
  readyToastMessage,
  type HeldDraftStand,
} from './activeOrders';
import {
  buildCategoryColumn,
  createLineId,
  findMergeableLineIndex,
  hasNoPrice,
  hasVariantChoices,
  HIGHLIGHT_CHIPS,
  normalizeCatalog,
  orderAllMenus,
  orderRecordToCartItems,
  repriceCartItems,
  toOrderItemInputs,
  validateCouponForPos,
  type AppliedPosCoupon,
  type NormalizedPosCatalog,
  type PosCatalogInput,
  type PosFixtureCategory,
  type PosFixtureDeliveryChannel,
  type PosFixtureProduct,
} from './posCatalog';
import { ReadyOrdersDrawer } from './ReadyOrdersDrawer';
import { ShiftModal } from './ShiftModal';
import { StandPickerModal } from './StandPickerModal';
import { SwitchPinModal } from './SwitchPinModal';
import { useBarcodeScanner } from './useBarcodeScanner';
import type { VariantComboSelectionResult } from './VariantComboForm';
import { VoidRefundModal, type VoidRefundSubmission } from './VoidRefundModal';
import { APP_NAME, pageTitle } from '../../../shared/brand';

export {
  normalizeCatalog,
  type AppliedPosCoupon,
  type NormalizedPosCatalog,
  type PosCatalogInput,
  type PosFixtureCategory,
  type PosFixtureDeliveryChannel,
  type PosFixtureProduct,
};

export const OFFLINE_SYNC_BATCH_LIMIT = 100;

const ACTIVE_ORDERS_DEBOUNCE_MS = 300;

/**
 * The outlet's stand count from the last online load, kept so a reload while offline still offers
 * the right stands.
 */
const STAND_COUNT_STORAGE_KEY = 'pos01.standCount';

function isStandCount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_STAND_COUNT &&
    value <= MAX_STAND_COUNT
  );
}

function readCachedStandCount(): number {
  try {
    const raw = window.localStorage.getItem(STAND_COUNT_STORAGE_KEY);
    const stored = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
    return isStandCount(stored) ? stored : DEFAULT_STAND_COUNT;
  } catch {
    // Storage blocked (private mode): the default count.
    return DEFAULT_STAND_COUNT;
  }
}

function writeCachedStandCount(count: number): void {
  try {
    window.localStorage.setItem(STAND_COUNT_STORAGE_KEY, String(count));
  } catch {
    // Storage blocked or full: the count only lives for this page load.
  }
}

/**
 * Flushes pending offline orders in FIFO order, chunking requests to at most
 * 100 orders per `/api/orders/sync-offline` call to satisfy server schema limits.
 */
export function syncOfflineOutboxBatched(): Promise<FlushOfflineOutboxResult> {
  let partialChunkError: string | undefined;
  return flushOfflineOutbox(async (orders) => {
    const collectedAcks: SyncAck[] = [];
    for (let i = 0; i < orders.length; i += OFFLINE_SYNC_BATCH_LIMIT) {
      const chunk: OfflineOrderSyncItemDto[] = orders
        .slice(i, i + OFFLINE_SYNC_BATCH_LIMIT)
        .map((item) => ({
          offlineClientId: item.offlineClientId,
          localOrderNumber: item.localOrderNumber,
          createdAt: item.createdAt,
          orderType: item.orderType,
          deliveryChannel: item.deliveryChannel ?? null,
          externalOrderRef: item.externalOrderRef ?? null,
          // Orders queued before stand numbers still carry their table; the server accepts it.
          tableId: item.tableId ?? null,
          standNumber: item.standNumber ?? null,
          customerName: item.customerName,
          couponCode: item.couponCode ?? null,
          notes: item.notes,
          items: item.items,
          payments: item.payments,
        }));
      try {
        const response = await ordersApi.syncOffline(chunk);
        collectedAcks.push(...response.results);
      } catch (err) {
        const errorMessage =
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : "Couldn't sync offline orders to the server.";
        if (collectedAcks.length > 0) {
          partialChunkError = errorMessage;
          // Preserve prior acknowledged chunks and stamp unsent items with the real error.
          for (const unsent of orders.slice(i)) {
            collectedAcks.push({
              offlineClientId: unsent.offlineClientId,
              ok: false,
              error: errorMessage,
            });
          }
          return collectedAcks;
        }
        throw err;
      }
    }
    return collectedAcks;
  }).then((result) =>
    partialChunkError && !result.error
      ? { ...result, error: partialChunkError }
      : result,
  );
}

export interface PosSaveDraftPayload {
  draftId?: string;
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  externalOrderRef: string | null;
  standNumber: number | null;
  customerName: string;
  couponCode: string | null;
  notes: string;
  items: PosCartItem[];
}

export interface PosWorkspaceProps {
  initialCatalog?: PosCatalogInput | null;
  catalogLoading?: boolean;
  catalogError?: string | null;
  onRetryCatalog?: () => void;
  activeShift?: ShiftDto | null;
  shiftSummary?: ShiftSummaryDto | null;
  cashMovements?: CashMovementDto[];
  currentUser?: PublicUserDto | null;
  outletName?: string;
  /** Outlet logo URL from the settings, shown in the top bar. */
  outletLogoUrl?: string | null;
  /** The cafe's static QRIS image from Settings, shown in the payment popup. */
  outletQrisUrl?: string | null;
  outletAddress?: string;
  outletPhone?: string;
  hardwareBridge?: AndroidHardwareBridge;
  printerConfig?: PrinterConfig;
  onSavePrinterConfig?: (next: PrinterConfig) => void;
  isOnlineOverride?: boolean;
  pendingOfflineCount?: number;
  qrQueueCount?: number;
  qrQueuePendingOrders?: QrQueuePendingOrderDto[];
  qrQueueLoading?: boolean;
  qrQueueError?: string | null;
  qrChimeMuted?: boolean;
  onToggleQrChime?: () => void;
  onRefreshQrQueue?: () => void;
  onLoadQrProof?: (orderId: string) => Promise<string | null>;
  onConfirmQrOrder?: (
    orderId: string,
    opts?: { allowNegativeStock?: boolean },
  ) => Promise<PaidOrderResultDto | void>;
  onRejectQrOrder?: (orderId: string, reason: string) => Promise<void>;
  /** Today's ready and in-kitchen orders; null until the first load. */
  activeOrders?: ActiveOrdersDto | null;
  /** True while the device is offline: `activeOrders` is the last update and nothing can complete. */
  activeOrdersOffline?: boolean;
  /** Marks an order picked up or served. Rejects with an `ApiError`. */
  onCompleteOrder?: (orderId: string) => Promise<void>;
  /** The workspace saw the list is out of date: the parent loads it again. */
  onActiveOrdersChanged?: () => void;
  syncingOutbox?: boolean;
  initialTables?: TableDto[];
  /** How many numbered stands the outlet has; the stand picker offers 1 to this. */
  standCount?: number;
  initialCoupons?: CouponDto[];
  onUserSwitched?: (user: PublicUserDto) => void;
  onLogout?: () => void;
  /**
   * Saved drafts on the server, for the badge on the Bill header's Drafts button. The parent owns
   * the number; the workspace keeps no copy of it.
   */
  draftCount?: number;
  /** The drafts modal loaded the list (or deleted a draft): the parent takes the new count. */
  onDraftsCounted?: (count: number) => void;
  /** A draft was saved, deleted or paid: the parent recounts the saved drafts. */
  onDraftsChanged?: () => void;
  /**
   * The stands held by saved dine-in drafts, from the parent's last drafts list. The stand picker
   * marks them busy, except the stand of the draft that is back in the cart.
   */
  heldDraftStands?: readonly HeldDraftStand[];
  onOpenCheckout?: (context: {
    items: PosCartItem[];
    orderType: OrderType;
    deliveryChannel: DeliveryChannelCode | null;
    externalOrderRef: string;
    selectedStand: number | null;
    customerName: string;
    orderNotes: string;
    appliedCoupon: AppliedPosCoupon | null;
    totals: ReturnType<typeof calculateOrderTotals>;
  }) => void;
  onOpenShift?: () => void;
  onOpenDrafts?: () => void;
  onOpenHistory?: () => void;
  onRequestSwitchPin?: () => void;
  onSaveDraft?: (
    draftPayload: PosSaveDraftPayload,
  ) => Promise<OrderRecordDto | void> | OrderRecordDto | void;
  onOrderCompleted?: (result: PaidOrderResultDto) => void;
  onOfflineEnqueued?: () => void;
  onSyncOutbox?: () => void;
  onShiftChanged?: () => void;
  onCatalogRefreshNeeded?: () => void;
  onOpenShiftSubmit?: (openingCashRp: number) => Promise<void>;
  onCashMovementSubmit?: (payload: {
    type: CashMovementType;
    amountRp: number;
    note: string;
  }) => Promise<void>;
  onCloseShiftSubmit?: (actualCashRp: number, notes?: string) => Promise<ShiftDto>;
  externalNotice?: { id: number; message: string } | null;
}

interface UndoToastState {
  item: PosCartItem;
  index: number;
}

interface NoticeAction {
  label: string;
  onClick: () => void;
}

interface NoticeState {
  message: string;
  action?: NoticeAction;
}

const NO_ORDERS: ActiveOrderSummaryDto[] = [];
const NO_HELD_DRAFT_STANDS: readonly HeldDraftStand[] = [];

/** The same set when it keeps every id, so a state update that changes nothing re-renders nothing. */
function keepIds(prev: ReadonlySet<string>, keep: ReadonlySet<string>): ReadonlySet<string> {
  const next = new Set([...prev].filter((id) => keep.has(id)));
  return next.size === prev.size ? prev : next;
}

function buildPaymentInputs(payments: CheckoutPaymentSubmission[]): OrderPaymentInputDto[] {
  return payments.map((payment) => {
    const entry: OrderPaymentInputDto = {
      method: payment.method,
      amountRp: payment.amountRp,
    };
    if (payment.method === 'CASH') {
      const tender = payment.tenderRp ?? payment.amountRp;
      entry.tenderRp = tender;
      entry.cashReceivedRp = tender;
    }
    if (payment.referenceNo) {
      entry.referenceNo = payment.referenceNo;
    }
    return entry;
  });
}

function summarizePayments(payments: CheckoutPaymentSubmission[]): {
  paymentSummary: string;
  changeRp: number;
} {
  if (payments.length === 0) {
    return { paymentSummary: 'Rp0 (coupon)', changeRp: 0 };
  }
  const paymentSummary = payments
    .map((p) => PAYMENT_METHOD_LABELS[p.method] ?? p.method)
    .join(' + ');
  const changeRp = payments.reduce((sum, p) => {
    if (p.method !== 'CASH') return sum;
    const tender = p.tenderRp ?? p.amountRp;
    return sum + Math.max(0, tender - p.amountRp);
  }, 0);
  return { paymentSummary, changeRp };
}

export function PosWorkspace({
  initialCatalog = null,
  catalogLoading = false,
  catalogError = null,
  onRetryCatalog,
  activeShift = null,
  shiftSummary = null,
  cashMovements = [],
  currentUser = null,
  outletName = '',
  outletLogoUrl = null,
  outletQrisUrl = null,
  outletAddress = '',
  outletPhone = '',
  hardwareBridge,
  printerConfig,
  onSavePrinterConfig,
  isOnlineOverride,
  pendingOfflineCount = 0,
  qrQueueCount = 0,
  qrQueuePendingOrders = [],
  qrQueueLoading = false,
  qrQueueError = null,
  qrChimeMuted = false,
  onToggleQrChime,
  onRefreshQrQueue,
  onLoadQrProof,
  onConfirmQrOrder,
  onRejectQrOrder,
  activeOrders = null,
  activeOrdersOffline = false,
  onCompleteOrder,
  onActiveOrdersChanged,
  syncingOutbox = false,
  initialTables = [],
  standCount = DEFAULT_STAND_COUNT,
  initialCoupons = [],
  onUserSwitched,
  onLogout,
  draftCount = 0,
  onDraftsCounted,
  onDraftsChanged,
  heldDraftStands = NO_HELD_DRAFT_STANDS,
  onOpenCheckout,
  onOpenShift,
  onOpenDrafts,
  onOpenHistory,
  onRequestSwitchPin,
  onSaveDraft,
  onOrderCompleted,
  onOfflineEnqueued,
  onSyncOutbox,
  onShiftChanged,
  onCatalogRefreshNeeded,
  onOpenShiftSubmit,
  onCashMovementSubmit,
  onCloseShiftSubmit,
  externalNotice = null,
}: PosWorkspaceProps) {
  const navigate = useNavigate();

  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const isOnline = isOnlineOverride !== undefined ? isOnlineOverride : browserOnline;

  const [displayPendingCount, setDisplayPendingCount] = useState(pendingOfflineCount);
  useEffect(() => {
    setDisplayPendingCount(pendingOfflineCount);
  }, [pendingOfflineCount]);

  useEffect(() => {
    document.title = pageTitle('Cashier screen');
  }, []);

  useEffect(() => {
    if (isOnlineOverride !== undefined) return;
    const handleOnline = () => setBrowserOnline(true);
    const handleOffline = () => setBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [isOnlineOverride]);

  const normalizedCatalog = useMemo(() => normalizeCatalog(initialCatalog), [initialCatalog]);
  const productsById = useMemo(() => {
    const map = new Map<string, NormalizedPosProduct>();
    for (const product of normalizedCatalog.products) {
      map.set(product.id, product);
    }
    return map;
  }, [normalizedCatalog.products]);

  // Bill lines show a combo component's quantity from the catalog combo when the line stored none.
  const comboComponentQtysByProductId = useMemo(() => {
    const map = new Map<string, ReadonlyMap<string, number>>();
    for (const [id, product] of productsById) {
      if (product.comboItems.length === 0) continue;
      map.set(id, new Map(product.comboItems.map((comp) => [comp.productId, comp.qty])));
    }
    return map;
  }, [productsById]);

  // Bill lines show the menu photo small at the start of the line.
  const productImageById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const [id, product] of productsById) map.set(id, product.imageUrl ?? null);
    return map;
  }, [productsById]);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [orderType, setOrderType] = useState<OrderType>('DINE_IN');
  const [deliveryChannel, setDeliveryChannel] = useState<DeliveryChannelCode | null>(null);
  const [externalOrderRef, setExternalOrderRef] = useState('');

  const [selectedStand, setSelectedStand] = useState<number | null>(null);
  // Dine-in orders must carry a stand number so KDS tickets and receipts show where to serve.
  const standRequired = orderType === 'DINE_IN' && selectedStand === null;
  // The stand the order carries: a stand picked before switching to Takeaway or Delivery is dropped.
  const orderStandNumber = orderType === 'DINE_IN' ? selectedStand : null;
  const orderStandLabel = orderStandNumber !== null ? standLabel(orderStandNumber) : null;
  const [customerName, setCustomerName] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [activeDraftId, setActiveDraftId] = useState<string | undefined>(undefined);
  const [cartItems, setCartItems] = useState<PosCartItem[]>([]);
  const cartItemsRef = useRef<PosCartItem[]>(cartItems);
  cartItemsRef.current = cartItems;

  const [appliedCoupon, setAppliedCoupon] = useState<AppliedPosCoupon | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);

  const [undoToast, setUndoToast] = useState<UndoToastState | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const [qrDrawerOpen, setQrDrawerOpen] = useState(false);
  const [readyDrawerOpen, setReadyDrawerOpen] = useState(false);
  const readyDrawerOpenRef = useRef(readyDrawerOpen);
  readyDrawerOpenRef.current = readyDrawerOpen;
  // Ids of the orders the user is completing, the orders the server said are already done, and the
  // error text of a completion that failed.
  const [completingIds, setCompletingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [hiddenReadyIds, setHiddenReadyIds] = useState<ReadonlySet<string>>(() => new Set());
  const [completeErrorById, setCompleteErrorById] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  // The ready ids of the last list: null until the first one, which never toasts.
  const readyBaselineRef = useRef<ReadonlySet<string> | null>(null);
  const [qtyEditItem, setQtyEditItem] = useState<PosCartItem | null>(null);
  const [qtyInputValue, setQtyInputValue] = useState('');
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerDraft, setCustomerDraft] = useState('');
  const [orderNotesModalOpen, setOrderNotesModalOpen] = useState(false);
  const [orderNotesDraft, setOrderNotesDraft] = useState('');
  const [editItemTarget, setEditItemTarget] = useState<PosCartItem | null>(null);
  const [editItemNoteDraft, setEditItemNoteDraft] = useState('');
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [standModalOpen, setStandModalOpen] = useState(false);
  const [couponModalOpen, setCouponModalOpen] = useState(false);
  const [couponCodeDraft, setCouponCodeDraft] = useState('');
  const [couponError, setCouponError] = useState('');
  const [qrTableModalOpen, setQrTableModalOpen] = useState(false);

  // The options popup: a menu with options, or Edit on a line with options.
  const [optionsPanel, setOptionsPanel] = useState<{
    product: NormalizedPosProduct;
    existingItem?: PosCartItem;
    /** Bumped on every opening: the panel remounts, so each tap starts from the defaults. */
    session: number;
    /** The card or Edit button that opened it; focus goes back there when it closes. */
    returnFocusTo: HTMLElement | null;
  } | null>(null);
  const optionsPanelRef = useRef(optionsPanel);
  optionsPanelRef.current = optionsPanel;
  const optionsPanelSessionRef = useRef(0);

  // Interactive Task 6 modal states
  const [customItemModalState, setCustomItemModalState] = useState<{
    existingItem: PosCartItem;
  } | null>(null);
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [switchPinOpen, setSwitchPinOpen] = useState(false);
  const [draftsModalOpen, setDraftsModalOpen] = useState(false);
  const [offlineQueueModalOpen, setOfflineQueueModalOpen] = useState(false);
  const [offlineQueueRefreshToken, setOfflineQueueRefreshToken] = useState(0);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyRefreshToken, setHistoryRefreshToken] = useState(0);
  const [voidRefundOrder, setVoidRefundOrder] = useState<OrderRecordDto | null>(null);
  const [voidSubmitting, setVoidSubmitting] = useState(false);
  const [voidError, setVoidError] = useState('');
  const [receiptModal, setReceiptModal] = useState<ReceiptModalState | null>(null);
  const [printerModalOpen, setPrinterModalOpen] = useState(false);

  const activeBridge = hardwareBridge ?? androidBridge;
  const [localPrinterConfig, setLocalPrinterConfig] = useState<PrinterConfig>(() =>
    printerConfig ?? loadDevicePrinterConfig(),
  );
  useEffect(() => {
    if (printerConfig) {
      setLocalPrinterConfig(printerConfig);
    }
  }, [printerConfig]);
  const activePrinterConfig = printerConfig ?? localPrinterConfig;
  const printQueue = useMemo(() => createPrintQueue(activeBridge), [activeBridge]);
  const [failedPrintJobs, setFailedPrintJobs] = useState<PrintJobFailure[]>([]);
  useEffect(() => {
    setFailedPrintJobs(printQueue.getFailedJobs());
    return printQueue.subscribe(() => {
      setFailedPrintJobs(printQueue.getFailedJobs());
    });
  }, [printQueue]);

  const handleSavePrinterConfig = useCallback(
    (next: PrinterConfig) => {
      saveDevicePrinterConfig(next);
      setLocalPrinterConfig(next);
      onSavePrinterConfig?.(next);
    },
    [onSavePrinterConfig],
  );

  const qrTriggerRef = useRef<HTMLButtonElement>(null);
  const readyTriggerRef = useRef<HTMLButtonElement>(null);
  const reopenHistoryAfterVoidRef = useRef(false);

  const dismissNotice = useCallback(() => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setNotice(null);
  }, []);

  const showNotice = useCallback((message: string, action?: NoticeAction) => {
    setNotice({ message, action });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    if (externalNotice) {
      showNotice(externalNotice.message);
    }
  }, [externalNotice, showNotice]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // A hidden order is one the server said is already done: it leaves the Ready list at once and
  // stays hidden until a list arrives that no longer has it.
  const readyOrders = useMemo(
    () => (activeOrders ? activeOrders.ready.filter((order) => !hiddenReadyIds.has(order.id)) : []),
    [activeOrders, hiddenReadyIds],
  );
  const inKitchenOrders = activeOrders?.inKitchen ?? NO_ORDERS;
  const busyStands = useMemo(
    () =>
      busyStandNumbers(
        activeOrders,
        heldDraftStands
          .filter((held) => held.id !== activeDraftId)
          .map((held) => held.standNumber),
      ),
    [activeOrders, heldDraftStands, activeDraftId],
  );

  // Opening the stand picker asks for the latest drafts, so a draft held on another tablet shows.
  useEffect(() => {
    if (standModalOpen) onDraftsChanged?.();
    // Only the opening counts: a new callback identity from the parent must not refetch.
  }, [standModalOpen]);

  // Each new list: drop what belongs to orders that left Ready, and toast the orders that turned
  // ready since the list before. The first list only sets the baseline. The baseline moves on
  // while the drawer is open too, so an order that turned ready under the open drawer is not
  // toasted after it closes.
  useEffect(() => {
    if (!activeOrders) return;
    const readyIds = new Set(activeOrders.ready.map((order) => order.id));
    setCompletingIds((prev) => keepIds(prev, readyIds));
    setHiddenReadyIds((prev) => keepIds(prev, readyIds));
    setCompleteErrorById((prev) => {
      const next = new Map([...prev].filter(([id]) => readyIds.has(id)));
      return next.size === prev.size ? prev : next;
    });

    const previous = readyBaselineRef.current;
    readyBaselineRef.current = readyIds;
    if (previous === null || readyDrawerOpenRef.current) return;
    const fresh = activeOrders.ready.filter((order) => !previous.has(order.id));
    if (fresh.length === 0) return;
    showNotice(readyToastMessage(fresh), {
      label: 'View',
      onClick: () => setReadyDrawerOpen(true),
    });
  }, [activeOrders, showNotice]);

  const handleCompleteReadyOrder = useCallback(
    async (order: ActiveOrderSummaryDto) => {
      if (!onCompleteOrder) return;
      setCompleteErrorById((prev) => {
        if (!prev.has(order.id)) return prev;
        const next = new Map(prev);
        next.delete(order.id);
        return next;
      });
      setCompletingIds((prev) => new Set(prev).add(order.id));
      try {
        await onCompleteOrder(order.id);
        // The order stays marked as being completed until a list arrives without it.
      } catch (err) {
        setCompletingIds((prev) => {
          const next = new Set(prev);
          next.delete(order.id);
          return next;
        });
        if (err instanceof ApiError && err.status === 409) {
          // Someone else already did it (or the order is not ready any more): nothing to report.
          setHiddenReadyIds((prev) => new Set(prev).add(order.id));
          onActiveOrdersChanged?.();
          return;
        }
        setCompleteErrorById((prev) => new Map(prev).set(order.id, completeErrorMessage(order)));
      }
    },
    [onActiveOrdersChanged, onCompleteOrder],
  );

  const resetCartState = useCallback(() => {
    setCartItems([]);
    setAppliedCoupon(null);
    setOrderNotes('');
    setActiveDraftId(undefined);
    setSelectedStand(null);
    setCustomerName('');
    setExternalOrderRef('');
  }, []);

  const activeChannelConfig = useMemo(() => {
    if (orderType !== 'DELIVERY' || !deliveryChannel) return null;
    return normalizedCatalog.deliveryChannels.find((ch) => ch.code === deliveryChannel) ?? null;
  }, [orderType, deliveryChannel, normalizedCatalog.deliveryChannels]);

  const activeTaxRule = normalizedCatalog.taxRules[orderType];

  const handleOrderTypeChange = useCallback(
    (nextType: OrderType) => {
      setOrderType(nextType);
      const nextChannel =
        nextType === 'DELIVERY'
          ? (deliveryChannel ?? normalizedCatalog.deliveryChannels[0]?.code ?? null)
          : null;
      if (nextType === 'DELIVERY' && !deliveryChannel && nextChannel) {
        setDeliveryChannel(nextChannel);
      }
      setCartItems((prev) =>
        repriceCartItems(
          prev,
          normalizedCatalog.deliveryChannels,
          productsById,
          nextType,
          nextChannel,
        ),
      );
    },
    [deliveryChannel, normalizedCatalog.deliveryChannels, productsById],
  );

  const handleDeliveryChannelChange = useCallback(
    (nextChannel: DeliveryChannelCode) => {
      setDeliveryChannel(nextChannel);
      setCartItems((prev) =>
        repriceCartItems(
          prev,
          normalizedCatalog.deliveryChannels,
          productsById,
          'DELIVERY',
          nextChannel,
        ),
      );
    },
    [normalizedCatalog.deliveryChannels, productsById],
  );

  /** A menu without options: one tap adds one, and the next tap joins the same line. */
  const addProductDirect = useCallback(
    (product: NormalizedPosProduct) => {
      const unitPriceRp = resolveUnitPriceRp(
        product,
        orderType,
        deliveryChannel ?? undefined,
        activeChannelConfig?.defaultMarkupPct,
      );

      setCartItems((prev) => {
        const existingIndex = findMergeableLineIndex(prev, product.id, []);
        if (existingIndex >= 0) {
          const copy = [...prev];
          copy[existingIndex] = {
            ...copy[existingIndex],
            unitPriceRp,
            qty: copy[existingIndex].qty + 1,
          };
          return copy;
        }
        return [
          ...prev,
          {
            lineId: createLineId(),
            productId: product.id,
            isCustom: false,
            name: product.name,
            sku: product.sku,
            station: product.station,
            baseUnitPriceRp: product.priceRp,
            unitPriceRp,
            qty: 1,
            selectedVariants: [],
            comboSelections: [],
            variantsDeltaRp: 0,
            notes: '',
          },
        ];
      });
    },
    [activeChannelConfig?.defaultMarkupPct, deliveryChannel, orderType],
  );

  /**
   * Opens the options panel, or replaces what it shows (unsaved picks are dropped). `trigger` is
   * the card or Edit button that asked; a scan has none, so focus will go back to what had it,
   * unless that sits in the panel being replaced: then the previous panel's target stays.
   */
  const openOptionsPanel = useCallback(
    (product: NormalizedPosProduct, existingItem?: PosCartItem, trigger?: HTMLElement) => {
      let returnFocusTo: HTMLElement | null = trigger ?? null;
      if (!returnFocusTo) {
        const active = document.activeElement;
        const previous = optionsPanelRef.current?.returnFocusTo ?? null;
        returnFocusTo =
          active instanceof HTMLElement &&
          active !== document.body &&
          !active.closest('[data-options-panel]')
            ? active
            : previous;
      }
      optionsPanelSessionRef.current += 1;
      setOptionsPanel({
        product,
        existingItem,
        session: optionsPanelSessionRef.current,
        returnFocusTo,
      });
    },
    [],
  );

  const closeOptionsPanel = useCallback(() => {
    const target = optionsPanelRef.current?.returnFocusTo ?? null;
    setOptionsPanel(null);
    if (target?.isConnected) {
      target.focus();
    }
    // The card can be gone (search, another category, a catalog refresh) or disabled (sold out):
    // focus goes to the menu area rather than falling to the page body.
    if (!target || document.activeElement !== target) {
      document.getElementById('main-content')?.focus();
    }
  }, []);

  /**
   * What the cashier picked in the options popup is not in the order until Add to cart or Save
   * changes. The popup covers Pay and Save draft; should either still be reached while it is open,
   * it does not proceed: the notice says what is pending and the popup stays as it is. True when
   * blocked.
   */
  const blockedByOpenOptionsPanel = useCallback((): boolean => {
    const panel = optionsPanelRef.current;
    if (!panel) return false;
    const name = panel.product.name;
    showNotice(
      panel.existingItem
        ? `Changes to "${name}" are not saved yet. Save or close its options.`
        : `"${name}" is not in the order yet. Add it or close its options.`,
    );
    return true;
  }, [showNotice]);

  // The line being edited left the cart (removed, cleared, paid, another draft resumed): there is
  // nothing left to save, so the panel closes.
  const editingLineId = optionsPanel?.existingItem?.lineId ?? null;
  useEffect(() => {
    if (editingLineId && !cartItems.some((item) => item.lineId === editingLineId)) {
      setOptionsPanel(null);
    }
  }, [cartItems, editingLineId]);
  // The panel gets the live cart line, so its Amount follows a quantity changed in the cart while it
  // is open. The snapshot stands in only until the effect above closes a panel whose line is gone.
  const editingLine = editingLineId
    ? (cartItems.find((item) => item.lineId === editingLineId) ?? null)
    : null;

  // The panel shows its menu as the catalog has it now: a refresh hands over a new object (price,
  // sold-out options) and the form keeps the picks across it. A menu that sells out or leaves the
  // catalog while its panel is open closes the panel with a notice, so nothing stale is added.
  const panelProductId = optionsPanel?.product.id ?? null;
  const livePanelProduct = panelProductId ? (productsById.get(panelProductId) ?? null) : null;
  const panelProductLost: 'sold-out' | 'removed' | null =
    panelProductId === null
      ? null
      : !livePanelProduct
        ? 'removed'
        : !livePanelProduct.isAvailable
          ? 'sold-out'
          : null;
  useEffect(() => {
    if (!panelProductLost) return;
    const name = optionsPanelRef.current?.product.name ?? '';
    // Focus moves (back to the card, or to the menu area) only if it was in the panel; a cashier
    // typing in the search keeps the caret there.
    const active = document.activeElement;
    if (!active || active === document.body || active.closest('[data-options-panel]')) {
      closeOptionsPanel();
    } else {
      setOptionsPanel(null);
    }
    showNotice(
      panelProductLost === 'sold-out'
        ? `"${name}" just sold out, so its options were closed.`
        : `"${name}" was taken off the menu, so its options were closed.`,
    );
  }, [closeOptionsPanel, panelProductLost, showNotice]);

  const handleSelectProduct = useCallback(
    (product: NormalizedPosProduct, trigger?: HTMLElement) => {
      if (!product.isAvailable || hasNoPrice(product)) return;
      // A menu with options opens its popup (Add to cart is in it); a plain menu goes straight in.
      if (hasVariantChoices(product)) {
        openOptionsPanel(product, undefined, trigger);
        return;
      }
      addProductDirect(product);
    },
    [addProductDirect, openOptionsPanel],
  );

  const handleSaveVariantCombo = useCallback(
    (result: VariantComboSelectionResult) => {
      if (!optionsPanel) return;
      const { existingItem } = optionsPanel;
      // The live menu, not the one the panel opened on: a refreshed price reaches the line. A menu
      // that sold out or left the catalog adds nothing (the effect above closes the panel).
      const product = productsById.get(optionsPanel.product.id);
      if (!product || !product.isAvailable) return;
      const unitPriceRp = resolveUnitPriceRp(
        product,
        orderType,
        deliveryChannel ?? undefined,
        activeChannelConfig?.defaultMarkupPct,
      );

      if (existingItem) {
        setCartItems((prev) =>
          prev.map((item) =>
            item.lineId === existingItem.lineId
              ? {
                  ...item,
                  unitPriceRp,
                  selectedVariants: result.selectedVariants,
                  comboSelections: result.comboSelections,
                  variantsDeltaRp: result.variantsDeltaRp,
                  notes: result.notes,
                  qty: result.qty,
                }
              : item,
          ),
        );
      } else {
        // The same options without a note join the line already in the cart, like a second tap on a
        // plain menu. A combo with picks in its components stays a line of its own, because
        // findMergeableLineIndex only compares the variants chosen on the menu itself.
        const canMerge =
          result.notes.trim() === '' &&
          !result.comboSelections.some((selection) => selection.variantIds.length > 0);
        setCartItems((prev) => {
          const existingIndex = canMerge
            ? findMergeableLineIndex(prev, product.id, result.selectedVariants)
            : -1;
          if (existingIndex >= 0) {
            const copy = [...prev];
            copy[existingIndex] = {
              ...copy[existingIndex],
              unitPriceRp,
              qty: copy[existingIndex].qty + result.qty,
            };
            return copy;
          }
          return [
            ...prev,
            {
              lineId: createLineId(),
              productId: product.id,
              isCustom: false,
              name: product.name,
              sku: product.sku,
              station: product.station,
              baseUnitPriceRp: product.priceRp,
              unitPriceRp,
              qty: result.qty,
              selectedVariants: result.selectedVariants,
              comboSelections: result.comboSelections,
              variantsDeltaRp: result.variantsDeltaRp,
              notes: result.notes,
            },
          ];
        });
      }
      closeOptionsPanel();
    },
    [
      activeChannelConfig?.defaultMarkupPct,
      closeOptionsPanel,
      deliveryChannel,
      optionsPanel,
      orderType,
      productsById,
    ],
  );

  // Custom lines only reach the cart from drafts and resumed orders; the modal edits one in place.
  const handleSaveCustomItem = useCallback(
    (submission: CustomItemSubmission) => {
      const existing = customItemModalState?.existingItem;
      if (!existing) return;
      setCartItems((prev) =>
        prev.map((item) =>
          item.lineId === existing.lineId
            ? {
                ...item,
                name: submission.name,
                baseUnitPriceRp: submission.unitPriceRp,
                unitPriceRp: submission.unitPriceRp,
                station: submission.station,
                notes: submission.notes,
              }
            : item,
        ),
      );
    },
    [customItemModalState],
  );
  // One object per opening, so a re-render of the page does not reset what the cashier typed.
  const customItemInitial = useMemo<CustomItemSubmission | null>(() => {
    const existing = customItemModalState?.existingItem;
    return existing
      ? {
          name: existing.name,
          unitPriceRp: existing.unitPriceRp,
          station: existing.station,
          notes: existing.notes,
        }
      : null;
  }, [customItemModalState]);

  useBarcodeScanner({
    onScan: (rawCode) => {
      const target = rawCode.trim().toLowerCase();
      const matched = normalizedCatalog.products.find(
        (product) =>
          (product.barcode && product.barcode.trim().toLowerCase() === target) ||
          product.sku.trim().toLowerCase() === target,
      );
      if (!matched) {
        showNotice(`Barcode "${rawCode}" not found.`);
        return;
      }
      if (!matched.isAvailable) {
        showNotice(`"${matched.name}" is sold out.`);
        return;
      }
      if (hasNoPrice(matched)) {
        showNotice(`"${matched.name}" has no price yet. Set it in admin first.`);
        return;
      }
      handleSelectProduct(matched);
    },
  });

  // Compute removal outside setCartItems so StrictMode double-invocations never duplicate timers/toasts.
  const handleDeleteItem = useCallback((lineId: string) => {
    const current = cartItemsRef.current;
    const index = current.findIndex((item) => item.lineId === lineId);
    if (index === -1) return;
    const removed = current[index];
    cartItemsRef.current = current.filter((item) => item.lineId !== lineId);
    setCartItems((prev) => prev.filter((item) => item.lineId !== lineId));
    setUndoToast({ item: removed, index });
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    undoTimerRef.current = window.setTimeout(() => {
      setUndoToast(null);
      undoTimerRef.current = null;
    }, 4000);
  }, []);

  const handleUndoDelete = useCallback(() => {
    if (!undoToast) return;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const { item, index } = undoToast;
    const [repricedItem] = repriceCartItems(
      [item],
      normalizedCatalog.deliveryChannels,
      productsById,
      orderType,
      deliveryChannel,
    );
    setUndoToast(null);
    setCartItems((prev) => {
      const next = [...prev];
      const insertAt = Math.min(Math.max(0, index), next.length);
      next.splice(insertAt, 0, repricedItem);
      return next;
    });
  }, [deliveryChannel, normalizedCatalog.deliveryChannels, orderType, productsById, undoToast]);

  const handleDecrementQty = useCallback(
    (lineId: string) => {
      const target = cartItemsRef.current.find((item) => item.lineId === lineId);
      if (!target) return;
      if (target.qty <= 1) {
        handleDeleteItem(lineId);
        return;
      }
      setCartItems((prev) =>
        prev.map((item) => (item.lineId === lineId ? { ...item, qty: item.qty - 1 } : item)),
      );
    },
    [handleDeleteItem],
  );

  const handleIncrementQty = useCallback((lineId: string) => {
    setCartItems((prev) =>
      prev.map((item) => (item.lineId === lineId ? { ...item, qty: item.qty + 1 } : item)),
    );
  }, []);

  const handleSubmitQtyNumpad = useCallback(() => {
    if (!qtyEditItem) return;
    const parsed = Number.parseInt(qtyInputValue, 10);
    const targetId = qtyEditItem.lineId;
    setQtyEditItem(null);
    setQtyInputValue('');
    if (!Number.isFinite(parsed) || parsed <= 0) {
      handleDeleteItem(targetId);
      return;
    }
    setCartItems((prev) =>
      prev.map((item) => (item.lineId === targetId ? { ...item, qty: Math.min(parsed, 999) } : item)),
    );
  }, [handleDeleteItem, qtyEditItem, qtyInputValue]);

  // The owner sets the menu labels in Admin; the cashier sees them with each catalog refresh.
  // A label chip shows only while at least one menu carries that label.
  const highlightChips = useMemo(() => {
    const used = new Set(normalizedCatalog.products.map((product) => product.highlight));
    return HIGHLIGHT_CHIPS.filter((chip) => used.has(chip.highlight));
  }, [normalizedCatalog.products]);
  // The xl+ category column: the same labels and categories as photo tiles, grouped.
  const categoryColumn = useMemo(
    () => buildCategoryColumn(normalizedCatalog.categories, normalizedCatalog.products, highlightChips),
    [normalizedCatalog.categories, normalizedCatalog.products, highlightChips],
  );
  // After a catalog refresh the selection must still be on screen: a label chip no menu carries any
  // more, or a category that left the catalog, sends the grid back to every menu.
  const activeCategoryId =
    selectedCategoryId !== null &&
    !highlightChips.some((chip) => chip.id === selectedCategoryId) &&
    !normalizedCatalog.categories.some((category) => category.id === selectedCategoryId)
      ? null
      : selectedCategoryId;
  useEffect(() => {
    if (activeCategoryId !== selectedCategoryId) {
      setSelectedCategoryId(activeCategoryId);
    }
  }, [activeCategoryId, selectedCategoryId]);

  // The selected chip (a label or a category) first, then the query on name, SKU or barcode.
  const filteredProducts = useMemo(() => {
    const activeChip = HIGHLIGHT_CHIPS.find((chip) => chip.id === activeCategoryId);
    const query = searchQuery.trim().toLowerCase();
    // All lists Best Seller, New Menu, Drinks, then Food, one block after another.
    const source =
      activeCategoryId === null
        ? orderAllMenus(
            normalizedCatalog.products,
            normalizedCatalog.categories,
            normalizedCatalog.products,
            highlightChips,
          )
        : normalizedCatalog.products;
    return source.filter((product) => {
      if (activeChip && product.highlight !== activeChip.highlight) return false;
      if (!activeChip && activeCategoryId !== null && product.categoryId !== activeCategoryId) {
        return false;
      }
      if (query.length === 0) return true;
      return (
        product.name.toLowerCase().includes(query) ||
        product.sku.toLowerCase().includes(query) ||
        (product.barcode?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [
    normalizedCatalog.products,
    normalizedCatalog.categories,
    highlightChips,
    activeCategoryId,
    searchQuery,
  ]);

  const qtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cartItems) {
      if (item.productId) {
        map.set(item.productId, (map.get(item.productId) ?? 0) + item.qty);
      }
    }
    return map;
  }, [cartItems]);

  const totals = useMemo(
    () =>
      calculateOrderTotals({
        items: cartItems.map((item) => ({
          unitPriceRp: item.unitPriceRp,
          variantsDeltaRp: item.variantsDeltaRp,
          qty: item.qty,
        })),
        taxRule: activeTaxRule,
        coupon: appliedCoupon,
        platformCommissionPct: activeChannelConfig?.commissionPct ?? 0,
      }),
    [activeChannelConfig?.commissionPct, activeTaxRule, appliedCoupon, cartItems],
  );

  const isCouponEligible = Boolean(
    appliedCoupon &&
      (appliedCoupon.minSubtotalRp == null ||
        totals.subtotalRp >= appliedCoupon.minSubtotalRp),
  );
  const isCouponBelowMinimum = Boolean(appliedCoupon && !isCouponEligible);
  const effectiveCouponCode = isCouponEligible ? appliedCoupon?.code : undefined;

  const handleSaveDraftClick = useCallback(async () => {
    if (cartItems.length === 0 || savingDraft) return;
    if (blockedByOpenOptionsPanel()) return;
    const payload: PosSaveDraftPayload = {
      draftId: activeDraftId,
      orderType,
      deliveryChannel: orderType === 'DELIVERY' ? deliveryChannel : null,
      externalOrderRef: orderType === 'DELIVERY' ? externalOrderRef.trim() || null : null,
      standNumber: orderStandNumber,
      customerName: customerName.trim(),
      couponCode: effectiveCouponCode ?? null,
      notes: orderNotes.trim(),
      items: cartItems,
    };

    // A saved draft leaves the Bill: the cart starts over like after a payment (owner's call
    // 2026-12-30: "saat setelah save keranjang, harusnya mengulang dari awal"); Drafts brings it back.
    if (onSaveDraft) {
      setSavingDraft(true);
      try {
        const result = await onSaveDraft(payload);
        resetCartState();
        showNotice(
          result && 'orderNumber' in result ? `Draft ${result.orderNumber} saved.` : 'Draft saved.',
        );
        onDraftsChanged?.();
      } finally {
        setSavingDraft(false);
      }
      return;
    }

    if (!isOnline) {
      showNotice('Saving a draft to the server needs an internet connection.');
      return;
    }

    setSavingDraft(true);
    try {
      const response = await ordersApi.saveDraft({
        draftId: payload.draftId,
        orderType: payload.orderType,
        deliveryChannel: payload.deliveryChannel,
        externalOrderRef: payload.externalOrderRef,
        standNumber: payload.standNumber,
        customerName: payload.customerName,
        couponCode: payload.couponCode,
        notes: payload.notes,
        items: toOrderItemInputs(payload.items),
      });
      resetCartState();
      showNotice(`Draft ${response.draft.orderNumber} saved.`);
      onDraftsChanged?.();
    } catch (err) {
      showNotice(err instanceof ApiError ? err.message : "Couldn't save the draft.");
    } finally {
      setSavingDraft(false);
    }
  }, [
    activeDraftId,
    blockedByOpenOptionsPanel,
    cartItems,
    customerName,
    deliveryChannel,
    effectiveCouponCode,
    externalOrderRef,
    isOnline,
    onDraftsChanged,
    onSaveDraft,
    orderNotes,
    orderStandNumber,
    orderType,
    resetCartState,
    savingDraft,
    showNotice,
  ]);

  const handleResumeDraft = useCallback(
    (draft: OrderRecordDto) => {
      const draftChannel = draft.orderType === 'DELIVERY' ? draft.deliveryChannel : null;
      setActiveDraftId(draft.id);
      setOrderType(draft.orderType);
      setDeliveryChannel(draftChannel);
      setExternalOrderRef(draft.externalOrderRef ?? '');
      setCustomerName(draft.customerName ?? '');
      setOrderNotes(draft.notes ?? '');
      setSelectedStand(draft.standNumber ?? null);
      const restoredItems = orderRecordToCartItems(draft, productsById);
      setCartItems(restoredItems);
      if (draft.couponId) {
        const coupon = initialCoupons.find((c) => c.id === draft.couponId);
        if (coupon) {
          const check = validateCouponForPos(coupon, draft.subtotalRp);
          setAppliedCoupon(check.ok ? check.applied : null);
        } else {
          setAppliedCoupon(null);
        }
      } else {
        setAppliedCoupon(null);
      }
      setDraftsModalOpen(false);
      showNotice(`Draft ${draft.orderNumber} moved back to the cart.`);
    },
    [initialCoupons, productsById, showNotice],
  );

  const handleApplyCouponCode = useCallback(
    (rawCode: string) => {
      const normalized = rawCode.trim().toUpperCase();
      if (!normalized) {
        setAppliedCoupon(null);
        setCouponError('');
        setCouponModalOpen(false);
        return;
      }
      const match = initialCoupons.find((coupon) => coupon.code.toUpperCase() === normalized);
      const result = validateCouponForPos(match, totals.subtotalRp);
      if (!result.ok) {
        setCouponError(result.error);
        return;
      }
      setAppliedCoupon(result.applied);
      setCouponError('');
      setCouponModalOpen(false);
      showNotice(`Coupon ${result.applied.code} applied.`);
    },
    [initialCoupons, showNotice, totals.subtotalRp],
  );

  const handleConfirmCheckout = useCallback(
    async (payments: CheckoutPaymentSubmission[]) => {
      if (checkoutSubmitting) return;
      if (!activeShift) {
        setCheckoutError(
          "The cashier shift isn't open. Open a shift before taking payment.",
        );
        return;
      }

      const paymentInputs = buildPaymentInputs(payments);
      const { paymentSummary, changeRp } = summarizePayments(payments);

      setCheckoutSubmitting(true);
      setCheckoutError('');
      try {
        if (!isOnline) {
          const createdAtIso = new Date().toISOString();
          const receiptPrintData = buildReceiptPrintDataFromOffline({
            outlet: { name: outletName, address: outletAddress, phone: outletPhone },
            orderNumber: 'OFFLINE-TEMP',
            createdAt: createdAtIso,
            cashierName: currentUser?.name,
            orderType,
            deliveryChannel: orderType === 'DELIVERY' ? deliveryChannel : null,
            externalOrderRef: orderType === 'DELIVERY' ? externalOrderRef.trim() || null : null,
            tableLabel: orderStandLabel,
            customerName: customerName.trim(),
            orderNotes: orderNotes.trim(),
            items: cartItems,
            subtotalRp: totals.subtotalRp,
            discountRp: totals.discountRp,
            serviceChargeRp: totals.serviceChargeRp,
            serviceChargePct: activeTaxRule.serviceChargePct,
            taxRp: totals.taxRp,
            taxPct: activeTaxRule.taxPct,
            totalRp: totals.totalRp,
            payments,
            changeRp,
          });
          const offlineItemInputs = toOrderItemInputs(cartItems, {
            includeUnitPriceSnapshot: true,
          });
          const enqueued = await enqueueOfflineOrder({
            orderType,
            deliveryChannel: orderType === 'DELIVERY' ? deliveryChannel : null,
            externalOrderRef: orderType === 'DELIVERY' ? externalOrderRef.trim() || null : null,
            standNumber: orderStandNumber,
            customerName: customerName.trim(),
            couponCode: effectiveCouponCode ?? null,
            notes: orderNotes.trim(),
            items: offlineItemInputs,
            payments: paymentInputs,
          });
          const finalOfflineReceipt = {
            ...receiptPrintData,
            orderNumber: enqueued.localOrderNumber,
          };
          const offlineStationTickets = buildStationTicketsFromOffline({
            orderNumber: enqueued.localOrderNumber,
            createdAt: createdAtIso,
            orderType,
            deliveryChannel: orderType === 'DELIVERY' ? deliveryChannel : null,
            externalOrderRef: orderType === 'DELIVERY' ? externalOrderRef.trim() || null : null,
            tableLabel: orderStandLabel,
            customerName: customerName.trim(),
            orderNotes: orderNotes.trim(),
            // Offline combo components carry no station: resolve them from the catalog so
            // Bar/Dapur still get their backup tickets (PRD G3 + G5).
            items: resolveOfflineComboComponentStations(cartItems, productsById),
          });
          if (activeBridge.isNativeAndroid()) {
            void enqueuePosPaidOrderPrint(
              printQueue,
              activePrinterConfig,
              finalOfflineReceipt,
              offlineStationTickets,
            );
          }
          resetCartState();
          setCheckoutModalOpen(false);
          if (onOfflineEnqueued) {
            onOfflineEnqueued();
          } else {
            setDisplayPendingCount((prev) => prev + 1);
          }
          setOfflineQueueRefreshToken((prev) => prev + 1);
          setReceiptModal({
            mode: 'offline',
            orderNumber: enqueued.localOrderNumber,
            totalRp: totals.totalRp,
            changeRp,
            paymentSummary,
            printData: finalOfflineReceipt,
          });
          return;
        }

        const onlineItemInputs = toOrderItemInputs(cartItems);
        const result = await ordersApi.checkout({
          draftId: activeDraftId,
          orderType,
          deliveryChannel: orderType === 'DELIVERY' ? deliveryChannel : null,
          externalOrderRef: orderType === 'DELIVERY' ? externalOrderRef.trim() || null : null,
          standNumber: orderStandNumber,
          customerName: customerName.trim(),
          couponCode: effectiveCouponCode ?? null,
          notes: orderNotes.trim(),
          items: onlineItemInputs,
          payments: paymentInputs,
        });
        const receiptPrintData = buildReceiptPrintDataFromOrder(
          result.order,
          { name: outletName, address: outletAddress, phone: outletPhone },
          currentUser?.name,
          orderStandLabel,
        );
        if (activeBridge.isNativeAndroid()) {
          const stationTickets = buildStationTicketsFromOrder(
            result.order,
            result.kdsTickets,
            orderStandLabel,
          );
          void enqueuePosPaidOrderPrint(
            printQueue,
            activePrinterConfig,
            receiptPrintData,
            stationTickets,
          );
        }
        resetCartState();
        setCheckoutModalOpen(false);
        setReceiptModal({
          mode: 'online',
          orderNumber: result.order.orderNumber,
          totalRp: result.order.totalRp,
          changeRp,
          paymentSummary,
          hasStockAnomaly: result.hasStockAnomaly,
          negativeStockIngredients: result.negativeStockIngredients,
          printData: receiptPrintData,
        });
        onOrderCompleted?.(result);
        // Paying a resumed draft takes it off the saved list.
        if (activeDraftId) {
          onDraftsChanged?.();
        }
      } catch (err) {
        setCheckoutError(
          err instanceof Error
            ? err.message
            : "Payment couldn't be processed. Check the connection and try again.",
        );
      } finally {
        setCheckoutSubmitting(false);
      }
    },
    [
      activeBridge,
      activeDraftId,
      activePrinterConfig,
      activeShift,
      activeTaxRule.serviceChargePct,
      activeTaxRule.taxPct,
      cartItems,
      checkoutSubmitting,
      currentUser?.name,
      customerName,
      deliveryChannel,
      effectiveCouponCode,
      externalOrderRef,
      isOnline,
      onDraftsChanged,
      onOfflineEnqueued,
      onOrderCompleted,
      orderNotes,
      orderStandLabel,
      orderStandNumber,
      orderType,
      outletAddress,
      outletName,
      outletPhone,
      printQueue,
      productsById,
      resetCartState,
      totals.discountRp,
      totals.serviceChargeRp,
      totals.subtotalRp,
      totals.taxRp,
      totals.totalRp,
    ],
  );

  const handleConfirmVoidRefund = useCallback(
    async (input: VoidRefundSubmission) => {
      if (!voidRefundOrder || voidSubmitting) return;
      setVoidSubmitting(true);
      setVoidError('');
      try {
        await ordersApi.voidRefund(voidRefundOrder.id, input);
        const orderNumber = voidRefundOrder.orderNumber;
        const wasZeroAmount = voidRefundOrder.totalRp === 0;
        setVoidRefundOrder(null);
        setHistoryRefreshToken((prev) => prev + 1);
        if (reopenHistoryAfterVoidRef.current) {
          reopenHistoryAfterVoidRef.current = false;
          setHistoryModalOpen(true);
        }
        if (onCatalogRefreshNeeded) {
          onCatalogRefreshNeeded();
        } else {
          onShiftChanged?.();
        }
        showNotice(
          wasZeroAmount
            ? `Order ${orderNumber} voided.`
            : `Order ${orderNumber} voided and refunded.`,
        );
      } catch (err) {
        setVoidError(
          err instanceof ApiError
            ? err.message
            : "Couldn't process the void and refund.",
        );
      } finally {
        setVoidSubmitting(false);
      }
    },
    [onCatalogRefreshNeeded, onShiftChanged, showNotice, voidRefundOrder, voidSubmitting],
  );

  const displayOutlet = outletName.trim().length > 0 ? outletName.trim() : APP_NAME;
  const displayCashier = currentUser?.name ?? 'Cashier';
  const isOwner = currentUser?.role === 'OWNER';

  // Drafts and History sit in the Bill header; Shift, Printer and Sign out in the profile menu.
  const openDrafts = () => {
    if (onOpenDrafts) {
      onOpenDrafts();
    } else {
      setDraftsModalOpen(true);
    }
  };
  const openHistory = () => {
    if (onOpenHistory) {
      onOpenHistory();
    } else {
      setHistoryModalOpen(true);
    }
  };
  const openShift = () => {
    if (onOpenShift) {
      onOpenShift();
    } else {
      setShiftModalOpen(true);
    }
  };
  const openOfflineQueue = () => {
    setOfflineQueueRefreshToken((prev) => prev + 1);
    setOfflineQueueModalOpen(true);
  };
  const openPrinter = () => setPrinterModalOpen(true);
  // The toast's button does its job and takes the toast away.
  const handleNoticeAction = () => {
    const action = notice?.action;
    dismissNotice();
    action?.onClick();
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-canvas)] lg:h-screen lg:overflow-hidden">
      <a href="#main-content" className="skip-link">
        Skip to menu
      </a>

      {/* The top bar spans the page; below it one row holds the catalog and the cart. */}
      <PosTopBar
        outletName={displayOutlet}
        outletLogoUrl={outletLogoUrl}
        cashierName={displayCashier}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        qrQueueCount={qrQueueCount}
        qrDrawerOpen={qrDrawerOpen}
        qrTriggerRef={qrTriggerRef}
        onOpenQrQueue={() => setQrDrawerOpen(true)}
        readyOrdersCount={readyOrders.length}
        readyDrawerOpen={readyDrawerOpen}
        readyTriggerRef={readyTriggerRef}
        onOpenReadyOrders={() => setReadyDrawerOpen(true)}
        isOnline={isOnline}
        pendingOfflineCount={displayPendingCount}
        syncingOutbox={syncingOutbox}
        onOpenOfflineQueue={openOfflineQueue}
        onSwitchCashier={() => {
          if (onRequestSwitchPin) {
            onRequestSwitchPin();
          } else {
            setSwitchPinOpen(true);
          }
        }}
        onOpenShift={openShift}
        onOpenPrinter={openPrinter}
        onOpenHistory={openHistory}
        onLogout={onLogout}
      />

      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <CatalogPanel
          categories={normalizedCatalog.categories}
          products={filteredProducts}
          totalActiveProductCount={normalizedCatalog.products.length}
          selectedCategoryId={activeCategoryId}
          onSelectCategory={setSelectedCategoryId}
          highlightChips={highlightChips}
          categoryColumn={categoryColumn}
          searchQuery={searchQuery}
          onClearSearch={() => setSearchQuery('')}
          orderType={orderType}
          deliveryChannel={deliveryChannel}
          channelMarkupPct={activeChannelConfig?.defaultMarkupPct ?? 0}
          qtyByProductId={qtyByProductId}
          loading={catalogLoading}
          error={catalogError}
          onRetry={() => onRetryCatalog?.()}
          isOwner={isOwner}
          onOpenAdmin={() => navigate('/admin/menu')}
          onSelectProduct={handleSelectProduct}
        />

        {/* Right column: unified cart and pay (AUD-01) */}
        <CartPanel
          orderType={orderType}
          onOrderTypeChange={handleOrderTypeChange}
          deliveryChannel={deliveryChannel}
          onDeliveryChannelChange={handleDeliveryChannelChange}
          deliveryChannels={normalizedCatalog.deliveryChannels}
          externalOrderRef={externalOrderRef}
          onExternalOrderRefChange={setExternalOrderRef}
          selectedStand={selectedStand}
          onOpenStandPicker={() => setStandModalOpen(true)}
          standRequired={standRequired}
          customerName={customerName}
          onOpenCustomerModal={() => {
            setCustomerDraft(customerName);
            setCustomerModalOpen(true);
          }}
          orderNumberLabel={activeDraftId ? 'Active draft' : 'New order'}
          orderNotes={orderNotes}
          onOpenOrderNotes={() => {
            setOrderNotesDraft(orderNotes);
            setOrderNotesModalOpen(true);
          }}
          onRequestClearCart={() => setClearConfirmOpen(true)}
          items={cartItems}
          comboComponentQtysByProductId={comboComponentQtysByProductId}
          productImageById={productImageById}
          onDecrementQty={handleDecrementQty}
          onIncrementQty={handleIncrementQty}
          onOpenQtyNumpad={(item) => {
            setQtyEditItem(item);
            setQtyInputValue(String(item.qty));
          }}
          onEditItem={(item, editButton) => {
            if (item.isCustom) {
              setCustomItemModalState({ existingItem: item });
              return;
            }
            if (item.productId) {
              const product = productsById.get(item.productId);
              if (product && hasVariantChoices(product)) {
                if (product.isAvailable) {
                  openOptionsPanel(product, item, editButton);
                  return;
                }
                // The panel never shows a sold-out menu (it would close at once), so the line gets
                // the note editor a plain line has, and the notice says why that is all it offers.
                showNotice(`"${product.name}" is sold out, so only its note can be changed.`);
              }
            }
            setEditItemTarget(item);
            setEditItemNoteDraft(item.notes);
          }}
          onDeleteItem={handleDeleteItem}
          totals={totals}
          taxRule={activeTaxRule}
          appliedCouponCode={appliedCoupon?.code ?? null}
          appliedCouponMinSubtotalRp={appliedCoupon?.minSubtotalRp ?? null}
          isCouponBelowMinimum={isCouponBelowMinimum}
          onOpenCoupon={() => {
            setCouponCodeDraft(appliedCoupon?.code ?? '');
            setCouponError('');
            setCouponModalOpen(true);
          }}
          onRemoveCoupon={() => setAppliedCoupon(null)}
          onSaveDraft={() => void handleSaveDraftClick()}
          savingDraft={savingDraft}
          draftCount={draftCount}
          onOpenDrafts={openDrafts}
          onOpenQrTable={() => setQrTableModalOpen(true)}
          onOpenCheckout={() => {
            if (cartItems.length === 0) return;
            if (blockedByOpenOptionsPanel()) return;
            if (standRequired) {
              setStandModalOpen(true);
              return;
            }
            if (onOpenCheckout) {
              onOpenCheckout({
                items: cartItems,
                orderType,
                deliveryChannel,
                externalOrderRef,
                selectedStand,
                customerName,
                orderNotes,
                appliedCoupon: isCouponEligible ? appliedCoupon : null,
                totals,
              });
              return;
            }
            if (!activeShift) {
              showNotice(
                "The cashier shift isn't open. Open a shift before taking payment.",
              );
              setShiftModalOpen(true);
              return;
            }
            setCheckoutError('');
            setCheckoutModalOpen(true);
          }}
        />
      </div>

      {undoToast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(20px+env(safe-area-inset-bottom))] left-4 z-40 flex max-w-md items-center gap-3 rounded-[var(--radius-md)] bg-[var(--color-ink)] px-4 py-2.5 text-body text-[var(--color-on-ink)] shadow-[var(--shadow-modal)]"
        >
          <span>{undoToast.item.name} removed from cart.</span>
          <button
            type="button"
            onClick={handleUndoDelete}
            className="pressable inline-flex min-h-[48px] shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--color-ink-hover)] px-3 font-bold text-[var(--color-on-ink)] focus-visible:outline-[var(--color-on-ink)]"
          >
            Undo
          </button>
        </div>
      ) : notice ? (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-[calc(20px+env(safe-area-inset-bottom))] left-4 z-40 max-w-md rounded-[var(--radius-md)] bg-[var(--color-ink)] px-4 text-body font-semibold text-[var(--color-on-ink)] shadow-[var(--shadow-modal)] ${
            notice.action ? 'flex items-center gap-3 py-2.5' : 'py-3'
          }`}
        >
          {notice.action ? (
            <>
              <span>{notice.message}</span>
              <button
                type="button"
                onClick={handleNoticeAction}
                className="pressable inline-flex min-h-[48px] shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--color-ink-hover)] px-3 font-bold text-[var(--color-on-ink)] focus-visible:outline-[var(--color-on-ink)]"
              >
                {notice.action.label}
              </button>
            </>
          ) : (
            notice.message
          )}
        </div>
      ) : null}

      <ReadyOrdersDrawer
        open={readyDrawerOpen}
        onClose={() => setReadyDrawerOpen(false)}
        triggerRef={readyTriggerRef}
        ready={readyOrders}
        inKitchen={inKitchenOrders}
        offline={activeOrdersOffline}
        completingIds={completingIds}
        errorById={completeErrorById}
        onComplete={(order) => void handleCompleteReadyOrder(order)}
      />

      <QrQueueDrawer
        open={qrDrawerOpen}
        onClose={() => setQrDrawerOpen(false)}
        triggerRef={qrTriggerRef}
        pendingOrders={qrQueuePendingOrders}
        loading={qrQueueLoading}
        error={qrQueueError}
        isOnline={isOnline}
        chimeMuted={qrChimeMuted}
        onToggleChime={() => onToggleQrChime?.()}
        onRefresh={() => onRefreshQrQueue?.()}
        onLoadProof={onLoadQrProof}
        onConfirmOrder={
          onConfirmQrOrder
            ? async (orderId, opts) => {
                const pendingMeta = qrQueuePendingOrders.find((o) => o.id === orderId);
                const result = await onConfirmQrOrder(orderId, opts);
                if (result && 'order' in result && activeBridge.isNativeAndroid()) {
                  const receiptPrintData = buildReceiptPrintDataFromOrder(
                    result.order,
                    { name: outletName, address: outletAddress, phone: outletPhone },
                    currentUser?.name,
                    pendingMeta?.tableLabel ?? null,
                  );
                  const stationTickets = buildStationTicketsFromOrder(
                    result.order,
                    result.kdsTickets,
                    pendingMeta?.tableLabel ?? null,
                  );
                  void enqueuePosPaidOrderPrint(
                    printQueue,
                    activePrinterConfig,
                    receiptPrintData,
                    stationTickets,
                  );
                }
                return result;
              }
            : async () => {
                throw new Error("The QR confirmation service isn't connected.");
              }
        }
        onRejectOrder={
          onRejectQrOrder ??
          (async () => {
            throw new Error("The QR rejection service isn't connected.");
          })
        }
      />

      <CustomItemModal
        open={customItemModalState !== null}
        initialItem={customItemInitial}
        onClose={() => setCustomItemModalState(null)}
        onSave={handleSaveCustomItem}
      />

      <StandPickerModal
        open={standModalOpen}
        standCount={standCount}
        selectedStand={selectedStand}
        busyStands={busyStands}
        onSelect={(stand) => {
          setSelectedStand(stand);
          setStandModalOpen(false);
        }}
        onClose={() => setStandModalOpen(false)}
      />

      {/* A menu with options, or ✎ on a line with options: the options popup over the screen. */}
      {optionsPanel ? (
        <OptionsPanel
          key={optionsPanel.session}
          product={livePanelProduct ?? optionsPanel.product}
          productsById={productsById}
          orderType={orderType}
          deliveryChannel={deliveryChannel}
          channelMarkupPct={activeChannelConfig?.defaultMarkupPct ?? 0}
          existingItem={editingLine ?? optionsPanel.existingItem ?? null}
          onClose={closeOptionsPanel}
          onSave={handleSaveVariantCombo}
        />
      ) : null}

      <CheckoutModal
        open={checkoutModalOpen}
        totalRp={totals.totalRp}
        orderType={orderType}
        deliveryChannel={deliveryChannel}
        initialMethod={resolveDefaultPaymentMethod(orderType, deliveryChannel)}
        qrisImageUrl={outletQrisUrl}
        isOnline={isOnline}
        submitting={checkoutSubmitting}
        error={checkoutError}
        onClose={() => setCheckoutModalOpen(false)}
        onConfirm={handleConfirmCheckout}
      />

      <ShiftModal
        open={shiftModalOpen}
        isOnline={isOnline}
        activeShift={activeShift}
        shiftSummary={shiftSummary}
        cashMovements={cashMovements}
        cashierName={displayCashier}
        onClose={() => setShiftModalOpen(false)}
        onOpenShift={async (openingCashRp) => {
          if (onOpenShiftSubmit) {
            await onOpenShiftSubmit(openingCashRp);
          } else {
            await shiftsApi.open(openingCashRp);
            onShiftChanged?.();
          }
          showNotice('Cashier shift opened.');
        }}
        onRecordCashMovement={async (payload) => {
          if (onCashMovementSubmit) {
            await onCashMovementSubmit(payload);
          } else {
            await shiftsApi.recordCashMovement(payload);
            onShiftChanged?.();
          }
        }}
        onCloseShift={async (actualCashRp, notes) => {
          const closed = onCloseShiftSubmit
            ? await onCloseShiftSubmit(actualCashRp, notes)
            : (await shiftsApi.close(actualCashRp, notes)).shift;
          if (!onCloseShiftSubmit) {
            onShiftChanged?.();
          }
          showNotice(
            `Shift closed. Expected ${formatRupiah(closed.expectedCashRp ?? 0)}, counted ${formatRupiah(closed.actualCashRp ?? actualCashRp)}, difference ${formatRupiah(closed.varianceRp ?? 0)}.`,
          );
          return closed;
        }}
      />

      <SwitchPinModal
        open={switchPinOpen}
        activeCashierName={displayCashier}
        isOnline={isOnline}
        onClose={() => setSwitchPinOpen(false)}
        onSwitched={(nextUser) => {
          onUserSwitched?.(nextUser);
          showNotice(`${nextUser.name} is now the active cashier.`);
        }}
      />

      <DraftsModal
        open={draftsModalOpen}
        isOnline={isOnline}
        onClose={() => setDraftsModalOpen(false)}
        onResumeDraft={handleResumeDraft}
        onDraftsCounted={onDraftsCounted}
        onDraftDeleted={(deletedId) => {
          if (activeDraftId === deletedId) {
            setActiveDraftId(undefined);
          }
          showNotice('Draft deleted.');
          onDraftsChanged?.();
        }}
      />

      <OfflineQueueModal
        open={offlineQueueModalOpen}
        isOnline={isOnline}
        syncing={syncingOutbox}
        refreshToken={offlineQueueRefreshToken}
        onClose={() => setOfflineQueueModalOpen(false)}
        onSyncNow={() => onSyncOutbox?.()}
        onQueueChanged={() => {
          if (onOfflineEnqueued) {
            onOfflineEnqueued();
          } else {
            void getPendingOfflineOrders()
              .then((items) => setDisplayPendingCount(items.length))
              .catch(() => undefined);
          }
          setOfflineQueueRefreshToken((prev) => prev + 1);
        }}
      />

      <VoidRefundModal
        open={voidRefundOrder !== null}
        orderNumber={voidRefundOrder?.orderNumber ?? ''}
        totalRp={voidRefundOrder?.totalRp ?? 0}
        defaultRefundMethod={
          (voidRefundOrder?.payments[0]?.method as PaymentMethod | undefined) ?? 'CASH'
        }
        isOnline={isOnline}
        hasActiveShift={Boolean(activeShift)}
        submitting={voidSubmitting}
        error={voidError}
        onClose={() => {
          setVoidRefundOrder(null);
          setVoidError('');
          if (reopenHistoryAfterVoidRef.current) {
            reopenHistoryAfterVoidRef.current = false;
            setHistoryModalOpen(true);
          }
        }}
        onSubmit={handleConfirmVoidRefund}
      />

      <PosInlineModals
        orderType={orderType}
        isOnline={isOnline}
        qtyEditItem={qtyEditItem}
        qtyInputValue={qtyInputValue}
        onQtyInputChange={setQtyInputValue}
        onQtySubmit={handleSubmitQtyNumpad}
        onCloseQtyModal={() => {
          setQtyEditItem(null);
          setQtyInputValue('');
        }}
        customerModalOpen={customerModalOpen}
        customerDraft={customerDraft}
        onCustomerDraftChange={setCustomerDraft}
        onSaveCustomer={() => {
          setCustomerName(customerDraft.trim());
          setCustomerModalOpen(false);
        }}
        onCloseCustomerModal={() => setCustomerModalOpen(false)}
        orderNotesModalOpen={orderNotesModalOpen}
        orderNotesDraft={orderNotesDraft}
        onOrderNotesDraftChange={setOrderNotesDraft}
        onSaveOrderNotes={() => {
          setOrderNotes(orderNotesDraft.trim());
          setOrderNotesModalOpen(false);
        }}
        onCloseOrderNotesModal={() => setOrderNotesModalOpen(false)}
        editItemTarget={editItemTarget}
        editItemNoteDraft={editItemNoteDraft}
        onEditItemNoteDraftChange={setEditItemNoteDraft}
        onSaveItemNote={() => {
          if (editItemTarget) {
            setCartItems((prev) =>
              prev.map((item) =>
                item.lineId === editItemTarget.lineId
                  ? { ...item, notes: editItemNoteDraft.trim() }
                  : item,
              ),
            );
          }
          setEditItemTarget(null);
        }}
        onCloseEditItemModal={() => setEditItemTarget(null)}
        clearConfirmOpen={clearConfirmOpen}
        onConfirmClearCart={() => {
          setCartItems([]);
          setAppliedCoupon(null);
          setOrderNotes('');
          setActiveDraftId(undefined);
          setSelectedStand(null);
          setClearConfirmOpen(false);
        }}
        onCloseClearConfirm={() => setClearConfirmOpen(false)}
        couponModalOpen={couponModalOpen}
        coupons={initialCoupons}
        appliedCoupon={appliedCoupon}
        couponCodeDraft={couponCodeDraft}
        couponError={couponError}
        onCouponCodeDraftChange={(val) => {
          setCouponCodeDraft(val);
          setCouponError('');
        }}
        onApplyCoupon={handleApplyCouponCode}
        onRemoveCoupon={() => {
          setAppliedCoupon(null);
          setCouponCodeDraft('');
          setCouponError('');
          setCouponModalOpen(false);
        }}
        onCloseCouponModal={() => setCouponModalOpen(false)}
        qrTableModalOpen={qrTableModalOpen}
        tables={initialTables}
        onCloseQrTableModal={() => setQrTableModalOpen(false)}
        historyModalOpen={historyModalOpen}
        historyRefreshToken={historyRefreshToken}
        onCloseHistoryModal={() => setHistoryModalOpen(false)}
        onRequestVoidRefund={(order) => {
          reopenHistoryAfterVoidRef.current = true;
          setHistoryModalOpen(false);
          setVoidError('');
          setVoidRefundOrder(order);
        }}
        receiptModal={receiptModal}
        onCloseReceiptModal={() => setReceiptModal(null)}
        onReprintReceipt={(receipt) => {
          if (activeBridge.isNativeAndroid()) {
            if (
              activePrinterConfig.receipt.enabled &&
              activePrinterConfig.receipt.macAddress.trim() &&
              receipt.printData
            ) {
              void enqueuePosPaidOrderPrint(
                printQueue,
                {
                  ...activePrinterConfig,
                  bar: { ...activePrinterConfig.bar, enabled: false },
                  kitchen: { ...activePrinterConfig.kitchen, enabled: false },
                },
                receipt.printData,
                [],
              );
              showNotice(
                `Receipt ${receipt.orderNumber} sent to the cashier printer again.`,
              );
            } else {
              showNotice(
                "No printer connected. Set one up in Bluetooth printer.",
              );
            }
            return;
          }
          if (receipt.printData) {
            openBrowserReceiptPrint(receipt.printData, activePrinterConfig.paperWidth);
          }
          showNotice(
            `Reprinting receipt ${receipt.orderNumber} needs the Android app for Bluetooth printing.`,
          );
        }}
      />

      <PrinterModal
        open={printerModalOpen}
        onClose={() => setPrinterModalOpen(false)}
        bridge={activeBridge}
        printQueue={printQueue}
        config={activePrinterConfig}
        failedJobs={failedPrintJobs}
        outletName={outletName}
        onSaveConfig={handleSavePrinterConfig}
        onRetryJob={(jobId) => {
          void printQueue.retryJob(jobId);
        }}
        onDismissJob={(jobId) => {
          printQueue.dismissFailedJob(jobId);
        }}
      />

      <PrintErrorToast
        failedJobs={failedPrintJobs}
        onRetry={(jobId) => {
          void printQueue.retryJob(jobId);
        }}
        onDismiss={(jobId) => {
          printQueue.dismissFailedJob(jobId);
        }}
        onDismissAll={() => {
          printQueue.dismissAllFailedJobs();
        }}
      />
    </div>
  );
}

export interface PosPageProps {
  currentUser: PublicUserDto;
  outletName?: string;
  onUserSwitched?: (user: PublicUserDto) => void;
  onLogout: () => void;
  /** The shift saved with the offline session, used while the shift check can't reach the server. */
  offlineShift?: ShiftDto | null;
}

export function PosPage({
  currentUser,
  outletName = '',
  onUserSwitched,
  onLogout,
  offlineShift = null,
}: PosPageProps) {
  const [catalog, setCatalog] = useState<CatalogResponseDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeShift, setActiveShift] = useState<ShiftDto | null>(null);
  const [shiftSummary, setShiftSummary] = useState<ShiftSummaryDto | null>(null);
  const [cashMovements, setCashMovements] = useState<CashMovementDto[]>([]);
  const [tables, setTables] = useState<TableDto[]>([]);
  const [coupons, setCoupons] = useState<CouponDto[]>([]);
  const [outletAddress, setOutletAddress] = useState('');
  const [outletLogoUrl, setOutletLogoUrl] = useState<string | null>(null);
  const [outletQrisUrl, setOutletQrisUrl] = useState<string | null>(null);
  const [outletPhone, setOutletPhone] = useState('');
  const [standCount, setStandCount] = useState(readCachedStandCount);
  const [printerConfig, setPrinterConfig] = useState<PrinterConfig>(() =>
    loadDevicePrinterConfig(),
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [draftCount, setDraftCount] = useState(0);
  const [draftStands, setDraftStands] = useState<HeldDraftStand[]>([]);
  const [syncingOutbox, setSyncingOutbox] = useState(false);
  const [qrPendingOrders, setQrPendingOrders] = useState<QrQueuePendingOrderDto[]>([]);
  const [qrQueueLoading, setQrQueueLoading] = useState(false);
  const [qrQueueError, setQrQueueError] = useState<string | null>(null);
  // Null until the first load; a failed load keeps the last list.
  const [activeOrders, setActiveOrders] = useState<ActiveOrdersDto | null>(null);
  const [externalNotice, setExternalNotice] = useState<{ id: number; message: string } | null>(
    null,
  );
  const qrChime = useChimePreference();
  const qrChimePlayRef = useRef(qrChime.play);
  qrChimePlayRef.current = qrChime.play;
  const noticeSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const qrLoadSeqRef = useRef(0);
  const activeOrdersSeqRef = useRef(0);
  const activeOrdersTimerRef = useRef<number | null>(null);
  const hasLoadedRef = useRef(false);
  const prevSseConnectedRef = useRef(false);
  const mountSyncStartedRef = useRef(false);
  // A ref, so a new shift object from the parent never reloads the screen.
  const offlineShiftRef = useRef(offlineShift);
  offlineShiftRef.current = offlineShift;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (activeOrdersTimerRef.current !== null) {
        window.clearTimeout(activeOrdersTimerRef.current);
        activeOrdersTimerRef.current = null;
      }
    };
  }, []);

  const emitNotice = useCallback((message: string) => {
    if (!isMountedRef.current) return;
    noticeSeqRef.current += 1;
    setExternalNotice({ id: noticeSeqRef.current, message });
  }, []);

  const refreshPendingCount = useCallback(async () => {
    try {
      const pending = await getPendingOfflineOrders();
      if (isMountedRef.current) {
        setPendingOfflineCount(pending.length);
      }
      return pending.length;
    } catch {
      if (isMountedRef.current) {
        setPendingOfflineCount(0);
      }
      return 0;
    }
  }, []);

  // A failed count (offline, server down) keeps the last known number.
  const refreshDraftCount = useCallback(async () => {
    try {
      const res = await ordersApi.listDrafts();
      if (isMountedRef.current) {
        setDraftCount(res.drafts.length);
        setDraftStands(heldDraftStands(res.drafts));
      }
    } catch {
      // Abaikan: badge tetap memakai jumlah terakhir
    }
  }, []);

  const refreshShiftState = useCallback(async () => {
    try {
      const res = await shiftsApi.getActive();
      saveOfflineSession({ activeShift: res.shift });
      if (!isMountedRef.current) return;
      setActiveShift(res.shift);
      setShiftSummary(res.summary);
      setCashMovements(res.cashMovements ?? []);
    } catch {
      // Abaikan kegagalan penyegaran sementara
    }
  }, []);

  const refreshQrQueue = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++qrLoadSeqRef.current;
    if (!opts?.silent) {
      setQrQueueLoading(true);
    }
    try {
      const res = await posQrApi.getQueue();
      if (!isMountedRef.current || seq !== qrLoadSeqRef.current) return;
      setQrPendingOrders(res.pendingOrders);
      setQrQueueError(null);
    } catch (err) {
      if (!isMountedRef.current || seq !== qrLoadSeqRef.current) return;
      setQrQueueError(
        err instanceof ApiError ? err.message : "Couldn't load the QR queue.",
      );
    } finally {
      if (isMountedRef.current && seq === qrLoadSeqRef.current) {
        setQrQueueLoading(false);
      }
    }
  }, []);

  // A failed load (offline, server down) keeps the last list; only the newest request lands.
  const refreshActiveOrders = useCallback(async () => {
    const seq = ++activeOrdersSeqRef.current;
    try {
      const res = await ordersApi.listActive();
      if (!isMountedRef.current || seq !== activeOrdersSeqRef.current) return;
      setActiveOrders(res);
    } catch {
      // Keep the last list.
    }
  }, []);

  // Every kitchen ticket change and every order change asks for the list again, and a busy
  // kitchen sends several in a row: one load runs 300 ms after the last of them.
  const scheduleActiveOrdersRefresh = useCallback(() => {
    if (activeOrdersTimerRef.current !== null) {
      window.clearTimeout(activeOrdersTimerRef.current);
    }
    activeOrdersTimerRef.current = window.setTimeout(() => {
      activeOrdersTimerRef.current = null;
      void refreshActiveOrders();
    }, ACTIVE_ORDERS_DEBOUNCE_MS);
  }, [refreshActiveOrders]);

  // Resolves true when this load reached the server with the catalog request.
  const loadPosData = useCallback(
    async (options?: { silent?: boolean }): Promise<boolean> => {
      const loadSeq = ++loadSeqRef.current;
      const isStale = () => !isMountedRef.current || loadSeq !== loadSeqRef.current;
      const isSilent = options?.silent === true;

      if (!isSilent && !hasLoadedRef.current) {
        setLoading(true);
      }
      setError(null);
      await refreshPendingCount();
      if (isStale()) return false;

      const [catalogRes, shiftRes, tablesRes, couponsRes] = await Promise.allSettled([
        catalogApi.getCatalog(false),
        shiftsApi.getActive(),
        catalogApi.listTables(false),
        catalogApi.listCoupons(false),
      ]);
      if (isStale()) return false;

      const priorCached = await getCachedCatalogSnapshot().catch(() => null);
      if (isStale()) return false;

      const mergedTables =
        tablesRes.status === 'fulfilled'
          ? tablesRes.value.tables
          : priorCached?.tables;
      const mergedCoupons =
        couponsRes.status === 'fulfilled'
          ? couponsRes.value.coupons
          : priorCached?.coupons;

      if (mergedTables) {
        setTables(mergedTables);
      }
      if (mergedCoupons) {
        setCoupons(mergedCoupons);
      }
      if (shiftRes.status === 'fulfilled') {
        setActiveShift(shiftRes.value.shift);
        setShiftSummary(shiftRes.value.summary);
        setCashMovements(shiftRes.value.cashMovements ?? []);
        saveOfflineSession({ activeShift: shiftRes.value.shift });
      } else if (isOfflineFailure(shiftRes.reason)) {
        // Server unreachable: keep the shift already on screen, else the one saved offline.
        setActiveShift((current) => current ?? offlineShiftRef.current ?? null);
      }

      if (catalogRes.status === 'fulfilled') {
        hasLoadedRef.current = true;
        setCatalog(catalogRes.value);
        setIsOnline(true);
        try {
          await cacheCatalogSnapshot({
            categories: catalogRes.value.categories,
            products: catalogRes.value.products,
            deliveryChannels: catalogRes.value.deliveryChannels,
            taxRules: catalogRes.value.taxRules,
            ...(mergedTables !== undefined ? { tables: mergedTables } : {}),
            ...(mergedCoupons !== undefined ? { coupons: mergedCoupons } : {}),
          });
        } catch {
          // Kegagalan cache lokal tidak menghalangi kasir bekerja saat online
        }
        if (isStale()) return false;
        setLoading(false);
        return true;
      }

      if (priorCached) {
        hasLoadedRef.current = true;
        setCatalog({
          categories: priorCached.categories,
          products: priorCached.products,
          deliveryChannels: priorCached.deliveryChannels,
          taxRules: priorCached.taxRules,
        });
        setIsOnline(false);
        setLoading(false);
        return false;
      }

      if (isSilent && hasLoadedRef.current) {
        setIsOnline(false);
        setLoading(false);
        return false;
      }

      const reason = catalogRes.reason;
      setError(
        reason instanceof ApiError
          ? reason.message
          : 'Check your connection, then reload the catalog.',
      );
      setLoading(false);
      return false;
    },
    [refreshPendingCount],
  );

  const handleSyncOutbox = useCallback(async (): Promise<FlushOfflineOutboxResult> => {
    setSyncingOutbox(true);
    try {
      const result = await syncOfflineOutboxBatched();
      await refreshPendingCount();
      if (!isMountedRef.current) return result;
      if (result.syncedCount > 0) {
        await loadPosData({ silent: true });
      }
      if (result.error && result.syncedCount > 0) {
        emitNotice(
          `Synced ${countLabel(result.syncedCount, 'order')}; ${result.failedCount} failed: ${result.error}`,
        );
      } else if (result.error) {
        emitNotice(
          `Sync failed (${countLabel(result.failedCount, 'order')} on hold): ${result.error}`,
        );
      } else if (result.failedCount > 0) {
        emitNotice(
          `${countLabel(result.syncedCount, 'order')} synced, ${result.failedCount} to review.`,
        );
      } else if (result.syncedCount > 0) {
        emitNotice(`${countLabel(result.syncedCount, 'offline order')} synced.`);
      }
      return result;
    } finally {
      if (isMountedRef.current) {
        setSyncingOutbox(false);
      }
    }
  }, [emitNotice, loadPosData, refreshPendingCount]);

  useEffect(() => {
    // Orders queued offline (before a reload or a fresh sign-in) sync once the first load
    // reaches the server; afterwards the online event and the queue modal take over.
    void loadPosData().then(async (reachedServer) => {
      if (!reachedServer || mountSyncStartedRef.current || !isMountedRef.current) return;
      mountSyncStartedRef.current = true;
      if ((await refreshPendingCount()) > 0 && isMountedRef.current) {
        await handleSyncOutbox();
      }
    });
    void refreshQrQueue();
    void refreshActiveOrders();
    void refreshDraftCount();
    void settingsApi
      .getSettings()
      .then((res) => {
        if (!isMountedRef.current) return;
        setOutletAddress(res.outlet.address ?? '');
        setOutletLogoUrl(res.outlet.logoUrl ?? null);
        setOutletQrisUrl(res.outlet.staticQrisUrl?.trim() || null);
        setOutletPhone(res.outlet.phone ?? '');
        // A settings answer without a valid count keeps the cached one (or the default).
        if (isStandCount(res.outlet.standCount)) {
          setStandCount(res.outlet.standCount);
          writeCachedStandCount(res.outlet.standCount);
        }
        setPrinterConfig(loadDevicePrinterConfig(res.outlet.printerConfig));
      })
      .catch(() => undefined);
  }, [
    handleSyncOutbox,
    loadPosData,
    refreshActiveOrders,
    refreshDraftCount,
    refreshPendingCount,
    refreshQrQueue,
  ]);

  const { connected: sseConnected } = useRealtime(
    isOnline ? '/api/events?channels=pos,catalog' : null,
    {
      'qr.order.pending': (data) => {
        qrChimePlayRef.current();
        const payload =
          typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null;
        const tableLabel =
          payload && typeof payload.tableLabel === 'string' && payload.tableLabel.trim()
            ? payload.tableLabel.trim()
            : '';
        emitNotice(
          tableLabel
            ? `New QR order from ${tableLabel}`
            : 'New QR order',
        );
        void refreshQrQueue({ silent: true });
      },
      'order.updated': () => {
        void refreshQrQueue({ silent: true });
        scheduleActiveOrdersRefresh();
      },
      'kds.ticket.updated': () => {
        void refreshQrQueue({ silent: true });
        scheduleActiveOrdersRefresh();
      },
      'catalog.availability.updated': () => {
        void loadPosData({ silent: true });
      },
    },
  );

  useEffect(() => {
    if (sseConnected && !prevSseConnectedRef.current) {
      void refreshQrQueue({ silent: true });
      void refreshActiveOrders();
    }
    prevSseConnectedRef.current = sseConnected;
  }, [sseConnected, refreshQrQueue, refreshActiveOrders]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void refreshQrQueue({ silent: true });
      void refreshActiveOrders();
      void refreshDraftCount();
      void refreshPendingCount().then(async (count) => {
        if (!isMountedRef.current) return;
        if (count > 0) {
          const syncResult = await handleSyncOutbox();
          if (isMountedRef.current && syncResult.syncedCount === 0) {
            await loadPosData({ silent: true });
          }
        } else {
          await loadPosData({ silent: true });
        }
      });
    };
    const handleOffline = () => {
      setIsOnline(false);
      void refreshPendingCount();
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [
    handleSyncOutbox,
    loadPosData,
    refreshActiveOrders,
    refreshDraftCount,
    refreshPendingCount,
    refreshQrQueue,
  ]);

  return (
    <PosWorkspace
      initialCatalog={catalog}
      catalogLoading={loading}
      catalogError={error}
      onRetryCatalog={() => void loadPosData()}
      activeShift={activeShift}
      shiftSummary={shiftSummary}
      cashMovements={cashMovements}
      currentUser={currentUser}
      outletName={outletName}
      outletLogoUrl={outletLogoUrl}
      outletQrisUrl={outletQrisUrl}
      outletAddress={outletAddress}
      outletPhone={outletPhone}
      printerConfig={printerConfig}
      onSavePrinterConfig={(next) => {
        saveDevicePrinterConfig(next);
        setPrinterConfig(next);
      }}
      isOnlineOverride={isOnline}
      pendingOfflineCount={pendingOfflineCount}
      qrQueueCount={qrPendingOrders.length}
      qrQueuePendingOrders={qrPendingOrders}
      qrQueueLoading={qrQueueLoading}
      qrQueueError={qrQueueError}
      qrChimeMuted={qrChime.muted}
      onToggleQrChime={qrChime.toggleMuted}
      onRefreshQrQueue={() => void refreshQrQueue()}
      onLoadQrProof={async (orderId) => {
        const res = await posQrApi.getOrderProof(orderId);
        return res.paymentProofUrl;
      }}
      onConfirmQrOrder={async (orderId, opts) => {
        const result = await posQrApi.confirmOrder(orderId, opts);
        await Promise.all([
          refreshQrQueue({ silent: true }),
          loadPosData({ silent: true }),
        ]);
        if (result.hasStockAnomaly) {
          const names = result.negativeStockIngredients.map((i) => i.name).join(', ');
          emitNotice(
            `Order ${result.order.orderNumber} confirmed as paid (negative stock warning${names ? `: ${names}` : ''}).`,
          );
        } else {
          emitNotice(`Order ${result.order.orderNumber} confirmed as paid.`);
        }
        return result;
      }}
      onRejectQrOrder={async (orderId, reason) => {
        const res = await posQrApi.rejectOrder(orderId, reason);
        await refreshQrQueue({ silent: true });
        emitNotice(`Order ${res.order.orderNumber} rejected.`);
      }}
      activeOrders={activeOrders}
      activeOrdersOffline={!isOnline}
      onCompleteOrder={async (orderId) => {
        await ordersApi.complete(orderId);
        // The order is done: load the list now rather than wait for the event to come back.
        await refreshActiveOrders();
      }}
      onActiveOrdersChanged={() => void refreshActiveOrders()}
      syncingOutbox={syncingOutbox}
      initialTables={tables}
      standCount={standCount}
      initialCoupons={coupons}
      onUserSwitched={onUserSwitched}
      onLogout={onLogout}
      draftCount={draftCount}
      onDraftsCounted={setDraftCount}
      onDraftsChanged={() => void refreshDraftCount()}
      heldDraftStands={draftStands}
      onOrderCompleted={() => void loadPosData({ silent: true })}
      onOfflineEnqueued={() => void refreshPendingCount()}
      onSyncOutbox={() => void handleSyncOutbox()}
      onShiftChanged={() => void refreshShiftState()}
      onCatalogRefreshNeeded={() => void loadPosData({ silent: true })}
      onOpenShiftSubmit={async (openingCashRp) => {
        const res = await shiftsApi.open(openingCashRp);
        saveOfflineSession({ activeShift: res.shift });
        setActiveShift(res.shift);
        setShiftSummary(res.summary);
        setCashMovements([]);
      }}
      onCashMovementSubmit={async (payload) => {
        const res = await shiftsApi.recordCashMovement(payload);
        setShiftSummary(res.summary);
        setCashMovements((prev) => [res.movement, ...prev]);
      }}
      onCloseShiftSubmit={async (actualCashRp, notes) => {
        const res = await shiftsApi.close(actualCashRp, notes);
        // A closed shift must not reopen the cashier screen offline.
        saveOfflineSession({ activeShift: null });
        setActiveShift(null);
        setShiftSummary(null);
        setCashMovements([]);
        return res.shift;
      }}
      externalNotice={externalNotice}
    />
  );
}

export default PosPage;
