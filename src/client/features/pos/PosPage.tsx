import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowsClockwise,
  CashRegister,
  ClockCounterClockwise,
  FloppyDisk,
  Monitor,
  Printer,
  ShieldCheck,
  SignOut,
} from '@phosphor-icons/react';
import { calculateOrderTotals, resolveUnitPriceRp } from '../../../shared/pricing';
import type { DeliveryChannelCode, OrderType, PaymentMethod } from '../../../shared/types';
import {
  ApiError,
  catalogApi,
  ordersApi,
  posFavoritesApi,
  posQrApi,
  settingsApi,
  shiftsApi,
  type CashMovementDto,
  type CashMovementType,
  type CatalogResponseDto,
  type CouponDto,
  type OccupiedTableSummaryDto,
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
import {
  cacheCatalogSnapshot,
  enqueueOfflineOrder,
  flushOfflineOutbox,
  getCachedCatalogSnapshot,
  getPendingOfflineOrders,
  setCachedProductFavorite,
  type FlushOfflineOutboxResult,
  type SyncAck,
} from '../../lib/offlineDb';
import {
  CartPanel,
  type PosCartItem,
  type SelectedCartVariant,
  type SelectedComboComponent,
} from './CartPanel';
import { CatalogPanel, FAVORITES_CATEGORY_ID, type NormalizedPosProduct } from './CatalogPanel';
import {
  CheckoutModal,
  OFFLINE_BLOCKED_METHODS,
  PAYMENT_METHOD_LABELS,
  listPaymentMethods,
  resolveDefaultPaymentMethod,
  type CheckoutPaymentSubmission,
} from './CheckoutModal';
import { CustomItemModal, type CustomItemSubmission } from './CustomItemModal';
import { DraftsModal } from './DraftsModal';
import { OfflineQueueModal } from './OfflineQueueModal';
import { PosDrawer } from './PosDrawer';
import { PosInlineModals, type ReceiptModalState } from './PosInlineModals';
import { PosRail } from './PosRail';
import { PosTopBar } from './PosTopBar';
import { QrQueueDrawer } from './QrQueueDrawer';
import {
  createLineId,
  findMergeableLineIndex,
  hasVariantChoices,
  normalizeCatalog,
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
import { ShiftModal } from './ShiftModal';
import { SwitchPinModal } from './SwitchPinModal';
import { TablePickerModal } from './TablePickerModal';
import { useBarcodeScanner } from './useBarcodeScanner';
import {
  VariantComboModal,
  type VariantComboSelectionResult,
} from './VariantComboModal';
import { VoidRefundModal, type VoidRefundSubmission } from './VoidRefundModal';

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
          tableId: item.tableId ?? null,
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
  tableId: string | null;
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
  outletAddress?: string;
  outletPhone?: string;
  hardwareBridge?: AndroidHardwareBridge;
  printerConfig?: PrinterConfig;
  onSavePrinterConfig?: (next: PrinterConfig) => void;
  isOnlineOverride?: boolean;
  pendingOfflineCount?: number;
  qrQueueCount?: number;
  qrQueuePendingOrders?: QrQueuePendingOrderDto[];
  qrQueueOccupiedTables?: OccupiedTableSummaryDto[];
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
  onReleaseTable?: (tableId: string) => Promise<void>;
  syncingOutbox?: boolean;
  initialTables?: TableDto[];
  initialCoupons?: CouponDto[];
  onUserSwitched?: (user: PublicUserDto) => void;
  onLogout?: () => void;
  onOpenCustomItem?: () => void;
  onOpenVariantCombo?: (product: NormalizedPosProduct, existingItem?: PosCartItem) => void;
  onOpenTablePicker?: (currentTable: TableDto | null) => void;
  onOpenCheckout?: (context: {
    items: PosCartItem[];
    orderType: OrderType;
    deliveryChannel: DeliveryChannelCode | null;
    externalOrderRef: string;
    selectedTable: TableDto | null;
    customerName: string;
    orderNotes: string;
    appliedCoupon: AppliedPosCoupon | null;
    paymentMethod: PaymentMethod;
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

const DRAWER_ITEM_CLASS =
  'flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-left text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]';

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
  outletAddress = '',
  outletPhone = '',
  hardwareBridge,
  printerConfig,
  onSavePrinterConfig,
  isOnlineOverride,
  pendingOfflineCount = 0,
  qrQueueCount = 0,
  qrQueuePendingOrders = [],
  qrQueueOccupiedTables = [],
  qrQueueLoading = false,
  qrQueueError = null,
  qrChimeMuted = false,
  onToggleQrChime,
  onRefreshQrQueue,
  onLoadQrProof,
  onConfirmQrOrder,
  onRejectQrOrder,
  onReleaseTable,
  syncingOutbox = false,
  initialTables = [],
  initialCoupons = [],
  onUserSwitched,
  onLogout,
  onOpenCustomItem,
  onOpenVariantCombo,
  onOpenTablePicker,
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
    document.title = 'Cashier screen | POS01';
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

  const imageUrlByProductId = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const [id, product] of productsById) {
      map.set(id, product.imageUrl);
    }
    return map;
  }, [productsById]);

  const comboProductIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, product] of productsById) {
      if (product.productType === 'COMBO') ids.add(id);
    }
    return ids;
  }, [productsById]);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  // Stars the cashier changed on this tablet, laid over the catalog's flags until it is refreshed.
  const [favoriteOverrides, setFavoriteOverrides] = useState<Record<string, boolean>>({});
  // Per menu: the last state the server confirmed, the state wanted now, and whether a save runs.
  const favoriteSyncRef = useRef(
    new Map<string, { confirmed: boolean; wanted: boolean; sending: boolean }>(),
  );
  const [compactGrid, setCompactGrid] = useState(false);

  const [orderType, setOrderType] = useState<OrderType>('DINE_IN');
  const [deliveryChannel, setDeliveryChannel] = useState<DeliveryChannelCode | null>(null);
  const [externalOrderRef, setExternalOrderRef] = useState('');

  // The method chosen on the cart's payment tiles; the checkout modal opens on it.
  const paymentMethods = useMemo(
    () => listPaymentMethods(orderType, deliveryChannel),
    [orderType, deliveryChannel],
  );
  const defaultPaymentMethod = resolveDefaultPaymentMethod(orderType, deliveryChannel);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(defaultPaymentMethod);
  // A different order type or delivery channel is a different order: back to its default.
  useEffect(() => {
    setPaymentMethod(resolveDefaultPaymentMethod(orderType, deliveryChannel));
  }, [orderType, deliveryChannel]);
  // QRIS and bank transfer need a connection: while offline, a blocked choice becomes Cash.
  useEffect(() => {
    if (!isOnline && OFFLINE_BLOCKED_METHODS.has(paymentMethod)) {
      setPaymentMethod('CASH');
    }
  }, [isOnline, paymentMethod]);

  const [selectedTable, setSelectedTable] = useState<TableDto | null>(null);
  const hasActiveTables = useMemo(
    () => initialTables.some((table) => table.isActive),
    [initialTables],
  );
  // Dine-in orders must carry a table so KDS tickets and receipts show where to serve.
  // Outlets without any active table keep the old behaviour (no table needed).
  const tableRequired = orderType === 'DINE_IN' && selectedTable === null && hasActiveTables;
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
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const [navOpen, setNavOpen] = useState(false);
  const [qrDrawerOpen, setQrDrawerOpen] = useState(false);
  const [qtyEditItem, setQtyEditItem] = useState<PosCartItem | null>(null);
  const [qtyInputValue, setQtyInputValue] = useState('');
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerDraft, setCustomerDraft] = useState('');
  const [orderNotesModalOpen, setOrderNotesModalOpen] = useState(false);
  const [orderNotesDraft, setOrderNotesDraft] = useState('');
  const [editItemTarget, setEditItemTarget] = useState<PosCartItem | null>(null);
  const [editItemNoteDraft, setEditItemNoteDraft] = useState('');
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [couponModalOpen, setCouponModalOpen] = useState(false);
  const [couponCodeDraft, setCouponCodeDraft] = useState('');
  const [couponError, setCouponError] = useState('');
  const [qrTableModalOpen, setQrTableModalOpen] = useState(false);

  // Interactive Task 6 modal states
  const [variantComboState, setVariantComboState] = useState<{
    product: NormalizedPosProduct;
    existingItem?: PosCartItem;
  } | null>(null);
  const [customItemModalState, setCustomItemModalState] = useState<{
    existingItem?: PosCartItem;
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

  const navTriggerRef = useRef<HTMLButtonElement>(null);
  const qrTriggerRef = useRef<HTMLButtonElement>(null);
  const reopenHistoryAfterVoidRef = useRef(false);

  const showNotice = useCallback((message: string) => {
    setNoticeMessage(message);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNoticeMessage(null);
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

  const resetCartState = useCallback(() => {
    setCartItems([]);
    setAppliedCoupon(null);
    setOrderNotes('');
    setActiveDraftId(undefined);
    setSelectedTable(null);
    setCustomerName('');
    setExternalOrderRef('');
    setPaymentMethod(defaultPaymentMethod);
  }, [defaultPaymentMethod]);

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

  const addProductDirect = useCallback(
    (
      product: NormalizedPosProduct,
      selectedVariants: SelectedCartVariant[],
      comboSelections: SelectedComboComponent[] = [],
    ) => {
      const unitPriceRp = resolveUnitPriceRp(
        product,
        orderType,
        deliveryChannel ?? undefined,
        activeChannelConfig?.defaultMarkupPct,
      );
      const variantsDeltaRp = selectedVariants.reduce((sum, v) => sum + v.priceDeltaRp, 0);

      setCartItems((prev) => {
        const existingIndex = findMergeableLineIndex(prev, product.id, selectedVariants);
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
            selectedVariants,
            comboSelections,
            variantsDeltaRp,
            notes: '',
          },
        ];
      });
    },
    [activeChannelConfig?.defaultMarkupPct, deliveryChannel, orderType],
  );

  const openVariantModal = useCallback(
    (product: NormalizedPosProduct) => {
      if (onOpenVariantCombo) {
        onOpenVariantCombo(product);
      } else {
        setVariantComboState({ product });
      }
    },
    [onOpenVariantCombo],
  );

  const handleSelectProduct = useCallback(
    (product: NormalizedPosProduct) => {
      if (!product.isAvailable) return;
      // A menu with options opens them (Add to cart is in the modal); a plain menu goes straight in.
      if (hasVariantChoices(product)) {
        openVariantModal(product);
        return;
      }
      addProductDirect(product, [], []);
    },
    [addProductDirect, openVariantModal],
  );

  const handleSaveVariantCombo = useCallback(
    (result: VariantComboSelectionResult) => {
      if (!variantComboState) return;
      const { product, existingItem } = variantComboState;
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
      setVariantComboState(null);
    },
    [activeChannelConfig?.defaultMarkupPct, deliveryChannel, orderType, variantComboState],
  );

  const handleSaveCustomItem = useCallback(
    (submission: CustomItemSubmission) => {
      const existing = customItemModalState?.existingItem;
      if (existing) {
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
        return;
      }
      setCartItems((prev) => [
        ...prev,
        {
          lineId: createLineId(),
          productId: null,
          isCustom: true,
          name: submission.name,
          sku: null,
          station: submission.station,
          baseUnitPriceRp: submission.unitPriceRp,
          unitPriceRp: submission.unitPriceRp,
          qty: 1,
          selectedVariants: [],
          comboSelections: [],
          variantsDeltaRp: 0,
          notes: submission.notes,
        },
      ]);
    },
    [customItemModalState],
  );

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

  // A catalog from the server carries the outlet's favorites again: stars changed on this tablet
  // give way to it, except for menus whose save is still running (that tap is newer).
  useEffect(() => {
    setFavoriteOverrides((prev) => {
      const kept: Record<string, boolean> = {};
      for (const [id, value] of Object.entries(prev)) {
        if (favoriteSyncRef.current.has(id)) kept[id] = value;
      }
      return Object.keys(kept).length === Object.keys(prev).length ? prev : kept;
    });
  }, [initialCatalog]);

  const catalogProducts = useMemo(
    () =>
      normalizedCatalog.products.map((product) => {
        const override = favoriteOverrides[product.id];
        return override === undefined || override === product.isFavorite
          ? product
          : { ...product, isFavorite: override };
      }),
    [normalizedCatalog.products, favoriteOverrides],
  );
  const hasFavorites = useMemo(
    () => catalogProducts.some((product) => product.isFavorite),
    [catalogProducts],
  );
  // Favorites cannot stay selected once nothing is a favorite: the grid goes back to every menu.
  const activeCategoryId =
    selectedCategoryId === FAVORITES_CATEGORY_ID && !hasFavorites ? null : selectedCategoryId;
  useEffect(() => {
    if (activeCategoryId !== selectedCategoryId) {
      setSelectedCategoryId(activeCategoryId);
    }
  }, [activeCategoryId, selectedCategoryId]);

  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return catalogProducts.filter((product) => {
      if (activeCategoryId === FAVORITES_CATEGORY_ID) {
        if (!product.isFavorite) return false;
      } else if (activeCategoryId !== null && product.categoryId !== activeCategoryId) {
        return false;
      }
      if (query.length === 0) return true;
      const matchName = product.name.toLowerCase().includes(query);
      const matchSku = product.sku.toLowerCase().includes(query);
      const matchBarcode = product.barcode ? product.barcode.toLowerCase().includes(query) : false;
      return matchName || matchSku || matchBarcode;
    });
  }, [catalogProducts, searchQuery, activeCategoryId]);

  /**
   * Saves the stars of one menu in order: a quick second tap waits for the first save, and a failed
   * save puts the star back to what the server last confirmed. Taps made meanwhile go with it.
   */
  const saveFavorite = useCallback(
    async (productId: string) => {
      const entry = favoriteSyncRef.current.get(productId);
      if (!entry || entry.sending) return;
      entry.sending = true;
      while (entry.wanted !== entry.confirmed) {
        const target = entry.wanted;
        try {
          await posFavoritesApi.setFavorite(productId, target);
          entry.confirmed = target;
          void setCachedProductFavorite(productId, target).catch(() => undefined);
        } catch {
          entry.wanted = entry.confirmed;
          const confirmed = entry.confirmed;
          setFavoriteOverrides((prev) => ({ ...prev, [productId]: confirmed }));
          showNotice('Could not update favorites. Try again.');
        }
      }
      favoriteSyncRef.current.delete(productId);
    },
    [showNotice],
  );

  const handleToggleFavorite = useCallback(
    (product: NormalizedPosProduct) => {
      // The list lives on the server and is never queued: no connection, no change.
      if (!isOnline) return;
      const next = !product.isFavorite;
      setFavoriteOverrides((prev) => ({ ...prev, [product.id]: next }));
      const sync = favoriteSyncRef.current;
      const entry = sync.get(product.id);
      if (entry) {
        entry.wanted = next;
      } else {
        sync.set(product.id, { confirmed: product.isFavorite, wanted: next, sending: false });
      }
      void saveFavorite(product.id);
    },
    [isOnline, saveFavorite],
  );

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
    const payload: PosSaveDraftPayload = {
      draftId: activeDraftId,
      orderType,
      deliveryChannel: orderType === 'DELIVERY' ? deliveryChannel : null,
      externalOrderRef: orderType === 'DELIVERY' ? externalOrderRef.trim() || null : null,
      tableId: orderType === 'DINE_IN' ? (selectedTable?.id ?? null) : null,
      customerName: customerName.trim(),
      couponCode: effectiveCouponCode ?? null,
      notes: orderNotes.trim(),
      items: cartItems,
    };

    if (onSaveDraft) {
      setSavingDraft(true);
      try {
        const result = await onSaveDraft(payload);
        if (result && 'id' in result) {
          setActiveDraftId(result.id);
        }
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
        tableId: payload.tableId,
        customerName: payload.customerName,
        couponCode: payload.couponCode,
        notes: payload.notes,
        items: toOrderItemInputs(payload.items),
      });
      setActiveDraftId(response.draft.id);
      showNotice(`Draft ${response.draft.orderNumber} saved.`);
    } catch (err) {
      showNotice(err instanceof ApiError ? err.message : "Couldn't save the draft.");
    } finally {
      setSavingDraft(false);
    }
  }, [
    activeDraftId,
    cartItems,
    customerName,
    deliveryChannel,
    effectiveCouponCode,
    externalOrderRef,
    isOnline,
    onSaveDraft,
    orderNotes,
    orderType,
    savingDraft,
    selectedTable?.id,
    showNotice,
  ]);

  const handleResumeDraft = useCallback(
    (draft: OrderRecordDto) => {
      setActiveDraftId(draft.id);
      setOrderType(draft.orderType);
      setDeliveryChannel(draft.orderType === 'DELIVERY' ? draft.deliveryChannel : null);
      setExternalOrderRef(draft.externalOrderRef ?? '');
      setCustomerName(draft.customerName ?? '');
      setOrderNotes(draft.notes ?? '');
      setSelectedTable(
        draft.tableId ? (initialTables.find((t) => t.id === draft.tableId) ?? null) : null,
      );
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
    [initialCoupons, initialTables, productsById, showNotice],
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
            tableLabel: orderType === 'DINE_IN' ? (selectedTable?.label ?? null) : null,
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
            tableId: orderType === 'DINE_IN' ? (selectedTable?.id ?? null) : null,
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
            tableLabel: orderType === 'DINE_IN' ? (selectedTable?.label ?? null) : null,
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
          tableId: orderType === 'DINE_IN' ? (selectedTable?.id ?? null) : null,
          customerName: customerName.trim(),
          couponCode: effectiveCouponCode ?? null,
          notes: orderNotes.trim(),
          items: onlineItemInputs,
          payments: paymentInputs,
        });
        const onlineTableLabel =
          orderType === 'DINE_IN' ? (selectedTable?.label ?? null) : null;
        const receiptPrintData = buildReceiptPrintDataFromOrder(
          result.order,
          { name: outletName, address: outletAddress, phone: outletPhone },
          currentUser?.name,
          onlineTableLabel,
        );
        if (activeBridge.isNativeAndroid()) {
          const stationTickets = buildStationTicketsFromOrder(
            result.order,
            result.kdsTickets,
            onlineTableLabel,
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
      onOfflineEnqueued,
      onOrderCompleted,
      orderNotes,
      orderType,
      outletAddress,
      outletName,
      outletPhone,
      printQueue,
      productsById,
      resetCartState,
      selectedTable?.id,
      selectedTable?.label,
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

  const displayOutlet = outletName.trim().length > 0 ? outletName.trim() : 'POS01';
  const displayCashier = currentUser?.name ?? 'Cashier';
  const isOwner = currentUser?.role === 'OWNER';

  // Shared by the rail (lg and up), the drawer (below lg) and the cart footer.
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

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-canvas)] lg:h-screen lg:flex-row lg:overflow-hidden">
      <a href="#main-content" className="skip-link">
        Skip to menu
      </a>

      <PosRail
        isOwner={isOwner}
        pendingOfflineCount={displayPendingCount}
        onOpenDrafts={openDrafts}
        onOpenHistory={openHistory}
        onOpenShift={openShift}
        onOpenOffline={openOfflineQueue}
        onOpenPrinter={openPrinter}
        onLogout={onLogout}
      />

      {/* Middle column: top bar above the catalog; the cart is the right column. */}
      <div className="flex min-w-0 flex-1 flex-col lg:min-h-0">
        <PosTopBar
          outletName={displayOutlet}
          cashierName={displayCashier}
          shiftOpen={Boolean(activeShift)}
          qrQueueCount={qrQueueCount}
          qrDrawerOpen={qrDrawerOpen}
          qrTriggerRef={qrTriggerRef}
          onOpenQrQueue={() => setQrDrawerOpen(true)}
          isOnline={isOnline}
          pendingOfflineCount={displayPendingCount}
          syncingOutbox={syncingOutbox}
          onOpenOfflineQueue={openOfflineQueue}
          navOpen={navOpen}
          navTriggerRef={navTriggerRef}
          onOpenNav={() => setNavOpen(true)}
          onSwitchCashier={() => {
            setNavOpen(false);
            if (onRequestSwitchPin) {
              onRequestSwitchPin();
            } else {
              setSwitchPinOpen(true);
            }
          }}
        />

        <CatalogPanel
          categories={normalizedCatalog.categories}
          products={filteredProducts}
          totalActiveProductCount={normalizedCatalog.products.length}
          selectedCategoryId={activeCategoryId}
          onSelectCategory={setSelectedCategoryId}
          showFavoritesChip={hasFavorites}
          onToggleFavorite={handleToggleFavorite}
          favoritesDisabled={!isOnline}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onClearSearch={() => setSearchQuery('')}
          compactGrid={compactGrid}
          onToggleCompactGrid={() => setCompactGrid((prev) => !prev)}
          orderType={orderType}
          deliveryChannel={deliveryChannel}
          channelMarkupPct={activeChannelConfig?.defaultMarkupPct ?? 0}
          qtyByProductId={qtyByProductId}
          loading={catalogLoading}
          error={catalogError}
          onRetry={() => onRetryCatalog?.()}
          isOwner={isOwner}
          onOpenAdmin={() => navigate('/admin/menu')}
          onOpenCustomItem={() => {
            if (onOpenCustomItem) {
              onOpenCustomItem();
            } else {
              setCustomItemModalState({});
            }
          }}
          onSelectProduct={handleSelectProduct}
        />
      </div>

      {/* Right column: unified cart and pay (AUD-01) */}
      <CartPanel
        orderType={orderType}
        onOrderTypeChange={handleOrderTypeChange}
        deliveryChannel={deliveryChannel}
        onDeliveryChannelChange={handleDeliveryChannelChange}
        deliveryChannels={normalizedCatalog.deliveryChannels}
        externalOrderRef={externalOrderRef}
        onExternalOrderRefChange={setExternalOrderRef}
        selectedTable={selectedTable}
        onOpenTablePicker={() => {
          if (onOpenTablePicker) {
            onOpenTablePicker(selectedTable);
          } else {
            setTableModalOpen(true);
          }
        }}
        tableRequired={tableRequired}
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
        imageUrlByProductId={imageUrlByProductId}
        comboProductIds={comboProductIds}
        onDecrementQty={handleDecrementQty}
        onIncrementQty={handleIncrementQty}
        onOpenQtyNumpad={(item) => {
          setQtyEditItem(item);
          setQtyInputValue(String(item.qty));
        }}
        onEditItem={(item) => {
          if (item.isCustom) {
            setCustomItemModalState({ existingItem: item });
            return;
          }
          if (item.productId) {
            const product = productsById.get(item.productId);
            if (product && hasVariantChoices(product)) {
              if (onOpenVariantCombo) {
                onOpenVariantCombo(product, item);
              } else {
                setVariantComboState({ product, existingItem: item });
              }
              return;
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
        paymentMethods={paymentMethods}
        selectedPaymentMethod={paymentMethod}
        defaultPaymentMethod={defaultPaymentMethod}
        isOnline={isOnline}
        onSelectPaymentMethod={setPaymentMethod}
        onSaveDraft={() => void handleSaveDraftClick()}
        savingDraft={savingDraft}
        onOpenQrTable={() => setQrTableModalOpen(true)}
        onOpenCheckout={() => {
          if (cartItems.length === 0) return;
          if (tableRequired) {
            if (onOpenTablePicker) {
              onOpenTablePicker(selectedTable);
            } else {
              setTableModalOpen(true);
            }
            return;
          }
          if (onOpenCheckout) {
            onOpenCheckout({
              items: cartItems,
              orderType,
              deliveryChannel,
              externalOrderRef,
              selectedTable,
              customerName,
              orderNotes,
              appliedCoupon: isCouponEligible ? appliedCoupon : null,
              paymentMethod,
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

      {undoToast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(20px+env(safe-area-inset-bottom))] left-4 z-40 lg:left-[calc(76px+1rem)] flex max-w-md items-center gap-3 rounded-[var(--radius-md)] bg-[var(--color-ink)] px-4 py-2.5 text-[0.875rem] text-[var(--color-on-ink)] shadow-[var(--shadow-modal)]"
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
      ) : noticeMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(20px+env(safe-area-inset-bottom))] left-4 z-40 lg:left-[calc(76px+1rem)] max-w-md rounded-[var(--radius-md)] bg-[var(--color-ink)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-on-ink)] shadow-[var(--shadow-modal)]"
        >
          {noticeMessage}
        </div>
      ) : null}

      <PosDrawer
        open={navOpen}
        side="left"
        ariaLabel="Cashier navigation menu"
        closeAriaLabel="Close navigation menu"
        onClose={() => setNavOpen(false)}
        triggerRef={navTriggerRef}
        headerContent={
          <div>
            <p className="text-[1rem] font-bold text-[var(--color-text-primary)]">
              {displayOutlet}
            </p>
            <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
              {displayCashier}
            </p>
          </div>
        }
        footer={
          onLogout ? (
            <button
              type="button"
              onClick={() => {
                setNavOpen(false);
                onLogout();
              }}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-destructive-bg)] px-4 text-[0.875rem] font-semibold text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg-hover)]"
            >
              <SignOut size={18} weight="regular" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          ) : undefined
        }
      >
        <nav aria-label="Main cashier navigation" className="space-y-5 px-3 py-4">
          <div className="space-y-2">
            <p className="px-3 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
              Operations
            </p>
            <button
              type="button"
              aria-current="page"
              onClick={() => setNavOpen(false)}
              className="flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] bg-[var(--color-surface-active)] px-3 text-left text-[0.875rem] font-bold text-[var(--color-accent)]"
            >
              <CashRegister size={20} weight="fill" aria-hidden="true" />
              <span>Cashier</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNavOpen(false);
                openDrafts();
              }}
              className={DRAWER_ITEM_CLASS}
            >
              <FloppyDisk size={20} weight="regular" aria-hidden="true" />
              <span>Saved drafts</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNavOpen(false);
                openHistory();
              }}
              className={DRAWER_ITEM_CLASS}
            >
              <ClockCounterClockwise size={20} weight="regular" aria-hidden="true" />
              <span>Transaction history</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNavOpen(false);
                openShift();
              }}
              className={DRAWER_ITEM_CLASS}
            >
              <ShieldCheck size={20} weight="regular" aria-hidden="true" />
              <span>Cashier shift</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNavOpen(false);
                openOfflineQueue();
              }}
              className={DRAWER_ITEM_CLASS}
            >
              <ArrowsClockwise size={20} weight="regular" aria-hidden="true" />
              <span className="tabular-nums">
                Offline queue{displayPendingCount > 0 ? ` (${displayPendingCount})` : ''}
              </span>
            </button>
          </div>

          <div className="space-y-2">
            <p className="px-3 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
              Other screens
            </p>
            <Link to="/kds" onClick={() => setNavOpen(false)} className={DRAWER_ITEM_CLASS}>
              <Monitor size={20} weight="regular" aria-hidden="true" />
              <span>KDS bar/kitchen</span>
            </Link>
            {isOwner ? (
              <Link
                to="/admin/inventory"
                onClick={() => setNavOpen(false)}
                className={DRAWER_ITEM_CLASS}
              >
                <ShieldCheck size={20} weight="regular" aria-hidden="true" />
                <span>Admin back office</span>
              </Link>
            ) : null}
          </div>

          <div className="space-y-2">
            <p className="px-3 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
              Device
            </p>
            <button
              type="button"
              onClick={() => {
                setNavOpen(false);
                openPrinter();
              }}
              className={DRAWER_ITEM_CLASS}
            >
              <Printer size={20} weight="regular" aria-hidden="true" />
              <span>Bluetooth printer</span>
            </button>
          </div>
        </nav>
      </PosDrawer>

      <QrQueueDrawer
        open={qrDrawerOpen}
        onClose={() => setQrDrawerOpen(false)}
        triggerRef={qrTriggerRef}
        pendingOrders={qrQueuePendingOrders}
        occupiedTables={qrQueueOccupiedTables}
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
        onReleaseTable={
          onReleaseTable ??
          (async () => {
            throw new Error("The table clearing service isn't connected.");
          })
        }
      />

      <VariantComboModal
        open={variantComboState !== null}
        product={variantComboState?.product ?? null}
        productsById={productsById}
        orderType={orderType}
        deliveryChannel={deliveryChannel}
        channelMarkupPct={activeChannelConfig?.defaultMarkupPct ?? 0}
        existingItem={variantComboState?.existingItem ?? null}
        onClose={() => setVariantComboState(null)}
        onSave={handleSaveVariantCombo}
      />

      <CustomItemModal
        open={customItemModalState !== null}
        initialItem={
          customItemModalState?.existingItem
            ? {
                name: customItemModalState.existingItem.name,
                unitPriceRp: customItemModalState.existingItem.unitPriceRp,
                station: customItemModalState.existingItem.station,
                notes: customItemModalState.existingItem.notes,
              }
            : null
        }
        onClose={() => setCustomItemModalState(null)}
        onAdd={handleSaveCustomItem}
      />

      <TablePickerModal
        open={tableModalOpen}
        tables={initialTables}
        selectedTable={selectedTable}
        onSelect={(table) => {
          setSelectedTable(table);
          setTableModalOpen(false);
        }}
        onClose={() => setTableModalOpen(false)}
      />

      <CheckoutModal
        open={checkoutModalOpen}
        totalRp={totals.totalRp}
        orderType={orderType}
        deliveryChannel={deliveryChannel}
        initialMethod={paymentMethod}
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
            `Shift ditutup. Ekspektasi ${formatRupiah(closed.expectedCashRp ?? 0)}, fisik ${formatRupiah(closed.actualCashRp ?? actualCashRp)}, selisih ${formatRupiah(closed.varianceRp ?? 0)}.`,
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
        onDraftDeleted={(deletedId) => {
          if (activeDraftId === deletedId) {
            setActiveDraftId(undefined);
          }
          showNotice('Draft deleted.');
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
          setPaymentMethod(defaultPaymentMethod);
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
        selectedTable={selectedTable}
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
                "The cashier printer's MAC address isn't set. Open Bluetooth printer in the menu to connect a printer.",
              );
            }
            return;
          }
          if (receipt.printData) {
            openBrowserReceiptPrint(receipt.printData, activePrinterConfig.paperWidth);
          }
          showNotice(
            `Reprinting receipt ${receipt.orderNumber} needs the Android Bluetooth printer bridge, which isn't connected in this browser.`,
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
}

