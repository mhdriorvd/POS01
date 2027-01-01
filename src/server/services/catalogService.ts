import { randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import QRCode from 'qrcode';
import {
  computeItemCogsRp,
  resolveItemIngredientUsage,
  type RecipeLine,
} from '../../shared/bom';
import type {
  DeliveryChannelCode,
  OrderStatus,
  OrderType,
  ProductHighlight,
  ProductType,
  RecipeRuleType,
  Station,
} from '../../shared/types';
import type { StandardGroupPreset, StandardOptionKey } from '../../shared/standardGroups';
import { MAX_STAND_COUNT, MIN_STAND_COUNT, STAND_COUNT_MESSAGE } from '../../shared/stands';
import {
  formatTableCode,
  nextTableCodeNumber,
  suggestTableCodePrefix,
} from '../../shared/tableCodes';
import { withTransaction } from '../db/transaction';
import { recomputeProductAvailabilityForOutlet } from './inventoryService';
import { expireStaleQrOrders, parseUtcTimestampMs } from './paymentProvider';
import { resolveReportDateRange } from './reportService';

export type CouponDiscountType = 'PERCENT' | 'FIXED';
export type CouponChannelScope = 'POS' | 'QR' | 'BOTH';

export class CatalogError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  readonly code: string;
  readonly userMessage: string;

  constructor(
    status: 400 | 403 | 404 | 409,
    code: string,
    userMessage: string,
    technicalMessage?: string,
  ) {
    super(technicalMessage ?? userMessage);
    this.name = 'CatalogError';
    this.status = status;
    this.code = code;
    this.userMessage = userMessage;
  }
}

export interface CategoryRecord {
  id: string;
  outletId: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  /** Add-on category (syrup, topping): hidden from the cashier and QR menu, its items become options. */
  isAddon: boolean;
  /** ADD puts the item on top of the drink; SWAP exchanges one recipe line (milk type, beans). */
  addonKind: AddonKind;
  /**
   * Drink or Food for a menu category: a menu picked into it is made at the Bar or the Kitchen by default.
   * Always null for an add-on category.
   */
  kind: CategoryKind | null;
  createdAt: string;
}

export type AddonKind = 'ADD' | 'SWAP';

export type CategoryKind = 'DRINK' | 'FOOD';

export interface CreateCategoryInput {
  name: string;
  sortOrder?: number;
  isActive?: boolean;
  isAddon?: boolean;
  addonKind?: AddonKind;
  /** Required for a menu category. Ignored for an add-on category, which stores none. */
  kind?: CategoryKind;
}

export interface UpdateCategoryInput {
  name?: string;
  sortOrder?: number;
  isActive?: boolean;
  isAddon?: boolean;
  addonKind?: AddonKind;
  /** Left as it is when omitted. An add-on category always ends with none. */
  kind?: CategoryKind;
}

export interface RecipeLineInput {
  ingredientId: string;
  qty: number;
  roleTag?: string | null;
}

export interface ProductRecipeLineRecord {
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  qty: number;
  roleTag: string | null;
}

export interface VariantRecipeRuleInput {
  ruleType: RecipeRuleType;
  targetRoleTag?: string | null;
  targetIngredientId?: string | null;
  replacementIngredientId?: string | null;
  ingredientId?: string | null;
  qty?: number | null;
  scaleFactor?: number | null;
}

export interface VariantRecipeRuleRecord {
  id: string;
  ruleType: RecipeRuleType;
  targetRoleTag: string | null;
  targetIngredientId: string | null;
  replacementIngredientId: string | null;
  qty: number | null;
  scaleFactor: number | null;
}

export interface VariantInput {
  id?: string;
  name: string;
  presetKey?: StandardOptionKey | null;
  priceDeltaRp?: number;
  isDefault?: boolean;
  sortOrder?: number;
  isActive?: boolean;
  rules?: VariantRecipeRuleInput[];
}

export interface VariantRecord {
  id: string;
  name: string;
  presetKey: StandardOptionKey | null;
  priceDeltaRp: number;
  isDefault: boolean;
  sortOrder: number;
  isActive: boolean;
  isAvailable: boolean;
  rules: VariantRecipeRuleRecord[];
}

export interface VariantGroupInput {
  id?: string;
  name: string;
  preset?: StandardGroupPreset | null;
  isRequired?: boolean;
  isMultiSelect?: boolean;
  sortOrder?: number;
  variants: VariantInput[];
}

export interface VariantGroupRecord {
  id: string;
  name: string;
  preset: StandardGroupPreset | null;
  /** The add-on category this group is copied from; null for standard and hand-made groups. */
  addonCategoryId: string | null;
  /** For a swap add-on group: the ingredient of the menu's recipe line its options exchange. */
  addonTargetIngredientId: string | null;
  isRequired: boolean;
  isMultiSelect: boolean;
  sortOrder: number;
  variants: VariantRecord[];
}

export interface ChannelPriceOverrideInput {
  channelCode: DeliveryChannelCode;
  overridePriceRp: number | null;
}

export interface ChannelPriceOverrideRecord {
  channelCode: DeliveryChannelCode;
  overridePriceRp: number;
}

export interface ComboItemInput {
  productId: string;
  qty: number;
  allowVariantSelection?: boolean;
  sortOrder?: number;
}

export interface ComboItemRecord {
  productId: string;
  componentName: string;
  componentStation: Station;
  qty: number;
  allowVariantSelection: boolean;
  sortOrder: number;
}

export interface CreateProductInput {
  categoryId?: string | null;
  sku?: string;
  barcode?: string | null;
  name: string;
  description?: string;
  imageUrl?: string | null;
  highlight?: ProductHighlight | null;
  productType: ProductType;
  station: Station;
  priceRp: number;
  isActive?: boolean;
  sortOrder?: number;
  baseRecipe?: RecipeLineInput[];
  variantGroups?: VariantGroupInput[];
  /** Add-on categories this menu ticks; the server builds their option groups. */
  addonCategoryIds?: string[];
  /** For ticked swap categories: category id to the ingredient of the recipe line to swap. */
  addonTargets?: Record<string, string>;
  channelPrices?: ChannelPriceOverrideInput[];
  comboItems?: ComboItemInput[];
}

export interface UpdateProductInput {
  categoryId?: string | null;
  sku?: string;
  barcode?: string | null;
  name?: string;
  description?: string;
  imageUrl?: string | null;
  highlight?: ProductHighlight | null;
  productType?: ProductType;
  station?: Station;
  priceRp?: number;
  isActive?: boolean;
  sortOrder?: number;
  baseRecipe?: RecipeLineInput[];
  variantGroups?: VariantGroupInput[];
  /** Add-on categories this menu ticks; the server builds their option groups. */
  addonCategoryIds?: string[];
  /** For ticked swap categories: category id to the ingredient of the recipe line to swap. */
  addonTargets?: Record<string, string>;
  channelPrices?: ChannelPriceOverrideInput[];
  comboItems?: ComboItemInput[];
}

