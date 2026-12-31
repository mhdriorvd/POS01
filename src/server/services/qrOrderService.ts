import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  resolveItemIngredientUsage,
  type RecipeLine,
  type VariantRecipeRule,
} from '../../shared/bom';
import {
  calculateLineTotalRp,
  calculateOrderTotals,
  resolveUnitPriceRp,
  type CouponPricingInput,
} from '../../shared/pricing';
import type {
  KdsStatus,
  OrderStatus,
  OrderType,
  PaymentMethod,
  ProductType,
  RecipeRuleType,
  Station,
  TableStatus,
} from '../../shared/types';
import type { StandardGroupPreset, StandardOptionKey } from '../../shared/standardGroups';
import { afterCommit, withTransaction } from '../db/client';
import {
  generateOpaqueToken,
  hashOpaqueToken,
  verifyOpaqueToken,
} from '../lib/crypto';
import { getRealtimeHub, type RealtimeHub } from '../realtime/hub';
import {
  getCatalogWithAvailability,
  getOutletSettings,
  type CatalogProductRecord,
} from './catalogService';
import {
  OrderError,
  finalizeOrderToPaid,
  getOrderById,
  type OrderItemRecord,
  type OrderItemVariantRecord,
  type OrderRecord,
  type PaidOrderResult,
  type PaymentRecord,
} from './orderService';
import {
  MockPaymentProvider,
  expireStaleQrOrders,
  getPaymentProvider,
  type PaymentInstruction,
} from './paymentProvider';
import { getActiveShift } from './shiftService';

const STOCK_EPSILON = 1e-9;
const QR_EXPIRY_REASON = 'Payment time ran out (15 minutes).';
export const MAX_PROOF_DATA_URL_LENGTH = 2_000_000;
export const MAX_PROOF_URL_LENGTH = 2048;
const PROOF_DATA_IMAGE_RE =
  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

export class QrOrderError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 503;
  readonly code: string;
  readonly userMessage: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: 400 | 401 | 403 | 404 | 409 | 429 | 503,
    code: string,
    userMessage: string,
    technicalMessage?: string,
    details?: Record<string, unknown>,
  ) {
    super(technicalMessage ?? userMessage);
    this.name = 'QrOrderError';
    this.status = status;
    this.code = code;
    this.userMessage = userMessage;
    this.details = details;
  }
}

export interface QrOrderComboSelectionInput {
  componentProductId: string;
  variantIds?: string[];
}

export interface QrOrderItemInput {
  productId: string;
  qty: number;
  variantIds?: string[];
  comboSelections?: QrOrderComboSelectionInput[];
  notes?: string;
}

export interface CreateQrOrderInput {
  tableCode: string;
  qrToken: string;
  customerName?: string;
  couponCode?: string | null;
  notes?: string;
  items: QrOrderItemInput[];
}

export interface ValidateQrCouponInput {
  tableCode: string;
  qrToken: string;
  couponCode: string;
  items: QrOrderItemInput[];
}

export interface MarkQrOrderSubmittedOptions {
  paymentProofUrl?: string | null;
}

export interface ConfirmQrOrderOptions {
  allowNegativeStock?: boolean;
}

export interface PublicQrMenuCategory {
  id: string;
  name: string;
  sortOrder: number;
}

export interface PublicQrMenuVariant {
  id: string;
  name: string;
  presetKey: StandardOptionKey | null;
  priceDeltaRp: number;
  isDefault: boolean;
  sortOrder: number;
  isAvailable: boolean;
}

export interface PublicQrMenuVariantGroup {
  id: string;
  name: string;
  preset: StandardGroupPreset | null;
  isRequired: boolean;
  isMultiSelect: boolean;
  sortOrder: number;
  variants: PublicQrMenuVariant[];
}

export interface PublicQrMenuComboItem {
  productId: string;
  componentName: string;
  componentStation: Station;
  qty: number;
  allowVariantSelection: boolean;
  sortOrder: number;
}

export interface PublicQrMenuProduct {
  id: string;
  categoryId: string | null;
  sku: string;
  name: string;
  description: string;
  imageUrl: string | null;
  productType: ProductType;
  station: Station;
  priceRp: number;
  sortOrder: number;
  isAvailable: boolean;
  unavailableVariantIds: string[];
  variantGroups: PublicQrMenuVariantGroup[];
  comboItems: PublicQrMenuComboItem[];
}

export interface PublicQrMenuResult {
  outlet: {
    name: string;
    address: string;
    phone: string;
    logoUrl: string | null;
    staticQrisUrl: string | null;
    demoPaymentEnabled: boolean;
  };
  table: {
    id: string;
    code: string;
    label: string;
    area: string;
  };
  isOpen: boolean;
  taxRule: {
    orderType: OrderType;
    serviceChargePct: number;
    taxPct: number;
    taxIncludesService: boolean;
  };
  categories: PublicQrMenuCategory[];
  products: PublicQrMenuProduct[];
}

export interface PublicQrOrderItem {
  id: string;
  productId: string | null;
  comboParentItemId: string | null;
  productName: string;
  station: Station;
  qty: number;
  unitPriceRp: number;
  variantTotalDeltaRp: number;
  lineTotalRp: number;
  notes: string;
  variants: OrderItemVariantRecord[];
}

export interface PublicQrOrderSummary {
  id: string;
  orderNumber: string;
  source: 'QR';
  orderType: OrderType;
  status: OrderStatus;
  tableId: string | null;
  tableLabel: string | null;
  customerName: string;
  queueNumber: string | null;
  subtotalRp: number;
  discountRp: number;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
  paymentProofUrl: string | null;
  rejectionReason: string | null;
  expiresAt: string | null;
  notes: string;
  paidAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  paymentMethod: PaymentMethod | null;
  paymentStatus: PaymentRecord['status'] | null;
  paymentProvider: string | null;
  paymentReferenceNo: string | null;
  items: PublicQrOrderItem[];
}

export interface CreateQrOrderResult {
  order: PublicQrOrderSummary;
  trackingToken: string;
  paymentInstruction: PaymentInstruction;
}

export interface MarkQrOrderResult {
  order: PublicQrOrderSummary;
  alreadySubmitted?: boolean;
  demoSettled?: boolean;
}

export interface PublicQrOrderStationStatus {
  station: 'BAR' | 'KITCHEN';
  status: KdsStatus;
  startedAt: string | null;
  readyAt: string | null;
}

export interface PublicQrOrderReceipt {
  outletName: string;
  outletAddress: string;
  outletPhone: string;
  orderNumber: string;
  tableLabel: string | null;
  subtotalRp: number;
  discountRp: number;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
  paidAt: string | null;
  paymentMethod: PaymentMethod | null;
}

export interface PublicQrOrderTrackingResult {
  order: PublicQrOrderSummary & {
    staticQrisUrl: string | null;
    demoPaymentEnabled: boolean;
  };
  stations: PublicQrOrderStationStatus[];
  receipt: PublicQrOrderReceipt;
}

export interface ValidateQrCouponResult {
  valid: true;
  coupon: {
    code: string;
    name: string;
    discountType: 'FIXED' | 'PERCENT';
    discountValue: number;
    maxDiscountAmount: number | null;
    minOrderAmount: number;
  };
  subtotalRp: number;
  discountRp: number;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
}

export interface StockShortageItem {
  ingredientId: string;
  name: string;
  neededQty: number;
  availableQty: number;
  baseUnit: string;
}

export interface QrQueuePendingOrder extends OrderRecord {
  tableLabel: string | null;
  tableCode: string | null;
  tableArea: string | null;
  paymentProofUrl: string | null;
  hasPaymentProof: boolean;
  rejectionReason: string | null;
  expiresAt: string | null;
}

export interface QrOrderPaymentProofResult {
  orderId: string;
  orderNumber: string;
  paymentProofUrl: string | null;
}

export interface OccupiedTableOrderSummary {
  id: string;
  orderNumber: string;
  source: 'POS' | 'QR';
  status: OrderStatus;
  customerName: string;
  totalRp: number;
  createdAt: string;
  paidAt: string | null;
  stations: PublicQrOrderStationStatus[];
}

export interface OccupiedTableSummary {
  id: string;
  area: string;
  code: string;
  label: string;
  capacity: number;
  status: TableStatus;
  orders: OccupiedTableOrderSummary[];
}

export interface QrVerificationQueueResult {
  pendingOrders: QrQueuePendingOrder[];
  occupiedTables: OccupiedTableSummary[];
}

export interface ReleasedTableRecord {
  id: string;
  outletId: string;
  area: string;
  code: string;
  label: string;
  capacity: number;
  status: TableStatus;
  isActive: boolean;
  updatedAt: string;
}

interface TableRow {
  id: string;
  outlet_id: string;
  area: string;
  code: string;
  label: string;
  qr_token: string;
  capacity: number;
  status: TableStatus;
  is_active: number;
  updated_at: string;
}

interface OutletMetaRow {
  id: string;
  name: string;
  address: string;
  phone: string;
  logo_url: string | null;
  static_qris_url: string | null;
  demo_payment_enabled: number;
}

interface ProductRow {
  id: string;
  name: string;
  product_type: ProductType;
  station: Station;
  base_price: number;
  is_active: number;
  manual_available_override: number;
}

interface VariantJoinedRow {
  id: string;
  variant_group_id: string;
  group_name: string;
  product_id: string;
  is_required: number;
  is_multi_select: number;
  name: string;
  price_delta: number;
  is_active: number;
}