export function PosPage({
  currentUser,
  outletName = '',
  onUserSwitched,
  onLogout,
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
  const [outletPhone, setOutletPhone] = useState('');
  const [printerConfig, setPrinterConfig] = useState<PrinterConfig>(() =>
    loadDevicePrinterConfig(),
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [syncingOutbox, setSyncingOutbox] = useState(false);
  const [qrPendingOrders, setQrPendingOrders] = useState<QrQueuePendingOrderDto[]>([]);
  const [qrOccupiedTables, setQrOccupiedTables] = useState<OccupiedTableSummaryDto[]>([]);
  const [qrQueueLoading, setQrQueueLoading] = useState(false);
  const [qrQueueError, setQrQueueError] = useState<string | null>(null);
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
  const hasLoadedRef = useRef(false);
  const prevSseConnectedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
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

  const refreshShiftState = useCallback(async () => {
    try {
      const res = await shiftsApi.getActive();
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
      setQrOccupiedTables(res.occupiedTables);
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

  const loadPosData = useCallback(
    async (options?: { silent?: boolean }) => {
      const loadSeq = ++loadSeqRef.current;
      const isStale = () => !isMountedRef.current || loadSeq !== loadSeqRef.current;
      const isSilent = options?.silent === true;

      if (!isSilent && !hasLoadedRef.current) {
        setLoading(true);
      }
      setError(null);
      await refreshPendingCount();
      if (isStale()) return;

      const [catalogRes, shiftRes, tablesRes, couponsRes] = await Promise.allSettled([
        catalogApi.getCatalog(false),
        shiftsApi.getActive(),
        catalogApi.listTables(false),
        catalogApi.listCoupons(false),
      ]);
      if (isStale()) return;

      const priorCached = await getCachedCatalogSnapshot().catch(() => null);
      if (isStale()) return;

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
        if (!isStale()) {
          setLoading(false);
        }
        return;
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
        return;
      }

      if (isSilent && hasLoadedRef.current) {
        setIsOnline(false);
        setLoading(false);
        return;
      }

      const reason = catalogRes.reason;
      setError(
        reason instanceof ApiError
          ? reason.message
          : 'Check your network connection, then reload the catalog.',
      );
      setLoading(false);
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
    void loadPosData();
    void refreshQrQueue();
    void settingsApi
      .getSettings()
      .then((res) => {
        if (!isMountedRef.current) return;
        setOutletAddress(res.outlet.address ?? '');
        setOutletPhone(res.outlet.phone ?? '');
        setPrinterConfig(loadDevicePrinterConfig(res.outlet.printerConfig));
      })
      .catch(() => undefined);
  }, [loadPosData, refreshQrQueue]);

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
      },
      'table.updated': () => {
        void refreshQrQueue({ silent: true });
      },
      'kds.ticket.updated': () => {
        void refreshQrQueue({ silent: true });
      },
      'catalog.availability.updated': () => {
        void loadPosData({ silent: true });
      },
    },
  );

  useEffect(() => {
    if (sseConnected && !prevSseConnectedRef.current) {
      void refreshQrQueue({ silent: true });
    }
    prevSseConnectedRef.current = sseConnected;
  }, [sseConnected, refreshQrQueue]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void refreshQrQueue({ silent: true });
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
  }, [handleSyncOutbox, loadPosData, refreshPendingCount, refreshQrQueue]);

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
      qrQueueOccupiedTables={qrOccupiedTables}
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
      onReleaseTable={async (tableId) => {
        const res = await posQrApi.releaseTable(tableId);
        await refreshQrQueue({ silent: true });
        emitNotice(`${res.table.label} dikosongkan.`);
      }}
      syncingOutbox={syncingOutbox}
      initialTables={tables}
      initialCoupons={coupons}
      onUserSwitched={onUserSwitched}
      onLogout={onLogout}
      onOrderCompleted={() => void loadPosData({ silent: true })}
      onOfflineEnqueued={() => void refreshPendingCount()}
      onSyncOutbox={() => void handleSyncOutbox()}
      onShiftChanged={() => void refreshShiftState()}
      onCatalogRefreshNeeded={() => void loadPosData({ silent: true })}
      onOpenShiftSubmit={async (openingCashRp) => {
        const res = await shiftsApi.open(openingCashRp);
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