export interface CatalogProductRecord {
  id: string;
  outletId: string;
  categoryId: string | null;
  sku: string;
  barcode: string | null;
  name: string;
  description: string;
  imageUrl: string | null;
  highlight: ProductHighlight | null;
  productType: ProductType;
  station: Station;
  priceRp: number;
  isActive: boolean;
  manualAvailableOverride: boolean;
  sortOrder: number;
  isAvailable: boolean;
  unavailableVariantIds: string[];
  channelPrices: Record<string, number>;
  channelPriceOverrides: ChannelPriceOverrideRecord[];
  estimatedCogsRp: number;
  normalMarginPct: number;
  ojolNetMarginPct: Record<string, number>;
  baseRecipe: ProductRecipeLineRecord[];
  variantGroups: VariantGroupRecord[];
  comboItems: ComboItemRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface TableRecord {
  id: string;
  outletId: string;
  area: string;
  code: string;
  label: string;
  qrToken: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * A named place tables are grouped in (Indoor, Teras). `tables.area` holds the name, so a rename moves the tables.
 * Areas have no ordering setting: they are always listed A to Z (owner 2026-12-31).
 */
export interface TableAreaRecord {
  id: string;
  name: string;
  isActive: boolean;
  /** Tables of this outlet whose area is this name, letter case ignored. Deleted tables are not counted. */
  tableCount: number;
  /** The 3 letters every code of this area starts with. Fixed when the area is made; a rename keeps it. */
  codePrefix: string;
  /** The code the next table made in this area gets, so the New table form can show it before it is saved. */
  nextCode: string;
}

export interface CreateTableAreaInput {
  name: string;
  isActive?: boolean;
}

export interface UpdateTableAreaInput {
  name?: string;
  isActive?: boolean;
}

/** The code is made from the area, so it is not part of the input. */
export interface CreateTableInput {
  area?: string;
  label: string;
  isActive?: boolean;
}

/** `area` may only repeat the table's own area: a table never changes area. The code cannot be set. */
export interface UpdateTableInput {
  area?: string;
  label?: string;
  isActive?: boolean;
}

export interface CouponRecord {
  id: string;
  outletId: string;
  code: string;
  name: string;
  discountType: CouponDiscountType;
  discountValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  channelScope: CouponChannelScope;
  quota: number | null;
  usedCount: number;
  validFrom: string | null;
  validUntil: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCouponInput {
  code: string;
  name: string;
  discountType: CouponDiscountType;
  discountValue: number;
  maxDiscountAmount?: number | null;
  minOrderAmount?: number;
  channelScope?: CouponChannelScope;
  quota?: number | null;
  validFrom?: string | null;
  validUntil?: string | null;
  isActive?: boolean;
}

export interface UpdateCouponInput {
  code?: string;
  name?: string;
  discountType?: CouponDiscountType;
  discountValue?: number;
  maxDiscountAmount?: number | null;
  minOrderAmount?: number;
  channelScope?: CouponChannelScope;
  quota?: number | null;
  validFrom?: string | null;
  validUntil?: string | null;
  isActive?: boolean;
}

export interface OutletProfileRecord {
  id: string;
  name: string;
  address: string;
  phone: string;
  logoUrl: string | null;
  staticQrisUrl: string | null;
  demoPaymentEnabled: boolean;
  kdsSlaWarnMin: number;
  kdsSlaCriticalMin: number;
  standCount: number;
  printerConfig: Record<string, unknown>;
  language: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateOutletProfileInput {
  name?: string;
  address?: string;
  phone?: string;
  logoUrl?: string | null;
  staticQrisUrl?: string | null;
  demoPaymentEnabled?: boolean;
  kdsSlaWarnMin?: number;
  kdsSlaCriticalMin?: number;
  standCount?: number;
  printerConfig?: Record<string, unknown>;
  language?: string;
}

export interface TaxRuleRecord {
  id: string;
  outletId: string;
  orderType: OrderType;
  serviceChargePct: number;
  taxPct: number;
  taxIncludesService: boolean;
  updatedAt: string;
}

export interface TaxRuleInput {
  orderType: OrderType;
  serviceChargePct: number;
  taxPct: number;
  taxIncludesService: boolean;
}

export interface DeliveryChannelRecord {
  id: string;
  outletId: string;
  channelCode: DeliveryChannelCode;
  displayName: string;
  isActive: boolean;
  defaultMarkupPct: number;
  commissionPct: number;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryChannelInput {
  channelCode: DeliveryChannelCode;
  displayName?: string;
  isActive: boolean;
  defaultMarkupPct: number;
  commissionPct: number;
}

export interface OutletSettingsResult {
  outlet: OutletProfileRecord;
  taxRules: TaxRuleRecord[];
  deliveryChannels: DeliveryChannelRecord[];
}

export interface CatalogWithAvailabilityResult {
  categories: CategoryRecord[];
  products: CatalogProductRecord[];
  deliveryChannels: DeliveryChannelRecord[];
  taxRules: TaxRuleRecord[];
}

interface CategoryRow {
  id: string;
  outlet_id: string;
  name: string;
  sort_order: number;
  is_active: number;
  is_addon: number;
  addon_kind: AddonKind;
  kind: CategoryKind | null;
  created_at: string;
}

interface ProductRow {
  id: string;
  outlet_id: string;
  category_id: string | null;
  sku: string;
  barcode: string | null;
  name: string;
  description: string;
  image_url: string | null;
  highlight: ProductHighlight | null;
  product_type: ProductType;
  station: Station;
  base_price: number;
  is_active: number;
  manual_available_override: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  /** Set while the menu sits in Deleted menus (owner's call 2026-12-31). */
  deleted_at: string | null;
  active_before_delete: number | null;
}

interface ProductRecipeJoinedRow {
  product_id: string;
  ingredient_id: string;
  ingredient_name: string;
  base_unit: string;
  qty: number;
  role_tag: string | null;
}

interface VariantGroupRow {
  id: string;
  product_id: string;
  name: string;
  is_required: number;
  is_multi_select: number;
  sort_order: number;
  preset: StandardGroupPreset | null;
  addon_category_id: string | null;
  addon_target_ingredient_id: string | null;
}

interface VariantRow {
  id: string;
  variant_group_id: string;
  name: string;
  price_delta: number;
  is_default: number;
  sort_order: number;
  is_active: number;
  preset_key: StandardOptionKey | null;
}

interface VariantRuleRow {
  id: string;
  variant_id: string;
  rule_type: RecipeRuleType;
  target_role_tag: string | null;
  target_ingredient_id: string | null;
  replacement_ingredient_id: string | null;
  qty: number | null;
  scale_factor: number | null;
}

interface ChannelPriceRow {
  product_id: string;
  channel_code: DeliveryChannelCode;
  override_price: number;
}

interface ComboItemJoinedRow {
  combo_product_id: string;
  component_product_id: string;
  component_name: string;
  component_station: Station;
  quantity: number;
  allow_variant_selection: number;
  sort_order: number;
}

interface TableRow {
  id: string;
  outlet_id: string;
  area: string;
  code: string;
  label: string;
  qr_token: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface TableAreaRow {
  id: string;
  outlet_id: string;
  name: string;
  is_active: number;
  code_prefix: string | null;
  table_count: number;
}

interface CouponRow {
  id: string;
  outlet_id: string;
  code: string;
  name: string;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_amount: number | null;
  min_order_amount: number;
  channel_scope: CouponChannelScope;
  quota: number | null;
  used_count: number;
  valid_from: string | null;
  valid_until: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface OutletRow {
  id: string;
  name: string;
  address: string;
  phone: string;
  logo_url: string | null;
  static_qris_url: string | null;
  demo_payment_enabled: number;
  kds_sla_warn_min: number;
  kds_sla_critical_min: number;
  stand_count: number;
  printer_config_json: string;
  language: string;
  created_at: string;
  updated_at: string;
}

interface TaxRuleRow {
  id: string;
  outlet_id: string;
  order_type: OrderType;
  service_charge_pct: number;
  tax_pct: number;
  tax_includes_service: number;
  updated_at: string;
}

interface DeliveryChannelRow {
  id: string;
  outlet_id: string;
  channel_code: DeliveryChannelCode;
  display_name: string;
  is_active: number;
  default_markup_pct: number;
  commission_pct: number;
  created_at: string;
  updated_at: string;
}

const DEFAULT_CHANNEL_LABELS: Record<DeliveryChannelCode, string> = {
  GOFOOD: 'GoFood',
  GRABFOOD: 'GrabFood',
  SHOPEEFOOD: 'ShopeeFood',
  CAFE_COURIER: 'Cafe courier',
};

const VALID_CHANNEL_CODES = new Set<DeliveryChannelCode>([
  'GOFOOD',
  'GRABFOOD',
  'SHOPEEFOOD',
  'CAFE_COURIER',
]);

const DATA_IMAGE_URL_REGEX =
  /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;
const MAX_DATA_URL_LENGTH = 2_000_000;

function isUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Error && /UNIQUE constraint failed/i.test(err.message)
  );
}

/** The duplicate-SKU error, naming the deleted menu when the SKU belongs to one. */
function duplicateSkuError(db: DatabaseSync, outletId: string, sku: string | undefined): CatalogError {
  const owner = sku
    ? (db
        .prepare('SELECT name, deleted_at FROM products WHERE outlet_id = ? AND sku = ?')
        .get(outletId, sku.trim()) as { name: string; deleted_at: string | null } | undefined)
    : undefined;
  if (owner?.deleted_at) {
    return new CatalogError(
      409,
      'DUPLICATE_SKU',
      `That SKU belongs to "${owner.name}" in Deleted menus. Restore it, or use another SKU.`,
    );
  }
  return new CatalogError(409, 'DUPLICATE_SKU', 'That product SKU is already used.');
}

function generateQrToken(): string {
  return randomBytes(18).toString('base64url');
}

function generateProductSku(): string {
  return `PRD-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function normalizeOptionalUrl(
  value: string | null | undefined,
  fieldLabel: string,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
      throw new CatalogError(
        400,
        'INVALID_URL',
        `Invalid ${fieldLabel} URL.`,
      );
    }
    return trimmed;
  }
  if (trimmed.toLowerCase().startsWith('data:')) {
    if (
      trimmed.length > MAX_DATA_URL_LENGTH ||
      !DATA_IMAGE_URL_REGEX.test(trimmed)
    ) {
      throw new CatalogError(
        400,
        'INVALID_URL',
        `Invalid ${fieldLabel} URL or the image is too large.`,
      );
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new CatalogError(
        400,
        'INVALID_URL',
        `Invalid ${fieldLabel} URL.`,
      );
    }
    return trimmed;
  } catch (err) {
    if (err instanceof CatalogError) {
      throw err;
    }
    throw new CatalogError(
      400,
      'INVALID_URL',
      `Invalid ${fieldLabel} URL.`,
    );
  }
}

function normalizeCouponCode(rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase();
  if (!normalized || normalized.length > 40) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'Enter a coupon code (at most 40 characters).',
    );
  }
  return normalized;
}

function assertIntegerRp(
  value: number,
  label: string,
  allowNegative = false,
): number {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0)) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      allowNegative
        ? `${label} must be a whole Rupiah amount.`
        : `${label} must be a whole Rupiah amount of 0 or more.`,
    );
  }
  return value;
}

function assertPct(value: number, label: string, maxPct = 100): number {
  if (!Number.isFinite(value) || value < 0 || value > maxPct) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      `${label} must be between 0 and ${maxPct}.`,
    );
  }
  return value;
}

function computeMarginPct(revenueRp: number, cogsRp: number): number {
  if (revenueRp <= 0) {
    return 0;
  }
  const rounded = Math.round(((revenueRp - cogsRp) / revenueRp) * 10000) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function parsePrinterConfigJson(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function toCategoryRecord(row: CategoryRow): CategoryRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    name: row.name,
    sortOrder: row.sort_order,
    isActive: row.is_active === 1,
    isAddon: row.is_addon === 1,
    addonKind: row.addon_kind === 'SWAP' ? 'SWAP' : 'ADD',
    kind: row.kind === 'DRINK' || row.kind === 'FOOD' ? row.kind : null,
    createdAt: row.created_at,
  };
}

function toTableRecord(row: TableRow): TableRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    area: row.area,
    code: row.code,
    label: row.label,
    qrToken: row.qr_token,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toTableAreaRecord(db: DatabaseSync, row: TableAreaRow): TableAreaRecord {
  const codePrefix = row.code_prefix ?? '';
  return {
    id: row.id,
    name: row.name,
    isActive: row.is_active === 1,
    tableCount: row.table_count,
    codePrefix,
    nextCode: codePrefix ? nextTableCode(db, row.outlet_id, codePrefix) : '',
  };
}

function toCouponRecord(row: CouponRow): CouponRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    code: row.code,
    name: row.name,
    discountType: row.discount_type,
    discountValue: row.discount_value,
    maxDiscountAmount: row.max_discount_amount,
    minOrderAmount: row.min_order_amount,
    channelScope: row.channel_scope,
    quota: row.quota,
    usedCount: row.used_count,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toOutletProfileRecord(row: OutletRow): OutletProfileRecord {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    phone: row.phone,
    logoUrl: row.logo_url,
    staticQrisUrl: row.static_qris_url,
    demoPaymentEnabled: row.demo_payment_enabled === 1,
    kdsSlaWarnMin: row.kds_sla_warn_min,
    kdsSlaCriticalMin: row.kds_sla_critical_min,
    standCount: row.stand_count,
    printerConfig: parsePrinterConfigJson(row.printer_config_json),
    language: row.language,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toTaxRuleRecord(row: TaxRuleRow): TaxRuleRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    orderType: row.order_type,
    serviceChargePct: row.service_charge_pct,
    taxPct: row.tax_pct,
    taxIncludesService: row.tax_includes_service === 1,
    updatedAt: row.updated_at,
  };
}

function toDeliveryChannelRecord(row: DeliveryChannelRow): DeliveryChannelRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    channelCode: row.channel_code,
    displayName: row.display_name,
    isActive: row.is_active === 1,
    defaultMarkupPct: row.default_markup_pct,
    commissionPct: row.commission_pct,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function requireCategoryRow(
  db: DatabaseSync,
  outletId: string,
  categoryId: string,
): CategoryRow {
  const row = db
    .prepare('SELECT * FROM categories WHERE id = ? AND outlet_id = ?')
    .get(categoryId, outletId) as CategoryRow | undefined;
  if (!row) {
    throw new CatalogError(
      404,
      'CATEGORY_NOT_FOUND',
      'Category not found.',
    );
  }
  return row;
}

function requireProductRow(
  db: DatabaseSync,
  outletId: string,
  productId: string,
): ProductRow {
  const row = db
    .prepare('SELECT * FROM products WHERE id = ? AND outlet_id = ?')
    .get(productId, outletId) as ProductRow | undefined;
  if (!row) {
    throw new CatalogError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }
  return row;
}

function requireIngredientExists(
  db: DatabaseSync,
  outletId: string,
  ingredientId: string,
): void {
  const row = db
    .prepare('SELECT id FROM ingredients WHERE id = ? AND outlet_id = ?')
    .get(ingredientId, outletId) as { id: string } | undefined;
  if (!row) {
    throw new CatalogError(
      404,
      'INGREDIENT_NOT_FOUND',
      'Ingredient not found.',
    );
  }
}

function requireTableRow(
  db: DatabaseSync,
  outletId: string,
  tableId: string,
): TableRow {
  const row = db
    .prepare('SELECT * FROM tables WHERE id = ? AND outlet_id = ? AND deleted_at IS NULL')
    .get(tableId, outletId) as TableRow | undefined;
  if (!row) {
    throw new CatalogError(404, 'TABLE_NOT_FOUND', 'Table not found.');
  }
  return row;
}

const TABLE_AREA_SELECT = `SELECT a.*,
       (SELECT COUNT(*) FROM tables t
        WHERE t.outlet_id = a.outlet_id AND t.area = a.name COLLATE NOCASE
          AND t.deleted_at IS NULL) AS table_count
  FROM table_areas a`;

function requireTableAreaRow(
  db: DatabaseSync,
  outletId: string,
  areaId: string,
): TableAreaRow {
  const row = db
    .prepare(`${TABLE_AREA_SELECT} WHERE a.id = ? AND a.outlet_id = ?`)
    .get(areaId, outletId) as TableAreaRow | undefined;
  if (!row) {
    throw new CatalogError(404, 'TABLE_AREA_NOT_FOUND', 'Area not found.');
  }
  return row;
}

function requireCouponRow(
  db: DatabaseSync,
  outletId: string,
  couponId: string,
): CouponRow {
  const row = db
    .prepare('SELECT * FROM coupons WHERE id = ? AND outlet_id = ?')
    .get(couponId, outletId) as CouponRow | undefined;
  if (!row) {
    throw new CatalogError(404, 'COUPON_NOT_FOUND', 'Coupon not found.');
  }
  return row;
}

function requireOutletRow(db: DatabaseSync, outletId: string): OutletRow {
  const row = db
    .prepare('SELECT * FROM outlets WHERE id = ?')
    .get(outletId) as OutletRow | undefined;
  if (!row) {
    throw new CatalogError(404, 'OUTLET_NOT_FOUND', 'Outlet not found.');
  }
  return row;
}

function hasCycleFrom(
  startId: string,
  adjacency: Map<string, string[]>,
): boolean {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function dfs(nodeId: string): boolean {
    if (visiting.has(nodeId)) {
      return true;
    }
    if (visited.has(nodeId)) {
      return false;
    }
    visiting.add(nodeId);
    for (const nextId of adjacency.get(nodeId) ?? []) {
      if (dfs(nextId)) {
        return true;
      }
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
    return false;
  }

  return dfs(startId);
}

function saveProductBaseRecipe(
  db: DatabaseSync,
  outletId: string,
  productId: string,
  baseRecipe: RecipeLineInput[],
): void {
  const seen = new Set<string>();
  for (const line of baseRecipe) {
    const ingredientId = line.ingredientId.trim();
    if (!ingredientId) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Choose a base recipe ingredient.',
      );
    }
    if (!Number.isFinite(line.qty) || line.qty <= 0) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Recipe ingredient amounts must be greater than 0.',
      );
    }
    if (seen.has(ingredientId)) {
      throw new CatalogError(
        400,
        'DUPLICATE_RECIPE_INGREDIENT',
        "Base recipe ingredients can't repeat.",
      );
    }
    seen.add(ingredientId);
    requireIngredientExists(db, outletId, ingredientId);
  }

  db.prepare(
    'DELETE FROM product_recipes WHERE product_id = ? AND outlet_id = ?',
  ).run(productId, outletId);

  const insertStmt = db.prepare(
    `INSERT INTO product_recipes (id, outlet_id, product_id, ingredient_id, qty, role_tag)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const line of baseRecipe) {
    const roleTag = line.roleTag?.trim() ? line.roleTag.trim() : null;
    insertStmt.run(
      randomUUID(),
      outletId,
      productId,
      line.ingredientId.trim(),
      line.qty,
      roleTag,
    );
  }
}

function saveProductChannelPrices(
  db: DatabaseSync,
  outletId: string,
  productId: string,
  channelPrices: ChannelPriceOverrideInput[],
): void {
  const seen = new Set<DeliveryChannelCode>();
  for (const item of channelPrices) {
    if (!VALID_CHANNEL_CODES.has(item.channelCode)) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Invalid delivery channel code.',
      );
    }
    if (seen.has(item.channelCode)) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        "Price channels can't repeat.",
      );
    }
    seen.add(item.channelCode);
    if (item.overridePriceRp !== null) {
      assertIntegerRp(item.overridePriceRp, 'Channel price');
    }
  }

  db.prepare(
    'DELETE FROM product_channel_prices WHERE product_id = ? AND outlet_id = ?',
  ).run(productId, outletId);

  const insertStmt = db.prepare(
    `INSERT INTO product_channel_prices (id, outlet_id, product_id, channel_code, override_price)
     VALUES (?, ?, ?, ?, ?)`,
  );
  for (const item of channelPrices) {
    if (item.overridePriceRp !== null) {
      insertStmt.run(
        randomUUID(),
        outletId,
        productId,
        item.channelCode,
        item.overridePriceRp,
      );
    }
  }
}

