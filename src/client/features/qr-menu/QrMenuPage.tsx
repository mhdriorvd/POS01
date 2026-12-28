import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  Check,
  CheckCircle,
  Clock,
  MagnifyingGlass,
  Minus,
  Package,
  Plus,
  ShoppingBag,
  Storefront,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { calculateLineTotalRp, calculateOrderTotals } from '../../../shared/pricing';
import type { OrderStatus, PaymentMethod } from '../../../shared/types';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
import {
  ApiError,
  qrPublicApi,
  type PublicQrMenuDto,
  type PublicQrMenuProductDto,
  type PublicQrMenuVariantGroupDto,
  type PublicQrOrderTrackingDto,
  type QrOrderItemInputDto,
  type StockShortageItemDto,
  type ValidateQrCouponResultDto,
} from '../../lib/api';
import { formatDateTimeWib, formatRupiah } from '../../lib/format';
import { useRealtime } from '../../lib/useRealtime';
import {
  QrCartSheet,
  type QrCartComboSelection,
  type QrCartItem,
  type QrCartVariantSelection,
} from './QrCartSheet';
import { QrOrderTracker } from './QrOrderTracker';
import { QrPaymentView } from './QrPaymentView';
import { APP_NAME, pageTitle } from '../../../shared/brand';

const PRESET_NOTES = ['Less sugar', 'Less ice', 'Extra hot'] as const;

const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  QRIS_POS: 'Cashier QRIS',
  QRIS_TABLE: 'Table QRIS',
  CARD: 'Debit/credit card',
  TRANSFER: 'Bank transfer',
  GOFOOD_SETTLEMENT: 'GoFood',
  GRABFOOD_SETTLEMENT: 'GrabFood',
  SHOPEEFOOD_SETTLEMENT: 'ShopeeFood',
};

function isPaidOrderStatus(status: OrderStatus): boolean {
  return (
    status === 'PAID' ||
    status === 'IN_PROGRESS' ||
    status === 'READY' ||
    status === 'COMPLETED'
  );
}

function getReceiptPaymentStatusMeta(status: OrderStatus): {
  label: string;
  className: string;
  kind: 'paid' | 'waiting' | 'cancelled';
} {
  if (isPaidOrderStatus(status)) {
    return {
      label: 'Paid',
      className:
        'border border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
      kind: 'paid',
    };
  }
  if (status === 'AWAITING_VERIFICATION') {
    return {
      label: 'Waiting for payment verification',
      className:
        'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
      kind: 'waiting',
    };
  }
  if (status === 'REFUNDED') {
    return {
      label: 'Refunded',
      className:
        'border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]',
      kind: 'cancelled',
    };
  }
  if (status === 'CANCELLED' || status === 'VOIDED') {
    return {
      label: 'Cancelled',
      className:
        'border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]',
      kind: 'cancelled',
    };
  }
  return {
    label: 'Not paid yet',
    className:
      'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
    kind: 'waiting',
  };
}

interface PersistedActiveOrder {
  orderId: string;
  trackingToken: string;
  tableCode: string;
}

type ActivePageView = 'menu' | 'payment' | 'tracker';

function getStorageKey(tableCode: string): string {
  return `pos01_qr_active_order_${tableCode.trim().toLowerCase()}`;
}