interface ComboComponentRow {
  component_product_id: string;
  component_name: string;
  component_station: Station;
  component_is_active: number;
  component_manual_override: number;
  quantity: number;
  allow_variant_selection: number;
}

interface CouponRow {
  id: string;
  code: string;
  name: string;
  discount_type: 'FIXED' | 'PERCENT';
  discount_value: number;
  max_discount_amount: number | null;
  min_order_amount: number;
  channel_scope: 'POS' | 'QR' | 'BOTH';
  quota: number | null;
  used_count: number;
  valid_from: string | null;
  valid_until: string | null;
  is_active: number;
}

interface IngredientRow {
  id: string;
  name: string;
  base_unit: string;
  current_stock: number;
}

interface OrderAuthRow {
  id: string;
  outlet_id: string;
  order_number: string;
  source: 'POS' | 'QR';
  status: OrderStatus;
  total_amount: number;
  payment_proof_url: string | null;
  reject_reason: string | null;
  expires_at: string | null;
  tracking_token_hash: string | null;
  updated_at: string;
}

interface OrderMetaRow {
  id: string;
  outlet_id: string;
  order_number: string;
  source: 'POS' | 'QR';
  status: OrderStatus;
  total_amount: number;
  payment_proof_url: string | null;
  reject_reason: string | null;
  expires_at: string | null;
  table_id: string | null;
  updated_at: string;
}

interface KdsTicketRow {
  order_id: string;
  kds_station: 'BAR' | 'KITCHEN';
  kds_status: KdsStatus;
  started_at: string | null;
  ready_at: string | null;
}

interface PreparedVariantSelection {
  variantId: string;
  groupName: string;
  name: string;
  priceDeltaRp: number;
}

interface PreparedComboChild {
  productId: string;
  productName: string;
  station: Station;
  qty: number;
  manualOverride: boolean;
  variants: PreparedVariantSelection[];
}

interface PreparedQrItem {
  productId: string;
  productName: string;
  station: Station;
  qty: number;
  unitPriceRp: number;
  variantTotalDeltaRp: number;
  lineTotalRp: number;
  notes: string;
  manualOverride: boolean;
  variants: PreparedVariantSelection[];
  comboChildren: PreparedComboChild[];
}

interface ResolvedQrOrderContext {
  items: PreparedQrItem[];
  coupon: CouponRow | null;
  subtotalRp: number;
  discountRp: number;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
}

function roundQty(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function verifyTableQrToken(provided: string, stored: string): boolean {
  if (!provided || !stored) return false;
  const actual = createHash('sha256').update(provided, 'utf8').digest();
  const expected = createHash('sha256').update(stored, 'utf8').digest();
  return timingSafeEqual(actual, expected);
}

function resolveActiveTableByCodeAndToken(
  db: DatabaseSync,
  tableCode: string,
  qrToken: string,
): TableRow {
  const normalizedCode = tableCode.trim().toLowerCase();
  if (!normalizedCode) {
    throw new QrOrderError(
      404,
      'TABLE_NOT_FOUND',
      'Table not found or inactive.',
    );
  }

  const rows = db
    .prepare('SELECT * FROM tables WHERE code = ? AND is_active = 1')
    .all(normalizedCode) as unknown as TableRow[];

  if (rows.length === 0) {
    throw new QrOrderError(
      404,
      'TABLE_NOT_FOUND',
      'Table not found or inactive.',
    );
  }

  const candidateToken = typeof qrToken === 'string' ? qrToken.trim() : '';
  if (!candidateToken) {
    throw new QrOrderError(
      403,
      'INVALID_QR_TOKEN',
      'Invalid table QR token.',
    );
  }

  let matched: TableRow | null = null;
  for (const row of rows) {
    if (verifyTableQrToken(candidateToken, row.qr_token)) {
      matched = row;
    }
  }

  if (!matched) {
    throw new QrOrderError(
      403,
      'INVALID_QR_TOKEN',
      'Invalid table QR token.',
    );
  }

  return matched;
}

function validatePaymentProofUrl(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new QrOrderError(
      400,
      'INVALID_PAYMENT_PROOF',
      'The payment proof must be a valid image URL.',
    );
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    throw new QrOrderError(
      400,
      'INVALID_PAYMENT_PROOF',
      'Invalid payment proof format.',
    );
  }
  if (trimmed.startsWith('/')) {
    if (trimmed.length > MAX_PROOF_URL_LENGTH) {
      throw new QrOrderError(
        400,
        'INVALID_PAYMENT_PROOF',
        `The payment proof URL is too long (max ${MAX_PROOF_URL_LENGTH} characters).`,
      );
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || trimmed.includes('\\')) {
      throw new QrOrderError(
        400,
        'INVALID_PAYMENT_PROOF',
        'Invalid payment proof URL.',
      );
    }
    return trimmed;
  }
  if (trimmed.toLowerCase().startsWith('data:')) {
    if (
      trimmed.length > MAX_PROOF_DATA_URL_LENGTH ||
      !PROOF_DATA_IMAGE_RE.test(trimmed)
    ) {
      throw new QrOrderError(
        400,
        'INVALID_PAYMENT_PROOF',
        'The payment proof must be a PNG, JPEG, or WEBP image within the size limit.',
      );
    }
    return trimmed;
  }
  if (trimmed.length > MAX_PROOF_URL_LENGTH) {
    throw new QrOrderError(
      400,
      'INVALID_PAYMENT_PROOF',
      `The payment proof URL is too long (max ${MAX_PROOF_URL_LENGTH} characters).`,
    );
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new QrOrderError(
        400,
        'INVALID_PAYMENT_PROOF',
        'The payment proof URL must use http or https.',
      );
    }
    return trimmed;
  } catch (err) {
    if (err instanceof QrOrderError) {
      throw err;
    }
    throw new QrOrderError(
      400,
      'INVALID_PAYMENT_PROOF',
      'Invalid payment proof format.',
    );
  }
}

function parseCouponTimestamp(raw: string, isEnd: boolean): number {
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

function nextQrOrderNumber(db: DatabaseSync, outletId: string): string {
  const rows = db
    .prepare(
      `SELECT order_number FROM orders
       WHERE outlet_id = ? AND order_number LIKE '#QR-%'`,
    )
    .all(outletId) as Array<{ order_number: string }>;

  let maxNum = 0;
  for (const row of rows) {
    const match = /^#QR-(\d+)$/.exec(row.order_number);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  const candidate = `#QR-${String(maxNum + 1).padStart(3, '0')}`;
  const exists = db
    .prepare('SELECT 1 FROM orders WHERE outlet_id = ? AND order_number = ?')
    .get(outletId, candidate);
  if (!exists) {
    return candidate;
  }
  return `#QR-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function validateAndResolveVariants(
  db: DatabaseSync,
  outletId: string,
  productId: string,
  variantIds: string[],
  enforceRequired: boolean,
): PreparedVariantSelection[] {
  const uniqueIds = [...new Set(variantIds)];
  const groupRows = db
    .prepare(
      `SELECT id, name, is_required, is_multi_select
       FROM variant_groups
       WHERE outlet_id = ? AND product_id = ?`,
    )
    .all(outletId, productId) as Array<{
    id: string;
    name: string;
    is_required: number;
    is_multi_select: number;
  }>;

  const selected: PreparedVariantSelection[] = [];
  const countByGroup = new Map<string, number>();

  if (uniqueIds.length > 0) {
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT
           v.id, v.variant_group_id, vg.name AS group_name, vg.product_id,
           vg.is_required, vg.is_multi_select, v.name, v.price_delta, v.is_active
         FROM variants v
         INNER JOIN variant_groups vg ON vg.id = v.variant_group_id
         WHERE v.outlet_id = ? AND vg.outlet_id = ? AND v.id IN (${placeholders})`,
      )
      .all(outletId, outletId, ...uniqueIds) as unknown as VariantJoinedRow[];

    if (rows.length !== uniqueIds.length) {
      throw new QrOrderError(
        400,
        'INVALID_VARIANT',
        'Product variant not found or invalid.',
      );
    }

    const rowMap = new Map(rows.map((r) => [r.id, r]));
    for (const vid of uniqueIds) {
      const row = rowMap.get(vid)!;
      if (row.product_id !== productId || row.is_active !== 1) {
        throw new QrOrderError(
          400,
          'INVALID_VARIANT',
          "The product variant doesn't match or is inactive.",
        );
      }
      const nextCount = (countByGroup.get(row.variant_group_id) ?? 0) + 1;
      if (row.is_multi_select === 0 && nextCount > 1) {
        throw new QrOrderError(
          400,
          'INVALID_VARIANT',
          `Variant group "${row.group_name}" allows only 1 option.`,
        );
      }
      countByGroup.set(row.variant_group_id, nextCount);
      selected.push({
        variantId: row.id,
        groupName: row.group_name,
        name: row.name,
        priceDeltaRp: row.price_delta,
      });
    }
  }

  if (enforceRequired) {
    for (const group of groupRows) {
      if (group.is_required === 1 && (countByGroup.get(group.id) ?? 0) === 0) {
        throw new QrOrderError(
          400,
          'REQUIRED_VARIANT_MISSING',
          `Choose the required variant "${group.name}".`,
        );
      }
    }
  }

  return selected;
}