function normalizeAndValidateVariantRule(
  db: DatabaseSync,
  outletId: string,
  rule: VariantRecipeRuleInput,
): {
  ruleType: RecipeRuleType;
  targetRoleTag: string | null;
  targetIngredientId: string | null;
  replacementIngredientId: string | null;
  qty: number | null;
  scaleFactor: number | null;
} {
  const targetRoleTag = rule.targetRoleTag?.trim()
    ? rule.targetRoleTag.trim()
    : null;
  let targetIngredientId = rule.targetIngredientId?.trim()
    ? rule.targetIngredientId.trim()
    : null;
  let replacementIngredientId = rule.replacementIngredientId?.trim()
    ? rule.replacementIngredientId.trim()
    : null;
  const fallbackAddIngredientId = rule.ingredientId?.trim()
    ? rule.ingredientId.trim()
    : null;

  if (rule.ruleType === 'ADD') {
    const addIngredientId =
      targetIngredientId ?? replacementIngredientId ?? fallbackAddIngredientId;
    if (!addIngredientId) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'ADD rules need an ingredient to add.',
      );
    }
    requireIngredientExists(db, outletId, addIngredientId);
    if (rule.qty == null || !Number.isFinite(rule.qty) || rule.qty <= 0) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'ADD rules need an amount greater than 0.',
      );
    }
    return {
      ruleType: 'ADD',
      targetRoleTag,
      targetIngredientId: addIngredientId,
      replacementIngredientId: null,
      qty: rule.qty,
      scaleFactor: null,
    };
  }

  if (!targetRoleTag && !targetIngredientId) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      `${rule.ruleType} rules need a role tag or a target ingredient.`,
    );
  }
  if (targetIngredientId) {
    requireIngredientExists(db, outletId, targetIngredientId);
  }

  if (rule.ruleType === 'REMOVE') {
    return {
      ruleType: 'REMOVE',
      targetRoleTag,
      targetIngredientId,
      replacementIngredientId: null,
      qty: null,
      scaleFactor: null,
    };
  }

  if (rule.ruleType === 'REPLACE') {
    if (!replacementIngredientId) {
      replacementIngredientId = fallbackAddIngredientId;
    }
    if (!replacementIngredientId) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'REPLACE rules need a replacement ingredient.',
      );
    }
    requireIngredientExists(db, outletId, replacementIngredientId);
    return {
      ruleType: 'REPLACE',
      targetRoleTag,
      targetIngredientId,
      replacementIngredientId,
      qty: null,
      scaleFactor: null,
    };
  }

  if (rule.ruleType === 'SCALE') {
    if (
      rule.scaleFactor == null ||
      !Number.isFinite(rule.scaleFactor) ||
      rule.scaleFactor <= 0
    ) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'SCALE rules need a scale factor greater than 0.',
      );
    }
    return {
      ruleType: 'SCALE',
      targetRoleTag,
      targetIngredientId,
      replacementIngredientId: null,
      qty: null,
      scaleFactor: rule.scaleFactor,
    };
  }

  throw new CatalogError(
    400,
    'VALIDATION_ERROR',
    'Invalid variant recipe rule type.',
  );
}

