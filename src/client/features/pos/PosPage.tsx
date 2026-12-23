import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  CashRegister,
  ClockCounterClockwise,
  FloppyDisk,
  List,
  Monitor,
  Printer,
  QrCode,
  ShieldCheck,
  SignOut,
  UserSwitch,
  Warning,
} from '@phosphor-icons/react';
import { calculateOrderTotals, resolveUnitPriceRp } from '../../../shared/pricing';
import type { DeliveryChannelCode, OrderType } from '../../../shared/types';
import {
  ApiError,
  catalogApi,
  ordersApi,
  shiftsApi,
  type CatalogResponseDto,
  type CouponDto,
  type OrderRecordDto,
  type PublicUserDto,
  type ShiftDto,
  type ShiftSummaryDto,
  type TableDto,
} from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import {
  cacheCatalogSnapshot,
  getCachedCatalogSnapshot,
  getPendingOfflineOrders,
} from '../../lib/offlineDb';
import { CartPanel, type PosCartItem, type SelectedCartVariant } from './CartPanel';
import { CatalogPanel, type NormalizedPosProduct } from './CatalogPanel';
import { PosDrawer } from './PosDrawer';
import { PosInlineModals } from './PosInlineModals';
import {
  createLineId,
  normalizeCatalog,
  pickDefaultVariants,
  repriceCartItems,
  validateCouponForPos,
  type AppliedPosCoupon,
  type NormalizedPosCatalog,
  type PosCatalogInput,
  type PosFixtureCategory,
  type PosFixtureDeliveryChannel,
  type PosFixtureProduct,
} from './posCatalog';
import { useBarcodeScanner } from './useBarcodeScanner';

export {
  normalizeCatalog,
  type AppliedPosCoupon,
  type NormalizedPosCatalog,
  type PosCatalogInput,
  type PosFixtureCategory,
  type PosFixtureDeliveryChannel,
  type PosFixtureProduct,
};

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
  currentUser?: PublicUserDto | null;
  outletName?: string;
  isOnlineOverride?: boolean;
  pendingOfflineCount?: number;
  qrQueueCount?: number;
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
    totals: ReturnType<typeof calculateOrderTotals>;
  }) => void;
  onOpenShift?: () => void;
  onOpenDrafts?: () => void;
  onOpenHistory?: () => void;
  onRequestSwitchPin?: () => void;
  onSaveDraft?: (
    draftPayload: PosSaveDraftPayload,
  ) => Promise<OrderRecordDto | void> | OrderRecordDto | void;
}

interface UndoToastState {
  item: PosCartItem;
  index: number;
}

const DRAWER_ITEM_CLASS =
  'flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-left text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]';