function resolveQrCoupon(
  db: DatabaseSync,
  outletId: string,
  couponCode: string | null | undefined,
  subtotalRp: number,
): CouponRow | null {
  if (!couponCode || !couponCode.trim()) {
    return null;
  }
  const normalized = couponCode.trim().toUpperCase();
  const row = db
    .prepare(
      `SELECT
         id, code, name, discount_type, discount_value, max_discount_amount,
         min_order_amount, channel_scope, quota, used_count, valid_from,
         valid_until, is_active
       FROM coupons
       WHERE outlet_id = ? AND code = ?`,
    )
    .get(outletId, normalized) as CouponRow | undefined;

  if (!row) {
    throw new QrOrderError(
      400,
      'COUPON_NOT_FOUND',
      `Coupon code "${normalized}" not found or invalid.`,
    );
  }
  if (row.is_active !== 1) {
    throw new QrOrderError(
      400,
      'COUPON_INACTIVE',
      `Coupon "${normalized}" is inactive.`,
    );
  }
  if (row.channel_scope !== 'BOTH' && row.channel_scope !== 'QR') {
    throw new QrOrderError(
      400,
      'COUPON_CHANNEL_MISMATCH',
      `Coupon "${normalized}" doesn't apply to table QR orders.`,
    );
  }
  const nowMs = Date.now();
  if (row.valid_from) {
    const startMs = parseCouponTimestamp(row.valid_from, false);
    if (Number.isFinite(startMs) && nowMs < startMs) {
      throw new QrOrderError(
        400,
        'COUPON_NOT_YET_VALID',
        `Coupon "${normalized}" isn't valid yet.`,
      );
    }
  }
  if (row.valid_until) {
    const endMs = parseCouponTimestamp(row.valid_until, true);
    if (Number.isFinite(endMs) && nowMs > endMs) {
      throw new QrOrderError(
        400,
        'COUPON_EXPIRED',
        `Coupon "${normalized}" has expired.`,
      );
    }
  }
  if (row.quota !== null && row.used_count >= row.quota) {
    throw new QrOrderError(
      409,
      'COUPON_QUOTA_EXCEEDED',
      `The quota for coupon "${normalized}" is used up.`,
    );
  }
  if (subtotalRp < row.min_order_amount) {
    throw new QrOrderError(
      400,
      'COUPON_MIN_ORDER',
      `The order total hasn't reached the Rp ${row.min_order_amount.toLocaleString('id-ID')} minimum for coupon "${normalized}".`,
    );
  }
  return row;
}

function getDineInTaxRule(
  db: DatabaseSync,
  outletId: string,
): {
  orderType: OrderType;
  serviceChargePct: number;
  taxPct: number;
  taxIncludesService: boolean;
} {
  const row = db
    .prepare(
      `SELECT service_charge_pct, tax_pct, tax_includes_service
       FROM order_type_tax_rules
       WHERE outlet_id = ? AND order_type = 'DINE_IN'`,
    )
    .get(outletId) as
    | { service_charge_pct: number; tax_pct: number; tax_includes_service: number }
    | undefined;

  return {
    orderType: 'DINE_IN',
    serviceChargePct: row?.service_charge_pct ?? 0,
    taxPct: row?.tax_pct ?? 0,
    taxIncludesService: row ? row.tax_includes_service === 1 : true,
  };
}

function resolveQrOrderContext(
  db: DatabaseSync,
  outletId: string,
  itemsInput: QrOrderItemInput[],
  couponCode: string | null | undefined,
  options: { checkStock: boolean },
): ResolvedQrOrderContext {
  if (!Array.isArray(itemsInput) || itemsInput.length === 0) {
    throw new QrOrderError(
      400,
      'VALIDATION_ERROR',
      'Choose at least 1 item.',
    );
  }

  const preparedItems: PreparedQrItem[] = [];
  const leafBomItems: Array<{
    productId: string;
    qty: number;
    variantIds: string[];
    skipStockCheck: boolean;
  }> = [];

  for (const rawItem of itemsInput) {
    const candidate = rawItem as QrOrderItemInput & { isCustom?: boolean };
    if (candidate.isCustom) {
      throw new QrOrderError(
        400,
        'VALIDATION_ERROR',
        "Custom items aren't allowed on table QR orders.",
      );
    }
    if (!Number.isInteger(rawItem.qty) || rawItem.qty <= 0) {
      throw new QrOrderError(
        400,
        'VALIDATION_ERROR',
        'Item quantities must be whole numbers greater than 0.',
      );
    }
    if (!rawItem.productId || typeof rawItem.productId !== 'string') {
      throw new QrOrderError(
        400,
        'VALIDATION_ERROR',
        'Every item needs a product ID.',
      );
    }

    const product = db
      .prepare(
        `SELECT p.id, p.name, p.product_type, p.station, p.base_price, p.is_active, p.manual_available_override
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.id = ? AND p.outlet_id = ? AND p.is_active = 1 AND COALESCE(c.is_addon, 0) = 0`,
      )
      .get(rawItem.productId, outletId) as ProductRow | undefined;

    if (!product) {
      throw new QrOrderError(
        404,
        'PRODUCT_NOT_FOUND',
        'Product not found or unavailable.',
      );
    }

    // A menu still at Rp0 (price not set in admin yet) is not for sale, like on the cashier.
    if (product.base_price <= 0) {
      throw new QrOrderError(
        409,
        'PRODUCT_NO_PRICE',
        `"${product.name}" isn't available yet.`,
      );
    }

    // Strict server-side DINE_IN pricing; client-supplied price/total fields are never read.
    const unitPriceRp = resolveUnitPriceRp(
      { priceRp: product.base_price },
      'DINE_IN',
    );
    const parentVariants = validateAndResolveVariants(
      db,
      outletId,
      product.id,
      rawItem.variantIds ?? [],
      true,
    );
    let variantTotalDeltaRp = parentVariants.reduce(
      (sum, v) => sum + v.priceDeltaRp,
      0,
    );

    const comboChildren: PreparedComboChild[] = [];
    if (product.product_type === 'COMBO') {
      const compRows = db
        .prepare(
          `SELECT
             ci.component_product_id,
             p.name AS component_name,
             p.station AS component_station,
             p.is_active AS component_is_active,
             p.manual_available_override AS component_manual_override,
             ci.quantity,
             ci.allow_variant_selection
           FROM combo_items ci
           INNER JOIN products p ON p.id = ci.component_product_id
           WHERE ci.outlet_id = ? AND ci.combo_product_id = ? AND p.outlet_id = ?
           ORDER BY ci.sort_order ASC, ci.id ASC`,
        )
        .all(outletId, product.id, outletId) as unknown as ComboComponentRow[];

      if (compRows.length === 0) {
        throw new QrOrderError(
          400,
          'INVALID_COMBO',
          `Combo "${product.name}" has no product components yet.`,
        );
      }

      const selectionMap = new Map<string, string[]>();
      for (const sel of rawItem.comboSelections ?? []) {
        selectionMap.set(sel.componentProductId, sel.variantIds ?? []);
      }

      for (const comp of compRows) {
        if (comp.component_is_active !== 1) {
          throw new QrOrderError(
            400,
            'INVALID_COMBO',
            `Component "${comp.component_name}" in combo "${product.name}" is inactive.`,
          );
        }
        const requestedVariantIds =
          selectionMap.get(comp.component_product_id) ?? [];
        if (requestedVariantIds.length > 0 && comp.allow_variant_selection !== 1) {
          throw new QrOrderError(
            400,
            'VARIANT_SELECTION_NOT_ALLOWED',
            `Variant choice isn't allowed for component "${comp.component_name}" in combo "${product.name}".`,
          );
        }
        const compVariants = validateAndResolveVariants(
          db,
          outletId,
          comp.component_product_id,
          requestedVariantIds,
          comp.allow_variant_selection === 1,
        );
        const compDeltaPerCombo =
          compVariants.reduce((sum, v) => sum + v.priceDeltaRp, 0) * comp.quantity;
        variantTotalDeltaRp += compDeltaPerCombo;

        const childQty = comp.quantity * rawItem.qty;
        comboChildren.push({
          productId: comp.component_product_id,
          productName: comp.component_name,
          station: comp.component_station,
          qty: childQty,
          manualOverride: comp.component_manual_override === 1,
          variants: compVariants,
        });
        leafBomItems.push({
          productId: comp.component_product_id,
          qty: childQty,
          variantIds: compVariants.map((v) => v.variantId),
          skipStockCheck:
            product.manual_available_override === 1 ||
            comp.component_manual_override === 1,
        });
      }
    } else {
      leafBomItems.push({
        productId: product.id,
        qty: rawItem.qty,
        variantIds: parentVariants.map((v) => v.variantId),
        skipStockCheck: product.manual_available_override === 1,
      });
    }

    const lineTotalRp = calculateLineTotalRp(
      unitPriceRp,
      variantTotalDeltaRp,
      rawItem.qty,
    );
    preparedItems.push({
      productId: product.id,
      productName: product.name,
      station: product.station,
      qty: rawItem.qty,
      unitPriceRp,
      variantTotalDeltaRp,
      lineTotalRp,
      notes: typeof rawItem.notes === 'string' ? rawItem.notes.trim() : '',
      manualOverride: product.manual_available_override === 1,
      variants: parentVariants,
      comboChildren,
    });
  }

  // RF-3.1: Validate accumulated ingredient stock across all cart items, variants, and combos.
  if (options.checkStock) {
    assertAccumulatedStockAvailable(db, outletId, leafBomItems);
  }

  const taxRule = getDineInTaxRule(db, outletId);
  const rawSubtotal = preparedItems.reduce((sum, i) => sum + i.lineTotalRp, 0);
  const coupon = resolveQrCoupon(db, outletId, couponCode, rawSubtotal);
  const couponPricing: CouponPricingInput | null = coupon
    ? {
        discountType: coupon.discount_type,
        value: coupon.discount_value,
        maxDiscountRp: coupon.max_discount_amount,
        minSubtotalRp: coupon.min_order_amount,
      }
    : null;

  const totals = calculateOrderTotals({
    items: preparedItems.map((i) => ({
      unitPriceRp: i.unitPriceRp,
      variantsDeltaRp: i.variantTotalDeltaRp,
      qty: i.qty,
    })),
    taxRule,
    coupon: couponPricing,
  });

  return {
    items: preparedItems,
    coupon,
    subtotalRp: totals.subtotalRp,
    discountRp: totals.discountRp,
    serviceChargePct: taxRule.serviceChargePct,
    serviceChargeRp: totals.serviceChargeRp,
    taxPct: taxRule.taxPct,
    taxRp: totals.taxRp,
    totalRp: totals.totalRp,
  };
}

