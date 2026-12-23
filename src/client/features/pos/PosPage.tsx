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
  X,
} from '@phosphor-icons/react';
import {
  calculateOrderTotals,
  resolveUnitPriceRp,
  type CouponPricingInput,
  type OrderTaxRuleInput,
} from '../../../shared/pricing';
import type {
  DeliveryChannelCode,
  OrderType,
  ProductType,
  Station,
} from '../../../shared/types';
import {
  ApiError,
  catalogApi,
  ordersApi,
  shiftsApi,
  type CatalogResponseDto,
  type ComboItemDto,
  type CouponDto,
  type DeliveryChannelDto,
  type OrderRecordDto,
  type PublicUserDto,
  type ShiftDto,
  type ShiftSummaryDto,
  type TableDto,
  type TaxRuleDto,
  type VariantGroupDto,
} from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import {
  cacheCatalogSnapshot,
  getCachedCatalogSnapshot,
  getPendingOfflineOrders,
} from '../../lib/offlineDb';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { Numpad } from '../../components/ui/Numpad';
import {
  CartPanel,
  type NormalizedDeliveryChannel,
  type PosCartItem,
  type SelectedCartVariant,
} from './CartPanel';
import {
  CatalogPanel,
  type NormalizedPosCategory,
  type NormalizedPosProduct,
} from './CatalogPanel';
import { useBarcodeScanner } from './useBarcodeScanner';

export interface PosFixtureDeliveryChannel {
  code: DeliveryChannelCode;
  name: string;
  defaultMarkupPct: number;
  commissionPct: number;
  isActive?: boolean;
}

export interface PosFixtureProduct {
  id: string;
  categoryId: string | null;
  sku: string;
  barcode?: string | null;
  name: string;
  description?: string;
  imageUrl?: string | null;
  productType: ProductType;
  station: Station;
  priceRp: number;
  isActive?: boolean;
  manualAvailableOverride?: boolean;
  sortOrder?: number;
  isAvailable: boolean;
  unavailableVariantIds?: string[];
  channelPrices?: Partial<Record<DeliveryChannelCode, number>>;
  channelPriceOverrides?: { channelCode: DeliveryChannelCode; overridePriceRp: number }[];
  variantGroups?: VariantGroupDto[];
  comboItems?: ComboItemDto[];
}

export interface PosFixtureCategory {
  id: string;
  name: string;
  sortOrder: number;
  isActive?: boolean;
}

export type PosCatalogInput =
  | CatalogResponseDto
  | {
      categories: PosFixtureCategory[];
      products: PosFixtureProduct[];
      taxRules?: TaxRuleDto[] | Partial<Record<OrderType, OrderTaxRuleInput>>;
      deliveryChannels: (DeliveryChannelDto | PosFixtureDeliveryChannel)[];
    };

export interface NormalizedPosCatalog {
  categories: NormalizedPosCategory[];
  products: NormalizedPosProduct[];
  taxRules: Record<OrderType, OrderTaxRuleInput>;
  deliveryChannels: NormalizedDeliveryChannel[];
}

export interface AppliedPosCoupon extends CouponPricingInput {
  code: string;
  name?: string;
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
  onSaveDraft?: (draftPayload: {
    draftId?: string;
    orderType: OrderType;
    deliveryChannel: DeliveryChannelCode | null;
    externalOrderRef: string;
    tableId: string | null;
    customerName: string;
    couponCode: string | null;
    notes: string;
    items: PosCartItem[];
  }) => Promise<OrderRecordDto | void> | OrderRecordDto | void;
}

const DEFAULT_TAX_RULES: Record<OrderType, OrderTaxRuleInput> = {
  DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
  TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
  DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
};

let fallbackLineIdCounter = 0;

function createLineId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  fallbackLineIdCounter += 1;
  return `line-${Date.now()}-${fallbackLineIdCounter}`;
}