function saveProductVariantGroups(
  db: DatabaseSync,
  outletId: string,
  productId: string,
  variantGroups: VariantGroupInput[],
): void {
  const existingGroups = db
    .prepare(
      // Add-on groups belong to the server (syncAddonCategory); the hand-made list never touches them.
      'SELECT id FROM variant_groups WHERE product_id = ? AND outlet_id = ? AND addon_category_id IS NULL',
    )
    .all(productId, outletId) as Array<{ id: string }>;
  const existingGroupIds = new Set(existingGroups.map((g) => g.id));

  const existingVariants = db
    .prepare(
      `SELECT v.id, v.variant_group_id
       FROM variants v
       JOIN variant_groups g ON g.id = v.variant_group_id
       WHERE g.product_id = ? AND v.outlet_id = ? AND g.outlet_id = ? AND g.addon_category_id IS NULL`,
    )
    .all(productId, outletId, outletId) as Array<{
    id: string;
    variant_group_id: string;
  }>;
  const existingVariantGroupById = new Map<string, string>();
  for (const row of existingVariants) {
    existingVariantGroupById.set(row.id, row.variant_group_id);
  }

  const keptGroupIds = new Set<string>();
  const keptVariantIds = new Set<string>();
  const seenGroupIds = new Set<string>();
  const seenVariantIds = new Set<string>();

  const insertGroupStmt = db.prepare(
    `INSERT INTO variant_groups (id, outlet_id, product_id, name, is_required, is_multi_select, sort_order, preset)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const updateGroupStmt = db.prepare(
    `UPDATE variant_groups
     SET name = ?, is_required = ?, is_multi_select = ?, sort_order = ?, preset = ?
     WHERE id = ? AND outlet_id = ? AND product_id = ?`,
  );
  const insertVariantStmt = db.prepare(
    `INSERT INTO variants (id, outlet_id, variant_group_id, name, price_delta, is_default, sort_order, is_active, preset_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const updateVariantStmt = db.prepare(
    `UPDATE variants
     SET name = ?, price_delta = ?, is_default = ?, sort_order = ?, is_active = ?, preset_key = ?
     WHERE id = ? AND outlet_id = ? AND variant_group_id = ?`,
  );
  const deleteRulesStmt = db.prepare(
    'DELETE FROM variant_recipe_rules WHERE variant_id = ? AND outlet_id = ?',
  );
  const insertRuleStmt = db.prepare(
    `INSERT INTO variant_recipe_rules (
       id, outlet_id, variant_id, rule_type, target_role_tag,
       target_ingredient_id, replacement_ingredient_id, qty, scale_factor
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  for (let gIndex = 0; gIndex < variantGroups.length; gIndex++) {
    const group = variantGroups[gIndex];
    const groupName = group.name.trim();
    if (!groupName) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Enter a variant group name.',
      );
    }

    let groupId: string;
    if (group.id !== undefined) {
      const requestedId = group.id.trim();
      if (!existingGroupIds.has(requestedId)) {
        throw new CatalogError(
          404,
          'VARIANT_GROUP_NOT_FOUND',
          'Variant group not found on this product.',
        );
      }
      if (seenGroupIds.has(requestedId)) {
        throw new CatalogError(
          400,
          'VALIDATION_ERROR',
          "Variant group IDs can't repeat.",
        );
      }
      seenGroupIds.add(requestedId);
      groupId = requestedId;
      updateGroupStmt.run(
        groupName,
        group.isRequired ? 1 : 0,
        group.isMultiSelect ? 1 : 0,
        group.sortOrder ?? gIndex,
        group.preset ?? null,
        groupId,
        outletId,
        productId,
      );
    } else {
      groupId = randomUUID();
      insertGroupStmt.run(
        groupId,
        outletId,
        productId,
        groupName,
        group.isRequired ? 1 : 0,
        group.isMultiSelect ? 1 : 0,
        group.sortOrder ?? gIndex,
        group.preset ?? null,
      );
    }
    keptGroupIds.add(groupId);

    for (let vIndex = 0; vIndex < group.variants.length; vIndex++) {
      const variant = group.variants[vIndex];
      const variantName = variant.name.trim();
      if (!variantName) {
        throw new CatalogError(
          400,
          'VALIDATION_ERROR',
          'Enter a variant option name.',
        );
      }
      const priceDeltaRp = assertIntegerRp(
        variant.priceDeltaRp ?? 0,
        'Variant price difference',
        true,
      );

      let variantId: string;
      if (variant.id !== undefined) {
        const requestedVariantId = variant.id.trim();
        if (existingVariantGroupById.get(requestedVariantId) !== groupId) {
          throw new CatalogError(
            404,
            'VARIANT_NOT_FOUND',
            'Variant option not found in this group.',
          );
        }
        if (seenVariantIds.has(requestedVariantId)) {
          throw new CatalogError(
            400,
            'VALIDATION_ERROR',
            "Variant option IDs can't repeat.",
          );
        }
        seenVariantIds.add(requestedVariantId);
        variantId = requestedVariantId;
        updateVariantStmt.run(
          variantName,
          priceDeltaRp,
          variant.isDefault ? 1 : 0,
          variant.sortOrder ?? vIndex,
          variant.isActive === false ? 0 : 1,
          variant.presetKey ?? null,
          variantId,
          outletId,
          groupId,
        );
      } else {
        variantId = randomUUID();
        insertVariantStmt.run(
          variantId,
          outletId,
          groupId,
          variantName,
          priceDeltaRp,
          variant.isDefault ? 1 : 0,
          variant.sortOrder ?? vIndex,
          variant.isActive === false ? 0 : 1,
          variant.presetKey ?? null,
        );
      }
      keptVariantIds.add(variantId);

      deleteRulesStmt.run(variantId, outletId);
      for (const rawRule of variant.rules ?? []) {
        const rule = normalizeAndValidateVariantRule(db, outletId, rawRule);
        insertRuleStmt.run(
          randomUUID(),
          outletId,
          variantId,
          rule.ruleType,
          rule.targetRoleTag,
          rule.targetIngredientId,
          rule.replacementIngredientId,
          rule.qty,
          rule.scaleFactor,
        );
      }
    }
  }

  for (const row of existingVariants) {
    if (!keptVariantIds.has(row.id)) {
      db.prepare('DELETE FROM variants WHERE id = ? AND outlet_id = ?').run(
        row.id,
        outletId,
      );
    }
  }
  for (const groupId of existingGroupIds) {
    if (!keptGroupIds.has(groupId)) {
      db.prepare(
        'DELETE FROM variant_groups WHERE id = ? AND outlet_id = ?',
      ).run(groupId, outletId);
    }
  }
}

// ============================================================================
// Add-on categories (syrup, topping): their items become option groups on menus
// ============================================================================

const ADDON_GROUP_SORT_BASE = 1000;
/** Swap groups (milk type, beans) come before the add-on groups (syrup, topping). */
const SWAP_GROUP_SORT_BASE = 900;

function isAddonCategory(db: DatabaseSync, outletId: string, categoryId: string | null): boolean {
  if (!categoryId) return false;
  const row = db
    .prepare('SELECT is_addon FROM categories WHERE id = ? AND outlet_id = ?')
    .get(categoryId, outletId) as { is_addon: number } | undefined;
  return row?.is_addon === 1;
}

/**
 * Rebuilds every option group copied from one add-on category: the group follows the category's
 * name and order, and holds one option per active item. Options keep their ids by item. A category
 * that is no longer an add-on loses its groups on every menu.
 * - ADD: optional multi-pick; each option costs the item's price and adds its recipe lines.
 * - SWAP: required single pick. The option whose ingredient is already on the menu's chosen recipe
 *   line is the free default; every other option costs the item's price and REPLACEs that line
 *   with the item's first ingredient, keeping the amount (and the size scaling) of the line.
 */
export function syncAddonCategory(db: DatabaseSync, outletId: string, categoryId: string): void {
  withTransaction(db, () => {
    const category = requireCategoryRow(db, outletId, categoryId);
    const groups = db
      .prepare(
        'SELECT id, addon_target_ingredient_id FROM variant_groups WHERE outlet_id = ? AND addon_category_id = ?',
      )
      .all(outletId, categoryId) as Array<{ id: string; addon_target_ingredient_id: string | null }>;
    if (category.is_addon !== 1) {
      db.prepare('DELETE FROM variant_groups WHERE outlet_id = ? AND addon_category_id = ?').run(
        outletId,
        categoryId,
      );
      return;
    }
    if (groups.length === 0) return;

    const items =
      category.is_active === 1
        ? (db
            .prepare(
              `SELECT id, name, base_price FROM products
               WHERE outlet_id = ? AND category_id = ? AND is_active = 1 AND product_type = 'REGULAR'
               ORDER BY sort_order ASC, name ASC`,
            )
            .all(outletId, categoryId) as Array<{ id: string; name: string; base_price: number }>)
        : [];
    const recipeStmt = db.prepare(
      `SELECT ingredient_id, qty FROM product_recipes
       WHERE outlet_id = ? AND product_id = ?
       ORDER BY rowid ASC`,
    );
    const recipes = new Map(
      items.map((item) => [
        item.id,
        recipeStmt.all(outletId, item.id) as Array<{ ingredient_id: string; qty: number }>,
      ]),
    );

    const isSwap = category.addon_kind === 'SWAP';
    const updateGroup = db.prepare(
      `UPDATE variant_groups
       SET name = ?, is_required = ?, is_multi_select = ?, sort_order = ?, preset = NULL
       WHERE id = ? AND outlet_id = ?`,
    );
    const findOption = db.prepare(
      'SELECT id FROM variants WHERE outlet_id = ? AND variant_group_id = ? AND addon_product_id = ?',
    );
    const updateOption = db.prepare(
      `UPDATE variants
       SET name = ?, price_delta = ?, is_default = ?, sort_order = ?, is_active = 1, preset_key = NULL
       WHERE id = ? AND outlet_id = ?`,
    );
    const insertOption = db.prepare(
      `INSERT INTO variants (id, outlet_id, variant_group_id, name, price_delta, is_default, sort_order, is_active, preset_key, addon_product_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, ?)`,
    );
    const deleteRules = db.prepare('DELETE FROM variant_recipe_rules WHERE variant_id = ? AND outlet_id = ?');
    const insertRule = db.prepare(
      `INSERT INTO variant_recipe_rules (id, outlet_id, variant_id, rule_type, target_ingredient_id, qty)
       VALUES (?, ?, ?, 'ADD', ?, ?)`,
    );
    const insertReplaceRule = db.prepare(
      `INSERT INTO variant_recipe_rules (id, outlet_id, variant_id, rule_type, target_ingredient_id, replacement_ingredient_id)
       VALUES (?, ?, ?, 'REPLACE', ?, ?)`,
    );
    const staleOptions = db.prepare(
      `SELECT id, addon_product_id FROM variants WHERE outlet_id = ? AND variant_group_id = ?`,
    );
    const deleteOption = db.prepare('DELETE FROM variants WHERE id = ? AND outlet_id = ?');

    const keep = new Set(items.map((item) => item.id));
    const swapIngredientOf = (itemId: string) => recipes.get(itemId)?.[0]?.ingredient_id ?? null;
    for (const group of groups) {
      updateGroup.run(
        category.name,
        isSwap ? 1 : 0,
        isSwap ? 0 : 1,
        (isSwap ? SWAP_GROUP_SORT_BASE : ADDON_GROUP_SORT_BASE) + category.sort_order,
        group.id,
        outletId,
      );
      for (const row of staleOptions.all(outletId, group.id) as Array<{
        id: string;
        addon_product_id: string | null;
      }>) {
        if (!row.addon_product_id || !keep.has(row.addon_product_id)) deleteOption.run(row.id, outletId);
      }
      const target = group.addon_target_ingredient_id;
      const defaultItemId = isSwap
        ? (items.find((item) => target !== null && swapIngredientOf(item.id) === target) ?? items[0])?.id
        : undefined;
      items.forEach((item, index) => {
        const isDefault = item.id === defaultItemId;
        const priceDelta = isDefault ? 0 : item.base_price;
        const existing = findOption.get(outletId, group.id, item.id) as { id: string } | undefined;
        const optionId = existing?.id ?? randomUUID();
        if (existing) {
          updateOption.run(item.name, priceDelta, isDefault ? 1 : 0, index, optionId, outletId);
        } else {
          insertOption.run(optionId, outletId, group.id, item.name, priceDelta, isDefault ? 1 : 0, index, item.id);
        }
        deleteRules.run(optionId, outletId);
        if (isSwap) {
          const replacement = swapIngredientOf(item.id);
          if (target && replacement && replacement !== target) {
            insertReplaceRule.run(randomUUID(), outletId, optionId, target, replacement);
          }
          return;
        }
        for (const line of recipes.get(item.id) ?? []) {
          insertRule.run(randomUUID(), outletId, optionId, line.ingredient_id, line.qty);
        }
      });
    }
  });
}

/**
 * Makes the menu's add-on groups match the ticked add-on categories, then fills them. A ticked swap
 * category needs the recipe line to swap: `targets[categoryId]` is an ingredient of the menu's
 * base recipe.
 */
function setProductAddonGroups(
  db: DatabaseSync,
  outletId: string,
  productId: string,
  categoryIds: readonly string[],
  targets: Readonly<Record<string, string>> = {},
): void {
  const wanted = [...new Set(categoryIds.map((id) => id.trim()).filter(Boolean))];
  const recipeIngredients = new Set(
    (
      db
        .prepare('SELECT ingredient_id FROM product_recipes WHERE outlet_id = ? AND product_id = ?')
        .all(outletId, productId) as Array<{ ingredient_id: string }>
    ).map((row) => row.ingredient_id),
  );
  const targetOf = new Map<string, string | null>();
  for (const categoryId of wanted) {
    const category = requireCategoryRow(db, outletId, categoryId);
    if (category.is_addon !== 1) {
      throw new CatalogError(400, 'VALIDATION_ERROR', 'Pick an add-on category.');
    }
    if (category.addon_kind === 'SWAP') {
      const target = targets[categoryId]?.trim() ?? '';
      if (!target || !recipeIngredients.has(target)) {
        throw new CatalogError(
          400,
          'VALIDATION_ERROR',
          `Pick the recipe line that ${category.name} swaps.`,
        );
      }
      targetOf.set(categoryId, target);
    } else {
      targetOf.set(categoryId, null);
    }
  }
  const existing = db
    .prepare(
      'SELECT id, addon_category_id FROM variant_groups WHERE outlet_id = ? AND product_id = ? AND addon_category_id IS NOT NULL',
    )
    .all(outletId, productId) as Array<{ id: string; addon_category_id: string }>;
  for (const group of existing) {
    if (!wanted.includes(group.addon_category_id)) {
      db.prepare('DELETE FROM variant_groups WHERE id = ? AND outlet_id = ?').run(group.id, outletId);
    }
  }
  const have = new Set(existing.map((group) => group.addon_category_id));
  for (const categoryId of wanted) {
    const target = targetOf.get(categoryId) ?? null;
    if (!have.has(categoryId)) {
      db.prepare(
        `INSERT INTO variant_groups (id, outlet_id, product_id, name, is_required, is_multi_select, sort_order, preset, addon_category_id, addon_target_ingredient_id)
         SELECT ?, ?, ?, name, 0, 1, ? + sort_order, NULL, id, ? FROM categories WHERE id = ? AND outlet_id = ?`,
      ).run(randomUUID(), outletId, productId, ADDON_GROUP_SORT_BASE, target, categoryId, outletId);
    } else {
      db.prepare(
        `UPDATE variant_groups SET addon_target_ingredient_id = ?
         WHERE outlet_id = ? AND product_id = ? AND addon_category_id = ?`,
      ).run(target, outletId, productId, categoryId);
    }
    syncAddonCategory(db, outletId, categoryId);
  }
}

/** Add-on items are plain items: no combo, no option groups of their own. */
function assertAddonItemShape(
  productType: ProductType,
  input: { variantGroups?: VariantGroupInput[]; addonCategoryIds?: string[] },
): void {
  if (productType === 'COMBO') {
    throw new CatalogError(400, 'VALIDATION_ERROR', "Add-ons can't be combos.");
  }
  if (input.variantGroups?.length || input.addonCategoryIds?.length) {
    throw new CatalogError(400, 'VALIDATION_ERROR', "Add-ons can't have their own options.");
  }
}

function saveProductComboItems(
  db: DatabaseSync,
  outletId: string,
  comboProductId: string,
  comboItems: ComboItemInput[],
): void {
  const seen = new Set<string>();
  const normalizedIds: string[] = [];

  for (const item of comboItems) {
    const componentId = item.productId.trim();
    if (!componentId) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Choose a combo component product.',
      );
    }
    if (componentId === comboProductId) {
      throw new CatalogError(
        400,
        'INVALID_COMBO_CYCLE',
        "A combo can't contain itself.",
      );
    }
    if (!Number.isSafeInteger(item.qty) || item.qty <= 0) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Combo component quantity must be a whole number greater than 0.',
      );
    }
    if (seen.has(componentId)) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        "Combo components can't repeat.",
      );
    }
    seen.add(componentId);
    requireProductRow(db, outletId, componentId);
    normalizedIds.push(componentId);
  }

  // Check for indirect cycles across all combos in this outlet
  const allEdges = db
    .prepare(
      'SELECT combo_product_id, component_product_id FROM combo_items WHERE outlet_id = ?',
    )
    .all(outletId) as Array<{
    combo_product_id: string;
    component_product_id: string;
  }>;
  const adjacency = new Map<string, string[]>();
  for (const edge of allEdges) {
    const list = adjacency.get(edge.combo_product_id) ?? [];
    list.push(edge.component_product_id);
    adjacency.set(edge.combo_product_id, list);
  }
  adjacency.set(comboProductId, normalizedIds);

  if (hasCycleFrom(comboProductId, adjacency)) {
    throw new CatalogError(
      400,
      'INVALID_COMBO_CYCLE',
      'The combo components form an invalid cycle.',
    );
  }

  db.prepare(
    'DELETE FROM combo_items WHERE combo_product_id = ? AND outlet_id = ?',
  ).run(comboProductId, outletId);

  const insertStmt = db.prepare(
    `INSERT INTO combo_items (
       id, outlet_id, combo_product_id, component_product_id,
       quantity, allow_variant_selection, sort_order
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (let i = 0; i < comboItems.length; i++) {
    const item = comboItems[i];
    insertStmt.run(
      randomUUID(),
      outletId,
      comboProductId,
      item.productId.trim(),
      item.qty,
      item.allowVariantSelection === false ? 0 : 1,
      item.sortOrder ?? i,
    );
  }
}

function hydrateOutletProducts(
  db: DatabaseSync,
  outletId: string,
  options?: { includeInactive?: boolean },
): {
  products: CatalogProductRecord[];
  deliveryChannels: DeliveryChannelRecord[];
} {
  const availability = recomputeProductAvailabilityForOutlet(db, outletId);

  const channelRows = db
    .prepare(
      `SELECT * FROM delivery_channels
       WHERE outlet_id = ?
       ORDER BY channel_code ASC`,
    )
    .all(outletId) as unknown as DeliveryChannelRow[];
  const deliveryChannels = channelRows.map(toDeliveryChannelRecord);
  const activeChannels = deliveryChannels.filter((ch) => ch.isActive);

  const wacRows = db
    .prepare('SELECT id, wac_cost_micros FROM ingredients WHERE outlet_id = ?')
    .all(outletId) as Array<{ id: string; wac_cost_micros: number }>;
  const wacByIngredient = new Map<string, number>();
  for (const row of wacRows) {
    wacByIngredient.set(row.id, row.wac_cost_micros);
  }

  const productRows = db
    .prepare(
      `SELECT * FROM products
       WHERE outlet_id = ?
       ORDER BY sort_order ASC, name ASC, sku ASC`,
    )
    .all(outletId) as unknown as ProductRow[];
  const productById = new Map<string, ProductRow>();
  for (const row of productRows) {
    productById.set(row.id, row);
  }

  const recipeRows = db
    .prepare(
      `SELECT pr.product_id, pr.ingredient_id, i.name AS ingredient_name,
              i.base_unit, pr.qty, pr.role_tag
       FROM product_recipes pr
       JOIN ingredients i ON i.id = pr.ingredient_id AND i.outlet_id = pr.outlet_id
       WHERE pr.outlet_id = ?
       ORDER BY i.name ASC`,
    )
    .all(outletId) as unknown as ProductRecipeJoinedRow[];
  const recipesByProduct = new Map<string, ProductRecipeLineRecord[]>();
  const bomRecipesByProduct = new Map<string, RecipeLine[]>();
  for (const row of recipeRows) {
    const detailed = recipesByProduct.get(row.product_id) ?? [];
    detailed.push({
      ingredientId: row.ingredient_id,
      ingredientName: row.ingredient_name,
      baseUnit: row.base_unit,
      qty: row.qty,
      roleTag: row.role_tag,
    });
    recipesByProduct.set(row.product_id, detailed);

    const bomList = bomRecipesByProduct.get(row.product_id) ?? [];
    bomList.push({
      ingredientId: row.ingredient_id,
      qty: row.qty,
      roleTag: row.role_tag,
    });
    bomRecipesByProduct.set(row.product_id, bomList);
  }

  const groupRows = db
    .prepare(
      `SELECT id, product_id, name, is_required, is_multi_select, sort_order, preset, addon_category_id,
              addon_target_ingredient_id
       FROM variant_groups
       WHERE outlet_id = ?
       ORDER BY sort_order ASC, id ASC`,
    )
    .all(outletId) as unknown as VariantGroupRow[];
  const groupsByProduct = new Map<string, VariantGroupRow[]>();
  for (const row of groupRows) {
    const list = groupsByProduct.get(row.product_id) ?? [];
    list.push(row);
    groupsByProduct.set(row.product_id, list);
  }

  const variantRows = db
    .prepare(
      `SELECT id, variant_group_id, name, price_delta, is_default, sort_order, is_active, preset_key
       FROM variants
       WHERE outlet_id = ?
       ORDER BY sort_order ASC, id ASC`,
    )
    .all(outletId) as unknown as VariantRow[];
  const variantsByGroup = new Map<string, VariantRow[]>();
  for (const row of variantRows) {
    const list = variantsByGroup.get(row.variant_group_id) ?? [];
    list.push(row);
    variantsByGroup.set(row.variant_group_id, list);
  }

  const ruleRows = db
    .prepare(
      `SELECT id, variant_id, rule_type, target_role_tag, target_ingredient_id,
              replacement_ingredient_id, qty, scale_factor
       FROM variant_recipe_rules
       WHERE outlet_id = ?
       ORDER BY id ASC`,
    )
    .all(outletId) as unknown as VariantRuleRow[];
  const rulesByVariant = new Map<string, VariantRecipeRuleRecord[]>();
  for (const row of ruleRows) {
    const list = rulesByVariant.get(row.variant_id) ?? [];
    list.push({
      id: row.id,
      ruleType: row.rule_type,
      targetRoleTag: row.target_role_tag,
      targetIngredientId: row.target_ingredient_id,
      replacementIngredientId: row.replacement_ingredient_id,
      qty: row.qty,
      scaleFactor: row.scale_factor,
    });
    rulesByVariant.set(row.variant_id, list);
  }

  const overrideRows = db
    .prepare(
      `SELECT product_id, channel_code, override_price
       FROM product_channel_prices
       WHERE outlet_id = ?`,
    )
    .all(outletId) as unknown as ChannelPriceRow[];
  const overridesByProduct = new Map<string, Map<DeliveryChannelCode, number>>();
  for (const row of overrideRows) {
    const map =
      overridesByProduct.get(row.product_id) ??
      new Map<DeliveryChannelCode, number>();
    map.set(row.channel_code, row.override_price);
    overridesByProduct.set(row.product_id, map);
  }

  const comboRows = db
    .prepare(
      `SELECT ci.combo_product_id, ci.component_product_id, p.name AS component_name,
              p.station AS component_station, ci.quantity, ci.allow_variant_selection, ci.sort_order
       FROM combo_items ci
       JOIN products p ON p.id = ci.component_product_id AND p.outlet_id = ci.outlet_id
       WHERE ci.outlet_id = ?
       ORDER BY ci.sort_order ASC, ci.id ASC`,
    )
    .all(outletId) as unknown as ComboItemJoinedRow[];
  const comboItemsByCombo = new Map<string, ComboItemRecord[]>();
  for (const row of comboRows) {
    const list = comboItemsByCombo.get(row.combo_product_id) ?? [];
    list.push({
      productId: row.component_product_id,
      componentName: row.component_name,
      componentStation: row.component_station,
      qty: row.quantity,
      allowVariantSelection: row.allow_variant_selection === 1,
      sortOrder: row.sort_order,
    });
    comboItemsByCombo.set(row.combo_product_id, list);
  }

  function resolveTotalUsage(
    productId: string,
    multiplier: number,
    visiting: Set<string>,
  ): Map<string, number> {
    const usage = new Map<string, number>();
    if (visiting.has(productId)) {
      return usage;
    }
    const row = productById.get(productId);
    if (!row) {
      return usage;
    }
    if (row.product_type === 'REGULAR') {
      return resolveItemIngredientUsage(
        bomRecipesByProduct.get(productId) ?? [],
        [],
        multiplier,
      );
    }

    visiting.add(productId);
    for (const item of comboItemsByCombo.get(productId) ?? []) {
      const subUsage = resolveTotalUsage(
        item.productId,
        multiplier * item.qty,
        visiting,
      );
      for (const [ingId, qty] of subUsage) {
        usage.set(ingId, (usage.get(ingId) ?? 0) + qty);
      }
    }
    visiting.delete(productId);
    return usage;
  }

  const includeInactive = options?.includeInactive !== false;
  const products: CatalogProductRecord[] = [];

  for (const row of productRows) {
    if (row.deleted_at !== null) {
      continue;
    }
    if (!includeInactive && row.is_active !== 1) {
      continue;
    }
    const productAvailability = availability.products[row.id] ?? {
      isAvailable: false,
      unavailableVariantIds: [],
    };
    const unavailableSet = new Set(productAvailability.unavailableVariantIds);

    const totalUsage = resolveTotalUsage(row.id, 1, new Set());
    const estimatedCogsRp = computeItemCogsRp(totalUsage, wacByIngredient);
    const normalMarginPct = computeMarginPct(row.base_price, estimatedCogsRp);

    const overrideMap =
      overridesByProduct.get(row.id) ?? new Map<DeliveryChannelCode, number>();
    const channelPrices: Record<string, number> = {};
    const ojolNetMarginPct: Record<string, number> = {};
    for (const ch of activeChannels) {
      const resolvedPrice =
        overrideMap.get(ch.channelCode) ??
        Math.round(row.base_price * (1 + ch.defaultMarkupPct / 100));
      channelPrices[ch.channelCode] = resolvedPrice;
      const commissionRp = Math.round(resolvedPrice * (ch.commissionPct / 100));
      const netRevenueRp = resolvedPrice - commissionRp;
      ojolNetMarginPct[ch.channelCode] = computeMarginPct(
        netRevenueRp,
        estimatedCogsRp,
      );
    }

    const channelPriceOverrides: ChannelPriceOverrideRecord[] = [];
    for (const [channelCode, overridePriceRp] of overrideMap) {
      channelPriceOverrides.push({ channelCode, overridePriceRp });
    }

    const variantGroups: VariantGroupRecord[] = (groupsByProduct.get(row.id) ?? [])
      // An add-on group with no items (category off or empty) stays saved but isn't offered.
      .filter((g) => g.addon_category_id === null || (variantsByGroup.get(g.id)?.length ?? 0) > 0)
      .map((g) => ({
      id: g.id,
      name: g.name,
      preset: g.preset,
      addonCategoryId: g.addon_category_id,
      addonTargetIngredientId: g.addon_target_ingredient_id,
      isRequired: g.is_required === 1,
      isMultiSelect: g.is_multi_select === 1,
      sortOrder: g.sort_order,
      variants: (variantsByGroup.get(g.id) ?? []).map((v) => ({
        id: v.id,
        name: v.name,
        presetKey: v.preset_key,
        priceDeltaRp: v.price_delta,
        isDefault: v.is_default === 1,
        sortOrder: v.sort_order,
        isActive: v.is_active === 1,
        isAvailable: v.is_active === 1 && !unavailableSet.has(v.id),
        rules: rulesByVariant.get(v.id) ?? [],
      })),
    }));

    products.push({
      id: row.id,
      outletId: row.outlet_id,
      categoryId: row.category_id,
      sku: row.sku,
      barcode: row.barcode,
      name: row.name,
      description: row.description,
      imageUrl: row.image_url,
      highlight: row.highlight,
      productType: row.product_type,
      station: row.station,
      priceRp: row.base_price,
      isActive: row.is_active === 1,
      manualAvailableOverride: row.manual_available_override === 1,
      sortOrder: row.sort_order,
      isAvailable: productAvailability.isAvailable,
      unavailableVariantIds: productAvailability.unavailableVariantIds,
      channelPrices,
      channelPriceOverrides,
      estimatedCogsRp,
      normalMarginPct,
      ojolNetMarginPct,
      baseRecipe: recipesByProduct.get(row.id) ?? [],
      variantGroups,
      comboItems: comboItemsByCombo.get(row.id) ?? [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  return { products, deliveryChannels };
}

function getHydratedProductById(
  db: DatabaseSync,
  outletId: string,
  productId: string,
): CatalogProductRecord {
  const { products } = hydrateOutletProducts(db, outletId, {
    includeInactive: true,
  });
  const found = products.find((p) => p.id === productId);
  if (!found) {
    throw new CatalogError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }
  return found;
}

// ============================================================================
// Categories CRUD
// ============================================================================

export function listCategories(
  db: DatabaseSync,
  outletId: string,
  options?: { includeInactive?: boolean },
): CategoryRecord[] {
  const includeInactive = options?.includeInactive !== false;
  const rows = db
    .prepare(
      includeInactive
        ? `SELECT * FROM categories
           WHERE outlet_id = ?
           ORDER BY sort_order ASC, name ASC`
        : `SELECT * FROM categories
           WHERE outlet_id = ? AND is_active = 1
           ORDER BY sort_order ASC, name ASC`,
    )
    .all(outletId) as unknown as CategoryRow[];
  return rows.map(toCategoryRecord);
}

function categoryKindRequired(): CatalogError {
  return new CatalogError(400, 'CATEGORY_KIND_REQUIRED', 'Choose Drink or Food for this category.');
}

function requireCategoryKind(kind: CategoryKind | undefined): CategoryKind {
  if (kind !== 'DRINK' && kind !== 'FOOD') {
    throw categoryKindRequired();
  }
  return kind;
}

export function createCategory(
  db: DatabaseSync,
  outletId: string,
  input: CreateCategoryInput,
): CategoryRecord {
  const name = input.name.trim();
  if (!name) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'Enter a category name.',
    );
  }
  const sortOrder = input.sortOrder ?? 0;
  if (!Number.isSafeInteger(sortOrder)) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'Category order must be a whole number.',
    );
  }
  const isActive = input.isActive === false ? 0 : 1;
  const isAddon = input.isAddon ? 1 : 0;
  const addonKind: AddonKind = input.addonKind === 'SWAP' ? 'SWAP' : 'ADD';
  // An add-on category has no type, whatever was sent; a menu category must have one.
  const kind = isAddon ? null : requireCategoryKind(input.kind);
  const id = randomUUID();

  try {
    db.prepare(
      `INSERT INTO categories (id, outlet_id, name, sort_order, is_active, is_addon, addon_kind, kind)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, outletId, name, sortOrder, isActive, isAddon, addonKind, kind);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new CatalogError(
        409,
        'DUPLICATE_CATEGORY',
        'That category name is already used.',
      );
    }
    throw err;
  }

  return toCategoryRecord(requireCategoryRow(db, outletId, id));
}

export function updateCategory(
  db: DatabaseSync,
  outletId: string,
  categoryId: string,
  input: UpdateCategoryInput,
): CategoryRecord {
  return withTransaction(db, () => {
    const before = requireCategoryRow(db, outletId, categoryId);
    const record = updateCategoryRow(db, outletId, categoryId, input, before);
    if (before.is_addon === 1 || record.isAddon) {
      syncAddonCategory(db, outletId, categoryId);
    }
    return record;
  });
}

function updateCategoryRow(
  db: DatabaseSync,
  outletId: string,
  categoryId: string,
  input: UpdateCategoryInput,
  before: CategoryRow,
): CategoryRecord {
  const updates: string[] = [];
  const params: Array<string | number | null> = [];

  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Enter a category name.',
      );
    }
    updates.push('name = ?');
    params.push(name);
  }
  if (input.sortOrder !== undefined) {
    if (!Number.isSafeInteger(input.sortOrder)) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Category order must be a whole number.',
      );
    }
    updates.push('sort_order = ?');
    params.push(input.sortOrder);
  }
  if (input.isActive !== undefined) {
    updates.push('is_active = ?');
    params.push(input.isActive ? 1 : 0);
  }
  if (input.isAddon !== undefined) {
    updates.push('is_addon = ?');
    params.push(input.isAddon ? 1 : 0);
  }
  if (input.addonKind !== undefined) {
    updates.push('addon_kind = ?');
    params.push(input.addonKind === 'SWAP' ? 'SWAP' : 'ADD');
  }
  // The type follows the add-on mark. An add-on category ends with none, whatever was sent (a type sent for
  // one is acknowledged and dropped, so it is not an empty update). A menu category keeps its type unless one
  // is sent, and an add-on turned into a menu category has to be given one.
  const isAddonAfter = input.isAddon ?? before.is_addon === 1;
  if (isAddonAfter) {
    if (before.kind !== null || input.kind !== undefined) {
      updates.push('kind = ?');
      params.push(null);
    }
  } else if (input.kind !== undefined) {
    updates.push('kind = ?');
    params.push(requireCategoryKind(input.kind));
  } else if (before.is_addon === 1) {
    throw categoryKindRequired();
  }

  if (updates.length === 0) {
    throw new CatalogError(400, 'EMPTY_UPDATE', 'Nothing was changed.');
  }

  params.push(categoryId, outletId);
  try {
    db.prepare(
      `UPDATE categories SET ${updates.join(', ')} WHERE id = ? AND outlet_id = ?`,
    ).run(...params);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new CatalogError(
        409,
        'DUPLICATE_CATEGORY',
        'That category name is already used.',
      );
    }
    throw err;
  }

  return toCategoryRecord(requireCategoryRow(db, outletId, categoryId));
}

export function deleteCategory(
  db: DatabaseSync,
  outletId: string,
  categoryId: string,
): { deletedId: string } {
  return withTransaction(db, () => {
    requireCategoryRow(db, outletId, categoryId);
    const ref = db
      .prepare(
        'SELECT COUNT(*) AS count FROM products WHERE outlet_id = ? AND category_id = ? AND deleted_at IS NULL',
      )
      .get(outletId, categoryId) as { count: number };
    if (ref.count > 0) {
      throw new CatalogError(
        409,
        'CATEGORY_IN_USE',
        `The category is still used by ${ref.count === 1 ? '1 menu' : `${ref.count} menus`}. Move ${
          ref.count === 1 ? 'it' : 'them'
        } to another category, or delete ${ref.count === 1 ? 'it' : 'them'}, first.`,
      );
    }
    db.prepare('DELETE FROM categories WHERE id = ? AND outlet_id = ?').run(
      categoryId,
      outletId,
    );
    return { deletedId: categoryId };
  });
}

// ============================================================================
// Products (REGULAR & COMBO), Recipes, Variants, Ojol Pricing & Availability
// ============================================================================

export function createProduct(
  db: DatabaseSync,
  outletId: string,
  input: CreateProductInput,
): CatalogProductRecord {
  const name = input.name.trim();
  if (!name) {
    throw new CatalogError(400, 'VALIDATION_ERROR', 'Enter a product name.');
  }
  const priceRp = assertIntegerRp(input.priceRp, 'Product price');
  const sortOrder = input.sortOrder ?? 0;
  if (!Number.isSafeInteger(sortOrder)) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'Product order must be a whole number.',
    );
  }
  const description = (input.description ?? '').trim();
  const barcode = input.barcode?.trim() ? input.barcode.trim() : null;
  const imageUrl = normalizeOptionalUrl(input.imageUrl, 'product photo');
  const categoryId = input.categoryId?.trim() ? input.categoryId.trim() : null;
  const hasExplicitSku = input.sku !== undefined && input.sku.trim().length > 0;
  const requestedSku = hasExplicitSku ? input.sku!.trim() : null;

  if (input.productType === 'COMBO' && input.baseRecipe?.length) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'A combo uses product components, not a direct ingredient recipe.',
    );
  }
  if (input.productType === 'COMBO' && input.variantGroups?.length) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      "A combo can't have its own variant groups; set variants on its component products.",
    );
  }
  if (input.productType === 'REGULAR' && input.comboItems?.length) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      "A regular product can't have combo components.",
    );
  }

  return withTransaction(db, () => {
    if (categoryId) {
      requireCategoryRow(db, outletId, categoryId);
    }
    const isAddonItem = isAddonCategory(db, outletId, categoryId);
    if (isAddonItem) {
      assertAddonItemShape(input.productType, input);
    }

    const id = randomUUID();
    let inserted = false;
    const maxAttempts = hasExplicitSku ? 1 : 5;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const sku = requestedSku ?? generateProductSku();
      try {
        db.prepare(
          `INSERT INTO products (
             id, outlet_id, category_id, sku, barcode, name, description,
             image_url, highlight, product_type, station, base_price, is_active,
             manual_available_override, sort_order
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        ).run(
          id,
          outletId,
          categoryId,
          sku,
          barcode,
          name,
          description,
          imageUrl,
          input.highlight ?? null,
          input.productType,
          input.station,
          priceRp,
          input.isActive === false ? 0 : 1,
          sortOrder,
        );
        inserted = true;
        break;
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          if (hasExplicitSku) {
            throw duplicateSkuError(db, outletId, input.sku);
          }
          continue;
        }
        throw err;
      }
    }

    if (!inserted) {
      throw new CatalogError(
        409,
        'DUPLICATE_SKU',
        "Couldn't generate a unique product SKU. Please try again.",
      );
    }

    if (input.channelPrices && input.channelPrices.length > 0) {
      saveProductChannelPrices(db, outletId, id, input.channelPrices);
    }
    if (input.productType === 'REGULAR') {
      if (input.baseRecipe && input.baseRecipe.length > 0) {
        saveProductBaseRecipe(db, outletId, id, input.baseRecipe);
      }
      if (input.variantGroups && input.variantGroups.length > 0) {
        saveProductVariantGroups(db, outletId, id, input.variantGroups);
      }
      if (input.addonCategoryIds && input.addonCategoryIds.length > 0) {
        setProductAddonGroups(db, outletId, id, input.addonCategoryIds, input.addonTargets);
      }
    } else if (input.comboItems && input.comboItems.length > 0) {
      saveProductComboItems(db, outletId, id, input.comboItems);
    }
    if (isAddonItem && categoryId) {
      syncAddonCategory(db, outletId, categoryId);
    }

    return getHydratedProductById(db, outletId, id);
  });
}

export function updateProduct(
  db: DatabaseSync,
  outletId: string,
  productId: string,
  input: UpdateProductInput,
): CatalogProductRecord {
  return withTransaction(db, () => {
    const existing = requireProductRow(db, outletId, productId);
    assertNotDeleted(existing);
    const nextType = input.productType ?? existing.product_type;

    if (nextType === 'COMBO' && input.baseRecipe?.length) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'A combo uses product components, not a direct ingredient recipe.',
      );
    }
    if (nextType === 'COMBO' && input.variantGroups?.length) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        "A combo can't have its own variant groups; set variants on its component products.",
      );
    }
    if (nextType === 'REGULAR' && input.comboItems?.length) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        "A regular product can't have combo components.",
      );
    }

    const updates: string[] = [];
    const params: Array<string | number | null> = [];
    const nextCategoryId =
      input.categoryId !== undefined
        ? input.categoryId?.trim()
          ? input.categoryId.trim()
          : null
        : existing.category_id;

    if (input.categoryId !== undefined) {
      if (nextCategoryId) {
        requireCategoryRow(db, outletId, nextCategoryId);
      }
      updates.push('category_id = ?');
      params.push(nextCategoryId);
    }
    if (isAddonCategory(db, outletId, nextCategoryId)) {
      assertAddonItemShape(nextType, input);
    }
    if (input.sku !== undefined) {
      const sku = input.sku.trim();
      if (!sku) {
        throw new CatalogError(
          400,
          'VALIDATION_ERROR',
          'Enter a product SKU.',
        );
      }
      updates.push('sku = ?');
      params.push(sku);
    }
    if (input.barcode !== undefined) {
      updates.push('barcode = ?');
      params.push(input.barcode?.trim() ? input.barcode.trim() : null);
    }
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) {
        throw new CatalogError(
          400,
          'VALIDATION_ERROR',
          'Enter a product name.',
        );
      }
      updates.push('name = ?');
      params.push(name);
    }
    if (input.description !== undefined) {
      updates.push('description = ?');
      params.push(input.description.trim());
    }
    if (input.imageUrl !== undefined) {
      updates.push('image_url = ?');
      params.push(normalizeOptionalUrl(input.imageUrl, 'product photo'));
    }
    if (input.highlight !== undefined) {
      updates.push('highlight = ?');
      params.push(input.highlight);
    }
    if (input.productType !== undefined) {
      updates.push('product_type = ?');
      params.push(input.productType);
    }
    if (input.station !== undefined) {
      updates.push('station = ?');
      params.push(input.station);
    }
    if (input.priceRp !== undefined) {
      updates.push('base_price = ?');
      params.push(assertIntegerRp(input.priceRp, 'Product price'));
    }
    if (input.isActive !== undefined) {
      updates.push('is_active = ?');
      params.push(input.isActive ? 1 : 0);
    }
    if (input.sortOrder !== undefined) {
      if (!Number.isSafeInteger(input.sortOrder)) {
        throw new CatalogError(
          400,
          'VALIDATION_ERROR',
          'Product order must be a whole number.',
        );
      }
      updates.push('sort_order = ?');
      params.push(input.sortOrder);
    }

    const hasRelationUpdate =
      input.baseRecipe !== undefined ||
      input.variantGroups !== undefined ||
      input.addonCategoryIds !== undefined ||
      input.addonTargets !== undefined ||
      input.channelPrices !== undefined ||
      input.comboItems !== undefined;

    if (updates.length === 0 && !hasRelationUpdate) {
      throw new CatalogError(400, 'EMPTY_UPDATE', 'Nothing was changed.');
    }

    if (updates.length > 0) {
      updates.push("updated_at = datetime('now')");
      params.push(productId, outletId);
      try {
        db.prepare(
          `UPDATE products SET ${updates.join(', ')} WHERE id = ? AND outlet_id = ?`,
        ).run(...params);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          throw duplicateSkuError(db, outletId, input.sku);
        }
        throw err;
      }
    } else {
      db.prepare(
        "UPDATE products SET updated_at = datetime('now') WHERE id = ? AND outlet_id = ?",
      ).run(productId, outletId);
    }

    if (input.productType !== undefined && input.productType !== existing.product_type) {
      if (nextType === 'COMBO') {
        db.prepare(
          'DELETE FROM product_recipes WHERE product_id = ? AND outlet_id = ?',
        ).run(productId, outletId);
        db.prepare(
          'DELETE FROM variant_groups WHERE product_id = ? AND outlet_id = ?',
        ).run(productId, outletId);
      } else {
        db.prepare(
          'DELETE FROM combo_items WHERE combo_product_id = ? AND outlet_id = ?',
        ).run(productId, outletId);
      }
    }

    if (input.channelPrices !== undefined) {
      saveProductChannelPrices(db, outletId, productId, input.channelPrices);
    }
    if (nextType === 'REGULAR') {
      if (input.baseRecipe !== undefined) {
        saveProductBaseRecipe(db, outletId, productId, input.baseRecipe);
      }
      if (input.variantGroups !== undefined) {
        saveProductVariantGroups(db, outletId, productId, input.variantGroups);
      }
      if (input.addonCategoryIds !== undefined || input.addonTargets !== undefined) {
        const categoryIds =
          input.addonCategoryIds ??
          (
            db
              .prepare(
                'SELECT addon_category_id FROM variant_groups WHERE outlet_id = ? AND product_id = ? AND addon_category_id IS NOT NULL',
              )
              .all(outletId, productId) as Array<{ addon_category_id: string }>
          ).map((row) => row.addon_category_id);
        const targets =
          input.addonTargets ??
          Object.fromEntries(
            (
              db
                .prepare(
                  `SELECT addon_category_id, addon_target_ingredient_id FROM variant_groups
                   WHERE outlet_id = ? AND product_id = ? AND addon_target_ingredient_id IS NOT NULL`,
                )
                .all(outletId, productId) as Array<{ addon_category_id: string; addon_target_ingredient_id: string }>
            ).map((row) => [row.addon_category_id, row.addon_target_ingredient_id]),
          );
        setProductAddonGroups(db, outletId, productId, categoryIds, targets);
      }
    } else if (input.comboItems !== undefined) {
      saveProductComboItems(db, outletId, productId, input.comboItems);
    }
    // The item may have joined, left, or changed inside an add-on category.
    for (const categoryId of new Set([existing.category_id, nextCategoryId])) {
      if (categoryId && isAddonCategory(db, outletId, categoryId)) {
        syncAddonCategory(db, outletId, categoryId);
      }
    }

    return getHydratedProductById(db, outletId, productId);
  });
}