function assertAccumulatedStockAvailable(
  db: DatabaseSync,
  outletId: string,
  leafBomItems: ReadonlyArray<{
    productId: string;
    qty: number;
    variantIds: string[];
    skipStockCheck: boolean;
  }>,
): void {
  const checkedItems = leafBomItems.filter((item) => !item.skipStockCheck);
  if (checkedItems.length === 0) {
    return;
  }

  const productIds = [...new Set(checkedItems.map((i) => i.productId))];
  const recipesByProduct = new Map<string, RecipeLine[]>();
  if (productIds.length > 0) {
    const placeholders = productIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT product_id, ingredient_id, qty, role_tag
         FROM product_recipes
         WHERE outlet_id = ? AND product_id IN (${placeholders})`,
      )
      .all(outletId, ...productIds) as Array<{
      product_id: string;
      ingredient_id: string;
      qty: number;
      role_tag: string | null;
    }>;
    for (const r of rows) {
      const list = recipesByProduct.get(r.product_id) ?? [];
      list.push({
        ingredientId: r.ingredient_id,
        qty: r.qty,
        roleTag: r.role_tag,
      });
      recipesByProduct.set(r.product_id, list);
    }
  }

  const variantIds = [
    ...new Set(checkedItems.flatMap((i) => i.variantIds)),
  ];
  const rulesByVariant = new Map<string, VariantRecipeRule[]>();
  if (variantIds.length > 0) {
    const placeholders = variantIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT variant_id, rule_type, target_role_tag, target_ingredient_id,
                replacement_ingredient_id, qty, scale_factor
         FROM variant_recipe_rules
         WHERE outlet_id = ? AND variant_id IN (${placeholders})`,
      )
      .all(outletId, ...variantIds) as Array<{
      variant_id: string;
      rule_type: RecipeRuleType;
      target_role_tag: string | null;
      target_ingredient_id: string | null;
      replacement_ingredient_id: string | null;
      qty: number | null;
      scale_factor: number | null;
    }>;
    for (const rr of rows) {
      const list = rulesByVariant.get(rr.variant_id) ?? [];
      list.push({
        ruleType: rr.rule_type,
        targetRoleTag: rr.target_role_tag,
        targetIngredientId: rr.target_ingredient_id,
        replacementIngredientId: rr.replacement_ingredient_id,
        qty: rr.qty,
        scaleFactor: rr.scale_factor,
      });
      rulesByVariant.set(rr.variant_id, list);
    }
  }

  const requiredByIngredient = new Map<string, number>();
  for (const item of checkedItems) {
    const baseRecipe = recipesByProduct.get(item.productId) ?? [];
    const appliedRules: VariantRecipeRule[] = [];
    for (const vid of item.variantIds) {
      appliedRules.push(...(rulesByVariant.get(vid) ?? []));
    }
    const usage = resolveItemIngredientUsage(baseRecipe, appliedRules, item.qty);
    for (const [ingredientId, usedQty] of usage) {
      requiredByIngredient.set(
        ingredientId,
        (requiredByIngredient.get(ingredientId) ?? 0) + usedQty,
      );
    }
  }

  if (requiredByIngredient.size === 0) {
    return;
  }

  const ingredientIds = [...requiredByIngredient.keys()];
  const placeholders = ingredientIds.map(() => '?').join(', ');
  const ingRows = db
    .prepare(
      `SELECT id, name, base_unit, current_stock
       FROM ingredients
       WHERE outlet_id = ? AND id IN (${placeholders})`,
    )
    .all(outletId, ...ingredientIds) as unknown as IngredientRow[];
  const ingMap = new Map(ingRows.map((row) => [row.id, row]));

  const shortages: StockShortageItem[] = [];
  for (const [ingredientId, neededQty] of requiredByIngredient) {
    const ing = ingMap.get(ingredientId);
    const available = ing?.current_stock ?? 0;
    if (available + STOCK_EPSILON < neededQty) {
      shortages.push({
        ingredientId,
        name: ing?.name ?? ingredientId,
        neededQty: roundQty(neededQty),
        availableQty: roundQty(available),
        baseUnit: ing?.base_unit ?? '',
      });
    }
  }

  if (shortages.length > 0) {
    const summary = shortages
      .map(
        (s) =>
          `${s.name} (needs ${s.neededQty} ${s.baseUnit}, ${s.availableQty} ${s.baseUnit} left)`,
      )
      .join(', ');
    throw new QrOrderError(
      409,
      'INSUFFICIENT_STOCK',
      `Not enough ingredient stock: ${summary}.`,
      `INSUFFICIENT_STOCK: ${summary}`,
      { shortages },
    );
  }
}