function readPersistedOrder(tableCode: string): PersistedActiveOrder | null {
  try {
    const raw = window.localStorage.getItem(getStorageKey(tableCode));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedActiveOrder>;
    if (
      typeof parsed.orderId === 'string' &&
      parsed.orderId.length > 0 &&
      typeof parsed.trackingToken === 'string' &&
      parsed.trackingToken.length > 0 &&
      typeof parsed.tableCode === 'string' &&
      parsed.tableCode.toLowerCase() === tableCode.trim().toLowerCase()
    ) {
      return {
        orderId: parsed.orderId,
        trackingToken: parsed.trackingToken,
        tableCode: parsed.tableCode,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function savePersistedOrder(entry: PersistedActiveOrder): void {
  try {
    window.localStorage.setItem(getStorageKey(entry.tableCode), JSON.stringify(entry));
  } catch {
    // Abaikan kegagalan storage (mis. mode privat penuh)
  }
}

function clearPersistedOrder(tableCode: string): void {
  try {
    window.localStorage.removeItem(getStorageKey(tableCode));
  } catch {
    // Abaikan kegagalan storage
  }
}

function createCartLineId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `qr-line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildDefaultGroupSelections(
  groups: PublicQrMenuVariantGroupDto[],
  unavailableSet: ReadonlySet<string>,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const group of groups) {
    const available = group.variants.filter(
      (v) => v.isAvailable && !unavailableSet.has(v.id),
    );
    if (available.length === 0) {
      result[group.id] = [];
      continue;
    }
    const defaults = available.filter((v) => v.isDefault);
    if (defaults.length > 0) {
      result[group.id] = group.isMultiSelect
        ? defaults.map((v) => v.id)
        : [defaults[0].id];
    } else if (group.isRequired) {
      result[group.id] = [available[0].id];
    } else {
      result[group.id] = [];
    }
  }
  return result;
}

function togglePresetNote(current: string, preset: string): string {
  const tokens = current
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  const idx = tokens.findIndex((t) => t.toLowerCase() === preset.toLowerCase());
  if (idx >= 0) {
    tokens.splice(idx, 1);
  } else {
    tokens.push(preset);
  }
  return tokens.join(', ');
}

function formatPriceDelta(priceDeltaRp: number): string | null {
  if (priceDeltaRp === 0) return null;
  return priceDeltaRp > 0
    ? `+${formatRupiah(priceDeltaRp)}`
    : `-${formatRupiah(Math.abs(priceDeltaRp))}`;
}

function mapCartItemsToApi(items: QrCartItem[]): QrOrderItemInputDto[] {
  return items.map((item) => ({
    productId: item.productId,
    qty: item.qty,
    variantIds: item.selectedVariants.map((v) => v.variantId),
    ...(item.comboSelections.length > 0
      ? {
          comboSelections: item.comboSelections.map((c) => ({
            componentProductId: c.componentProductId,
            variantIds: c.variantIds,
          })),
        }
      : {}),
    ...(item.notes.trim().length > 0 ? { notes: item.notes.trim() } : {}),
  }));
}

function parseShortages(details?: Record<string, unknown>): StockShortageItemDto[] {
  const raw = details?.shortages;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is StockShortageItemDto => {
    if (typeof item !== 'object' || item === null) return false;
    const obj = item as Partial<StockShortageItemDto>;
    return (
      typeof obj.ingredientId === 'string' &&
      typeof obj.name === 'string' &&
      typeof obj.neededQty === 'number' &&
      typeof obj.availableQty === 'number' &&
      typeof obj.baseUnit === 'string'
    );
  });
}

function VariantGroupBlock({
  group,
  unavailableSet,
  selectedIds,
  onToggle,
}: {
  group: PublicQrMenuVariantGroupDto;
  unavailableSet: ReadonlySet<string>;
  selectedIds: string[];
  onToggle: (variantId: string) => void;
}) {
  const selectedSet = new Set(selectedIds);
  const sortedVariants = [...group.variants].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID'),
  );

  return (
    <fieldset className="space-y-2">
      <legend className="flex flex-wrap items-center gap-2 text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
        <span>{group.name}</span>
        <span
          className={`rounded-[var(--radius-xs)] px-2 py-0.5 text-[0.8125rem] font-semibold ${
            group.isRequired
              ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
              : 'bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]'
          }`}
        >
          {group.isRequired ? 'Required' : 'Optional'}
        </span>
        <span className="text-[0.8125rem] font-normal text-[var(--color-text-secondary)]">
          {group.isMultiSelect ? 'Multiple choice' : 'Choose one'}
        </span>
      </legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {sortedVariants.map((variant) => {
          const disabled = !variant.isAvailable || unavailableSet.has(variant.id);
          const selected = !disabled && selectedSet.has(variant.id);
          const deltaText = formatPriceDelta(variant.priceDeltaRp);
          return (
            <button
              key={variant.id}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => onToggle(variant.id)}
              className={`pressable flex min-h-[48px] items-center justify-between gap-2 rounded-[var(--radius-md)] border-2 px-3 py-2 text-left ${
                disabled
                  ? 'border-transparent bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)] opacity-75'
                  : selected
                    ? 'border-[var(--color-ink)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                    : 'border-transparent bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                {selected ? (
                  <Check
                    size={16}
                    weight="bold"
                    aria-hidden="true"
                    className="shrink-0 text-[var(--color-ink)]"
                  />
                ) : null}
                <span className="text-[0.9375rem] font-semibold leading-snug">
                  {variant.name}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {deltaText ? (
                  <span className="text-[0.8125rem] font-semibold tabular-nums text-[var(--color-text-secondary)]">
                    {deltaText}
                  </span>
                ) : null}
                {disabled ? (
                  <span className="rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-[0.8125rem] font-bold text-[var(--color-on-ink)]">
                    Sold out
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export function QrMenuPage() {
  const { tableCode = '' } = useParams<{ tableCode: string }>();
  const [searchParams] = useSearchParams();
  const qrToken = searchParams.get('t') ?? '';
  const searchInputId = useId();
  const itemNotesId = useId();

  const [menu, setMenu] = useState<PublicQrMenuDto | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const menuLogoUrl = menu?.outlet.logoUrl?.trim() || null;
  const showLogo = Boolean(menuLogoUrl) && !logoFailed;
  useEffect(() => {
    setLogoFailed(false);
  }, [menuLogoUrl]);
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [menuError, setMenuError] = useState('');

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [cartItems, setCartItems] = useState<QrCartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<ValidateQrCouponResultDto | null>(null);
  const [couponCodeInput, setCouponCodeInput] = useState('');
  const [couponError, setCouponError] = useState('');
  const [couponLoading, setCouponLoading] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [stockShortages, setStockShortages] = useState<StockShortageItemDto[]>([]);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  const [selectedProduct, setSelectedProduct] = useState<PublicQrMenuProductDto | null>(null);
  const [parentSelections, setParentSelections] = useState<Record<string, string[]>>({});
  const [comboSelections, setComboSelections] = useState<
    Record<string, Record<string, string[]>>
  >({});
  const [itemNotes, setItemNotes] = useState('');
  const [itemQty, setItemQty] = useState(1);

  const [activeOrderRef, setActiveOrderRef] = useState<PersistedActiveOrder | null>(null);
  const [tracking, setTracking] = useState<PublicQrOrderTrackingDto | null>(null);
  const [view, setView] = useState<ActivePageView>('menu');
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [receiptOpen, setReceiptOpen] = useState(false);

  const loadRequestRef = useRef(0);
  const trackSeqRef = useRef(0);
  const viewRef = useRef<ActivePageView>(view);
  viewRef.current = view;
  const activeOrderRefLatest = useRef<PersistedActiveOrder | null>(activeOrderRef);
  activeOrderRefLatest.current = activeOrderRef;
  const prevConnectedRef = useRef(false);

  const fetchMenu = useCallback(async () => {
    const cleanCode = tableCode.trim();
    if (!cleanCode || !qrToken.trim()) {
      setLoadingMenu(false);
      setMenu(null);
      setMenuError(
        "This table QR link is incomplete or its token wasn't found. Please scan the QR code on your table again.",
      );
      return;
    }

    const reqId = ++loadRequestRef.current;
    setLoadingMenu(true);
    setMenuError('');
    try {
      const data = await qrPublicApi.getMenu(cleanCode, qrToken);
      if (loadRequestRef.current !== reqId) return;
      setMenu(data);
    } catch (err) {
      if (loadRequestRef.current !== reqId) return;
      setMenu(null);
      setMenuError(
        err instanceof ApiError
          ? err.message
          : "Couldn't load the menu. Check your internet connection and try again.",
      );
    } finally {
      if (loadRequestRef.current === reqId) {
        setLoadingMenu(false);
      }
    }
  }, [tableCode, qrToken]);

  const refreshTracking = useCallback(
    async (ref: PersistedActiveOrder | null, autoSwitchView = false) => {
      if (!ref) return;
      const seq = ++trackSeqRef.current;
      const isStale = () =>
        seq !== trackSeqRef.current ||
        activeOrderRefLatest.current?.orderId !== ref.orderId ||
        activeOrderRefLatest.current?.trackingToken !== ref.trackingToken;
      try {
        const result = await qrPublicApi.trackOrder(ref.orderId, ref.trackingToken);
        if (isStale()) return;
        setTracking(result);
        if (autoSwitchView) {
          setView(result.order.status === 'AWAITING_PAYMENT' ? 'payment' : 'tracker');
        } else if (
          viewRef.current === 'payment' &&
          result.order.status !== 'AWAITING_PAYMENT'
        ) {
          setView('tracker');
        }
      } catch (err) {
        if (isStale()) return;
        if (
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404)
        ) {
          clearPersistedOrder(ref.tableCode);
          activeOrderRefLatest.current = null;
          setActiveOrderRef(null);
          setTracking(null);
          if (autoSwitchView || viewRef.current === 'payment') {
            setView('menu');
          }
        }
      }
    },
    [],
  );

  useEffect(() => {
    void fetchMenu();
  }, [fetchMenu]);

  useEffect(() => {
    const label = menu?.table.label || tracking?.order.tableLabel;
    document.title = pageTitle(label || 'Table menu');
  }, [menu?.table.label, tracking?.order.tableLabel]);

  useEffect(() => {
    const cleanCode = tableCode.trim();
    if (!cleanCode) return;
    const saved = readPersistedOrder(cleanCode);
    if (!saved) {
      trackSeqRef.current += 1;
      activeOrderRefLatest.current = null;
      setActiveOrderRef(null);
      setTracking(null);
      return;
    }
    activeOrderRefLatest.current = saved;
    setActiveOrderRef(saved);
    void refreshTracking(saved, true);
  }, [tableCode, refreshTracking]);

  const realtimeUrl = activeOrderRef
    ? `/api/events?channel=order:${encodeURIComponent(activeOrderRef.orderId)}&token=${encodeURIComponent(activeOrderRef.trackingToken)}`
    : null;

  const { connected } = useRealtime(realtimeUrl, {
    'order.updated': () => {
      void refreshTracking(activeOrderRefLatest.current, false);
    },
  });

  useEffect(() => {
    const wasConnected = prevConnectedRef.current;
    prevConnectedRef.current = connected;
    if (!wasConnected && connected && activeOrderRefLatest.current) {
      void refreshTracking(activeOrderRefLatest.current, false);
    }
  }, [connected, refreshTracking]);

  useEffect(() => {
    if (!activeOrderRef) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshTracking(activeOrderRefLatest.current, false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeOrderRef, refreshTracking]);

  const productsById = useMemo(() => {
    const map = new Map<string, PublicQrMenuProductDto>();
    for (const p of menu?.products ?? []) {
      map.set(p.id, p);
    }
    return map;
  }, [menu?.products]);

  const qtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cartItems) {
      map.set(item.productId, (map.get(item.productId) ?? 0) + item.qty);
    }
    return map;
  }, [cartItems]);

  const filteredProducts = useMemo(() => {
    if (!menu) return [];
    const q = searchQuery.trim().toLowerCase();
    return menu.products.filter((product) => {
      if (selectedCategoryId !== 'ALL' && product.categoryId !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      return (
        product.name.toLowerCase().includes(q) ||
        product.description.toLowerCase().includes(q)
      );
    });
  }, [menu, selectedCategoryId, searchQuery]);

  const cartPreviewTotal = useMemo(() => {
    if (appliedCoupon) return appliedCoupon.totalRp;
    if (!menu) return 0;
    const result = calculateOrderTotals({
      items: cartItems.map((item) => ({
        unitPriceRp: item.unitPriceRp,
        variantsDeltaRp:
          item.selectedVariants.reduce((s, v) => s + v.priceDeltaRp, 0) +
          item.comboSelections.reduce((s, c) => s + c.variantDeltaRp, 0),
        qty: item.qty,
      })),
      taxRule: menu.taxRule,
    });
    return result.totalRp;
  }, [appliedCoupon, cartItems, menu]);

  const totalCartCount = useMemo(
    () => cartItems.reduce((sum, item) => sum + item.qty, 0),
    [cartItems],
  );

  const openProductSheet = (product: PublicQrMenuProductDto) => {
    if (!menu?.isOpen || !product.isAvailable) return;
    const unavailableSet = new Set(product.unavailableVariantIds);
    setParentSelections(buildDefaultGroupSelections(product.variantGroups, unavailableSet));

    const nextCombo: Record<string, Record<string, string[]>> = {};
    for (const comp of product.comboItems) {
      if (!comp.allowVariantSelection) continue;
      const compProduct = productsById.get(comp.productId);
      if (!compProduct || compProduct.variantGroups.length === 0) continue;
      nextCombo[comp.productId] = buildDefaultGroupSelections(
        compProduct.variantGroups,
        new Set(compProduct.unavailableVariantIds),
      );
    }
    setComboSelections(nextCombo);
    setItemNotes('');
    setItemQty(1);
    setSelectedProduct(product);
  };

  const handleToggleParentVariant = (
    group: PublicQrMenuVariantGroupDto,
    variantId: string,
  ) => {
    setParentSelections((prev) => {
      const current = prev[group.id] ?? [];
      if (group.isMultiSelect) {
        const next = current.includes(variantId)
          ? current.filter((id) => id !== variantId)
          : [...current, variantId];
        return { ...prev, [group.id]: next };
      }
      if (!group.isRequired && current[0] === variantId) {
        return { ...prev, [group.id]: [] };
      }
      return { ...prev, [group.id]: [variantId] };
    });
  };

  const handleToggleComboVariant = (
    componentProductId: string,
    group: PublicQrMenuVariantGroupDto,
    variantId: string,
  ) => {
    setComboSelections((prev) => {
      const compGroups = prev[componentProductId] ?? {};
      const current = compGroups[group.id] ?? [];
      let nextGroup: string[];
      if (group.isMultiSelect) {
        nextGroup = current.includes(variantId)
          ? current.filter((id) => id !== variantId)
          : [...current, variantId];
      } else if (!group.isRequired && current[0] === variantId) {
        nextGroup = [];
      } else {
        nextGroup = [variantId];
      }
      return {
        ...prev,
        [componentProductId]: {
          ...compGroups,
          [group.id]: nextGroup,
        },
      };
    });
  };

  const selectedModalDeltaRp = useMemo(() => {
    if (!selectedProduct) return 0;
    let delta = 0;
    for (const group of selectedProduct.variantGroups) {
      const picked = new Set(parentSelections[group.id] ?? []);
      for (const variant of group.variants) {
        if (picked.has(variant.id)) {
          delta += variant.priceDeltaRp;
        }
      }
    }
    for (const comp of selectedProduct.comboItems) {
      if (!comp.allowVariantSelection) continue;
      const compProduct = productsById.get(comp.productId);
      if (!compProduct) continue;
      const compGroups = comboSelections[comp.productId] ?? {};
      for (const group of compProduct.variantGroups) {
        const picked = new Set(compGroups[group.id] ?? []);
        for (const variant of group.variants) {
          if (picked.has(variant.id)) {
            delta += variant.priceDeltaRp * comp.qty;
          }
        }
      }
    }
    return delta;
  }, [selectedProduct, parentSelections, comboSelections, productsById]);

  const missingRequiredGroup = useMemo(() => {
    if (!selectedProduct) return null;
    for (const group of selectedProduct.variantGroups) {
      if (group.isRequired && (parentSelections[group.id]?.length ?? 0) === 0) {
        return group.name;
      }
    }
    for (const comp of selectedProduct.comboItems) {
      if (!comp.allowVariantSelection) continue;
      const compProduct = productsById.get(comp.productId);
      if (!compProduct) continue;
      const compGroups = comboSelections[comp.productId] ?? {};
      for (const group of compProduct.variantGroups) {
        if (group.isRequired && (compGroups[group.id]?.length ?? 0) === 0) {
          return `${comp.componentName} (${group.name})`;
        }
      }
    }
    return null;
  }, [selectedProduct, parentSelections, comboSelections, productsById]);

  const handleAddConfiguredItem = () => {
    if (!selectedProduct || !menu?.isOpen || missingRequiredGroup) return;

    const pickedVariants: QrCartVariantSelection[] = [];
    for (const group of selectedProduct.variantGroups) {
      const ids = new Set(parentSelections[group.id] ?? []);
      for (const v of group.variants) {
        if (ids.has(v.id)) {
          pickedVariants.push({
            variantId: v.id,
            groupName: group.name,
            name: v.name,
            priceDeltaRp: v.priceDeltaRp,
          });
        }
      }
    }

    const pickedCombos: QrCartComboSelection[] = [];
    for (const comp of selectedProduct.comboItems) {
      if (!comp.allowVariantSelection) continue;
      const compProduct = productsById.get(comp.productId);
      const compGroups = comboSelections[comp.productId] ?? {};
      const variantIds: string[] = [];
      const variantLabels: string[] = [];
      let variantDeltaRp = 0;

      if (compProduct) {
        for (const group of compProduct.variantGroups) {
          const ids = new Set(compGroups[group.id] ?? []);
          for (const v of group.variants) {
            if (ids.has(v.id)) {
              variantIds.push(v.id);
              variantLabels.push(v.name);
              variantDeltaRp += v.priceDeltaRp * comp.qty;
            }
          }
        }
      }

      pickedCombos.push({
        componentProductId: comp.productId,
        componentName: comp.componentName,
        variantIds,
        variantLabels,
        variantDeltaRp,
      });
    }

    const cleanNotes = itemNotes.trim();
    setCartItems((prev) => [
      ...prev,
      {
        lineId: createCartLineId(),
        productId: selectedProduct.id,
        productName: selectedProduct.name,
        unitPriceRp: selectedProduct.priceRp,
        qty: itemQty,
        selectedVariants: pickedVariants,
        comboSelections: pickedCombos,
        notes: cleanNotes,
      },
    ]);
    setAppliedCoupon(null);
    setCouponError('');
    setCheckoutError('');
    setStockShortages([]);
    setSelectedProduct(null);
  };

  const handleUpdateQty = (lineId: string, delta: number) => {
    setCartItems((prev) =>
      prev
        .map((item) =>
          item.lineId === lineId ? { ...item, qty: item.qty + delta } : item,
        )
        .filter((item) => item.qty > 0),
    );
    setAppliedCoupon(null);
    setCouponError('');
    setCheckoutError('');
    setStockShortages([]);
  };

  const handleRemoveCartItem = (lineId: string) => {
    setCartItems((prev) => prev.filter((item) => item.lineId !== lineId));
    setAppliedCoupon(null);
    setCouponError('');
    setCheckoutError('');
    setStockShortages([]);
  };

  const handleApplyCoupon = async () => {
    const code = couponCodeInput.trim();
    if (!code || cartItems.length === 0) return;
    setCouponLoading(true);
    setCouponError('');
    try {
      const result = await qrPublicApi.validateCoupon(tableCode.trim(), {
        qrToken,
        couponCode: code,
        items: mapCartItemsToApi(cartItems),
      });
      setAppliedCoupon(result);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(
        err instanceof ApiError
          ? err.message
          : "Couldn't check the coupon code. Try again.",
      );
    } finally {
      setCouponLoading(false);
    }
  };

  const handleCheckout = async () => {
    if (!menu?.isOpen || cartItems.length === 0) return;
    setSubmittingOrder(true);
    setCheckoutError('');
    setStockShortages([]);
    try {
      const result = await qrPublicApi.createOrder(tableCode.trim(), {
        qrToken,
        customerName: customerName.trim() || undefined,
        couponCode: appliedCoupon?.coupon.code ?? null,
        notes: orderNotes.trim() || undefined,
        items: mapCartItemsToApi(cartItems),
      });

      const persisted: PersistedActiveOrder = {
        orderId: result.order.id,
        trackingToken: result.trackingToken,
        tableCode: tableCode.trim().toLowerCase(),
      };
      trackSeqRef.current += 1;
      activeOrderRefLatest.current = persisted;
      savePersistedOrder(persisted);
      setActiveOrderRef(persisted);

      setTracking({
        order: {
          ...result.order,
          staticQrisUrl: result.paymentInstruction.staticQrisUrl,
          demoPaymentEnabled: result.paymentInstruction.isDemo,
        },
        stations: [],
        receipt: {
          outletName: menu.outlet.name,
          outletAddress: menu.outlet.address,
          outletPhone: menu.outlet.phone,
          orderNumber: result.order.orderNumber,
          tableLabel: result.order.tableLabel,
          subtotalRp: result.order.subtotalRp,
          discountRp: result.order.discountRp,
          serviceChargePct: result.order.serviceChargePct,
          serviceChargeRp: result.order.serviceChargeRp,
          taxPct: result.order.taxPct,
          taxRp: result.order.taxRp,
          totalRp: result.order.totalRp,
          paidAt: result.order.paidAt,
          paymentMethod: result.order.paymentMethod,
        },
      });

      setCartItems([]);
      setAppliedCoupon(null);
      setCouponCodeInput('');
      setOrderNotes('');
      setCartOpen(false);
      setPaymentError('');
      setView('payment');
    } catch (err) {
      if (err instanceof ApiError) {
        setCheckoutError(err.message);
        if (err.code === 'INSUFFICIENT_STOCK') {
          setStockShortages(parseShortages(err.details));
        }
      } else {
        setCheckoutError(
          "Couldn't send your order. Check your connection and try again.",
        );
      }
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleMarkPaid = async (proofDataUrl: string | null) => {
    if (!activeOrderRef) return;
    setPaymentSubmitting(true);
    setPaymentError('');
    try {
      const result = await qrPublicApi.markPaid(activeOrderRef.orderId, {
        trackingToken: activeOrderRef.trackingToken,
        paymentProofUrl: proofDataUrl,
      });
      trackSeqRef.current += 1;
      setTracking((prev) =>
        prev
          ? {
              ...prev,
              order: {
                ...prev.order,
                ...result.order,
              },
              receipt: {
                ...prev.receipt,
                ...(result.order.paidAt ? { paidAt: result.order.paidAt } : {}),
                ...(result.order.paymentMethod
                  ? { paymentMethod: result.order.paymentMethod }
                  : {}),
              },
            }
          : prev,
      );
      setView('tracker');
      void refreshTracking(activeOrderRef, false);
    } catch (err) {
      setPaymentError(
        err instanceof ApiError
          ? err.message
          : "Couldn't send the payment confirmation. Try again.",
      );
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const handleSimulateDemoPay = async () => {
    if (!activeOrderRef) return;
    setPaymentSubmitting(true);
    setPaymentError('');
    try {
      const result = await qrPublicApi.markPaid(activeOrderRef.orderId, {
        trackingToken: activeOrderRef.trackingToken,
        simulateDemoPay: true,
      });
      trackSeqRef.current += 1;
      setTracking((prev) =>
        prev
          ? {
              ...prev,
              order: {
                ...prev.order,
                ...result.order,
              },
              receipt: {
                ...prev.receipt,
                ...(result.order.paidAt ? { paidAt: result.order.paidAt } : {}),
                ...(result.order.paymentMethod
                  ? { paymentMethod: result.order.paymentMethod }
                  : {}),
              },
            }
          : prev,
      );
      setView('tracker');
      void refreshTracking(activeOrderRef, false);
    } catch (err) {
      setPaymentError(
        err instanceof ApiError
          ? err.message
          : "The demo payment simulation didn't run.",
      );
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const handleOrderMore = () => {
    trackSeqRef.current += 1;
    setView('menu');
  };

  const handleReorder = () => {
    trackSeqRef.current += 1;
    if (activeOrderRef) {
      clearPersistedOrder(activeOrderRef.tableCode);
    }
    activeOrderRefLatest.current = null;
    setActiveOrderRef(null);
    setTracking(null);
    setView('menu');
  };

  if (view === 'payment' && tracking && activeOrderRef) {
    return (
      <div className="min-h-screen bg-[var(--color-canvas)]">
        <QrPaymentView
          orderNumber={tracking.order.orderNumber}
          tableLabel={tracking.order.tableLabel ?? menu?.table.label ?? null}
          totalRp={tracking.order.totalRp}
          expiresAt={tracking.order.expiresAt}
          staticQrisUrl={tracking.order.staticQrisUrl ?? menu?.outlet.staticQrisUrl ?? null}
          demoPaymentEnabled={
            tracking.order.demoPaymentEnabled || Boolean(menu?.outlet.demoPaymentEnabled)
          }
          existingProofUrl={tracking.order.paymentProofUrl}
          submitting={paymentSubmitting}
          errorMessage={paymentError}
          onMarkPaid={(proof) => void handleMarkPaid(proof)}
          onSimulateDemoPay={() => void handleSimulateDemoPay()}
          onBackToMenu={() => setView('menu')}
        />
      </div>
    );
  }

  if (view === 'tracker' && tracking && activeOrderRef) {
    const receipt = tracking.receipt;
    const isPaidReceipt = isPaidOrderStatus(tracking.order.status);
    const paymentStatusMeta = getReceiptPaymentStatusMeta(tracking.order.status);
    return (
      <div className="flex min-h-screen flex-col bg-[var(--color-canvas)]">
        <header className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-4">
          <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
            <div>
              <h1 className="text-[1.25rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
                Order status
              </h1>
              <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                {receipt.outletName || menu?.outlet.name || APP_NAME}
              </p>
            </div>
            {tracking.order.tableLabel ? (
              <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] px-2.5 py-1 text-[0.875rem] font-bold text-[var(--color-text-primary)]">
                {tracking.order.tableLabel}
              </span>
            ) : null}
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 px-4 py-5">
          <QrOrderTracker
            order={{
              id: tracking.order.id,
              orderNumber: tracking.order.orderNumber,
              tableLabel: tracking.order.tableLabel,
              status: tracking.order.status,
              totalRp: tracking.order.totalRp,
              rejectionReason: tracking.order.rejectionReason,
              expiresAt: tracking.order.expiresAt,
              queueNumber: tracking.order.queueNumber,
              stations: tracking.stations.map((s) => ({
                station: s.station,
                status: s.status,
              })),
            }}
            connected={connected}
            onOrderMore={handleOrderMore}
            onReorder={handleReorder}
            onBackToPayment={() => setView('payment')}
            onOpenReceipt={() => setReceiptOpen(true)}
          />
        </main>

        <footer className="border-t border-[var(--color-border-divider)] px-4 py-4 text-center text-[0.8125rem] text-[var(--color-text-secondary)]">
          The status updates automatically while this page is open.
        </footer>

        <Modal
          open={receiptOpen}
          title={
            isPaidReceipt
              ? `E-receipt ${receipt.orderNumber}`
              : `Order details ${receipt.orderNumber}`
          }
          onClose={() => setReceiptOpen(false)}
          maxWidthClass="max-w-md"
        >
          <div className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4 text-[0.875rem]">
            <div className="space-y-0.5 text-center border-b border-dashed border-[var(--color-border-divider)] pb-3">
              <p className="text-[1rem] font-extrabold text-[var(--color-text-primary)]">
                {receipt.outletName}
              </p>
              {receipt.outletAddress ? (
                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                  {receipt.outletAddress}
                </p>
              ) : null}
              {receipt.outletPhone ? (
                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                  Phone: {receipt.outletPhone}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5 text-[0.8125rem]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--color-text-secondary)]">Payment status</span>
                <span
                  className={`inline-flex items-center gap-1 rounded-[var(--radius-pill)] px-2.5 py-0.5 font-bold ${paymentStatusMeta.className}`}
                >
                  {paymentStatusMeta.kind === 'paid' ? (
                    <CheckCircle size={14} weight="fill" aria-hidden="true" />
                  ) : paymentStatusMeta.kind === 'cancelled' ? (
                    <WarningCircle size={14} weight="fill" aria-hidden="true" />
                  ) : (
                    <Clock size={14} weight="fill" aria-hidden="true" />
                  )}
                  <span>{paymentStatusMeta.label}</span>
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--color-text-secondary)]">Order no.</span>
                <span className="font-mono-code font-bold text-[var(--color-text-primary)]">
                  {receipt.orderNumber}
                </span>
              </div>
              {receipt.tableLabel ? (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--color-text-secondary)]">Table</span>
                  <span className="font-semibold text-[var(--color-text-primary)]">
                    {receipt.tableLabel}
                  </span>
                </div>
              ) : null}
              {receipt.paymentMethod ? (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--color-text-secondary)]">Payment method</span>
                  <span className="font-semibold text-[var(--color-text-primary)]">
                    {PAYMENT_METHOD_LABEL[receipt.paymentMethod]}
                  </span>
                </div>
              ) : null}
              {receipt.paidAt ? (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--color-text-secondary)]">Paid at</span>
                  <span className="font-semibold text-[var(--color-text-primary)]">
                    {formatDateTimeWib(receipt.paidAt)}
                  </span>
                </div>
              ) : null}
            </div>

            {tracking.order.items.length > 0 ? (
              <ul className="space-y-2 border-y border-dashed border-[var(--color-border-divider)] py-3">
                {tracking.order.items.map((item) => (
                  <li key={item.id} className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[var(--color-text-primary)]">
                        {item.qty}x {item.productName}
                      </p>
                      {item.variants.length > 0 ? (
                        <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                          {item.variants.map((v) => v.name).join(', ')}
                        </p>
                      ) : null}
                      {item.notes ? (
                        <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                          Note: {item.notes}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(item.lineTotalRp)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className="space-y-1.5">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-semibold tabular-nums">
                  {formatRupiah(receipt.subtotalRp)}
                </span>
              </div>
              {receipt.discountRp > 0 ? (
                <div className="flex justify-between text-[var(--color-status-online-text)]">
                  <span>Discount</span>
                  <span className="font-semibold tabular-nums">
                    -{formatRupiah(receipt.discountRp)}
                  </span>
                </div>
              ) : null}
              {receipt.serviceChargePct > 0 ? (
                <div className="flex justify-between text-[var(--color-text-secondary)]">
                  <span>Service ({receipt.serviceChargePct}%)</span>
                  <span className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                    {formatRupiah(receipt.serviceChargeRp)}
                  </span>
                </div>
              ) : null}
              {receipt.taxPct > 0 ? (
                <div className="flex justify-between text-[var(--color-text-secondary)]">
                  <span>PB1 tax ({receipt.taxPct}%)</span>
                  <span className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                    {formatRupiah(receipt.taxRp)}
                  </span>
                </div>
              ) : null}
              <div className="flex justify-between border-t border-dashed border-[var(--color-border-divider)] pt-2">
                <span className="text-[1rem] font-bold text-[var(--color-text-primary)]">
                  Total
                </span>
                <span className="text-[1.125rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
                  {formatRupiah(receipt.totalRp)}
                </span>
              </div>
            </div>
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-canvas)]">
      <header className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-3">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {showLogo ? null : (
              <div
                aria-hidden="true"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--color-ink)] text-[var(--color-on-ink)]"
              >
                <Storefront size={22} weight="bold" />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-[1.125rem] font-extrabold leading-tight tracking-tight text-[var(--color-text-primary)]">
                {showLogo && menu ? (
                  // The wordmark stands in for the outlet name and carries it as its alt text.
                  <img
                    src={menuLogoUrl ?? undefined}
                    alt={menu.outlet.name}
                    fetchPriority="high"
                    onError={() => setLogoFailed(true)}
                    className="mb-1 block h-7 w-auto max-w-[11rem] object-contain object-left"
                  />
                ) : (
                  menu?.outlet.name ?? 'Table menu'
                )}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[0.8125rem]">
                {menu?.table.label ? (
                  <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] px-2 py-0.5 font-bold text-[var(--color-text-primary)]">
                    {menu.table.label}
                  </span>
                ) : null}
                {menu ? (
                  <span
                    role="status"
                    className={`inline-flex items-center gap-1 rounded-[var(--radius-pill)] px-2.5 py-0.5 font-bold ${
                      menu.isOpen
                        ? 'bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]'
                        : 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                    }`}
                  >
                    {menu.isOpen ? (
                      <Check size={14} weight="bold" aria-hidden="true" />
                    ) : (
                      <Clock size={14} weight="bold" aria-hidden="true" />
                    )}
                    <span>{menu.isOpen ? 'Open' : 'Closed'}</span>
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {tracking && activeOrderRef ? (
            <Button
              variant="secondary"
              onClick={() =>
                setView(
                  tracking.order.status === 'AWAITING_PAYMENT' ? 'payment' : 'tracker',
                )
              }
              className="min-h-[44px]"
            >
              <Clock size={16} weight="bold" aria-hidden="true" />
              <span>View status {tracking.order.orderNumber}</span>
            </Button>
          ) : null}
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className={`mx-auto w-full max-w-4xl flex-1 space-y-4 px-4 py-4 ${
          totalCartCount > 0 ? 'pb-28' : 'pb-8'
        }`}
      >
        {loadingMenu ? (
          <div className="space-y-4">
            <StateView
              status="loading"
              title={`Loading the ${tableCode ? tableCode.toUpperCase() : 'table'} menu...`}
            />
            <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  aria-hidden="true"
                  className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-3"
                >
                  <div className="aspect-[4/3] w-full rounded-[var(--radius-sm)] bg-[var(--color-surface-subtle)]" />
                  <div className="mt-3 h-4 w-3/4 rounded bg-[var(--color-surface-subtle)]" />
                  <div className="mt-2 h-4 w-1/3 rounded bg-[var(--color-surface-subtle)]" />
                </div>
              ))}
            </div>
          </div>
        ) : menuError ? (
          <StateView
            status="error"
            title="Couldn't load the table menu."
            description={menuError}
            actionLabel="Try again"
            onAction={() => void fetchMenu()}
          />
        ) : menu ? (
          <>
            {!menu.isOpen ? (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3.5 text-[0.875rem] font-semibold text-[var(--color-warning-text)]"
              >
                <WarningCircle
                  size={20}
                  weight="fill"
                  aria-hidden="true"
                  className="mt-0.5 shrink-0"
                />
                <span>
                  The cafe isn't open yet. You can still browse the menu below.
                </span>
              </div>
            ) : null}

            <div className="relative">
              <label htmlFor={searchInputId} className="sr-only">
                Search menu
              </label>
              <MagnifyingGlass
                size={20}
                weight="regular"
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]"
              />
              <input
                id={searchInputId}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={(e) => {
                  e.currentTarget.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
                }}
                placeholder="Search coffee, tea, food"
                className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] pl-11 pr-12 text-[1rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                  className="pressable absolute right-1 top-1/2 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
                >
                  <X size={18} weight="bold" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {menu.categories.length > 0 ? (
              <div className="relative">
                <div
                  role="tablist"
                  aria-label="Menu categories"
                  className="flex items-center gap-2 overflow-x-auto pb-1 pr-6"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedCategoryId === 'ALL'}
                    onClick={() => setSelectedCategoryId('ALL')}
                    className={`pressable inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-[var(--radius-pill)] px-4 text-[0.875rem] ${
                      selectedCategoryId === 'ALL'
                        ? 'bg-[var(--color-accent)] font-semibold text-[var(--color-on-accent)]'
                        : 'bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]'
                    }`}
                  >
                    All
                  </button>
                  {menu.categories.map((cat) => {
                    const active = selectedCategoryId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSelectedCategoryId(cat.id)}
                        className={`pressable inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-[var(--radius-pill)] px-4 text-[0.875rem] ${
                          active
                            ? 'bg-[var(--color-accent)] font-semibold text-[var(--color-on-accent)]'
                            : 'bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]'
                        }`}
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                </div>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-[var(--color-canvas)] to-transparent"
                />
              </div>
            ) : null}

            {menu.products.length === 0 ? (
              <StateView
                status="empty"
                title="No active menus yet."
                description="Please ask the cashier which menu items are available today."
              />
            ) : filteredProducts.length === 0 ? (
              <StateView
                status="empty"
                title={`No menu matches "${searchQuery.trim()}".`}
                description="Try another keyword or show all categories."
                actionLabel="Reset search"
                onAction={() => {
                  setSearchQuery('');
                  setSelectedCategoryId('ALL');
                }}
              />
            ) : (
              <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 lg:grid-cols-3">
                {filteredProducts.map((product, index) => {
                  const cartCount = qtyByProductId.get(product.id) ?? 0;
                  const disabled = !menu.isOpen || !product.isAvailable;
                  const isPriority = index < 4;

                  return (
                    <button
                      key={product.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => openProductSheet(product)}
                      className={`pressable relative flex min-h-[44px] flex-col rounded-[var(--radius-lg)] p-3 text-left shadow-[var(--shadow-card)] ${
                        cartCount > 0
                          ? 'bg-[var(--color-surface-active)] ring-2 ring-[var(--color-accent)]'
                          : 'bg-[var(--color-surface)] hover:bg-[var(--color-surface-receipt)]'
                      } ${disabled ? 'cursor-not-allowed' : ''}`}
                    >
                      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[var(--radius-sm)] bg-[var(--color-surface-subtle)]">
                        {product.imageUrl ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            width={400}
                            height={300}
                            fetchPriority={isPriority ? 'high' : undefined}
                            loading={isPriority ? undefined : 'lazy'}
                            className="aspect-[4/3] h-full w-full object-cover"
                          />
                        ) : (
                          <div
                            aria-hidden="true"
                            className="flex h-full w-full items-center justify-center text-[var(--color-text-secondary)]"
                          >
                            <Package size={32} weight="regular" />
                          </div>
                        )}

                        {cartCount > 0 ? (
                          <span
                            aria-label={`${cartCount} in cart`}
                            className="absolute right-2 top-2 inline-flex h-7 min-w-[28px] items-center justify-center rounded-[var(--radius-pill)] bg-[var(--color-accent)] px-1.5 text-[0.8125rem] font-bold text-[var(--color-on-accent)] tabular-nums"
                          >
                            {cartCount}
                          </span>
                        ) : null}

                        {!product.isAvailable ? (
                          <span className="absolute inset-0 flex items-center justify-center bg-[var(--color-scrim-solid)] text-[0.9375rem] font-bold text-[var(--color-on-ink)]">
                            Sold out
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-2.5 flex flex-1 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[0.9375rem] font-semibold leading-snug text-[var(--color-text-primary)]">
                            {product.name}
                          </span>
                          {product.productType === 'COMBO' ? (
                            <span className="rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
                              Combo
                            </span>
                          ) : null}
                        </div>
                        {product.description ? (
                          <p className="text-[0.8125rem] leading-snug text-[var(--color-text-secondary)]">
                            {product.description}
                          </p>
                        ) : null}
                        <p className="mt-auto pt-1 text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)]">
                          {formatRupiah(product.priceRp)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : null}
      </main>

      <footer className="border-t border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-3 text-center text-[0.8125rem] text-[var(--color-text-secondary)]">
        {menu?.outlet.address ? menu.outlet.address : `Order straight from your table with ${APP_NAME}`}
      </footer>

      {menu && menu.isOpen && totalCartCount > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 pt-3 pb-[max(20px,env(safe-area-inset-bottom))] shadow-[var(--shadow-sticky)]">
          <div className="mx-auto max-w-4xl">
            <Button
              variant="pay"
              size="lg"
              fullWidth
              onClick={() => setCartOpen(true)}
            >
              <ShoppingBag size={20} weight="bold" aria-hidden="true" />
              <span>
                View cart ({totalCartCount}) • {formatRupiah(cartPreviewTotal)}
              </span>
            </Button>
          </div>
        </div>
      ) : null}

      <Modal
        open={Boolean(selectedProduct)}
        title={selectedProduct?.name ?? 'Choose an item'}
        onClose={() => setSelectedProduct(null)}
        maxWidthClass="max-w-lg"
        footer={
          selectedProduct ? (
            <Button
              variant="pay"
              size="lg"
              fullWidth
              disabled={!menu?.isOpen || Boolean(missingRequiredGroup)}
              onClick={handleAddConfiguredItem}
            >
              <span>
                {missingRequiredGroup
                  ? `Choose ${missingRequiredGroup} first`
                  : `Add to cart • ${formatRupiah(
                      calculateLineTotalRp(
                        selectedProduct.priceRp,
                        selectedModalDeltaRp,
                        itemQty,
                      ),
                    )}`}
              </span>
            </Button>
          ) : undefined
        }
      >
        {selectedProduct ? (
          <div className="space-y-4">
            {selectedProduct.imageUrl ? (
              <img
                src={selectedProduct.imageUrl}
                alt={selectedProduct.name}
                width={480}
                height={360}
                className="aspect-[4/3] w-full rounded-[var(--radius-sm)] object-cover"
              />
            ) : null}

            <div className="space-y-1">
              {selectedProduct.description ? (
                <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
                  {selectedProduct.description}
                </p>
              ) : null}
              <p className="text-[1rem] font-bold tabular-nums text-[var(--color-text-primary)]">
                Base price {formatRupiah(selectedProduct.priceRp)}
              </p>
            </div>

            {selectedProduct.variantGroups.map((group) => (
              <VariantGroupBlock
                key={group.id}
                group={group}
                unavailableSet={new Set(selectedProduct.unavailableVariantIds)}
                selectedIds={parentSelections[group.id] ?? []}
                onToggle={(variantId) => handleToggleParentVariant(group, variantId)}
              />
            ))}

            {selectedProduct.comboItems.length > 0 ? (
              <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-3">
                <h3 className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
                  Combo includes
                </h3>
                {selectedProduct.comboItems.map((comp) => {
                  const compProduct = productsById.get(comp.productId);
                  return (
                    <div
                      key={comp.productId}
                      className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-3"
                    >
                      <p className="text-[0.875rem] font-bold text-[var(--color-text-primary)]">
                        {comp.qty}x {comp.componentName}
                      </p>
                      {comp.allowVariantSelection &&
                      compProduct &&
                      compProduct.variantGroups.length > 0
                        ? compProduct.variantGroups.map((group) => (
                            <VariantGroupBlock
                              key={`${comp.productId}-${group.id}`}
                              group={group}
                              unavailableSet={new Set(compProduct.unavailableVariantIds)}
                              selectedIds={comboSelections[comp.productId]?.[group.id] ?? []}
                              onToggle={(variantId) =>
                                handleToggleComboVariant(comp.productId, group, variantId)
                              }
                            />
                          ))
                        : null}
                    </div>
                  );
                })}
              </div>
            ) : null}

            <div className="space-y-2 border-t border-[var(--color-border-divider)] pt-3">
              <p className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
                Quick notes
              </p>
              <div className="flex flex-wrap gap-2">
                {PRESET_NOTES.map((preset) => {
                  const active = itemNotes
                    .toLowerCase()
                    .split(',')
                    .map((t) => t.trim())
                    .includes(preset.toLowerCase());
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setItemNotes((prev) => togglePresetNote(prev, preset))}
                      className={`pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-pill)] border-2 px-3.5 text-[0.875rem] font-semibold text-[var(--color-text-primary)] ${
                        active
                          ? 'border-[var(--color-ink)] bg-[var(--color-surface-active)]'
                          : 'border-transparent bg-[var(--color-surface-subtle)] hover:bg-[var(--color-surface-subtle-hover)]'
                      }`}
                    >
                      {active ? <Check size={14} weight="bold" aria-hidden="true" /> : null}
                      <span>{preset}</span>
                    </button>
                  );
                })}
              </div>

              <label
                htmlFor={itemNotesId}
                className="block pt-1 text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
              >
                Extra note (optional)
              </label>
              <input
                id={itemNotesId}
                type="text"
                value={itemNotes}
                onChange={(e) => setItemNotes(e.target.value)}
                onFocus={(e) => {
                  e.currentTarget.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
                }}
                maxLength={300}
                placeholder="e.g. Ice on the side"
                className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3.5 py-2 text-[1rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]"
              />
            </div>

            <div className="flex items-center justify-between border-t border-[var(--color-border-divider)] pt-3">
              <span className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
                Quantity
              </span>
              <div className="flex items-center gap-1 rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-0.5">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  onClick={() => setItemQty((q) => Math.max(1, q - 1))}
                  className="pressable inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[var(--color-surface)] text-[var(--color-text-primary)] shadow-[var(--shadow-raised)] hover:bg-[var(--color-surface-subtle-hover)]"
                >
                  <Minus size={18} weight="bold" aria-hidden="true" />
                </button>
                <span className="min-w-[28px] text-center text-[1rem] font-bold tabular-nums text-[var(--color-text-primary)]">
                  {itemQty}
                </span>
                <button
                  type="button"
                  aria-label="Increase quantity"
                  onClick={() => setItemQty((q) => q + 1)}
                  className="pressable inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[var(--color-surface)] text-[var(--color-text-primary)] shadow-[var(--shadow-raised)] hover:bg-[var(--color-surface-subtle-hover)]"
                >
                  <Plus size={18} weight="bold" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      {menu ? (
        <QrCartSheet
          open={cartOpen}
          tableLabel={menu.table.label}
          items={cartItems}
          taxRule={menu.taxRule}
          appliedCoupon={appliedCoupon}
          couponCodeInput={couponCodeInput}
          couponError={couponError}
          couponLoading={couponLoading}
          customerName={customerName}
          orderNotes={orderNotes}
          checkoutError={checkoutError}
          stockShortages={stockShortages}
          submitting={submittingOrder}
          isClosed={!menu.isOpen}
          onClose={() => setCartOpen(false)}
          onUpdateQty={handleUpdateQty}
          onRemoveItem={handleRemoveCartItem}
          onCouponCodeChange={(val) => {
            setCouponCodeInput(val);
            setCouponError('');
          }}
          onApplyCoupon={() => void handleApplyCoupon()}
          onRemoveCoupon={() => {
            setAppliedCoupon(null);
            setCouponError('');
          }}
          onCustomerNameChange={setCustomerName}
          onOrderNotesChange={setOrderNotes}
          onCheckout={() => void handleCheckout()}
        />
      ) : null}
    </div>
  );
}