export function setManualOverride(
  db: DatabaseSync,
  outletId: string,
  productId: string,
  manualOverride: boolean,
): CatalogProductRecord {
  assertNotDeleted(requireProductRow(db, outletId, productId));
  db.prepare(
    `UPDATE products
     SET manual_available_override = ?, updated_at = datetime('now')
     WHERE id = ? AND outlet_id = ?`,
  ).run(manualOverride ? 1 : 0, productId, outletId);

  return getHydratedProductById(db, outletId, productId);
}

function assertNotDeleted(row: ProductRow): void {
  if (row.deleted_at !== null) {
    throw new CatalogError(
      409,
      'PRODUCT_DELETED',
      `"${row.name}" is in Deleted menus. Restore it before changing it.`,
    );
  }
}

/** A menu in Deleted menus, as the admin list shows it. */
export interface DeletedProductRecord {
  id: string;
  categoryId: string | null;
  name: string;
  imageUrl: string | null;
  productType: ProductType;
  priceRp: number;
  deletedAt: string;
}

/**
 * Moves a menu to Deleted menus (owner's call 2026-12-31). The row stays: past orders keep their
 * link for reports, stock and COGS, and Restore brings it back at any time; there is no time limit
 * and nothing is removed for good. The menu turns inactive, so the cashier, the QR menu and new
 * orders turn it away. A menu still inside a combo that is not deleted must leave the combo first.
 */