function insertPreparedQrOrderItems(
  db: DatabaseSync,
  outletId: string,
  orderId: string,
  items: ReadonlyArray<PreparedQrItem>,
): void {
  const insertItem = db.prepare(
    `INSERT INTO order_items (
       id, outlet_id, order_id, product_id, combo_parent_item_id, is_custom,
       product_name_snapshot, station, quantity, unit_price, variant_total_delta,
       line_total, unit_cogs_snapshot, notes
     ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 0, ?)`,
  );
  const insertVariant = db.prepare(
    `INSERT INTO order_item_variants (
       id, outlet_id, order_item_id, variant_id,
       variant_group_name_snapshot, variant_name_snapshot, price_delta
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );

  for (const item of items) {
    const parentItemId = randomUUID();
    insertItem.run(
      parentItemId,
      outletId,
      orderId,
      item.productId,
      null,
      item.productName,
      item.station,
      item.qty,
      item.unitPriceRp,
      item.variantTotalDeltaRp,
      item.lineTotalRp,
      item.notes,
    );
    for (const v of item.variants) {
      insertVariant.run(
        randomUUID(),
        outletId,
        parentItemId,
        v.variantId,
        v.groupName,
        v.name,
        v.priceDeltaRp,
      );
    }

    for (const child of item.comboChildren) {
      const childItemId = randomUUID();
      insertItem.run(
        childItemId,
        outletId,
        orderId,
        child.productId,
        parentItemId,
        child.productName,
        child.station,
        child.qty,
        0,
        0,
        0,
        '',
      );
      for (const cv of child.variants) {
        insertVariant.run(
          randomUUID(),
          outletId,
          childItemId,
          cv.variantId,
          cv.groupName,
          cv.name,
          cv.priceDeltaRp,
        );
      }
    }
  }
}

function toPublicOrderItem(item: OrderItemRecord): PublicQrOrderItem {
  return {
    id: item.id,
    productId: item.productId,
    comboParentItemId: item.comboParentItemId,
    productName: item.productName,
    station: item.station,
    qty: item.qty,
    unitPriceRp: item.unitPriceRp,
    variantTotalDeltaRp: item.variantTotalDeltaRp,
    lineTotalRp: item.lineTotalRp,
    notes: item.notes,
    variants: item.variants,
  };
}

function buildPublicOrderSummary(
  db: DatabaseSync,
  outletId: string,
  orderId: string,
): PublicQrOrderSummary {
  const order = getOrderById(db, outletId, orderId);
  const meta = db
    .prepare(
      `SELECT o.payment_proof_url, o.reject_reason, o.expires_at, t.label AS table_label
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       WHERE o.id = ? AND o.outlet_id = ?`,
    )
    .get(orderId, outletId) as {
    payment_proof_url: string | null;
    reject_reason: string | null;
    expires_at: string | null;
    table_label: string | null;
  };
  const primaryPayment = order.payments[0] ?? null;

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    source: 'QR',
    orderType: order.orderType,
    status: order.status,
    tableId: order.tableId,
    tableLabel: meta.table_label,
    customerName: order.customerName,
    queueNumber: order.queueNumber,
    subtotalRp: order.subtotalRp,
    discountRp: order.discountRp,
    serviceChargePct: order.serviceChargePct,
    serviceChargeRp: order.serviceChargeRp,
    taxPct: order.taxPct,
    taxRp: order.taxRp,
    totalRp: order.totalRp,
    paymentProofUrl: meta.payment_proof_url,
    rejectionReason: meta.reject_reason,
    expiresAt: meta.expires_at,
    notes: order.notes,
    paidAt: order.paidAt,
    completedAt: order.completedAt,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    paymentMethod: primaryPayment?.method ?? null,
    paymentStatus: primaryPayment?.status ?? null,
    paymentProvider: primaryPayment?.provider ?? null,
    paymentReferenceNo: primaryPayment?.referenceNo ?? null,
    items: order.items.map(toPublicOrderItem),
  };
}

function toPublicProduct(product: CatalogProductRecord): PublicQrMenuProduct {
  return {
    id: product.id,
    categoryId: product.categoryId,
    sku: product.sku,
    name: product.name,
    description: product.description,
    imageUrl: product.imageUrl,
    productType: product.productType,
    station: product.station,
    priceRp: product.priceRp,
    sortOrder: product.sortOrder,
    isAvailable: product.isAvailable,
    unavailableVariantIds: product.unavailableVariantIds,
    variantGroups: product.variantGroups.map((g) => ({
      id: g.id,
      name: g.name,
      preset: g.preset,
      isRequired: g.isRequired,
      isMultiSelect: g.isMultiSelect,
      sortOrder: g.sortOrder,
      variants: g.variants
        .filter((v) => v.isActive)
        .map((v) => ({
          id: v.id,
          name: v.name,
          presetKey: v.presetKey,
          priceDeltaRp: v.priceDeltaRp,
          isDefault: v.isDefault,
          sortOrder: v.sortOrder,
          isAvailable: v.isAvailable,
        })),
    })),
    comboItems: product.comboItems.map((ci) => ({
      productId: ci.productId,
      componentName: ci.componentName,
      componentStation: ci.componentStation,
      qty: ci.qty,
      allowVariantSelection: ci.allowVariantSelection,
      sortOrder: ci.sortOrder,
    })),
  };
}

function verifyQrOrderTrackingToken(
  db: DatabaseSync,
  orderId: string,
  trackingToken: string,
): OrderAuthRow {
  const token = typeof trackingToken === 'string' ? trackingToken.trim() : '';
  if (!token || !orderId) {
    throw new QrOrderError(
      403,
      'INVALID_TRACKING_TOKEN',
      'Invalid order tracking token.',
    );
  }
  const row = db
    .prepare(
      `SELECT id, outlet_id, order_number, source, status, total_amount,
              payment_proof_url, reject_reason, expires_at, tracking_token_hash, updated_at
       FROM orders
       WHERE id = ? AND source = 'QR'`,
    )
    .get(orderId) as unknown as OrderAuthRow | undefined;

  if (!row || !verifyOpaqueToken(token, row.tracking_token_hash)) {
    throw new QrOrderError(
      403,
      'INVALID_TRACKING_TOKEN',
      'Invalid order tracking token.',
    );
  }

  return row;
}

function isOrderExpiredRow(
  row: { status: OrderStatus; reject_reason: string | null },
  orderId: string,
  expiredIds: ReadonlyArray<string>,
): boolean {
  if (expiredIds.includes(orderId)) {
    return true;
  }
  return row.status === 'CANCELLED' && row.reject_reason === QR_EXPIRY_REASON;
}

function publishFinalizeEventsToExplicitHub(
  db: DatabaseSync,
  outletId: string,
  explicitHub: RealtimeHub | null | undefined,
  result: PaidOrderResult,
): void {
  if (!explicitHub) {
    return;
  }
  afterCommit(db, () => {
    if (explicitHub === getRealtimeHub(db)) {
      return;
    }
    const orderPayload = {
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      status: result.order.status,
      tableId: result.order.tableId,
      queueNumber: result.order.queueNumber,
      updatedAt: result.order.updatedAt,
    };
    explicitHub.publish(outletId, 'pos', 'order.updated', orderPayload);
    explicitHub.publish(
      outletId,
      `order:${result.order.id}`,
      'order.updated',
      orderPayload,
    );
    for (const ticket of result.kdsTickets) {
      explicitHub.publish(outletId, 'kds', 'kds.ticket.created', {
        ticketId: ticket.id,
        orderId: ticket.orderId,
        orderNumber: result.order.orderNumber,
        station: ticket.station,
        kdsStatus: ticket.kdsStatus,
        items: ticket.items,
        createdAt: ticket.createdAt,
      });
    }
    const catalogPayload = {
      reason: 'ORDER_PAID',
      orderId: result.order.id,
      updatedAt: result.order.updatedAt,
    };
    explicitHub.publish(
      outletId,
      'pos',
      'catalog.availability.updated',
      catalogPayload,
    );
    explicitHub.publish(
      outletId,
      'catalog',
      'catalog.availability.updated',
      catalogPayload,
    );
  });
}

function settleDemoOrderAtomically(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  authRow: OrderAuthRow,
  referenceNo: string,
  validatedProof: string | null,
  hasProofProvided: boolean,
): MarkQrOrderResult {
  const outletId = authRow.outlet_id;
  const orderId = authRow.id;

  return withTransaction(db, () => {
    const outlet = db
      .prepare('SELECT demo_payment_enabled FROM outlets WHERE id = ?')
      .get(outletId) as { demo_payment_enabled: number } | undefined;
    if (!outlet || outlet.demo_payment_enabled !== 1) {
      throw new QrOrderError(
        403,
        'DEMO_PAYMENT_DISABLED',
        "Demo simulated payment isn't enabled for this outlet.",
      );
    }

    const activeShift = getActiveShift(db, outletId);
    if (!activeShift) {
      throw new QrOrderError(
        503,
        'CAFE_CLOSED',
        'The cafe is closed. Ask the cashier to finish the payment.',
        'CAFE_CLOSED: No shift is open right now.',
      );
    }

    const current = db
      .prepare(
        `SELECT id, outlet_id, order_number, source, status, total_amount,
                payment_proof_url, reject_reason, expires_at, table_id, updated_at
         FROM orders
         WHERE id = ? AND outlet_id = ? AND source = 'QR'`,
      )
      .get(orderId, outletId) as unknown as OrderMetaRow | undefined;
    if (!current) {
      throw new QrOrderError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }
    if (
      current.status !== 'AWAITING_PAYMENT' &&
      current.status !== 'AWAITING_VERIFICATION'
    ) {
      throw new QrOrderError(
        409,
        'INVALID_ORDER_STATUS',
        "This order can't be paid anymore.",
      );
    }

    db.prepare(
      `UPDATE orders
       SET shift_id = ?,
           payment_proof_url = CASE WHEN ? THEN ? ELSE payment_proof_url END,
           updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(
      activeShift.id,
      hasProofProvided ? 1 : 0,
      validatedProof,
      orderId,
      outletId,
    );

    if (current.total_amount > 0) {
      const updated = db
        .prepare(
          `UPDATE payments
           SET status = 'PAID',
               provider = 'MOCK',
               reference_no = COALESCE(?, reference_no),
               paid_at = datetime('now')
           WHERE outlet_id = ? AND order_id = ? AND status = 'PENDING'`,
        )
        .run(referenceNo, outletId, orderId);

      if (updated.changes === 0) {
        const hasPaid = db
          .prepare(
            `SELECT 1 FROM payments WHERE outlet_id = ? AND order_id = ? AND status = 'PAID' LIMIT 1`,
          )
          .get(outletId, orderId);
        if (!hasPaid) {
          db.prepare(
            `INSERT INTO payments (
               id, outlet_id, order_id, method, amount, reference_no,
               provider, provider_ref, status, paid_at
             ) VALUES (?, ?, ?, 'QRIS_TABLE', ?, ?, 'MOCK', ?, 'PAID', datetime('now'))`,
          ).run(
            randomUUID(),
            outletId,
            orderId,
            current.total_amount,
            referenceNo,
            referenceNo,
          );
        }
      }
    }

    const paid = finalizeOrderToPaid(db, outletId, orderId, {
      allowNegativeStock: false,
    });
    publishFinalizeEventsToExplicitHub(db, outletId, hub, paid);

    return {
      order: buildPublicOrderSummary(db, outletId, orderId),
      demoSettled: true,
    };
  });
}

// ============================================================================
// Public QR Menu & Ordering Service Functions
// ============================================================================

export function getPublicQrMenu(
  db: DatabaseSync,
  tableCode: string,
  qrToken: string,
): PublicQrMenuResult {
  const table = resolveActiveTableByCodeAndToken(db, tableCode, qrToken);
  const outletId = table.outlet_id;
  const settings = getOutletSettings(db, outletId);
  const catalog = getCatalogWithAvailability(db, outletId, {
    includeInactive: false,
  });
  const dineInTaxRule = getDineInTaxRule(db, outletId);
  const isOpen = getActiveShift(db, outletId) !== null;
  const addonCategoryIds = new Set(catalog.categories.filter((c) => c.isAddon).map((c) => c.id));

  return {
    outlet: {
      name: settings.outlet.name,
      address: settings.outlet.address,
      phone: settings.outlet.phone,
      logoUrl: settings.outlet.logoUrl,
      staticQrisUrl: settings.outlet.staticQrisUrl,
      demoPaymentEnabled: settings.outlet.demoPaymentEnabled,
    },
    table: {
      id: table.id,
      code: table.code,
      label: table.label,
      area: table.area,
    },
    isOpen,
    taxRule: dineInTaxRule,
    // Add-on categories reach guests only as options inside the menus that tick them.
    categories: catalog.categories
      .filter((c) => !c.isAddon)
      .map((c) => ({
        id: c.id,
        name: c.name,
        sortOrder: c.sortOrder,
      })),
    products: catalog.products
      .filter((p) => !(p.categoryId && addonCategoryIds.has(p.categoryId)))
      .map(toPublicProduct),
  };
}

