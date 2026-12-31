import { resolveUnitPriceRp, type CouponPricingInput, type OrderTaxRuleInput } from '../../../shared/pricing';
import type {
  DeliveryChannelCode,
  OrderType,
  ProductHighlight,
  ProductType,
  Station,
} from '../../../shared/types';
import type {
  CatalogResponseDto,
  ComboItemDto,
  CouponDto,
  DeliveryChannelDto,
  OrderItemDto,
  OrderItemInputDto,
  OrderRecordDto,
  TaxRuleDto,
  VariantGroupDto,
} from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { isIceLockedByHot } from '../../../shared/standardGroups';
import type {
  NormalizedDeliveryChannel,
  PosCartItem,
  SelectedCartVariant,
  SelectedComboComponent,
} from './CartPanel';
import type { NormalizedPosCategory, NormalizedPosProduct } from './CatalogPanel';

/** Selection values of the menu-label chips. They sit beside the category ids, which are never these. */
const BEST_SELLER_CATEGORY_ID = 'best-seller';
const NEW_MENU_CATEGORY_ID = 'new-menu';
/** The key of the All tile and chip. The page keeps null as the selection for every menu. */
export const ALL_MENUS_ID = 'all-menus';

export interface HighlightChip {
  id: string;
  highlight: ProductHighlight;
  label: string;
}

/** The menu-label chips in the order they lead the chip row: Best Seller first, New Menu second. */
export const HIGHLIGHT_CHIPS: readonly HighlightChip[] = [
  { id: BEST_SELLER_CATEGORY_ID, highlight: 'BEST_SELLER', label: 'Best Seller' },
  { id: NEW_MENU_CATEGORY_ID, highlight: 'NEW_MENU', label: 'New Menu' },
];

/** The headings of the category column, in the order they appear. */
export type CategoryGroupName = 'Drinks' | 'Food' | 'Bundles';
const CATEGORY_GROUP_ORDER: readonly CategoryGroupName[] = ['Drinks', 'Food', 'Bundles'];

/** One tile of the category column: a label (Best Seller, New Menu) or a category. */
export interface CategoryColumnTile {
  /** The selection value: a category id or a label chip id. */
  id: string;
  name: string;
  /** The photo of the first menu (sort order, then name) that has one; null draws the placeholder. */
  imageUrl: string | null;
  /** The group the menus lean to; it also picks the placeholder icon. */
  group: CategoryGroupName;
}

export interface CategoryColumnGroup {
  name: CategoryGroupName;
  tiles: CategoryColumnTile[];
}

export interface CategoryColumnModel {
  /** The All tile at the top (every menu); null when there are no menus. Its selection value is null. */
  allTile: CategoryColumnTile | null;
  labelTiles: CategoryColumnTile[];
  /** Only the groups that have tiles, in Drinks, Food, Bundles order. */
  groups: CategoryColumnGroup[];
}

/**
 * The column group of a set of menus (a category's active menus). It comes from the KDS station,
 * not the category's Drink/Food type (owner kept station grouping, 2026-12-31): only combos ->
 * Bundles; otherwise the regular menus vote,
 * bar for Drinks and everything else (kitchen, or no station such as pastry from the display) for
 * Food, a tie going to Drinks. No menus at all -> Food.
 */
export function categoryGroupOf(
  products: readonly Pick<NormalizedPosProduct, 'productType' | 'station'>[],
): CategoryGroupName {
  if (products.length === 0) return 'Food';
  const regular = products.filter((product) => product.productType !== 'COMBO');
  if (regular.length === 0) return 'Bundles';
  const bar = regular.filter((product) => product.station === 'BAR').length;
  return bar >= regular.length - bar ? 'Drinks' : 'Food';
}

function firstPhotoUrl(products: readonly NormalizedPosProduct[]): string | null {
  const first = [...products]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID'))
    .find((product) => Boolean(product.imageUrl));
  return first?.imageUrl ?? null;
}

function toTile(id: string, name: string, products: readonly NormalizedPosProduct[]): CategoryColumnTile {
  return { id, name, imageUrl: firstPhotoUrl(products), group: categoryGroupOf(products) };
}