export function deleteProduct(
  db: DatabaseSync,
  outletId: string,
  productId: string,
): { deletedId: string } {
  return withTransaction(db, () => {
    const row = requireProductRow(db, outletId, productId);
    if (row.deleted_at !== null) {
      throw new CatalogError(409, 'PRODUCT_ALREADY_DELETED', `"${row.name}" is already in Deleted menus.`);
    }
    const combos = db
      .prepare(
        `SELECT DISTINCT p.name FROM combo_items ci
         JOIN products p ON p.id = ci.combo_product_id AND p.outlet_id = ci.outlet_id
         WHERE ci.outlet_id = ? AND ci.component_product_id = ? AND p.deleted_at IS NULL
         ORDER BY p.name`,
      )
      .all(outletId, productId) as Array<{ name: string }>;
    if (combos.length > 0) {
      const names = combos.map((combo) => `"${combo.name}"`).join(', ');
      throw new CatalogError(
        409,
        'PRODUCT_IN_COMBO',
        `"${row.name}" can't be deleted because it is in the combo ${names}. Remove it from the combo first.`,
      );
    }
    db.prepare(
      `UPDATE products
       SET deleted_at = datetime('now'), active_before_delete = is_active, is_active = 0,
           updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(productId, outletId);
    // An add-on item leaves the option groups of the menus that tick its category.
    if (row.category_id && isAddonCategory(db, outletId, row.category_id)) {
      syncAddonCategory(db, outletId, row.category_id);
    }
    recomputeProductAvailabilityForOutlet(db, outletId);
    return { deletedId: productId };
  });
}

/** Brings a menu back from Deleted menus, active again only if it was active when deleted. */
export function restoreProduct(
  db: DatabaseSync,
  outletId: string,
  productId: string,
): CatalogProductRecord {
  return withTransaction(db, () => {
    const row = requireProductRow(db, outletId, productId);
    if (row.deleted_at === null) {
      throw new CatalogError(409, 'PRODUCT_NOT_DELETED', `"${row.name}" is not in Deleted menus.`);
    }
    db.prepare(
      `UPDATE products
       SET deleted_at = NULL, is_active = COALESCE(active_before_delete, 0), active_before_delete = NULL,
           updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(productId, outletId);
    if (row.category_id && isAddonCategory(db, outletId, row.category_id)) {
      syncAddonCategory(db, outletId, row.category_id);
    }
    recomputeProductAvailabilityForOutlet(db, outletId);
    return getHydratedProductById(db, outletId, productId);
  });
}

/** Deleted menus, most recently deleted first. */
export function listDeletedProducts(db: DatabaseSync, outletId: string): DeletedProductRecord[] {
  const rows = db
    .prepare(
      `SELECT id, category_id, name, image_url, product_type, base_price, deleted_at
       FROM products
       WHERE outlet_id = ? AND deleted_at IS NOT NULL
       ORDER BY deleted_at DESC, name ASC`,
    )
    .all(outletId) as Array<{
    id: string;
    category_id: string | null;
    name: string;
    image_url: string | null;
    product_type: ProductType;
    base_price: number;
    deleted_at: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    categoryId: row.category_id,
    name: row.name,
    imageUrl: row.image_url,
    productType: row.product_type,
    priceRp: row.base_price,
    deletedAt: row.deleted_at,
  }));
}

export function getCatalogWithAvailability(
  db: DatabaseSync,
  outletId: string,
  options?: { includeInactive?: boolean },
): CatalogWithAvailabilityResult {
  const includeInactive = options?.includeInactive !== false;
  const categories = listCategories(db, outletId, { includeInactive });
  const { products, deliveryChannels } = hydrateOutletProducts(db, outletId, {
    includeInactive,
  });
  const taxRuleRows = db
    .prepare(
      `SELECT * FROM order_type_tax_rules
       WHERE outlet_id = ?
       ORDER BY order_type ASC`,
    )
    .all(outletId) as unknown as TaxRuleRow[];
  return {
    categories,
    products,
    deliveryChannels,
    taxRules: taxRuleRows.map(toTaxRuleRecord),
  };
}

// ============================================================================
// Table areas
// ============================================================================

const TABLE_AREA_NAME_MAX = 40;

function normalizeTableAreaName(raw: string): string {
  const name = raw.trim();
  if (!name) {
    throw new CatalogError(400, 'VALIDATION_ERROR', 'Enter an area name.');
  }
  if (name.length > TABLE_AREA_NAME_MAX) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      `The area name can be at most ${TABLE_AREA_NAME_MAX} characters.`,
    );
  }
  return name;
}

/** Throws when another area of the outlet already has this name, letter case ignored. */
function assertTableAreaNameFree(
  db: DatabaseSync,
  outletId: string,
  name: string,
  exceptAreaId: string | null,
): void {
  const taken = db
    .prepare(
      `SELECT name FROM table_areas
       WHERE outlet_id = ? AND name = ? COLLATE NOCASE AND id IS NOT ?`,
    )
    .get(outletId, name, exceptAreaId) as { name: string } | undefined;
  if (taken) {
    throw new CatalogError(
      409,
      'AREA_NAME_TAKEN',
      `There is already an area called ${taken.name}.`,
    );
  }
}

export function listTableAreas(
  db: DatabaseSync,
  outletId: string,
): TableAreaRecord[] {
  const rows = db
    .prepare(
      `${TABLE_AREA_SELECT}
       WHERE a.outlet_id = ?
       ORDER BY a.name COLLATE NOCASE ASC`,
    )
    .all(outletId) as unknown as TableAreaRow[];
  return rows.map((row) => toTableAreaRecord(db, row));
}