export function validateQrCoupon(
  db: DatabaseSync,
  input: ValidateQrCouponInput,
): ValidateQrCouponResult {
  const table = resolveActiveTableByCodeAndToken(
    db,
    input.tableCode,
    input.qrToken,
  );
  const cleanCode = input.couponCode?.trim() ?? '';
  if (!cleanCode) {
    throw new QrOrderError(
      400,
      'VALIDATION_ERROR',
      'Enter a coupon code.',
    );
  }
  const ctx = resolveQrOrderContext(
    db,
    table.outlet_id,
    input.items,
    cleanCode,
    { checkStock: false },
  );
  const coupon = ctx.coupon!;
  return {
    valid: true,
    coupon: {
      code: coupon.code,
      name: coupon.name,
      discountType: coupon.discount_type,
      discountValue: coupon.discount_value,
      maxDiscountAmount: coupon.max_discount_amount,
      minOrderAmount: coupon.min_order_amount,
    },
    subtotalRp: ctx.subtotalRp,
    discountRp: ctx.discountRp,
    serviceChargePct: ctx.serviceChargePct,
    serviceChargeRp: ctx.serviceChargeRp,
    taxPct: ctx.taxPct,
    taxRp: ctx.taxRp,
    totalRp: ctx.totalRp,
  };
}

export async function createQrOrder(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  input: CreateQrOrderInput,
): Promise<CreateQrOrderResult> {
  const table = resolveActiveTableByCodeAndToken(
    db,
    input.tableCode,
    input.qrToken,
  );
  const outletId = table.outlet_id;

  expireStaleQrOrders(db, outletId, hub);

  if (!getActiveShift(db, outletId)) {
    throw new QrOrderError(
      503,
      'CAFE_CLOSED',
      "The cafe is closed. You can still browse the menu, but ordering isn't open yet.",
      'CAFE_CLOSED: No shift is open right now.',
    );
  }

  // Pre-validate items, accumulated stock (RF-3.1), pricing (RF-3.2), and coupon before calling payment provider.
  const preCtx = resolveQrOrderContext(db, outletId, input.items, input.couponCode, {
    checkStock: true,
  });

  const outletRow = db
    .prepare(
      'SELECT id, name, address, phone, logo_url, static_qris_url, demo_payment_enabled FROM outlets WHERE id = ?',
    )
    .get(outletId) as unknown as OutletMetaRow | undefined;
  if (!outletRow) {
    throw new QrOrderError(404, 'OUTLET_NOT_FOUND', 'Outlet not found.');
  }

  const orderId = randomUUID();
  const paymentId = randomUUID();
  const trackingToken = generateOpaqueToken();
  const trackingTokenHash = hashOpaqueToken(trackingToken);

  const provider = getPaymentProvider({
    demo_payment_enabled: outletRow.demo_payment_enabled,
    db,
    outletId,
  });
  const baseInstruction = await provider.createPayment({
    orderId,
    orderNumber: 'PENDING',
    totalRp: preCtx.totalRp,
    staticQrisUrl: outletRow.static_qris_url,
    paymentId,
  });

  const customerName =
    typeof input.customerName === 'string' ? input.customerName.trim() : '';
  const notes = typeof input.notes === 'string' ? input.notes.trim() : '';

  return withTransaction(db, () => {
    if (!getActiveShift(db, outletId)) {
      throw new QrOrderError(
        503,
        'CAFE_CLOSED',
        "The cafe is closed. You can still browse the menu, but ordering isn't open yet.",
        'CAFE_CLOSED: No shift is open right now.',
      );
    }

    // Re-validate inside transaction to avoid races across the async provider call.
    const ctx = resolveQrOrderContext(db, outletId, input.items, input.couponCode, {
      checkStock: true,
    });
    const orderNumber = nextQrOrderNumber(db, outletId);

    db.prepare(
      `INSERT INTO orders (
         id, outlet_id, order_number, offline_client_id, source, order_type,
         delivery_channel, external_order_ref, table_id, shift_id, cashier_id,
         customer_name, status, subtotal, discount_amount, coupon_id,
         service_charge_pct, service_charge_amount, tax_pct, tax_amount,
         total_amount, platform_commission_pct, platform_commission_amount,
         total_cogs_snapshot, expires_at, tracking_token_hash, notes
       ) VALUES (?, ?, ?, NULL, 'QR', 'DINE_IN', NULL, NULL, ?, NULL, NULL, ?, 'AWAITING_PAYMENT', ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?)`,
    ).run(
      orderId,
      outletId,
      orderNumber,
      table.id,
      customerName,
      ctx.subtotalRp,
      ctx.discountRp,
      ctx.coupon?.id ?? null,
      ctx.serviceChargePct,
      ctx.serviceChargeRp,
      ctx.taxPct,
      ctx.taxRp,
      ctx.totalRp,
      baseInstruction.expiresAtIso,
      trackingTokenHash,
      notes,
    );

    insertPreparedQrOrderItems(db, outletId, orderId, ctx.items);

    // payments.amount has CHECK (amount > 0); skip row for Rp0 orders (e.g. 100% coupon).
    if (ctx.totalRp > 0) {
      db.prepare(
        `INSERT INTO payments (
           id, outlet_id, order_id, method, amount, cash_received, cash_change,
           reference_no, provider, provider_ref, status, confirmed_by_user_id, paid_at
         ) VALUES (?, ?, ?, 'QRIS_TABLE', ?, NULL, NULL, NULL, ?, ?, 'PENDING', NULL, datetime('now'))`,
      ).run(
        paymentId,
        outletId,
        orderId,
        ctx.totalRp,
        provider.code,
        baseInstruction.paymentId,
      );
    }

    const orderSummary = buildPublicOrderSummary(db, outletId, orderId);
    return {
      order: orderSummary,
      trackingToken,
      paymentInstruction: {
        ...baseInstruction,
        orderNumber,
        totalRp: ctx.totalRp,
      },
    };
  });
}