export function normalizeCatalog(input: PosCatalogInput | null | undefined): NormalizedPosCatalog {
  if (!input) {
    return {
      categories: [],
      products: [],
      taxRules: { ...DEFAULT_TAX_RULES },
      deliveryChannels: [],
    };
  }

  const categories: NormalizedPosCategory[] = input.categories
    .filter((category) => category.isActive !== false)
    .map((category) => ({
      id: category.id,
      name: category.name,
      sortOrder: category.sortOrder,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id'));

  const products: NormalizedPosProduct[] = input.products
    .filter((product) => product.isActive !== false)
    .map((product) => {
      const channelOverrides: Partial<Record<DeliveryChannelCode, number>> = {};
      if (Array.isArray(product.channelPriceOverrides)) {
        for (const ov of product.channelPriceOverrides) {
          channelOverrides[ov.channelCode] = ov.overridePriceRp;
        }
      }
      return {
        id: product.id,
        categoryId: product.categoryId,
        sku: product.sku,
        barcode: product.barcode ?? null,
        name: product.name,
        description: product.description ?? '',
        imageUrl: product.imageUrl ?? null,
        productType: product.productType,
        station: product.station,
        priceRp: product.priceRp,
        isAvailable: product.isAvailable,
        manualAvailableOverride: product.manualAvailableOverride ?? false,
        unavailableVariantIds: product.unavailableVariantIds ?? [],
        channelPrices: product.channelPrices ?? {},
        channelOverrides,
        variantGroups: product.variantGroups ?? [],
        comboItems: product.comboItems ?? [],
        sortOrder: product.sortOrder ?? 0,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id'));

  const taxRules: Record<OrderType, OrderTaxRuleInput> = {
    DINE_IN: { ...DEFAULT_TAX_RULES.DINE_IN },
    TAKEAWAY: { ...DEFAULT_TAX_RULES.TAKEAWAY },
    DELIVERY: { ...DEFAULT_TAX_RULES.DELIVERY },
  };

  if (Array.isArray(input.taxRules)) {
    for (const rule of input.taxRules) {
      taxRules[rule.orderType] = {
        serviceChargePct: rule.serviceChargePct,
        taxPct: rule.taxPct,
        taxIncludesService: rule.taxIncludesService,
      };
    }
  } else if (input.taxRules && typeof input.taxRules === 'object') {
    for (const orderType of ['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const) {
      const rule = input.taxRules[orderType];
      if (rule) {
        taxRules[orderType] = {
          serviceChargePct: rule.serviceChargePct,
          taxPct: rule.taxPct,
          taxIncludesService: rule.taxIncludesService,
        };
      }
    }
  }

  const deliveryChannels: NormalizedDeliveryChannel[] = [];
  for (const ch of input.deliveryChannels) {
    if ('channelCode' in ch) {
      if (ch.isActive === false) {
        continue;
      }
      deliveryChannels.push({
        code: ch.channelCode,
        name: ch.displayName,
        defaultMarkupPct: ch.defaultMarkupPct,
        commissionPct: ch.commissionPct,
      });
    } else {
      if (ch.isActive === false) {
        continue;
      }
      deliveryChannels.push({
        code: ch.code,
        name: ch.name,
        defaultMarkupPct: ch.defaultMarkupPct,
        commissionPct: ch.commissionPct,
      });
    }
  }

  return { categories, products, taxRules, deliveryChannels };
}

function pickDefaultVariants(product: NormalizedPosProduct): SelectedCartVariant[] {
  const unavailable = new Set(product.unavailableVariantIds);
  const selected: SelectedCartVariant[] = [];
  for (const group of product.variantGroups) {
    const activeVariants = group.variants.filter(
      (variant) => variant.isActive && variant.isAvailable && !unavailable.has(variant.id),
    );
    if (activeVariants.length === 0) {
      continue;
    }
    const defaults = activeVariants.filter((variant) => variant.isDefault);
    if (defaults.length > 0) {
      const chosen = group.isMultiSelect ? defaults : [defaults[0]];
      for (const v of chosen) {
        selected.push({
          groupId: group.id,
          groupName: group.name,
          variantId: v.id,
          name: v.name,
          priceDeltaRp: v.priceDeltaRp,
        });
      }
    } else if (group.isRequired) {
      const first = activeVariants[0];
      selected.push({
        groupId: group.id,
        groupName: group.name,
        variantId: first.id,
        name: first.name,
        priceDeltaRp: first.priceDeltaRp,
      });
    }
  }
  return selected;
}

function trapTabFocus(container: HTMLElement | null, event: KeyboardEvent): void {
  if (event.key !== 'Tab' || !container) {
    return;
  }
  const focusables = Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
  if (focusables.length === 0) {
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || !container.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !container.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

interface UndoToastState {
  item: PosCartItem;
  index: number;
}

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
    if (isOnlineOverride !== undefined) {
      return;
    }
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
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedPosCoupon | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);

  // Toast states
  const [undoToast, setUndoToast] = useState<UndoToastState | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  // Drawers & lightweight built-in modals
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
  const navCloseRef = useRef<HTMLButtonElement>(null);
  const navPanelRef = useRef<HTMLElement>(null);
  const qrTriggerRef = useRef<HTMLButtonElement>(null);
  const qrCloseRef = useRef<HTMLButtonElement>(null);
  const qrPanelRef = useRef<HTMLDivElement>(null);
  const wasNavOpenRef = useRef(false);
  const wasQrOpenRef = useRef(false);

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
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (navOpen) {
      wasNavOpenRef.current = true;
      navCloseRef.current?.focus();
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          setNavOpen(false);
          return;
        }
        trapTabFocus(navPanelRef.current, event);
      };
      document.addEventListener('keydown', handleKeyDown);
      return () => {
        document.removeEventListener('keydown', handleKeyDown);
        document.body.style.overflow = prevOverflow;
      };
    }
    if (wasNavOpenRef.current) {
      wasNavOpenRef.current = false;
      navTriggerRef.current?.focus();
    }
    return undefined;
  }, [navOpen]);

  useEffect(() => {
    if (qrDrawerOpen) {
      wasQrOpenRef.current = true;
      qrCloseRef.current?.focus();
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          setQrDrawerOpen(false);
          return;
        }
        trapTabFocus(qrPanelRef.current, event);
      };
      document.addEventListener('keydown', handleKeyDown);
      return () => {
        document.removeEventListener('keydown', handleKeyDown);
        document.body.style.overflow = prevOverflow;
      };
    }
    if (wasQrOpenRef.current) {
      wasQrOpenRef.current = false;
      qrTriggerRef.current?.focus();
    }
    return undefined;
  }, [qrDrawerOpen]);

  const activeChannelConfig = useMemo(() => {
    if (orderType !== 'DELIVERY' || !deliveryChannel) {
      return null;
    }
    return normalizedCatalog.deliveryChannels.find((ch) => ch.code === deliveryChannel) ?? null;
  }, [orderType, deliveryChannel, normalizedCatalog.deliveryChannels]);

  const activeTaxRule = normalizedCatalog.taxRules[orderType];

  const repriceCartItems = useCallback(
    (
      items: PosCartItem[],
      nextOrderType: OrderType,
      nextChannel: DeliveryChannelCode | null,
    ): PosCartItem[] => {
      const channelCfg =
        nextOrderType === 'DELIVERY' && nextChannel
          ? normalizedCatalog.deliveryChannels.find((ch) => ch.code === nextChannel)
          : undefined;
      return items.map((item) => {
        if (item.isCustom || !item.productId) {
          return item;
        }
        const product = productsById.get(item.productId);
        if (!product) {
          return item;
        }
        const nextUnitPrice = resolveUnitPriceRp(
          product,
          nextOrderType,
          nextChannel ?? undefined,
          channelCfg?.defaultMarkupPct,
        );
        return { ...item, unitPriceRp: nextUnitPrice };
      });
    },
    [normalizedCatalog.deliveryChannels, productsById],
  );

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
      setCartItems((prev) => repriceCartItems(prev, nextType, nextChannel));
    },
    [deliveryChannel, normalizedCatalog.deliveryChannels, repriceCartItems],
  );

  const handleDeliveryChannelChange = useCallback(
    (nextChannel: DeliveryChannelCode) => {
      setDeliveryChannel(nextChannel);
      setCartItems((prev) => repriceCartItems(prev, 'DELIVERY', nextChannel));
    },
    [repriceCartItems],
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
      if (!product.isAvailable) {
        return;
      }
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

  const handleDeleteItem = useCallback((lineId: string) => {
    setCartItems((prev) => {
      const index = prev.findIndex((item) => item.lineId === lineId);
      if (index === -1) {
        return prev;
      }
      const removed = prev[index];
      setUndoToast({ item: removed, index });
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
      undoTimerRef.current = window.setTimeout(() => {
        setUndoToast(null);
        undoTimerRef.current = null;
      }, 4000);
      return prev.filter((item) => item.lineId !== lineId);
    });
  }, []);

  const handleUndoDelete = useCallback(() => {
    if (!undoToast) {
      return;
    }
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const { item, index } = undoToast;
    setUndoToast(null);
    setCartItems((prev) => {
      const next = [...prev];
      const insertAt = Math.min(Math.max(0, index), next.length);
      next.splice(insertAt, 0, item);
      return next;
    });
  }, [undoToast]);

  const handleDecrementQty = useCallback(
    (lineId: string) => {
      const target = cartItems.find((item) => item.lineId === lineId);
      if (!target) {
        return;
      }
      if (target.qty <= 1) {
        handleDeleteItem(lineId);
        return;
      }
      setCartItems((prev) =>
        prev.map((item) => (item.lineId === lineId ? { ...item, qty: item.qty - 1 } : item)),
      );
    },
    [cartItems, handleDeleteItem],
  );

  const handleIncrementQty = useCallback((lineId: string) => {
    setCartItems((prev) =>
      prev.map((item) => (item.lineId === lineId ? { ...item, qty: item.qty + 1 } : item)),
    );
  }, []);

  const handleSubmitQtyNumpad = useCallback(() => {
    if (!qtyEditItem) {
      return;
    }
    const parsed = Number.parseInt(qtyInputValue, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      const targetId = qtyEditItem.lineId;
      setQtyEditItem(null);
      setQtyInputValue('');
      handleDeleteItem(targetId);
      return;
    }
    const targetId = qtyEditItem.lineId;
    setCartItems((prev) =>
      prev.map((item) => (item.lineId === targetId ? { ...item, qty: Math.min(parsed, 999) } : item)),
    );
    setQtyEditItem(null);
    setQtyInputValue('');
  }, [handleDeleteItem, qtyEditItem, qtyInputValue]);

  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return normalizedCatalog.products.filter((product) => {
      if (selectedCategoryId !== null && product.categoryId !== selectedCategoryId) {
        return false;
      }
      if (query.length === 0) {
        return true;
      }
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
    if (cartItems.length === 0 || savingDraft) {
      return;
    }
    const payload = {
      draftId: activeDraftId,
      orderType,
      deliveryChannel,
      externalOrderRef,
      tableId: orderType === 'DINE_IN' ? (selectedTable?.id ?? null) : null,
      customerName,
      couponCode: appliedCoupon?.code ?? null,
      notes: orderNotes,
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
        draftId: activeDraftId,
        orderType,
        deliveryChannel: orderType === 'DELIVERY' ? deliveryChannel : null,
        externalOrderRef: orderType === 'DELIVERY' ? externalOrderRef.trim() || null : null,
        tableId: orderType === 'DINE_IN' ? (selectedTable?.id ?? null) : null,
        customerName: customerName.trim(),
        couponCode: appliedCoupon?.code ?? null,
        notes: orderNotes.trim(),
        items: cartItems.map((item) => ({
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
      showNotice(
        err instanceof ApiError ? err.message : 'Gagal menyimpan draf pesanan.',
      );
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
      const match = initialCoupons.find(
        (coupon) => coupon.isActive && coupon.code.toUpperCase() === normalized,
      );
      if (!match) {
        setCouponError('Kode kupon tidak ditemukan atau tidak aktif.');
        return;
      }
      if (match.channelScope === 'QR') {
        setCouponError('Kupon ini hanya berlaku untuk pesanan QR meja.');
        return;
      }
      if (totals.subtotalRp < match.minOrderAmount) {
        setCouponError(
          `Minimum belanja untuk kupon ini adalah ${formatRupiah(match.minOrderAmount)}.`,
        );
        return;
      }
      setAppliedCoupon({
        code: match.code,
        name: match.name,
        discountType: match.discountType,
        value: match.discountValue,
        maxDiscountRp: match.maxDiscountAmount,
        minSubtotalRp: match.minOrderAmount,
      });
      setCouponError('');
      setCouponModalOpen(false);
      showNotice(`Kupon ${match.code} diterapkan.`);
    },
    [initialCoupons, showNotice, totals.subtotalRp],
  );

  const displayOutlet =
    outletName.trim().length > 0 ? outletName.trim() : '[LOGO KAFE]';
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
                  <span className="font-medium text-[var(--color-text-primary)]">
                    Shift aktif
                  </span>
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
              onClick={() => {
                if (onRequestSwitchPin) {
                  onRequestSwitchPin();
                } else {
                  setInfoModal({
                    title: 'Ganti kasir',
                    message: 'Fitur ganti kasir dengan PIN akan terhubung pada modal PIN kasir.',
                  });
                }
              }}
              className="pressable inline-flex min-h-[48px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              <UserSwitch size={18} weight="regular" aria-hidden="true" />
              <span>Ganti kasir</span>
            </button>

            {/* Connection Status Pill (AUD-07, no pulsing/glow) */}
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
              <span>
                QR Masuk{qrQueueCount > 0 ? ` (${qrQueueCount})` : ''}
              </span>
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
          onOpenCustomItem={() => {
            if (onOpenCustomItem) {
              onOpenCustomItem();
            } else {
              setInfoModal({
                title: 'Item custom',
                message: 'Input item custom manual akan dibuka melalui modal item custom.',
              });
            }
          }}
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
        onOpenDrafts={() => {
          if (onOpenDrafts) {
            onOpenDrafts();
          } else {
            setInfoModal({
              title: 'Draf tersimpan',
              message: 'Daftar draf pesanan yang ditahan akan tampil pada modal draf tersimpan.',
            });
          }
        }}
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
          if (cartItems.length === 0) {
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

      {/* Undo Delete Toast (4 seconds) */}
      {undoToast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[max(20px,env(safe-area-inset-bottom))] left-4 z-40 flex max-w-md items-center gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-nav-active)] px-4 py-2.5 text-[0.875rem] text-[var(--color-on-nav-active)] shadow-[var(--shadow-modal)]"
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
          className="fixed bottom-[max(20px,env(safe-area-inset-bottom))] left-4 z-40 max-w-md rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-nav-active)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-on-nav-active)] shadow-[var(--shadow-modal)]"
        >
          {noticeMessage}
        </div>
      ) : null}

      {/* Navigation Drawer */}
      {navOpen ? (
        <div className="fixed inset-0 z-50 flex" role="presentation">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-[#1C1917]/50"
            onClick={() => setNavOpen(false)}
          />
          <nav
            ref={navPanelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Menu navigasi kasir"
            className="relative z-10 flex h-full w-80 max-w-[85vw] flex-col border-r border-[var(--color-border-divider)] bg-[var(--color-surface)] shadow-[var(--shadow-modal)]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border-divider)] px-4 py-3">
              <div>
                <p className="text-[1rem] font-bold text-[var(--color-text-primary)]">
                  {displayOutlet}
                </p>
                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                  {displayCashier}
                </p>
              </div>
              <button
                ref={navCloseRef}
                type="button"
                aria-label="Tutup menu navigasi"
                onClick={() => setNavOpen(false)}
                className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <X size={20} weight="regular" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
              <div className="space-y-1.5">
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
                  onClick={() => {
                    setNavOpen(false);
                    if (onOpenDrafts) {
                      onOpenDrafts();
                    } else {
                      setInfoModal({
                        title: 'Draf tersimpan',
                        message: 'Daftar draf pesanan yang ditahan akan tampil pada modal draf tersimpan.',
                      });
                    }
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-left text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                >
                  <FloppyDisk size={20} weight="regular" aria-hidden="true" />
                  <span>Draf tersimpan</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNavOpen(false);
                    if (onOpenHistory) {
                      onOpenHistory();
                    } else {
                      setInfoModal({
                        title: 'Riwayat transaksi',
                        message: 'Riwayat transaksi dan aksi void atau refund akan tampil pada modal riwayat.',
                      });
                    }
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-left text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                >
                  <ClockCounterClockwise size={20} weight="regular" aria-hidden="true" />
                  <span>Riwayat transaksi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNavOpen(false);
                    if (onOpenShift) {
                      onOpenShift();
                    } else {
                      setInfoModal({
                        title: 'Shift kasir',
                        message: activeShift
                          ? 'Shift sedang terbuka. Pengelolaan kas masuk, kas keluar, dan tutup shift siap dihubungkan.'
                          : 'Belum ada shift aktif. Buka shift untuk mulai menerima pembayaran.',
                      });
                    }
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-left text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                >
                  <ShieldCheck size={20} weight="regular" aria-hidden="true" />
                  <span>Shift kasir</span>
                </button>
              </div>

              <div className="space-y-1.5">
                <p className="px-3 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                  Layar lain
                </p>
                <Link
                  to="/kds"
                  onClick={() => setNavOpen(false)}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                >
                  <Monitor size={20} weight="regular" aria-hidden="true" />
                  <span>KDS Bar/Dapur</span>
                </Link>
                {isOwner ? (
                  <Link
                    to="/admin/inventory"
                    onClick={() => setNavOpen(false)}
                    className="flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                  >
                    <ShieldCheck size={20} weight="regular" aria-hidden="true" />
                    <span>Admin Back-Office</span>
                  </Link>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <p className="px-3 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                  Perangkat
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setNavOpen(false);
                    setInfoModal({
                      title: 'Printer Bluetooth',
                      message: 'Status printer thermal Bluetooth akan tersedia setelah integrasi perangkat diaktifkan.',
                    });
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-left text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                >
                  <Printer size={20} weight="regular" aria-hidden="true" />
                  <span>Printer Bluetooth</span>
                </button>
              </div>
            </div>

            {onLogout ? (
              <div className="border-t border-[var(--color-border-divider)] p-3 pb-[max(20px,env(safe-area-inset-bottom))]">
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
              </div>
            ) : null}
          </nav>
        </div>
      ) : null}

      {/* QR Masuk Slide-Over Panel (empty state ready for Plan 3 SSE) */}
      {qrDrawerOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end" role="presentation">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-[#1C1917]/50"
            onClick={() => setQrDrawerOpen(false)}
          />
          <div
            ref={qrPanelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Antrean QR Masuk"
            className="relative z-10 flex h-full w-96 max-w-[92vw] flex-col border-l border-[var(--color-border-divider)] bg-[var(--color-surface)] shadow-[var(--shadow-modal)]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border-divider)] px-5 py-4">
              <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                Antrean QR Masuk
              </h2>
              <button
                ref={qrCloseRef}
                type="button"
                aria-label="Tutup panel QR Masuk"
                onClick={() => setQrDrawerOpen(false)}
                className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <X size={20} weight="regular" aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <QrCode size={40} weight="regular" aria-hidden="true" className="text-[var(--color-text-secondary)]" />
              <p className="text-[1rem] font-semibold text-[var(--color-text-primary)]">
                Belum ada pesanan QR yang menunggu verifikasi.
              </p>
              <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
                Pesanan baru dari QR meja pelanggan akan muncul di sini tanpa menghapus keranjang kasir.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Quick Qty Numpad Modal (AUD-03) */}
      <Modal
        open={qtyEditItem !== null}
        title={qtyEditItem ? `Ubah jumlah: ${qtyEditItem.name}` : 'Ubah jumlah'}
        onClose={() => {
          setQtyEditItem(null);
          setQtyInputValue('');
        }}
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <div className="rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] px-4 py-3 text-center text-[1.375rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
            {qtyInputValue || '0'}
          </div>
          <Numpad
            value={qtyInputValue}
            onChange={setQtyInputValue}
            onSubmit={handleSubmitQtyNumpad}
            submitLabel="Simpan jumlah"
            maxLength={3}
          />
        </div>
      </Modal>

      {/* Customer Name Modal */}
      <Modal
        open={customerModalOpen}
        title={orderType === 'TAKEAWAY' ? 'Nama atau antrean' : 'Nama pelanggan'}
        onClose={() => setCustomerModalOpen(false)}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCustomerModalOpen(false)}>
              Batal
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setCustomerName(customerDraft.trim());
                setCustomerModalOpen(false);
              }}
            >
              Simpan nama
            </Button>
          </>
        }
      >
        <LabeledInput
          id="pos-customer-name-input"
          label="Nama pelanggan (opsional)"
          value={customerDraft}
          onChange={(event) => setCustomerDraft(event.target.value)}
          placeholder="Contoh: Budi"
        />
      </Modal>

      {/* Order Notes Modal */}
      <Modal
        open={orderNotesModalOpen}
        title="Catatan pesanan"
        onClose={() => setOrderNotesModalOpen(false)}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOrderNotesModalOpen(false)}>
              Batal
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setOrderNotes(orderNotesDraft.trim());
                setOrderNotesModalOpen(false);
              }}
            >
              Simpan catatan
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="pos-order-notes-input"
            className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
          >
            Catatan untuk seluruh pesanan
          </label>
          <textarea
            id="pos-order-notes-input"
            rows={3}
            value={orderNotesDraft}
            onChange={(event) => setOrderNotesDraft(event.target.value)}
            placeholder="Contoh: Sajikan bersamaan, pisah saus"
            className="w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] p-3 text-[0.9375rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]"
          />
        </div>
      </Modal>

      {/* Cart Item Note Editor Fallback Modal */}
      <Modal
        open={editItemTarget !== null}
        title={editItemTarget ? `Catatan: ${editItemTarget.name}` : 'Ubah item'}
        onClose={() => setEditItemTarget(null)}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditItemTarget(null)}>
              Batal
            </Button>
            <Button
              variant="primary"
              onClick={() => {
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
            >
              Simpan perubahan
            </Button>
          </>
        }
      >
        <LabeledInput
          id="pos-item-note-input"
          label="Catatan item"
          value={editItemNoteDraft}
          onChange={(event) => setEditItemNoteDraft(event.target.value)}
          placeholder="Contoh: Kurangi gula, pisah es"
        />
      </Modal>

      {/* Clear Cart Confirmation Modal */}
      <Modal
        open={clearConfirmOpen}
        title="Kosongkan keranjang?"
        onClose={() => setClearConfirmOpen(false)}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setClearConfirmOpen(false)}>
              Batal
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setCartItems([]);
                setAppliedCoupon(null);
                setOrderNotes('');
                setActiveDraftId(undefined);
                setClearConfirmOpen(false);
              }}
            >
              Kosongkan sekarang
            </Button>
          </>
        }
      >
        <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
          Semua item di keranjang saat ini akan dihapus dan kupon yang diterapkan dilepas.
        </p>
      </Modal>

      {/* Table Picker Fallback Modal */}
      <Modal
        open={tableModalOpen}
        title="Pilih meja"
        onClose={() => setTableModalOpen(false)}
        maxWidthClass="max-w-xl"
      >
        {initialTables.filter((t) => t.isActive).length === 0 ? (
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Belum ada meja aktif. Tambahkan meja di menu Meja & QR pada Admin.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {initialTables
              .filter((t) => t.isActive)
              .map((table) => {
                const isSelected = selectedTable?.id === table.id;
                return (
                  <button
                    key={table.id}
                    type="button"
                    onClick={() => {
                      setSelectedTable(table);
                      setTableModalOpen(false);
                    }}
                    className={`pressable flex min-h-[56px] flex-col items-start justify-center rounded-[var(--radius-md)] border px-3 py-2 text-left ${
                      isSelected
                        ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)]'
                        : 'border-[var(--color-border-control)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-subtle)]'
                    }`}
                  >
                    <span className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
                      {table.label}
                    </span>
                    <span className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                      {table.status === 'OCCUPIED' ? 'Terisi' : 'Kosong'} ({table.capacity} kursi)
                    </span>
                  </button>
                );
              })}
          </div>
        )}
      </Modal>

      {/* Coupon Modal */}
      <Modal
        open={couponModalOpen}
        title="Terapkan kupon"
        onClose={() => setCouponModalOpen(false)}
        maxWidthClass="max-w-md"
        footer={
          <>
            {appliedCoupon ? (
              <Button
                variant="danger"
                onClick={() => {
                  setAppliedCoupon(null);
                  setCouponCodeDraft('');
                  setCouponError('');
                  setCouponModalOpen(false);
                }}
              >
                Lepas kupon
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setCouponModalOpen(false)}>
              Tutup
            </Button>
            <Button variant="primary" onClick={() => handleApplyCouponCode(couponCodeDraft)}>
              Gunakan kupon
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <LabeledInput
            id="pos-coupon-code"
            label="Kode kupon"
            value={couponCodeDraft}
            error={couponError}
            onChange={(event) => {
              setCouponCodeDraft(event.target.value.toUpperCase());
              setCouponError('');
            }}
            placeholder="Contoh: NGOPI10"
          />
          {initialCoupons.filter((c) => c.isActive && c.channelScope !== 'QR').length > 0 ? (
            <div className="space-y-2">
              <p className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                Kupon aktif
              </p>
              <div className="flex flex-wrap gap-2">
                {initialCoupons
                  .filter((c) => c.isActive && c.channelScope !== 'QR')
                  .map((coupon) => (
                    <button
                      key={coupon.id}
                      type="button"
                      onClick={() => handleApplyCouponCode(coupon.code)}
                      className="pressable inline-flex min-h-[48px] items-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                    >
                      {coupon.code}
                    </button>
                  ))}
              </div>
            </div>
          ) : null}
        </div>
      </Modal>

      {/* QR Meja Info Modal */}
      <Modal
        open={qrTableModalOpen}
        title="QR Meja"
        onClose={() => setQrTableModalOpen(false)}
        maxWidthClass="max-w-sm"
        footer={
          <Button variant="secondary" onClick={() => setQrTableModalOpen(false)}>
            Tutup
          </Button>
        }
      >
        <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
          {selectedTable
            ? `Meja terpilih: ${selectedTable.label}. Kode meja: ${selectedTable.code}. Cetak atau kelola stiker QR melalui menu Meja & QR di Admin.`
            : 'Pilih meja terlebih dahulu pada tipe pesanan Makan di Tempat untuk melihat kode QR meja.'}
        </p>
      </Modal>

      {/* Generic Info Modal */}
      <Modal
        open={infoModal !== null}
        title={infoModal?.title ?? ''}
        onClose={() => setInfoModal(null)}
        maxWidthClass="max-w-sm"
        footer={
          <Button variant="secondary" onClick={() => setInfoModal(null)}>
            Tutup
          </Button>
        }
      >
        <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
          {infoModal?.message}
        </p>
      </Modal>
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

    const nextTables = tablesRes.status === 'fulfilled' ? tablesRes.value.tables : [];
    const nextCoupons = couponsRes.status === 'fulfilled' ? couponsRes.value.coupons : [];

    if (tablesRes.status === 'fulfilled') {
      setTables(nextTables);
    }
    if (couponsRes.status === 'fulfilled') {
      setCoupons(nextCoupons);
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
          tables: nextTables,
          coupons: nextCoupons,
        });
      } catch {
        // Kegagalan cache lokal tidak menghalangi kasir bekerja saat online
      }
      setLoading(false);
      return;
    }

    // Fallback to IndexedDB snapshot when catalog request fails (offline mode)
    try {
      const cached = await getCachedCatalogSnapshot();
      if (cached) {
        setCatalog({
          categories: cached.categories,
          products: cached.products,
          deliveryChannels: cached.deliveryChannels,
          taxRules: cached.taxRules,
        });
        if (cached.tables && tablesRes.status !== 'fulfilled') {
          setTables(cached.tables);
        }
        if (cached.coupons && couponsRes.status !== 'fulfilled') {
          setCoupons(cached.coupons);
        }
        setIsOnline(false);
        setLoading(false);
        return;
      }
    } catch {
      // Lanjut ke tampilan error bila IndexedDB tidak tersedia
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