export function PosWorkspace({
  initialCatalog = null,
  catalogLoading = false,
  catalogError = null,
  onRetryCatalog,
  activeShift = null,
  currentUser = null,
  outletName = '',
  isOnlineOverride,
  pendingOfflineCount = 0,
  qrQueueCount = 0,
  initialTables = [],
  initialCoupons = [],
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
}: PosWorkspaceProps) {
  const navigate = useNavigate();

  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const isOnline = isOnlineOverride !== undefined ? isOnlineOverride : browserOnline;

  useEffect(() => {
    document.title = 'Layar Kasir | POS01';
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

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [compactGrid, setCompactGrid] = useState(false);

  const [orderType, setOrderType] = useState<OrderType>('DINE_IN');
  const [deliveryChannel, setDeliveryChannel] = useState<DeliveryChannelCode | null>(null);
  const [externalOrderRef, setExternalOrderRef] = useState('');
  const [selectedTable, setSelectedTable] = useState<TableDto | null>(null);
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
  const [infoModal, setInfoModal] = useState<{ title: string; message: string } | null>(null);

  const navTriggerRef = useRef<HTMLButtonElement>(null);
  const qrTriggerRef = useRef<HTMLButtonElement>(null);

  const showNotice = useCallback((message: string) => {
    setNoticeMessage(message);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNoticeMessage(null);
      noticeTimerRef.current = null;
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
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

  const addProductDirect = useCallback(
    (product: NormalizedPosProduct, selectedVariants: SelectedCartVariant[] = []) => {
      const unitPriceRp = resolveUnitPriceRp(
        product,
        orderType,
        deliveryChannel ?? undefined,
        activeChannelConfig?.defaultMarkupPct,
      );
      const variantsDeltaRp = selectedVariants.reduce((sum, v) => sum + v.priceDeltaRp, 0);

      setCartItems((prev) => {
        if (selectedVariants.length === 0 && product.productType === 'REGULAR') {
          const existingIndex = prev.findIndex(
            (line) =>
              !line.isCustom &&
              line.productId === product.id &&
              line.selectedVariants.length === 0 &&
              line.comboSelections.length === 0 &&
              line.notes.trim().length === 0,
          );
          if (existingIndex >= 0) {
            const copy = [...prev];
            copy[existingIndex] = {
              ...copy[existingIndex],
              unitPriceRp,
              qty: copy[existingIndex].qty + 1,
            };
            return copy;
          }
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
            comboSelections: [],
            variantsDeltaRp,
            notes: '',
          },
        ];
      });
    },
    [activeChannelConfig?.defaultMarkupPct, deliveryChannel, orderType],
  );

  const handleSelectProduct = useCallback(
    (product: NormalizedPosProduct) => {
      if (!product.isAvailable) return;
      const needsModal = product.variantGroups.length > 0 || product.productType === 'COMBO';
      if (needsModal && onOpenVariantCombo) {
        onOpenVariantCombo(product);
        return;
      }
      const defaultVariants = product.variantGroups.length > 0 ? pickDefaultVariants(product) : [];
      addProductDirect(product, defaultVariants);
    },
    [addProductDirect, onOpenVariantCombo],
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
        showNotice(`Kode barcode "${rawCode}" tidak ditemukan.`);
        return;
      }
      if (!matched.isAvailable) {
        showNotice(`Menu "${matched.name}" sedang habis.`);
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

  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return normalizedCatalog.products.filter((product) => {
      if (selectedCategoryId !== null && product.categoryId !== selectedCategoryId) return false;
      if (query.length === 0) return true;
      const matchName = product.name.toLowerCase().includes(query);
      const matchSku = product.sku.toLowerCase().includes(query);
      const matchBarcode = product.barcode ? product.barcode.toLowerCase().includes(query) : false;
      return matchName || matchSku || matchBarcode;
    });
  }, [normalizedCatalog.products, searchQuery, selectedCategoryId]);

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

  const handleSaveDraftClick = useCallback(async () => {
    if (cartItems.length === 0 || savingDraft) return;
    const payload: PosSaveDraftPayload = {
      draftId: activeDraftId,
      orderType,
      deliveryChannel: orderType === 'DELIVERY' ? deliveryChannel : null,
      externalOrderRef: orderType === 'DELIVERY' ? externalOrderRef.trim() || null : null,
      tableId: orderType === 'DINE_IN' ? (selectedTable?.id ?? null) : null,
      customerName: customerName.trim(),
      couponCode: appliedCoupon?.code ?? null,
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
      showNotice('Simpan draf ke server memerlukan koneksi online.');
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
        items: payload.items.map((item) => ({
          productId: item.productId,
          isCustom: item.isCustom,
          name: item.isCustom ? item.name : undefined,
          unitPriceRp: item.isCustom ? item.unitPriceRp : undefined,
          station: item.isCustom ? item.station : undefined,
          qty: item.qty,
          variantIds: item.selectedVariants.map((v) => v.variantId),
          comboSelections:
            item.comboSelections.length > 0
              ? item.comboSelections.map((c) => ({
                  componentProductId: c.componentProductId,
                  variantIds: c.variantIds,
                }))
              : undefined,
          notes: item.notes.trim() || undefined,
        })),
      });
      setActiveDraftId(response.draft.id);
      showNotice(`Draf ${response.draft.orderNumber} tersimpan.`);
    } catch (err) {
      showNotice(err instanceof ApiError ? err.message : 'Gagal menyimpan draf pesanan.');
    } finally {
      setSavingDraft(false);
    }
  }, [
    activeDraftId,
    appliedCoupon?.code,
    cartItems,
    customerName,
    deliveryChannel,
    externalOrderRef,
    isOnline,
    onSaveDraft,
    orderNotes,
    orderType,
    savingDraft,
    selectedTable?.id,
    showNotice,
  ]);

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
      showNotice(`Kupon ${result.applied.code} diterapkan.`);
    },
    [initialCoupons, showNotice, totals.subtotalRp],
  );

  const openStubOrCallback = (
    cb: (() => void) | undefined,
    title: string,
    message: string,
  ) => {
    setNavOpen(false);
    if (cb) {
      cb();
    } else {
      setInfoModal({ title, message });
    }
  };

  const displayOutlet = outletName.trim().length > 0 ? outletName.trim() : '[LOGO KAFE]';
  const displayCashier = currentUser?.name ?? 'Kasir';
  const isOwner = currentUser?.role === 'OWNER';

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-canvas)] lg:h-screen lg:flex-row lg:overflow-hidden">
      <a href="#main-content" className="skip-link">
        Lewati ke daftar menu
      </a>

      {/* Left 64% Column: Header + Catalog (AUD-01) */}
      <div className="flex min-w-0 flex-1 flex-col lg:min-h-0 lg:w-[64%]">
        <header className="flex min-h-[56px] flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              ref={navTriggerRef}
              type="button"
              aria-label="Buka menu navigasi"
              aria-expanded={navOpen}
              onClick={() => setNavOpen(true)}
              className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              <List size={22} weight="regular" aria-hidden="true" />
            </button>

            <div className="min-w-0">
              <h1 className="truncate text-[1rem] font-semibold leading-snug text-[var(--color-text-primary)]">
                {displayOutlet}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.8125rem] text-[var(--color-text-secondary)]">
                <span>Kasir: {displayCashier}</span>
                {activeShift ? (
                  <span className="font-medium text-[var(--color-text-primary)]">Shift aktif</span>
                ) : (
                  <span className="font-medium text-[var(--color-warning-text)]">
                    Shift belum dibuka
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                openStubOrCallback(
                  onRequestSwitchPin,
                  'Ganti kasir',
                  'Fitur ganti kasir dengan PIN akan terhubung pada modal PIN kasir.',
                )
              }
              className="pressable inline-flex min-h-[48px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              <UserSwitch size={18} weight="regular" aria-hidden="true" />
              <span>Ganti kasir</span>
            </button>

            <div
              role="status"
              aria-live="polite"
              className={`inline-flex min-h-[48px] items-center gap-2 rounded-full px-3.5 text-[0.875rem] font-semibold ${
                isOnline
                  ? 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
                  : 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
              }`}
            >
              {isOnline ? (
                <>
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-full bg-[var(--color-status-online-dot)]"
                  />
                  <span>Online</span>
                </>
              ) : (
                <>
                  <Warning size={16} weight="fill" aria-hidden="true" />
                  <span className="tabular-nums">Offline ({pendingOfflineCount} antrean)</span>
                </>
              )}
            </div>

            <button
              ref={qrTriggerRef}
              type="button"
              aria-expanded={qrDrawerOpen}
              onClick={() => setQrDrawerOpen(true)}
              className="pressable inline-flex min-h-[48px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              <QrCode size={18} weight="regular" aria-hidden="true" />
              <span>QR Masuk{qrQueueCount > 0 ? ` (${qrQueueCount})` : ''}</span>
            </button>
          </div>
        </header>

        <CatalogPanel
          categories={normalizedCatalog.categories}
          products={filteredProducts}
          totalActiveProductCount={normalizedCatalog.products.length}
          selectedCategoryId={selectedCategoryId}
          onSelectCategory={setSelectedCategoryId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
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
          onOpenCustomItem={() =>
            openStubOrCallback(
              onOpenCustomItem,
              'Item custom',
              'Input item custom manual akan dibuka melalui modal item custom.',
            )
          }
          onSelectProduct={handleSelectProduct}
        />
      </div>

      {/* Right 36% Column: Unified Cart & Pay (AUD-01) */}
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
        customerName={customerName}
        onOpenCustomerModal={() => {
          setCustomerDraft(customerName);
          setCustomerModalOpen(true);
        }}
        orderNumberLabel={activeDraftId ? 'Draf aktif' : 'Pesanan baru'}
        orderNotes={orderNotes}
        onOpenOrderNotes={() => {
          setOrderNotesDraft(orderNotes);
          setOrderNotesModalOpen(true);
        }}
        onOpenDrafts={() =>
          openStubOrCallback(
            onOpenDrafts,
            'Draf tersimpan',
            'Daftar draf pesanan yang ditahan akan tampil pada modal draf tersimpan.',
          )
        }
        onRequestClearCart={() => setClearConfirmOpen(true)}
        items={cartItems}
        onDecrementQty={handleDecrementQty}
        onIncrementQty={handleIncrementQty}
        onOpenQtyNumpad={(item) => {
          setQtyEditItem(item);
          setQtyInputValue(String(item.qty));
        }}
        onEditItem={(item) => {
          if (item.productId && onOpenVariantCombo) {
            const product = productsById.get(item.productId);
            if (product && (product.variantGroups.length > 0 || product.productType === 'COMBO')) {
              onOpenVariantCombo(product, item);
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
        onOpenCoupon={() => {
          setCouponCodeDraft(appliedCoupon?.code ?? '');
          setCouponError('');
          setCouponModalOpen(true);
        }}
        onSaveDraft={() => void handleSaveDraftClick()}
        savingDraft={savingDraft}
        onOpenQrTable={() => setQrTableModalOpen(true)}
        onOpenCheckout={() => {
          if (cartItems.length === 0) return;
          if (onOpenCheckout) {
            onOpenCheckout({
              items: cartItems,
              orderType,
              deliveryChannel,
              externalOrderRef,
              selectedTable,
              customerName,
              orderNotes,
              appliedCoupon,
              totals,
            });
          } else {
            setInfoModal({
              title: 'Pembayaran pesanan',
              message: activeShift
                ? `Total tagihan sebesar ${formatRupiah(totals.totalRp)}. Modal pembayaran siap dihubungkan.`
                : 'Shift kasir belum dibuka. Buka shift terlebih dahulu sebelum memproses pembayaran.',
            });
          }
        }}
      />

      {undoToast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(20px+env(safe-area-inset-bottom))] left-4 z-40 flex max-w-md items-center gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-nav-active)] px-4 py-2.5 text-[0.875rem] text-[var(--color-on-nav-active)] shadow-[var(--shadow-modal)]"
        >
          <span>{undoToast.item.name} dihapus dari keranjang.</span>
          <button
            type="button"
            onClick={handleUndoDelete}
            className="pressable inline-flex min-h-[48px] shrink-0 items-center justify-center rounded-[var(--radius-sm)] border border-[#FFFFFF] px-3 font-bold text-[#FFFFFF] hover:bg-[#44403C]"
          >
            Urungkan
          </button>
        </div>
      ) : noticeMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(20px+env(safe-area-inset-bottom))] left-4 z-40 max-w-md rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-nav-active)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-on-nav-active)] shadow-[var(--shadow-modal)]"
        >
          {noticeMessage}
        </div>
      ) : null}

      <PosDrawer
        open={navOpen}
        side="left"
        ariaLabel="Menu navigasi kasir"
        closeAriaLabel="Tutup menu navigasi"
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
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 text-[0.875rem] font-semibold text-[var(--color-destructive-text)] hover:bg-[#FEE2E2]"
            >
              <SignOut size={18} weight="regular" aria-hidden="true" />
              <span>Keluar</span>
            </button>
          ) : undefined
        }
      >
        <nav aria-label="Navigasi utama kasir" className="space-y-5 px-3 py-4">
          <div className="space-y-2">
            <p className="px-3 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
              Operasional
            </p>
            <button
              type="button"
              onClick={() => setNavOpen(false)}
              className="flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] bg-[var(--color-nav-active)] px-3 text-left text-[0.875rem] font-bold text-[var(--color-on-nav-active)]"
            >
              <CashRegister size={20} weight="fill" aria-hidden="true" />
              <span>Kasir</span>
            </button>
            <button
              type="button"
              onClick={() =>
                openStubOrCallback(
                  onOpenDrafts,
                  'Draf tersimpan',
                  'Daftar draf pesanan yang ditahan akan tampil pada modal draf tersimpan.',
                )
              }
              className={DRAWER_ITEM_CLASS}
            >
              <FloppyDisk size={20} weight="regular" aria-hidden="true" />
              <span>Draf tersimpan</span>
            </button>
            <button
              type="button"
              onClick={() =>
                openStubOrCallback(
                  onOpenHistory,
                  'Riwayat transaksi',
                  'Riwayat transaksi dan aksi void atau refund akan tampil pada modal riwayat.',
                )
              }
              className={DRAWER_ITEM_CLASS}
            >
              <ClockCounterClockwise size={20} weight="regular" aria-hidden="true" />
              <span>Riwayat transaksi</span>
            </button>
            <button
              type="button"
              onClick={() =>
                openStubOrCallback(
                  onOpenShift,
                  'Shift kasir',
                  activeShift
                    ? 'Shift sedang terbuka. Pengelolaan kas masuk, kas keluar, dan tutup shift siap dihubungkan.'
                    : 'Belum ada shift aktif. Buka shift untuk mulai menerima pembayaran.',
                )
              }
              className={DRAWER_ITEM_CLASS}
            >
              <ShieldCheck size={20} weight="regular" aria-hidden="true" />
              <span>Shift kasir</span>
            </button>
          </div>

          <div className="space-y-2">
            <p className="px-3 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
              Layar lain
            </p>
            <Link to="/kds" onClick={() => setNavOpen(false)} className={DRAWER_ITEM_CLASS}>
              <Monitor size={20} weight="regular" aria-hidden="true" />
              <span>KDS Bar/Dapur</span>
            </Link>
            {isOwner ? (
              <Link
                to="/admin/inventory"
                onClick={() => setNavOpen(false)}
                className={DRAWER_ITEM_CLASS}
              >
                <ShieldCheck size={20} weight="regular" aria-hidden="true" />
                <span>Admin Back-Office</span>
              </Link>
            ) : null}
          </div>

          <div className="space-y-2">
            <p className="px-3 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
              Perangkat
            </p>
            <button
              type="button"
              onClick={() =>
                openStubOrCallback(
                  undefined,
                  'Printer Bluetooth',
                  'Status printer thermal Bluetooth akan tersedia setelah integrasi perangkat diaktifkan.',
                )
              }
              className={DRAWER_ITEM_CLASS}
            >
              <Printer size={20} weight="regular" aria-hidden="true" />
              <span>Printer Bluetooth</span>
            </button>
          </div>
        </nav>
      </PosDrawer>

      <PosDrawer
        open={qrDrawerOpen}
        side="right"
        ariaLabel="Antrean QR Masuk"
        closeAriaLabel="Tutup panel QR Masuk"
        onClose={() => setQrDrawerOpen(false)}
        triggerRef={qrTriggerRef}
        widthClass="w-96 max-w-[92vw]"
        headerContent={
          <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
            Antrean QR Masuk
          </h2>
        }
      >
        <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 px-6 text-center">
          <QrCode
            size={40}
            weight="regular"
            aria-hidden="true"
            className="text-[var(--color-text-secondary)]"
          />
          <p className="text-[1rem] font-semibold text-[var(--color-text-primary)]">
            Belum ada pesanan QR yang menunggu verifikasi.
          </p>
          <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
            Pesanan baru dari QR meja pelanggan akan muncul di sini tanpa menghapus keranjang kasir.
          </p>
        </div>
      </PosDrawer>

      <PosInlineModals
        orderType={orderType}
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
          setClearConfirmOpen(false);
        }}
        onCloseClearConfirm={() => setClearConfirmOpen(false)}
        tableModalOpen={tableModalOpen}
        tables={initialTables}
        selectedTable={selectedTable}
        onSelectTable={(table) => {
          setSelectedTable(table);
          setTableModalOpen(false);
        }}
        onCloseTableModal={() => setTableModalOpen(false)}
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
        onCloseQrTableModal={() => setQrTableModalOpen(false)}
        infoModal={infoModal}
        onCloseInfoModal={() => setInfoModal(null)}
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
  const [tables, setTables] = useState<TableDto[]>([]);
  const [coupons, setCoupons] = useState<CouponDto[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);

  const refreshPendingCount = useCallback(async () => {
    try {
      const pending = await getPendingOfflineOrders();
      setPendingOfflineCount(pending.length);
    } catch {
      setPendingOfflineCount(0);
    }
  }, []);

  const loadPosData = useCallback(async () => {
    setLoading(true);
    setError(null);
    await refreshPendingCount();

    const [catalogRes, shiftRes, tablesRes, couponsRes] = await Promise.allSettled([
      catalogApi.getCatalog(false),
      shiftsApi.getActive(),
      catalogApi.listTables(false),
      catalogApi.listCoupons(false),
    ]);

    const priorCached = await getCachedCatalogSnapshot().catch(() => null);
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
    }

    if (catalogRes.status === 'fulfilled') {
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
      setLoading(false);
      return;
    }

    if (priorCached) {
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

    const reason = catalogRes.reason;
    setError(
      reason instanceof ApiError
        ? reason.message
        : 'Periksa koneksi jaringan lalu coba muat ulang katalog.',
    );
    setLoading(false);
  }, [refreshPendingCount]);

  useEffect(() => {
    void loadPosData();
  }, [loadPosData]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void refreshPendingCount();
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
  }, [refreshPendingCount]);

  return (
    <PosWorkspace
      initialCatalog={catalog}
      catalogLoading={loading}
      catalogError={error}
      onRetryCatalog={() => void loadPosData()}
      activeShift={activeShift}
      shiftSummary={shiftSummary}
      currentUser={currentUser}
      outletName={outletName}
      isOnlineOverride={isOnline}
      pendingOfflineCount={pendingOfflineCount}
      initialTables={tables}
      initialCoupons={coupons}
      onUserSwitched={onUserSwitched}
      onLogout={onLogout}
    />
  );
}

export default PosPage;