export function createTableArea(
  db: DatabaseSync,
  outletId: string,
  input: CreateTableAreaInput,
): TableAreaRecord {
  const name = normalizeTableAreaName(input.name);
  const isActive = input.isActive === false ? 0 : 1;
  const id = randomUUID();

  return withTransaction(db, () => {
    assertTableAreaNameFree(db, outletId, name, null);
    // Areas are listed by name. The code prefix is made from the name now and kept for good, so a
    // later rename never changes a printed code.
    db.prepare(
      `INSERT INTO table_areas (id, outlet_id, name, is_active, code_prefix)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(id, outletId, name, isActive, newTableCodePrefix(db, outletId, name));
    return toTableAreaRecord(db, requireTableAreaRow(db, outletId, id));
  });
}

/** A new name is written to the area's tables in the same transaction, so no table is left under the old one. */
export function updateTableArea(
  db: DatabaseSync,
  outletId: string,
  areaId: string,
  input: UpdateTableAreaInput,
): TableAreaRecord {
  return withTransaction(db, () => {
    const before = requireTableAreaRow(db, outletId, areaId);
    const updates: string[] = [];
    const params: Array<string | number> = [];
    let renamedTo: string | null = null;

    if (input.name !== undefined) {
      const name = normalizeTableAreaName(input.name);
      assertTableAreaNameFree(db, outletId, name, areaId);
      updates.push('name = ?');
      params.push(name);
      if (name !== before.name) {
        renamedTo = name;
      }
    }
    if (input.isActive !== undefined) {
      updates.push('is_active = ?');
      params.push(input.isActive ? 1 : 0);
    }
    if (updates.length === 0) {
      throw new CatalogError(400, 'EMPTY_UPDATE', 'Nothing was changed.');
    }

    updates.push("updated_at = datetime('now')");
    params.push(areaId, outletId);
    db.prepare(
      `UPDATE table_areas SET ${updates.join(', ')} WHERE id = ? AND outlet_id = ?`,
    ).run(...params);
    if (renamedTo !== null) {
      db.prepare(
        `UPDATE tables SET area = ?, updated_at = datetime('now')
         WHERE outlet_id = ? AND area = ? COLLATE NOCASE`,
      ).run(renamedTo, outletId, before.name);
    }
    return toTableAreaRecord(db, requireTableAreaRow(db, outletId, areaId));
  });
}

export function deleteTableArea(
  db: DatabaseSync,
  outletId: string,
  areaId: string,
): { deletedId: string } {
  return withTransaction(db, () => {
    const area = requireTableAreaRow(db, outletId, areaId);
    if (area.table_count > 0) {
      // A table never changes area, so the way out is to delete its tables first.
      const one = area.table_count === 1;
      throw new CatalogError(
        409,
        'AREA_IN_USE',
        `The area still has ${one ? '1 table' : `${area.table_count} tables`}. Delete ${
          one ? 'it' : 'them'
        } first.`,
      );
    }
    db.prepare('DELETE FROM table_areas WHERE id = ? AND outlet_id = ?').run(
      areaId,
      outletId,
    );
    return { deletedId: areaId };
  });
}

interface ResolvedTableArea {
  id: string;
  name: string;
  codePrefix: string;
}

/**
 * The outlet's area a new table is put in. A table is always put in a listed, shown area, stored under
 * the list's spelling. A hidden area takes no new table.
 */
function resolveTableArea(
  db: DatabaseSync,
  outletId: string,
  requested: string | undefined,
): ResolvedTableArea {
  const wanted = (requested ?? '').trim();
  const area = wanted
    ? (db
        .prepare(
          `SELECT id, name, is_active, code_prefix FROM table_areas
           WHERE outlet_id = ? AND name = ? COLLATE NOCASE`,
        )
        .get(outletId, wanted) as
        | { id: string; name: string; is_active: number; code_prefix: string | null }
        | undefined)
    : undefined;
  if (!area || area.is_active !== 1) {
    throw new CatalogError(
      400,
      'AREA_NOT_FOUND',
      'Choose an area from the list.',
    );
  }
  // An area written outside this service has no prefix yet; it gets one the first time it is used.
  const codePrefix = area.code_prefix ?? newTableCodePrefix(db, outletId, area.name);
  if (area.code_prefix === null) {
    db.prepare('UPDATE table_areas SET code_prefix = ? WHERE id = ?').run(codePrefix, area.id);
  }
  return { id: area.id, name: area.name, codePrefix };
}

/** The prefix a new area gets: three letters from its name, changed when another area of the outlet has them. */
function newTableCodePrefix(db: DatabaseSync, outletId: string, areaName: string): string {
  const taken = db
    .prepare('SELECT code_prefix FROM table_areas WHERE outlet_id = ? AND code_prefix IS NOT NULL')
    .all(outletId) as Array<{ code_prefix: string }>;
  return suggestTableCodePrefix(
    areaName,
    taken.map((row) => row.code_prefix),
  );
}

/**
 * The code the next table of this prefix gets: one past the highest number the outlet ever used with it.
 * Deleted tables keep their rows, so their numbers count and are never given out twice.
 */
function nextTableCode(db: DatabaseSync, outletId: string, prefix: string): string {
  const used = db
    .prepare('SELECT code FROM tables WHERE outlet_id = ? AND code LIKE ?')
    .all(outletId, `${prefix}-%`) as Array<{ code: string }>;
  return formatTableCode(
    prefix,
    nextTableCodeNumber(
      prefix,
      used.map((row) => row.code),
    ),
  );
}

// ============================================================================
// Tables & QR Stickers
// ============================================================================

export function listTables(
  db: DatabaseSync,
  outletId: string,
  options?: { includeInactive?: boolean },
): TableRecord[] {
  const includeInactive = options?.includeInactive !== false;
  const rows = db
    .prepare(
      includeInactive
        ? `SELECT * FROM tables
           WHERE outlet_id = ? AND deleted_at IS NULL
           ORDER BY area ASC, label ASC, code ASC`
        : `SELECT * FROM tables
           WHERE outlet_id = ? AND deleted_at IS NULL AND is_active = 1
           ORDER BY area ASC, label ASC, code ASC`,
    )
    .all(outletId) as unknown as TableRow[];
  return rows.map(toTableRecord);
}

export function getTableById(
  db: DatabaseSync,
  outletId: string,
  tableId: string,
): TableRecord {
  return toTableRecord(requireTableRow(db, outletId, tableId));
}

export function createTable(
  db: DatabaseSync,
  outletId: string,
  input: CreateTableInput,
): TableRecord {
  const label = input.label.trim();
  if (!label) {
    throw new CatalogError(400, 'VALIDATION_ERROR', 'Enter a table label.');
  }
  const id = randomUUID();
  const qrToken = generateQrToken();

  // The number is worked out and used in one transaction, so two tables never get the same code.
  return withTransaction(db, () => {
    const area = resolveTableArea(db, outletId, input.area);
    const code = nextTableCode(db, outletId, area.codePrefix);
    db.prepare(
      `INSERT INTO tables (id, outlet_id, area, code, label, qr_token, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      outletId,
      area.name,
      code,
      label,
      qrToken,
      input.isActive === false ? 0 : 1,
    );
    return toTableRecord(requireTableRow(db, outletId, id));
  });
}

export function updateTable(
  db: DatabaseSync,
  outletId: string,
  tableId: string,
  input: UpdateTableInput,
): TableRecord {
  const existing = requireTableRow(db, outletId, tableId);
  const updates: string[] = [];
  const params: Array<string | number> = [];

  // A table never changes area (its code comes from the area); the way to move one is to delete it
  // and make a new one. Naming its own area is fine and changes nothing.
  if (
    input.area !== undefined &&
    input.area.trim().toLowerCase() !== existing.area.trim().toLowerCase()
  ) {
    throw new CatalogError(
      400,
      'TABLE_AREA_LOCKED',
      "A table can't change area. Delete it and add a new one in the other area.",
    );
  }
  if (input.label !== undefined) {
    const label = input.label.trim();
    if (!label) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Enter a table label.',
      );
    }
    updates.push('label = ?');
    params.push(label);
  }
  if (input.isActive !== undefined) {
    updates.push('is_active = ?');
    params.push(input.isActive ? 1 : 0);
  }

  if (updates.length === 0) {
    throw new CatalogError(400, 'EMPTY_UPDATE', 'Nothing was changed.');
  }

  updates.push("updated_at = datetime('now')");
  params.push(tableId, outletId);
  db.prepare(
    `UPDATE tables SET ${updates.join(', ')} WHERE id = ? AND outlet_id = ?`,
  ).run(...params);

  return toTableRecord(requireTableRow(db, outletId, tableId));
}

/**
 * Statuses where the order is not paid yet: it still waits for someone to act (finish the sale, or
 * throw it away). A PAID, IN_PROGRESS or READY order is settled and never blocks, because nothing the
 * cashier can do on a table would move it on (an order with no kitchen ticket stays PAID for good, and
 * yesterday's READY order has no Picked up button left), so counting them would lock a table forever.
 */
const UNSETTLED_ORDER_STATUSES = [
  'DRAFT',
  'AWAITING_PAYMENT',
  'AWAITING_VERIFICATION',
] as const satisfies readonly OrderStatus[];

/**
 * Takes a table out of every list. The row stays, switched off and stamped, so past orders, receipts,
 * the kitchen history and reports keep showing its label, and its code (and number) is never given to
 * another table. Its QR sticker stops working at once.
 *
 * A table is not deleted while an order on it is open, meaning money not settled yet that staff can
 * still act on: a held draft (the Drafts list can resume or delete it), and a QR order waiting for
 * payment or for the cashier's check (after the ones whose time ran out are cancelled). A POS order in
 * AWAITING_PAYMENT / AWAITING_VERIFICATION has no screen to finish or cancel it (the app never leaves
 * a POS order in either state: it goes DRAFT then PAID in one step; the history list only shows it),
 * so it blocks only on the WIB business day it was made, the same day window the Orders in progress
 * list uses. `nowMs` is the clock, for tests.
 */
export function deleteTable(
  db: DatabaseSync,
  outletId: string,
  tableId: string,
  nowMs: number = Date.now(),
): { deletedId: string } {
  return withTransaction(db, () => {
    requireTableRow(db, outletId, tableId);
    // A QR order whose payment time ran out is only cancelled when something next touches it, so it
    // is settled first: an order nobody can pay any more must not hold the table. It is judged by the
    // same clock as the WIB day window below.
    expireStaleQrOrders(db, outletId, undefined, new Date(nowMs).toISOString());
    const unsettled = UNSETTLED_ORDER_STATUSES.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT order_number, source, status, created_at FROM orders
         WHERE outlet_id = ? AND table_id = ? AND status IN (${unsettled})
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(outletId, tableId, ...UNSETTLED_ORDER_STATUSES) as Array<{
      order_number: string;
      source: string;
      status: string;
      created_at: string;
    }>;
    const { fromMs, toMs } = resolveReportDateRange({}, nowMs);
    const blocking = rows.find((row) => {
      if (row.status === 'DRAFT' || row.source === 'QR') return true;
      const createdMs = parseUtcTimestampMs(row.created_at);
      return createdMs !== null && createdMs >= fromMs && createdMs <= toMs;
    });
    if (blocking) {
      throw new CatalogError(
        409,
        'TABLE_HAS_OPEN_ORDER',
        `Order ${blocking.order_number} on this table is still open. Finish or cancel it first.`,
      );
    }
    db.prepare(
      `UPDATE tables
       SET is_active = 0, deleted_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(tableId, outletId);
    return { deletedId: tableId };
  });
}

export function regenerateTableQrToken(
  db: DatabaseSync,
  outletId: string,
  tableId: string,
): TableRecord {
  const existing = requireTableRow(db, outletId, tableId);
  let nextToken = generateQrToken();
  while (nextToken === existing.qr_token) {
    nextToken = generateQrToken();
  }
  db.prepare(
    `UPDATE tables
     SET qr_token = ?, updated_at = datetime('now')
     WHERE id = ? AND outlet_id = ?`,
  ).run(nextToken, tableId, outletId);
  return toTableRecord(requireTableRow(db, outletId, tableId));
}

/**
 * The address a table's sticker opens: the QR menu page for its code, with its token. On `baseOrigin`
 * (the admin's own address) when one is given, as a path otherwise. The code is part of the address, so
 * this is the one place the sticker and the QR menu agree on how it is written.
 */
export function buildTableQrUrl(
  table: Pick<TableRecord, 'code' | 'qrToken'>,
  baseOrigin?: string,
): string {
  let prefix = '';
  if (baseOrigin && baseOrigin.trim().length > 0) {
    try {
      const parsed = new URL(baseOrigin.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new CatalogError(
          400,
          'INVALID_URL',
          'Invalid QR URL origin.',
        );
      }
      prefix = parsed.origin;
    } catch (err) {
      if (err instanceof CatalogError) {
        throw err;
      }
      throw new CatalogError(
        400,
        'INVALID_URL',
        'Invalid QR URL origin.',
      );
    }
  }
  return `${prefix}/m/${encodeURIComponent(table.code)}?t=${encodeURIComponent(table.qrToken)}`;
}

export async function generateTableQrSvg(
  table: Pick<TableRecord, 'code' | 'qrToken'>,
  baseOrigin?: string,
): Promise<string> {
  return QRCode.toString(buildTableQrUrl(table, baseOrigin), { type: 'svg', margin: 2 });
}

// ============================================================================
// Coupons CRUD
// ============================================================================

export function listCoupons(
  db: DatabaseSync,
  outletId: string,
  options?: { includeInactive?: boolean },
): CouponRecord[] {
  const includeInactive = options?.includeInactive !== false;
  const rows = db
    .prepare(
      includeInactive
        ? `SELECT * FROM coupons
           WHERE outlet_id = ?
           ORDER BY created_at DESC, code ASC`
        : `SELECT * FROM coupons
           WHERE outlet_id = ? AND is_active = 1
           ORDER BY created_at DESC, code ASC`,
    )
    .all(outletId) as unknown as CouponRow[];
  return rows.map(toCouponRecord);
}

const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:Z|([+-])(\d{2}):(\d{2}))$/i;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function parseCouponDateMs(
  raw: string,
  fieldLabel: string,
  boundary: 'start' | 'end',
): number {
  const trimmed = raw.trim();
  const dateOnlyMatch = ISO_DATE_ONLY_REGEX.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        `${fieldLabel} is invalid. Use the YYYY-MM-DD or ISO-8601 date format.`,
      );
    }
    return boundary === 'start'
      ? Date.UTC(year, month - 1, day, 0, 0, 0, 0)
      : Date.UTC(year, month - 1, day, 23, 59, 59, 999);
  }

  const dtMatch = ISO_DATETIME_REGEX.exec(trimmed);
  if (!dtMatch) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      `${fieldLabel} is invalid. Use the YYYY-MM-DD or ISO-8601 date format.`,
    );
  }
  const year = Number(dtMatch[1]);
  const month = Number(dtMatch[2]);
  const day = Number(dtMatch[3]);
  const hour = Number(dtMatch[4]);
  const minute = Number(dtMatch[5]);
  const second = dtMatch[6] !== undefined ? Number(dtMatch[6]) : 0;
  const offsetHour = dtMatch[9] !== undefined ? Number(dtMatch[9]) : 0;
  const offsetMinute = dtMatch[10] !== undefined ? Number(dtMatch[10]) : 0;

  if (
    !isValidCalendarDate(year, month, day) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  ) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      `${fieldLabel} is invalid. Use the YYYY-MM-DD or ISO-8601 date format.`,
    );
  }

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      `${fieldLabel} is invalid. Use the YYYY-MM-DD or ISO-8601 date format.`,
    );
  }
  return parsedMs;
}

function validateCouponState(state: {
  discountType: CouponDiscountType;
  discountValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  quota: number | null;
  validFrom: string | null;
  validUntil: string | null;
}): void {
  if (!Number.isSafeInteger(state.discountValue) || state.discountValue <= 0) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'The discount value must be a whole number greater than 0.',
    );
  }
  if (state.discountType === 'PERCENT' && state.discountValue > 100) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      "A percentage discount can't be more than 100.",
    );
  }
  if (state.maxDiscountAmount !== null) {
    assertIntegerRp(state.maxDiscountAmount, 'Maximum discount');
  }
  assertIntegerRp(state.minOrderAmount, 'Minimum spend');
  if (
    state.quota !== null &&
    (!Number.isSafeInteger(state.quota) || state.quota < 0)
  ) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'The coupon quota must be a whole number of 0 or more.',
    );
  }
  const fromMs = state.validFrom
    ? parseCouponDateMs(state.validFrom, 'Coupon start date', 'start')
    : null;
  const untilMs = state.validUntil
    ? parseCouponDateMs(state.validUntil, 'Coupon end date', 'end')
    : null;
  if (fromMs !== null && untilMs !== null && untilMs < fromMs) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      "The coupon end date can't be before the start date.",
    );
  }
}

export function createCoupon(
  db: DatabaseSync,
  outletId: string,
  input: CreateCouponInput,
): CouponRecord {
  const code = normalizeCouponCode(input.code);
  const name = input.name.trim();
  if (!name) {
    throw new CatalogError(400, 'VALIDATION_ERROR', 'Enter a coupon name.');
  }
  const validFrom = input.validFrom?.trim() ? input.validFrom.trim() : null;
  const validUntil = input.validUntil?.trim() ? input.validUntil.trim() : null;
  const maxDiscountAmount = input.maxDiscountAmount ?? null;
  const minOrderAmount = input.minOrderAmount ?? 0;
  const quota = input.quota ?? null;
  const channelScope = input.channelScope ?? 'BOTH';

  validateCouponState({
    discountType: input.discountType,
    discountValue: input.discountValue,
    maxDiscountAmount,
    minOrderAmount,
    quota,
    validFrom,
    validUntil,
  });

  const id = randomUUID();
  try {
    db.prepare(
      `INSERT INTO coupons (
         id, outlet_id, code, name, discount_type, discount_value,
         max_discount_amount, min_order_amount, channel_scope,
         quota, used_count, valid_from, valid_until, is_active
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    ).run(
      id,
      outletId,
      code,
      name,
      input.discountType,
      input.discountValue,
      maxDiscountAmount,
      minOrderAmount,
      channelScope,
      quota,
      validFrom,
      validUntil,
      input.isActive === false ? 0 : 1,
    );
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new CatalogError(
        409,
        'DUPLICATE_COUPON_CODE',
        'That coupon code is already used.',
      );
    }
    throw err;
  }

  return toCouponRecord(requireCouponRow(db, outletId, id));
}

export function updateCoupon(
  db: DatabaseSync,
  outletId: string,
  couponId: string,
  input: UpdateCouponInput,
): CouponRecord {
  const existing = requireCouponRow(db, outletId, couponId);
  const updates: string[] = [];
  const params: Array<string | number | null> = [];

  if (input.code !== undefined) {
    updates.push('code = ?');
    params.push(normalizeCouponCode(input.code));
  }
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Enter a coupon name.',
      );
    }
    updates.push('name = ?');
    params.push(name);
  }
  const nextDiscountType = input.discountType ?? existing.discount_type;
  const nextDiscountValue = input.discountValue ?? existing.discount_value;
  const nextMaxDiscountAmount =
    input.maxDiscountAmount !== undefined
      ? input.maxDiscountAmount
      : existing.max_discount_amount;
  const nextMinOrderAmount =
    input.minOrderAmount !== undefined
      ? input.minOrderAmount
      : existing.min_order_amount;
  const nextQuota = input.quota !== undefined ? input.quota : existing.quota;
  const nextValidFrom =
    input.validFrom !== undefined
      ? input.validFrom?.trim()
        ? input.validFrom.trim()
        : null
      : existing.valid_from;
  const nextValidUntil =
    input.validUntil !== undefined
      ? input.validUntil?.trim()
        ? input.validUntil.trim()
        : null
      : existing.valid_until;

  validateCouponState({
    discountType: nextDiscountType,
    discountValue: nextDiscountValue,
    maxDiscountAmount: nextMaxDiscountAmount,
    minOrderAmount: nextMinOrderAmount,
    quota: nextQuota,
    validFrom: nextValidFrom,
    validUntil: nextValidUntil,
  });

  if (input.discountType !== undefined) {
    updates.push('discount_type = ?');
    params.push(input.discountType);
  }
  if (input.discountValue !== undefined) {
    updates.push('discount_value = ?');
    params.push(input.discountValue);
  }
  if (input.maxDiscountAmount !== undefined) {
    updates.push('max_discount_amount = ?');
    params.push(nextMaxDiscountAmount);
  }
  if (input.minOrderAmount !== undefined) {
    updates.push('min_order_amount = ?');
    params.push(nextMinOrderAmount);
  }
  if (input.channelScope !== undefined) {
    updates.push('channel_scope = ?');
    params.push(input.channelScope);
  }
  if (input.quota !== undefined) {
    updates.push('quota = ?');
    params.push(nextQuota);
  }
  if (input.validFrom !== undefined) {
    updates.push('valid_from = ?');
    params.push(nextValidFrom);
  }
  if (input.validUntil !== undefined) {
    updates.push('valid_until = ?');
    params.push(nextValidUntil);
  }
  if (input.isActive !== undefined) {
    updates.push('is_active = ?');
    params.push(input.isActive ? 1 : 0);
  }

  if (updates.length === 0) {
    throw new CatalogError(400, 'EMPTY_UPDATE', 'Nothing was changed.');
  }

  updates.push("updated_at = datetime('now')");
  params.push(couponId, outletId);
  try {
    db.prepare(
      `UPDATE coupons SET ${updates.join(', ')} WHERE id = ? AND outlet_id = ?`,
    ).run(...params);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new CatalogError(
        409,
        'DUPLICATE_COUPON_CODE',
        'That coupon code is already used.',
      );
    }
    throw err;
  }

  return toCouponRecord(requireCouponRow(db, outletId, couponId));
}