/**
 * Every menu in the order the All view lists them (owner's call 2026-12-30: "best seller, new, drink,
 * food, berurutan saja"): Best Seller menus, then New Menu, then the categories in the column's order
 * (Drinks, Food, Bundles, category order inside each), then menus with no category. Each menu shows
 * once, in its first block; inside a block the incoming order (sort order, then name) stays.
 */
export function orderAllMenus<P extends Pick<NormalizedPosProduct, 'categoryId' | 'highlight'>>(
  products: readonly P[],
  categories: readonly NormalizedPosCategory[],
  allProducts: readonly NormalizedPosProduct[],
  highlightChips: readonly HighlightChip[],
): P[] {
  const categoryRank = new Map<string, number>();
  buildCategoryGroups(categories, allProducts)
    .flatMap((group) => group.tiles)
    .forEach((tile, index) => categoryRank.set(tile.id, index));
  const rank = (product: P): number => {
    const chip = highlightChips.findIndex((c) => c.highlight === product.highlight);
    if (chip >= 0) return chip;
    const category = product.categoryId === null ? undefined : categoryRank.get(product.categoryId);
    return highlightChips.length + (category ?? categoryRank.size);
  };
  return products
    .map((product, index) => ({ product, index, rank: rank(product) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.product);
}

function buildCategoryGroups(
  categories: readonly NormalizedPosCategory[],
  products: readonly NormalizedPosProduct[],
): CategoryColumnGroup[] {
  const categoryTiles = categories.map((category) =>
    toTile(
      category.id,
      category.name,
      products.filter((product) => product.categoryId === category.id),
    ),
  );
  return CATEGORY_GROUP_ORDER.map((name) => ({
    name,
    tiles: categoryTiles.filter((tile) => tile.group === name),
  })).filter((group) => group.tiles.length > 0);
}

/**
 * The category column: the All tile, the label tiles (only the chips passed in, which are those
 * with menus), then every category grouped as Drinks, Food and Bundles. Categories keep their given
 * order inside a group; a group without categories is left out. The All tile shows the photo of the
 * first menu in the All order that has one.
 */
export function buildCategoryColumn(
  categories: readonly NormalizedPosCategory[],
  products: readonly NormalizedPosProduct[],
  highlightChips: readonly HighlightChip[],
): CategoryColumnModel {
  const labelTiles = highlightChips.map((chip) =>
    toTile(
      chip.id,
      chip.label,
      products.filter((product) => product.highlight === chip.highlight),
    ),
  );
  const groups = buildCategoryGroups(categories, products);
  const ordered = orderAllMenus(products, categories, products, highlightChips);
  const allTile: CategoryColumnTile | null =
    products.length === 0
      ? null
      : {
          id: ALL_MENUS_ID,
          name: 'All',
          imageUrl: ordered.find((product) => Boolean(product.imageUrl))?.imageUrl ?? null,
          group: categoryGroupOf(products),
        };
  return { allTile, labelTiles, groups };
}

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
  highlight?: ProductHighlight | null;
}

export interface PosFixtureCategory {
  id: string;
  name: string;
  sortOrder: number;
  isActive?: boolean;
  isAddon?: boolean;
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

export const DEFAULT_TAX_RULES: Record<OrderType, OrderTaxRuleInput> = {
  DINE_IN: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
  TAKEAWAY: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
  DELIVERY: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
};

let fallbackLineIdCounter = 0;

export function createLineId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  fallbackLineIdCounter += 1;
  return `line-${Date.now()}-${fallbackLineIdCounter}`;
}

function normalizeHighlight(value: unknown): ProductHighlight | null {
  return value === 'BEST_SELLER' || value === 'NEW_MENU' ? value : null;
}

export function normalizeCatalog(input: PosCatalogInput | null | undefined): NormalizedPosCatalog {
  if (!input) {
    return {
      categories: [],
      products: [],
      taxRules: {
        DINE_IN: { ...DEFAULT_TAX_RULES.DINE_IN },
        TAKEAWAY: { ...DEFAULT_TAX_RULES.TAKEAWAY },
        DELIVERY: { ...DEFAULT_TAX_RULES.DELIVERY },
      },
      deliveryChannels: [],
    };
  }

  // Add-on categories (syrup, topping) are never sold on their own: their items reach the
  // cashier only as options inside the menus that tick them.
  const addonCategoryIds = new Set(
    input.categories.filter((category) => category.isAddon === true).map((category) => category.id),
  );
  const categories: NormalizedPosCategory[] = input.categories
    .filter((category) => category.isActive !== false && !addonCategoryIds.has(category.id))
    .map((category) => ({
      id: category.id,
      name: category.name,
      sortOrder: category.sortOrder,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id'));

  const products: NormalizedPosProduct[] = input.products
    .filter(
      (product) =>
        product.isActive !== false && !(product.categoryId && addonCategoryIds.has(product.categoryId)),
    )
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
        // A catalog cached before menu labels existed has none.
        highlight: normalizeHighlight(product.highlight),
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
      if (ch.isActive === false) continue;
      deliveryChannels.push({
        code: ch.channelCode,
        name: ch.displayName,
        defaultMarkupPct: ch.defaultMarkupPct,
        commissionPct: ch.commissionPct,
      });
    } else {
      if (ch.isActive === false) continue;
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

export function repriceCartItems(
  items: PosCartItem[],
  deliveryChannels: NormalizedDeliveryChannel[],
  productsById: Map<string, NormalizedPosProduct>,
  nextOrderType: OrderType,
  nextChannel: DeliveryChannelCode | null,
): PosCartItem[] {
  const channelCfg =
    nextOrderType === 'DELIVERY' && nextChannel
      ? deliveryChannels.find((ch) => ch.code === nextChannel)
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
}

export function hasVariantChoices(product: NormalizedPosProduct): boolean {
  return product.variantGroups.length > 0 || product.productType === 'COMBO';
}

/**
 * A menu whose price is still Rp0 (set up in admin, price not filled in yet). The cashier can't add
 * it, so it never goes out at Rp0 by mistake.
 */
export function hasNoPrice(product: Pick<NormalizedPosProduct, 'priceRp'>): boolean {
  return product.priceRp <= 0;
}

/**
 * Marks the picks the Bill summary leaves out: a group's default pick (Regular, Ice 100%,
 * Sugar 100%, the default beans) and the No ice that Hot forces. Temperature always shows. A line
 * whose menu is no longer in the catalog keeps every pick in view.
 */
export function markQuietPicks(
  groups: readonly VariantGroupDto[],
  picks: SelectedCartVariant[],
): SelectedCartVariant[] {
  const selections: Record<string, string[]> = {};
  for (const pick of picks) (selections[pick.groupId] ??= []).push(pick.variantId);
  const hot = isIceLockedByHot(groups, selections);
  return picks.map((pick) => {
    const group = groups.find((g) => g.id === pick.groupId);
    const variant = group?.variants.find((v) => v.id === pick.variantId);
    if (!group || !variant) return pick;
    const isQuiet =
      group.preset !== 'TEMPERATURE' &&
      (variant.isDefault || (hot && group.preset === 'ICE_LEVEL' && variant.presetKey === 'NONE'));
    return isQuiet ? { ...pick, isQuiet: true } : pick;
  });
}

export function findMergeableLineIndex(
  lines: PosCartItem[],
  productId: string,
  selectedVariants: SelectedCartVariant[],
): number {
  const wanted = new Set(selectedVariants.map((variant) => variant.variantId));
  return lines.findIndex((line) => {
    if (line.isCustom || line.productId !== productId) return false;
    if (line.notes.trim() !== '') return false;
    if (line.comboSelections.some((selection) => selection.variantIds.length > 0)) return false;
    const have = new Set(line.selectedVariants.map((variant) => variant.variantId));
    return have.size === wanted.size && [...have].every((id) => wanted.has(id));
  });
}

export function parseCouponTimestamp(raw: string, isEnd: boolean): number {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return Date.parse(
      isEnd ? `${trimmed}T23:59:59.999+07:00` : `${trimmed}T00:00:00+07:00`,
    );
  }
  const hasZone = /[zZ]|[+-]\d{2}:\d{2}$/.test(trimmed);
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  return Date.parse(hasZone ? normalized : `${normalized}Z`);
}

export function validateCouponForPos(
  coupon: CouponDto | undefined,
  subtotalRp: number,
  nowMs = Date.now(),
): { ok: true; applied: AppliedPosCoupon } | { ok: false; error: string } {
  if (!coupon || !coupon.isActive) {
    return { ok: false, error: 'Coupon code not found or not active.' };
  }
  if (coupon.channelScope === 'QR') {
    return { ok: false, error: 'This coupon only works for table QR orders.' };
  }
  if (coupon.validFrom) {
    const startMs = parseCouponTimestamp(coupon.validFrom, false);
    if (Number.isFinite(startMs) && nowMs < startMs) {
      return { ok: false, error: "This coupon code isn't valid yet." };
    }
  }
  if (coupon.validUntil) {
    const endMs = parseCouponTimestamp(coupon.validUntil, true);
    if (Number.isFinite(endMs) && nowMs > endMs) {
      return { ok: false, error: 'This coupon code has expired.' };
    }
  }
  if (coupon.quota !== null && coupon.usedCount >= coupon.quota) {
    return { ok: false, error: "This coupon's quota is used up." };
  }
  if (subtotalRp < coupon.minOrderAmount) {
    return {
      ok: false,
      error: `The minimum spend for this coupon is ${formatRupiah(coupon.minOrderAmount)}.`,
    };
  }
  return {
    ok: true,
    applied: {
      code: coupon.code,
      name: coupon.name,
      discountType: coupon.discountType,
      value: coupon.discountValue,
      maxDiscountRp: coupon.maxDiscountAmount,
      minSubtotalRp: coupon.minOrderAmount,
    },
  };
}

export function toOrderItemInputs(
  items: PosCartItem[],
  options?: { includeUnitPriceSnapshot?: boolean },
): OrderItemInputDto[] {
  const includeUnitPriceSnapshot = options?.includeUnitPriceSnapshot === true;
  return items.map((item) => ({
    productId: item.productId,
    isCustom: item.isCustom,
    name: item.isCustom ? item.name : undefined,
    unitPriceRp:
      item.isCustom || includeUnitPriceSnapshot ? item.unitPriceRp : undefined,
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
  }));
}

export function orderRecordToCartItems(
  draft: OrderRecordDto,
  productsById: Map<string, NormalizedPosProduct>,
): PosCartItem[] {
  const childrenByParent = new Map<string, OrderItemDto[]>();
  const topLevel: OrderItemDto[] = [];

  for (const item of draft.items) {
    if (item.comboParentItemId) {
      const list = childrenByParent.get(item.comboParentItemId) ?? [];
      list.push(item);
      childrenByParent.set(item.comboParentItemId, list);
    } else {
      topLevel.push(item);
    }
  }

  return topLevel.map((item) => {
    const product = item.productId ? productsById.get(item.productId) : undefined;
    const variantGroupByVariantId = new Map<string, string>();
    if (product) {
      for (const group of product.variantGroups) {
        for (const variant of group.variants) {
          variantGroupByVariantId.set(variant.id, group.id);
        }
      }
    }

    const selectedVariants: SelectedCartVariant[] = item.variants
      .filter((v): v is typeof v & { variantId: string } => Boolean(v.variantId))
      .map((v) => ({
        groupId: variantGroupByVariantId.get(v.variantId) ?? '',
        groupName: v.groupName,
        variantId: v.variantId,
        name: v.name,
        priceDeltaRp: v.priceDeltaRp,
      }));
    const summaryPicks = product ? markQuietPicks(product.variantGroups, selectedVariants) : selectedVariants;

    const children = childrenByParent.get(item.id) ?? [];
    const comboSelections: SelectedComboComponent[] = children.map((child) => {
      const compQtyPerParent = item.qty > 0 ? Math.max(1, Math.round(child.qty / item.qty)) : 1;
      const compDelta =
        child.variants.reduce((sum, v) => sum + v.priceDeltaRp, 0) * compQtyPerParent;
      return {
        componentProductId: child.productId ?? '',
        componentName: child.productName,
        qty: compQtyPerParent,
        variantIds: child.variants
          .map((v) => v.variantId)
          .filter((id): id is string => Boolean(id)),
        variantLabels: child.variants.map((v) => v.name),
        priceDeltaRp: compDelta,
      };
    });

    return {
      lineId: createLineId(),
      productId: item.productId,
      isCustom: item.isCustom,
      name: item.productName,
      sku: product?.sku ?? null,
      station: item.station,
      baseUnitPriceRp: product?.priceRp ?? item.unitPriceRp,
      unitPriceRp: item.unitPriceRp,
      qty: item.qty,
      selectedVariants: summaryPicks,
      comboSelections,
      variantsDeltaRp: item.variantTotalDeltaRp,
      notes: item.notes,
    };
  });
}