export function markQrOrderSubmitted(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  orderId: string,
  trackingToken: string,
  opts?: MarkQrOrderSubmittedOptions,
): MarkQrOrderResult {
  const authRow = verifyQrOrderTrackingToken(db, orderId, trackingToken);
  const outletId = authRow.outlet_id;
  const expiredIds = expireStaleQrOrders(db, outletId, hub);

  const hasProofProvided = opts?.paymentProofUrl !== undefined;
  const validatedProof = hasProofProvided
    ? validatePaymentProofUrl(opts?.paymentProofUrl)
    : null;

  const refreshed = db
    .prepare(
      `SELECT id, outlet_id, order_number, source, status, total_amount,
              payment_proof_url, reject_reason, expires_at, tracking_token_hash, updated_at
       FROM orders
       WHERE id = ? AND outlet_id = ?`,
    )
    .get(orderId, outletId) as unknown as OrderAuthRow;

  if (isOrderExpiredRow(refreshed, orderId, expiredIds)) {
    throw new QrOrderError(
      409,
      'ORDER_EXPIRED',
      'The payment time for this order ran out (15 minutes). Place a new order.',
      'ORDER_EXPIRED: The payment time ran out.',
    );
  }

  return withTransaction(db, () => {
    const current = db
      .prepare(
        `SELECT id, outlet_id, order_number, source, status, total_amount,
                payment_proof_url, reject_reason, expires_at, table_id, updated_at
         FROM orders
         WHERE id = ? AND outlet_id = ? AND source = 'QR'`,
      )
      .get(orderId, outletId) as unknown as OrderMetaRow;

    if (current.status === 'AWAITING_VERIFICATION') {
      const proofChanged =
        hasProofProvided && validatedProof !== current.payment_proof_url;
      if (!proofChanged) {
        return {
          order: buildPublicOrderSummary(db, outletId, orderId),
          alreadySubmitted: true,
        };
      }
      db.prepare(
        `UPDATE orders
         SET payment_proof_url = ?, updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(validatedProof, orderId, outletId);
    } else if (current.status === 'AWAITING_PAYMENT') {
      db.prepare(
        `UPDATE orders
         SET status = 'AWAITING_VERIFICATION',
             payment_proof_url = CASE WHEN ? THEN ? ELSE payment_proof_url END,
             updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(hasProofProvided ? 1 : 0, validatedProof, orderId, outletId);
    } else {
      throw new QrOrderError(
        409,
        'INVALID_ORDER_STATUS',
        "The order status doesn't allow payment confirmation.",
      );
    }

    const orderSummary = buildPublicOrderSummary(db, outletId, orderId);
    const pendingPayload = {
      orderId: orderSummary.id,
      orderNumber: orderSummary.orderNumber,
      tableId: orderSummary.tableId,
      tableLabel: orderSummary.tableLabel,
      customerName: orderSummary.customerName,
      totalRp: orderSummary.totalRp,
      hasPaymentProof: Boolean(orderSummary.paymentProofUrl),
      status: orderSummary.status,
      expiresAt: orderSummary.expiresAt,
      createdAt: orderSummary.createdAt,
      updatedAt: orderSummary.updatedAt,
    };

    afterCommit(db, () => {
      const targetHub = hub === undefined ? getRealtimeHub(db) : hub;
      if (!targetHub) return;
      targetHub.publish(outletId, 'pos', 'qr.order.pending', pendingPayload);
      targetHub.publish(
        outletId,
        `order:${orderSummary.id}`,
        'order.updated',
        {
          orderId: orderSummary.id,
          orderNumber: orderSummary.orderNumber,
          status: orderSummary.status,
          updatedAt: orderSummary.updatedAt,
        },
      );
    });

    return {
      order: orderSummary,
      alreadySubmitted: current.status === 'AWAITING_VERIFICATION',
    };
  });
}

/**
 * Settles a QR order immediately through MockPaymentProvider when demo mode is enabled.
 * Called by POST /api/qr/orders/:id/mark-paid when `simulateDemoPay === true`.
 */
export async function settleQrOrderDemo(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  orderId: string,
  trackingToken: string,
  opts?: { paymentProofUrl?: string | null },
): Promise<MarkQrOrderResult> {
  const authRow = verifyQrOrderTrackingToken(db, orderId, trackingToken);
  const outletId = authRow.outlet_id;
  const expiredIds = expireStaleQrOrders(db, outletId, hub);

  const hasProofProvided = opts?.paymentProofUrl !== undefined;
  const validatedProof = hasProofProvided
    ? validatePaymentProofUrl(opts?.paymentProofUrl)
    : null;

  const refreshed = db
    .prepare(
      `SELECT id, outlet_id, order_number, source, status, total_amount,
              payment_proof_url, reject_reason, expires_at, tracking_token_hash, updated_at
       FROM orders
       WHERE id = ? AND outlet_id = ?`,
    )
    .get(orderId, outletId) as unknown as OrderAuthRow;

  if (isOrderExpiredRow(refreshed, orderId, expiredIds)) {
    throw new QrOrderError(
      409,
      'ORDER_EXPIRED',
      'The payment time for this order ran out (15 minutes). Place a new order.',
      'ORDER_EXPIRED: The payment time ran out.',
    );
  }

  const outlet = db
    .prepare('SELECT demo_payment_enabled FROM outlets WHERE id = ?')
    .get(outletId) as { demo_payment_enabled: number } | undefined;
  if (!outlet || outlet.demo_payment_enabled !== 1) {
    throw new QrOrderError(
      403,
      'DEMO_PAYMENT_DISABLED',
      "Demo simulated payment isn't enabled for this outlet.",
    );
  }

  if (!getActiveShift(db, outletId)) {
    throw new QrOrderError(
      503,
      'CAFE_CLOSED',
      'The cafe is closed. Ask the cashier to finish the payment.',
      'CAFE_CLOSED: No shift is open right now.',
    );
  }

  const pendingPayment = db
    .prepare(
      `SELECT id FROM payments
       WHERE outlet_id = ? AND order_id = ? AND status = 'PENDING'
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(outletId, orderId) as { id: string } | undefined;

  const referenceNo = `DEMO-${randomUUID().slice(0, 8).toUpperCase()}`;
  const mockProvider = new MockPaymentProvider();
  const webhookPayload: Record<string, unknown> = {
    orderId,
    status: 'PAID',
    referenceNo,
  };
  if (pendingPayment?.id) {
    webhookPayload.paymentId = pendingPayment.id;
  }
  if (refreshed.total_amount > 0) {
    webhookPayload.amountRp = refreshed.total_amount;
  }

  const webhookResult = await mockProvider.handleWebhook(webhookPayload, {});
  return settleDemoOrderAtomically(
    db,
    hub,
    refreshed,
    webhookResult.referenceNo ?? referenceNo,
    validatedProof,
    hasProofProvided,
  );
}

export function getPublicQrOrderTracking(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  orderId: string,
  trackingToken: string,
): PublicQrOrderTrackingResult {
  const authRow = verifyQrOrderTrackingToken(db, orderId, trackingToken);
  const outletId = authRow.outlet_id;
  expireStaleQrOrders(db, outletId, hub);

  const summary = buildPublicOrderSummary(db, outletId, orderId);
  const outletRow = db
    .prepare(
      `SELECT id, name, address, phone, logo_url, static_qris_url, demo_payment_enabled
       FROM outlets WHERE id = ?`,
    )
    .get(outletId) as unknown as OutletMetaRow;

  const ticketRows = db
    .prepare(
      `SELECT order_id, kds_station, kds_status, started_at, ready_at
       FROM kds_tickets
       WHERE outlet_id = ? AND order_id = ?
       ORDER BY kds_station ASC`,
    )
    .all(outletId, orderId) as unknown as KdsTicketRow[];

  const stations: PublicQrOrderStationStatus[] = ticketRows.map((t) => ({
    station: t.kds_station,
    status: t.kds_status,
    startedAt: t.started_at,
    readyAt: t.ready_at,
  }));

  return {
    order: {
      ...summary,
      staticQrisUrl: outletRow.static_qris_url,
      demoPaymentEnabled: outletRow.demo_payment_enabled === 1,
    },
    stations,
    receipt: {
      outletName: outletRow.name,
      outletAddress: outletRow.address,
      outletPhone: outletRow.phone,
      orderNumber: summary.orderNumber,
      tableLabel: summary.tableLabel,
      subtotalRp: summary.subtotalRp,
      discountRp: summary.discountRp,
      serviceChargePct: summary.serviceChargePct,
      serviceChargeRp: summary.serviceChargeRp,
      taxPct: summary.taxPct,
      taxRp: summary.taxRp,
      totalRp: summary.totalRp,
      paidAt: summary.paidAt,
      paymentMethod: summary.paymentMethod,
    },
  };
}

// ============================================================================
// Kasir QR Verification Queue & Table Release Functions
// ============================================================================

export function getQrVerificationQueue(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  outletId: string,
): QrVerificationQueueResult {
  expireStaleQrOrders(db, outletId, hub);

  const pendingMetaRows = db
    .prepare(
      `SELECT o.id,
              CASE WHEN o.payment_proof_url IS NOT NULL AND TRIM(o.payment_proof_url) != '' THEN 1 ELSE 0 END AS has_payment_proof,
              o.reject_reason, o.expires_at,
              t.label AS table_label, t.code AS table_code, t.area AS table_area
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       WHERE o.outlet_id = ? AND o.source = 'QR' AND o.status = 'AWAITING_VERIFICATION'
       ORDER BY o.created_at ASC, o.rowid ASC`,
    )
    .all(outletId) as Array<{
    id: string;
    has_payment_proof: number;
    reject_reason: string | null;
    expires_at: string | null;
    table_label: string | null;
    table_code: string | null;
    table_area: string | null;
  }>;

  const pendingOrders: QrQueuePendingOrder[] = pendingMetaRows.map((meta) => {
    const order = getOrderById(db, outletId, meta.id);
    return {
      ...order,
      tableLabel: meta.table_label,
      tableCode: meta.table_code,
      tableArea: meta.table_area,
      paymentProofUrl: null,
      hasPaymentProof: meta.has_payment_proof === 1,
      rejectionReason: meta.reject_reason,
      expiresAt: meta.expires_at,
    };
  });

  const occupiedTableRows = db
    .prepare(
      `SELECT * FROM tables
       WHERE outlet_id = ? AND status = 'OCCUPIED'
       ORDER BY area ASC, label ASC, code ASC`,
    )
    .all(outletId) as unknown as TableRow[];

  const occupiedTables: OccupiedTableSummary[] = [];
  if (occupiedTableRows.length > 0) {
    const tableIds = occupiedTableRows.map((t) => t.id);
    const tPlaceholders = tableIds.map(() => '?').join(', ');
    const activeOrderRows = db
      .prepare(
        `SELECT id, table_id, order_number, source, status, customer_name,
                total_amount, created_at, paid_at
         FROM orders
         WHERE outlet_id = ?
           AND table_id IN (${tPlaceholders})
           AND status IN ('AWAITING_PAYMENT', 'AWAITING_VERIFICATION', 'PAID', 'IN_PROGRESS', 'READY')
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(outletId, ...tableIds) as Array<{
      id: string;
      table_id: string;
      order_number: string;
      source: 'POS' | 'QR';
      status: OrderStatus;
      customer_name: string;
      total_amount: number;
      created_at: string;
      paid_at: string | null;
    }>;

    const stationsByOrder = new Map<string, PublicQrOrderStationStatus[]>();
    if (activeOrderRows.length > 0) {
      const orderIds = activeOrderRows.map((o) => o.id);
      const oPlaceholders = orderIds.map(() => '?').join(', ');
      const tickets = db
        .prepare(
          `SELECT order_id, kds_station, kds_status, started_at, ready_at
           FROM kds_tickets
           WHERE outlet_id = ? AND order_id IN (${oPlaceholders})
           ORDER BY kds_station ASC`,
        )
        .all(outletId, ...orderIds) as unknown as KdsTicketRow[];

      for (const t of tickets) {
        const list = stationsByOrder.get(t.order_id) ?? [];
        list.push({
          station: t.kds_station,
          status: t.kds_status,
          startedAt: t.started_at,
          readyAt: t.ready_at,
        });
        stationsByOrder.set(t.order_id, list);
      }
    }

    const ordersByTable = new Map<string, OccupiedTableOrderSummary[]>();
    for (const o of activeOrderRows) {
      const list = ordersByTable.get(o.table_id) ?? [];
      list.push({
        id: o.id,
        orderNumber: o.order_number,
        source: o.source,
        status: o.status,
        customerName: o.customer_name,
        totalRp: o.total_amount,
        createdAt: o.created_at,
        paidAt: o.paid_at,
        stations: stationsByOrder.get(o.id) ?? [],
      });
      ordersByTable.set(o.table_id, list);
    }

    for (const table of occupiedTableRows) {
      occupiedTables.push({
        id: table.id,
        area: table.area,
        code: table.code,
        label: table.label,
        capacity: table.capacity,
        status: table.status,
        orders: ordersByTable.get(table.id) ?? [],
      });
    }
  }

  return { pendingOrders, occupiedTables };
}

export function getQrOrderPaymentProof(
  db: DatabaseSync,
  outletId: string,
  orderId: string,
): QrOrderPaymentProofResult {
  const row = db
    .prepare(
      `SELECT id, order_number, payment_proof_url
       FROM orders
       WHERE id = ? AND outlet_id = ? AND source = 'QR'`,
    )
    .get(orderId, outletId) as
    | {
        id: string;
        order_number: string;
        payment_proof_url: string | null;
      }
    | undefined;

  if (!row) {
    throw new QrOrderError(404, 'ORDER_NOT_FOUND', 'QR order not found.');
  }

  return {
    orderId: row.id,
    orderNumber: row.order_number,
    paymentProofUrl: row.payment_proof_url,
  };
}

export function confirmQrOrderByCashier(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  outletId: string,
  cashierUserId: string,
  orderId: string,
  opts?: ConfirmQrOrderOptions,
): PaidOrderResult {
  const expiredIds = expireStaleQrOrders(db, outletId, hub);

  const preCheck = db
    .prepare(
      `SELECT id, outlet_id, order_number, source, status, total_amount,
              payment_proof_url, reject_reason, expires_at, table_id, updated_at
       FROM orders
       WHERE id = ? AND outlet_id = ? AND source = 'QR'`,
    )
    .get(orderId, outletId) as unknown as OrderMetaRow | undefined;

  if (!preCheck) {
    throw new QrOrderError(404, 'ORDER_NOT_FOUND', 'QR order not found.');
  }
  if (isOrderExpiredRow(preCheck, orderId, expiredIds)) {
    throw new QrOrderError(
      409,
      'ORDER_EXPIRED',
      'The payment time for this order ran out (15 minutes).',
      'ORDER_EXPIRED: The payment time ran out.',
    );
  }
  if (
    preCheck.status !== 'AWAITING_PAYMENT' &&
    preCheck.status !== 'AWAITING_VERIFICATION'
  ) {
    throw new QrOrderError(
      409,
      'INVALID_ORDER_STATUS',
      'This order was already processed or cancelled.',
    );
  }

  const activeShift = getActiveShift(db, outletId);
  if (!activeShift) {
    throw new QrOrderError(
      409,
      'NO_ACTIVE_SHIFT',
      'No shift is open right now. Open a shift before confirming payment.',
      'NO_ACTIVE_SHIFT: No shift is open right now.',
    );
  }

  return withTransaction(db, () => {
    const current = db
      .prepare(
        `SELECT id, outlet_id, order_number, source, status, total_amount,
                payment_proof_url, reject_reason, expires_at, table_id, updated_at
         FROM orders
         WHERE id = ? AND outlet_id = ? AND source = 'QR'`,
      )
      .get(orderId, outletId) as unknown as OrderMetaRow | undefined;

    if (!current) {
      throw new QrOrderError(404, 'ORDER_NOT_FOUND', 'QR order not found.');
    }
    if (
      current.status !== 'AWAITING_PAYMENT' &&
      current.status !== 'AWAITING_VERIFICATION'
    ) {
      throw new QrOrderError(
        409,
        'INVALID_ORDER_STATUS',
        'This order was already processed or cancelled.',
      );
    }

    db.prepare(
      `UPDATE orders
       SET shift_id = ?, cashier_id = ?, updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(activeShift.id, cashierUserId, orderId, outletId);

    if (current.total_amount > 0) {
      const updated = db
        .prepare(
          `UPDATE payments
           SET status = 'PAID',
               confirmed_by_user_id = ?,
               paid_at = datetime('now')
           WHERE outlet_id = ? AND order_id = ? AND status = 'PENDING'`,
        )
        .run(cashierUserId, outletId, orderId);

      if (updated.changes === 0) {
        const hasPaid = db
          .prepare(
            `SELECT 1 FROM payments WHERE outlet_id = ? AND order_id = ? AND status = 'PAID' LIMIT 1`,
          )
          .get(outletId, orderId);
        if (!hasPaid) {
          db.prepare(
            `INSERT INTO payments (
               id, outlet_id, order_id, method, amount, reference_no,
               provider, provider_ref, status, confirmed_by_user_id, paid_at
             ) VALUES (?, ?, ?, 'QRIS_TABLE', ?, NULL, 'MANUAL_QRIS', NULL, 'PAID', ?, datetime('now'))`,
          ).run(
            randomUUID(),
            outletId,
            orderId,
            current.total_amount,
            cashierUserId,
          );
        }
      }
    }

    // Re-uses Plan 2 finalization; throws OrderError(409, 'STOCK_DEPLETED') on shortage unless allowed.
    const paid = finalizeOrderToPaid(db, outletId, orderId, {
      allowNegativeStock: Boolean(opts?.allowNegativeStock),
      confirmedByUserId: cashierUserId,
    });
    publishFinalizeEventsToExplicitHub(db, outletId, hub, paid);
    return paid;
  });
}

export function rejectQrOrderByCashier(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  outletId: string,
  cashierUserId: string,
  orderId: string,
  reason: string,
): OrderRecord & { rejectionReason: string } {
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (!cleanReason) {
    throw new QrOrderError(
      400,
      'VALIDATION_ERROR',
      'Enter a rejection reason.',
    );
  }
  if (cleanReason.length > 500) {
    throw new QrOrderError(
      400,
      'VALIDATION_ERROR',
      'The rejection reason can be at most 500 characters.',
    );
  }

  expireStaleQrOrders(db, outletId, hub);

  return withTransaction(db, () => {
    const current = db
      .prepare(
        `SELECT id, outlet_id, order_number, source, status, total_amount,
                payment_proof_url, reject_reason, expires_at, table_id, updated_at
         FROM orders
         WHERE id = ? AND outlet_id = ? AND source = 'QR'`,
      )
      .get(orderId, outletId) as unknown as OrderMetaRow | undefined;

    if (!current) {
      throw new QrOrderError(404, 'ORDER_NOT_FOUND', 'QR order not found.');
    }
    if (
      current.status !== 'AWAITING_PAYMENT' &&
      current.status !== 'AWAITING_VERIFICATION'
    ) {
      throw new QrOrderError(
        409,
        'INVALID_ORDER_STATUS',
        'Only unverified QR orders can be rejected.',
      );
    }

    db.prepare(
      `UPDATE orders
       SET status = 'CANCELLED',
           reject_reason = ?,
           cashier_id = ?,
           updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(cleanReason, cashierUserId, orderId, outletId);

    db.prepare(
      `UPDATE payments
       SET status = 'CANCELLED'
       WHERE outlet_id = ? AND order_id = ? AND status = 'PENDING'`,
    ).run(outletId, orderId);

    const updatedOrder = getOrderById(db, outletId, orderId);

    afterCommit(db, () => {
      const targetHub = hub === undefined ? getRealtimeHub(db) : hub;
      if (!targetHub) return;
      const payload = {
        orderId: updatedOrder.id,
        orderNumber: updatedOrder.orderNumber,
        status: 'CANCELLED',
        reason: cleanReason,
        expired: false,
        updatedAt: updatedOrder.updatedAt,
      };
      targetHub.publish(
        outletId,
        `order:${updatedOrder.id}`,
        'order.updated',
        payload,
      );
      targetHub.publish(outletId, 'pos', 'order.updated', payload);
    });

    return { ...updatedOrder, rejectionReason: cleanReason };
  });
}

export function releaseTable(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  outletId: string,
  tableId: string,
): ReleasedTableRecord {
  return withTransaction(db, () => {
    const existing = db
      .prepare('SELECT * FROM tables WHERE id = ? AND outlet_id = ?')
      .get(tableId, outletId) as unknown as TableRow | undefined;

    if (!existing) {
      throw new QrOrderError(404, 'TABLE_NOT_FOUND', 'Table not found.');
    }

    db.prepare(
      `UPDATE tables
       SET status = 'AVAILABLE', updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(tableId, outletId);

    const updated = db
      .prepare('SELECT * FROM tables WHERE id = ? AND outlet_id = ?')
      .get(tableId, outletId) as unknown as TableRow;

    const record: ReleasedTableRecord = {
      id: updated.id,
      outletId: updated.outlet_id,
      area: updated.area,
      code: updated.code,
      label: updated.label,
      capacity: updated.capacity,
      status: updated.status,
      isActive: updated.is_active === 1,
      updatedAt: updated.updated_at,
    };

    afterCommit(db, () => {
      const targetHub = hub === undefined ? getRealtimeHub(db) : hub;
      if (!targetHub) return;
      targetHub.publish(outletId, 'pos', 'table.updated', {
        tableId: record.id,
        code: record.code,
        label: record.label,
        status: record.status,
        updatedAt: record.updatedAt,
      });
    });

    return record;
  });
}

export { OrderError };