// ============================================================================
// Outlet Settings (Profile, Tax Rules, Delivery Channels)
// ============================================================================

export function getOutletSettings(
  db: DatabaseSync,
  outletId: string,
): OutletSettingsResult {
  const outlet = toOutletProfileRecord(requireOutletRow(db, outletId));
  const taxRuleRows = db
    .prepare(
      `SELECT * FROM order_type_tax_rules
       WHERE outlet_id = ?
       ORDER BY order_type ASC`,
    )
    .all(outletId) as unknown as TaxRuleRow[];
  const channelRows = db
    .prepare(
      `SELECT * FROM delivery_channels
       WHERE outlet_id = ?
       ORDER BY channel_code ASC`,
    )
    .all(outletId) as unknown as DeliveryChannelRow[];

  return {
    outlet,
    taxRules: taxRuleRows.map(toTaxRuleRecord),
    deliveryChannels: channelRows.map(toDeliveryChannelRecord),
  };
}

export function updateOutletProfile(
  db: DatabaseSync,
  outletId: string,
  input: UpdateOutletProfileInput,
): OutletProfileRecord {
  const existing = requireOutletRow(db, outletId);
  const updates: string[] = [];
  const params: Array<string | number | null> = [];

  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Enter the outlet name.',
      );
    }
    updates.push('name = ?');
    params.push(name);
  }
  if (input.address !== undefined) {
    updates.push('address = ?');
    params.push(input.address.trim());
  }
  if (input.phone !== undefined) {
    updates.push('phone = ?');
    params.push(input.phone.trim());
  }
  if (input.logoUrl !== undefined) {
    updates.push('logo_url = ?');
    params.push(normalizeOptionalUrl(input.logoUrl, 'logo'));
  }
  if (input.staticQrisUrl !== undefined) {
    updates.push('static_qris_url = ?');
    params.push(normalizeOptionalUrl(input.staticQrisUrl, 'static QRIS'));
  }
  if (input.demoPaymentEnabled !== undefined) {
    updates.push('demo_payment_enabled = ?');
    params.push(input.demoPaymentEnabled ? 1 : 0);
  }

  const nextWarn =
    input.kdsSlaWarnMin !== undefined
      ? input.kdsSlaWarnMin
      : existing.kds_sla_warn_min;
  const nextCritical =
    input.kdsSlaCriticalMin !== undefined
      ? input.kdsSlaCriticalMin
      : existing.kds_sla_critical_min;

  if (!Number.isSafeInteger(nextWarn) || nextWarn <= 0) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'The KDS SLA warning limit must be a whole number greater than 0.',
    );
  }
  if (!Number.isSafeInteger(nextCritical) || nextCritical <= nextWarn) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'The KDS SLA critical limit must be greater than the warning limit.',
    );
  }

  if (input.kdsSlaWarnMin !== undefined) {
    updates.push('kds_sla_warn_min = ?');
    params.push(nextWarn);
  }
  if (input.kdsSlaCriticalMin !== undefined) {
    updates.push('kds_sla_critical_min = ?');
    params.push(nextCritical);
  }
  if (input.standCount !== undefined) {
    if (
      !Number.isInteger(input.standCount) ||
      input.standCount < MIN_STAND_COUNT ||
      input.standCount > MAX_STAND_COUNT
    ) {
      throw new CatalogError(400, 'VALIDATION_ERROR', STAND_COUNT_MESSAGE);
    }
    updates.push('stand_count = ?');
    params.push(input.standCount);
  }
  if (input.printerConfig !== undefined) {
    let serialized: string;
    try {
      serialized = JSON.stringify(input.printerConfig);
    } catch {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Invalid printer configuration.',
      );
    }
    updates.push('printer_config_json = ?');
    params.push(serialized);
  }
  if (input.language !== undefined) {
    const lang = input.language.trim();
    if (!lang || lang.length > 10) {
      throw new CatalogError(400, 'VALIDATION_ERROR', 'Invalid language.');
    }
    updates.push('language = ?');
    params.push(lang);
  }

  if (updates.length === 0) {
    throw new CatalogError(400, 'EMPTY_UPDATE', 'Nothing was changed.');
  }

  updates.push("updated_at = datetime('now')");
  params.push(outletId);
  db.prepare(`UPDATE outlets SET ${updates.join(', ')} WHERE id = ?`).run(
    ...params,
  );

  return toOutletProfileRecord(requireOutletRow(db, outletId));
}

export function updateTaxRules(
  db: DatabaseSync,
  outletId: string,
  rules: TaxRuleInput[],
): TaxRuleRecord[] {
  if (rules.length === 0) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'Fill in at least one tax rule.',
    );
  }
  const seen = new Set<OrderType>();
  for (const rule of rules) {
    if (seen.has(rule.orderType)) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        "Order types in the tax rules can't repeat.",
      );
    }
    seen.add(rule.orderType);
    assertPct(rule.serviceChargePct, 'Service charge percentage', 100);
    assertPct(rule.taxPct, 'PB1 tax percentage', 100);
  }

  return withTransaction(db, () => {
    const upsertStmt = db.prepare(
      `INSERT INTO order_type_tax_rules (
         id, outlet_id, order_type, service_charge_pct, tax_pct, tax_includes_service, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT (outlet_id, order_type) DO UPDATE SET
         service_charge_pct = excluded.service_charge_pct,
         tax_pct = excluded.tax_pct,
         tax_includes_service = excluded.tax_includes_service,
         updated_at = datetime('now')`,
    );
    for (const rule of rules) {
      upsertStmt.run(
        randomUUID(),
        outletId,
        rule.orderType,
        rule.serviceChargePct,
        rule.taxPct,
        rule.taxIncludesService ? 1 : 0,
      );
    }

    const rows = db
      .prepare(
        `SELECT * FROM order_type_tax_rules
         WHERE outlet_id = ?
         ORDER BY order_type ASC`,
      )
      .all(outletId) as unknown as TaxRuleRow[];
    return rows.map(toTaxRuleRecord);
  });
}

export function updateDeliveryChannels(
  db: DatabaseSync,
  outletId: string,
  channels: DeliveryChannelInput[],
): DeliveryChannelRecord[] {
  if (channels.length === 0) {
    throw new CatalogError(
      400,
      'VALIDATION_ERROR',
      'Fill in at least one delivery channel.',
    );
  }
  const seen = new Set<DeliveryChannelCode>();
  for (const ch of channels) {
    if (!VALID_CHANNEL_CODES.has(ch.channelCode)) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        'Invalid delivery channel code.',
      );
    }
    if (seen.has(ch.channelCode)) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        "Delivery channels can't repeat.",
      );
    }
    seen.add(ch.channelCode);
    if (!Number.isFinite(ch.defaultMarkupPct) || ch.defaultMarkupPct < 0) {
      throw new CatalogError(
        400,
        'VALIDATION_ERROR',
        "The default markup percentage can't be negative.",
      );
    }
    assertPct(ch.commissionPct, 'Platform commission percentage', 100);
  }

  return withTransaction(db, () => {
    const existingRows = db
      .prepare(
        'SELECT channel_code, display_name FROM delivery_channels WHERE outlet_id = ?',
      )
      .all(outletId) as Array<{
      channel_code: DeliveryChannelCode;
      display_name: string;
    }>;
    const existingNames = new Map<DeliveryChannelCode, string>();
    for (const row of existingRows) {
      existingNames.set(row.channel_code, row.display_name);
    }

    const upsertStmt = db.prepare(
      `INSERT INTO delivery_channels (
         id, outlet_id, channel_code, display_name, is_active,
         default_markup_pct, commission_pct, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT (outlet_id, channel_code) DO UPDATE SET
         display_name = excluded.display_name,
         is_active = excluded.is_active,
         default_markup_pct = excluded.default_markup_pct,
         commission_pct = excluded.commission_pct,
         updated_at = datetime('now')`,
    );

    for (const ch of channels) {
      const displayName =
        ch.displayName?.trim() ||
        existingNames.get(ch.channelCode) ||
        DEFAULT_CHANNEL_LABELS[ch.channelCode];
      upsertStmt.run(
        randomUUID(),
        outletId,
        ch.channelCode,
        displayName,
        ch.isActive ? 1 : 0,
        ch.defaultMarkupPct,
        ch.commissionPct,
      );
    }

    const rows = db
      .prepare(
        `SELECT * FROM delivery_channels
         WHERE outlet_id = ?
         ORDER BY channel_code ASC`,
      )
      .all(outletId) as unknown as DeliveryChannelRow[];
    return rows.map(toDeliveryChannelRecord);
  });
}
