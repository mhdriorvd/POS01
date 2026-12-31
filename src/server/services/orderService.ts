import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  computeItemCogsRp,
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
import { DEFAULT_STAND_COUNT, MIN_STAND_COUNT } from '../../shared/stands';
import type {
  DeliveryChannelCode,
  KdsStatus,
  OrderStatus,
  OrderType,
  PaymentMethod,
  ProductType,
  RecipeRuleType,
  RestockDecision,
  Station,
} from '../../shared/types';
import { afterCommit, withTransaction } from '../db/client';
import { getRealtimeHub } from '../realtime/hub';
import { verifyOwnerPin } from './authService';
import { recomputeProductAvailabilityForOutlet } from './inventoryService';
import { getActiveShift } from './shiftService';

const STOCK_EPSILON = 1e-9;

export const OFFLINE_ALLOWED_PAYMENT_METHODS: ReadonlySet<PaymentMethod> =
  new Set<PaymentMethod>([
    'CASH',
    'CARD',
    'GOFOOD_SETTLEMENT',
    'GRABFOOD_SETTLEMENT',
    'SHOPEEFOOD_SETTLEMENT',
  ]);

const VALID_PAYMENT_METHODS: ReadonlySet<PaymentMethod> = new Set<PaymentMethod>([
  'CASH',
  'QRIS_POS',
  'QRIS_TABLE',
  'CARD',
  'TRANSFER',
  'GOFOOD_SETTLEMENT',
  'GRABFOOD_SETTLEMENT',
  'SHOPEEFOOD_SETTLEMENT',
]);

const OJOL_CHANNELS: ReadonlySet<DeliveryChannelCode> = new Set<DeliveryChannelCode>([
  'GOFOOD',
  'GRABFOOD',
  'SHOPEEFOOD',
]);

const FINALIZABLE_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'DRAFT',
  'AWAITING_PAYMENT',
  'AWAITING_VERIFICATION',
]);

const REFUNDABLE_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'PAID',
  'IN_PROGRESS',
  'READY',
  'COMPLETED',
]);

export class OrderError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409;
  readonly code: string;
  readonly userMessage: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: 400 | 401 | 403 | 404 | 409,
    code: string,
    userMessage: string,
    technicalMessage?: string,
    details?: Record<string, unknown>,
  ) {
    super(technicalMessage ?? userMessage);
    this.name = 'OrderError';
    this.status = status;
    this.code = code;
    this.userMessage = userMessage;
    this.details = details;
  }
}

export interface OrderItemComboSelectionInput {
  componentProductId: string;
  variantIds?: string[];
}

export interface OrderItemInput {
  productId?: string | null;
  isCustom?: boolean;
  name?: string;
  unitPriceRp?: number;
  station?: Station;
  qty: number;
  variantIds?: string[];
  comboSelections?: OrderItemComboSelectionInput[];
  notes?: string;
}

export interface OrderPaymentInput {
  method: PaymentMethod;
  amountRp: number;
  tenderRp?: number;
  cashReceivedRp?: number;
  referenceNo?: string | null;
}

export interface SaveHoldDraftInput {
  draftId?: string;
  orderType: OrderType;
  deliveryChannel?: DeliveryChannelCode | null;
  externalOrderRef?: string | null;
  tableId?: string | null;
  standNumber?: number | null;
  customerName?: string;
  couponCode?: string | null;
  notes?: string;
  items: OrderItemInput[];
}

export interface CheckoutPosOrderInput {
  draftId?: string;
  orderType: OrderType;
  deliveryChannel?: DeliveryChannelCode | null;
  externalOrderRef?: string | null;
  tableId?: string | null;
  standNumber?: number | null;
  customerName?: string;
  couponCode?: string | null;
  notes?: string;
  items: OrderItemInput[];
  payments: OrderPaymentInput[];
}

export interface OfflineOrderPayload {
  offlineClientId: string;
  localOrderNumber: string;
  createdAt: string;
  orderType: OrderType;
  deliveryChannel?: DeliveryChannelCode | null;
  externalOrderRef?: string | null;
  tableId?: string | null;
  standNumber?: number | null;
  customerName?: string;
  couponCode?: string | null;
  notes?: string;
  items: OrderItemInput[];
  payments: OrderPaymentInput[];
}

export interface VoidRefundOrderInput {
  ownerPin: string;
  reason: string;
  restockDecision: RestockDecision;
  refundMethod: PaymentMethod;
}

export interface FinalizeOrderOptions {
  allowNegativeStock?: boolean;
  allowCouponQuotaOverflow?: boolean;
  confirmedByUserId?: string | null;
}

export interface OrderItemVariantRecord {
  id: string;
  variantId: string | null;
  groupName: string;
  name: string;
  priceDeltaRp: number;
}

export interface OrderItemRecord {
  id: string;
  orderId: string;
  productId: string | null;
  comboParentItemId: string | null;
  isCustom: boolean;
  productName: string;
  station: Station;
  qty: number;
  unitPriceRp: number;
  variantTotalDeltaRp: number;
  lineTotalRp: number;
  unitCogsSnapshot: number;
  notes: string;
  variants: OrderItemVariantRecord[];
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  method: PaymentMethod;
  amountRp: number;
  cashReceivedRp: number | null;
  cashChangeRp: number | null;
  referenceNo: string | null;
  provider: string;
  providerRef: string | null;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';
  confirmedByUserId: string | null;
  paidAt: string;
}

export interface RefundRecord {
  id: string;
  outletId: string;
  orderId: string;
  refundShiftId: string | null;
  refundMethod: PaymentMethod;
  amountRp: number;
  reason: string;
  restockDecision: RestockDecision;
  approvedByUserId: string;
  processedByUserId: string;
  refundedAt: string;
  createdAt: string;
}

export interface VoidRefundResult {
  id: string | null;
  outletId: string;
  orderId: string;
  orderStatus: 'VOIDED' | 'REFUNDED';
  refundShiftId: string | null;
  refundMethod: PaymentMethod;
  amountRp: number;
  reason: string;
  restockDecision: RestockDecision;
  approvedByUserId: string;
  processedByUserId: string;
  refundedAt: string;
  createdAt: string;
}

export interface KdsTicketItem {
  orderItemId: string;
  productName: string;
  displayName: string;
  comboParentName: string | null;
  qty: number;
  variants: string[];
  notes: string;
}

export interface KdsTicketRecord {
  id: string;
  outletId: string;
  orderId: string;
  station: 'BAR' | 'KITCHEN';
  kdsStatus: KdsStatus;
  items: KdsTicketItem[];
  startedAt: string | null;
  readyAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PrintJobRecord {
  id: string;
  outletId: string;
  orderId: string | null;
  shiftId: string | null;
  target: 'RECEIPT' | 'BAR' | 'KITCHEN' | 'SHIFT_SUMMARY';
  payload: Record<string, unknown>;
  status: 'PENDING' | 'SENT' | 'PRINTED' | 'FAILED';
  attempts: number;
  createdAt: string;
}

export interface NegativeStockIngredient {
  ingredientId: string;
  name: string;
  balanceAfter: number;
  baseUnit: string;
}

export interface OrderRecord {
  id: string;
  outletId: string;
  orderNumber: string;
  offlineClientId: string | null;
  source: 'POS' | 'QR';
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  externalOrderRef: string | null;
  tableId: string | null;
  standNumber: number | null;
  shiftId: string | null;
  cashierId: string | null;
  customerName: string;
  queueNumber: string | null;
  status: OrderStatus;
  subtotalRp: number;
  discountRp: number;
  couponId: string | null;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
  platformCommissionPct: number;
  platformCommissionRp: number;
  totalCogsSnapshot: number;
  notes: string;
  paidAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: OrderItemRecord[];
  payments: PaymentRecord[];
  refund: RefundRecord | null;
}

export interface PaidOrderResult {
  order: OrderRecord;
  kdsTickets: KdsTicketRecord[];
  printJobs: PrintJobRecord[];
  hasStockAnomaly: boolean;
  negativeStockIngredients: NegativeStockIngredient[];
}

export interface SyncResult {
  offlineClientId: string;
  localOrderNumber: string;
  ok: boolean;
  duplicate: boolean;
  orderId?: string;
  orderNumber?: string;
  order?: OrderRecord;
  hasStockAnomaly: boolean;
  negativeStockIngredients?: NegativeStockIngredient[];
  hasPricingDrift?: boolean;
  pricingDriftRp?: number;
  error?: string;
  code?: string;
}

export interface ListOrdersFilter {
  status?: OrderStatus;
  shiftId?: string;
  limit?: number;
}

interface OrderRow {
  id: string;
  outlet_id: string;
  order_number: string;
  offline_client_id: string | null;
  source: 'POS' | 'QR';
  order_type: OrderType;
  delivery_channel: DeliveryChannelCode | null;
  external_order_ref: string | null;
  table_id: string | null;
  stand_number: number | null;
  shift_id: string | null;
  cashier_id: string | null;
  customer_name: string;
  queue_number: string | null;
  status: OrderStatus;
  subtotal: number;
  discount_amount: number;
  coupon_id: string | null;
  service_charge_pct: number;
  service_charge_amount: number;
  tax_pct: number;
  tax_amount: number;
  total_amount: number;
  platform_commission_pct: number;
  platform_commission_amount: number;
  total_cogs_snapshot: number;
  notes: string;
  paid_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface OrderItemRow {
  id: string;
  outlet_id: string;
  order_id: string;
  product_id: string | null;
  combo_parent_item_id: string | null;
  is_custom: number;
  product_name_snapshot: string;
  station: Station;
  quantity: number;
  unit_price: number;
  variant_total_delta: number;
  line_total: number;
  unit_cogs_snapshot: number;
  notes: string;
}

interface OrderItemVariantRow {
  id: string;
  order_item_id: string;
  variant_id: string | null;
  variant_group_name_snapshot: string;
  variant_name_snapshot: string;
  price_delta: number;
}

interface PaymentRow {
  id: string;
  order_id: string;
  method: PaymentMethod;
  amount: number;
  cash_received: number | null;
  cash_change: number | null;
  reference_no: string | null;
  provider: string;
  provider_ref: string | null;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';
  confirmed_by_user_id: string | null;
  paid_at: string;
}

interface RefundRow {
  id: string;
  outlet_id: string;
  order_id: string;
  refund_shift_id: string | null;
  refund_method: PaymentMethod;
  amount: number;
  reason: string;
  restock_decision: RestockDecision;
  approved_by_user_id: string;
  processed_by_user_id: string;
  refunded_at: string;
  created_at: string;
}

interface KdsTicketRow {
  id: string;
  outlet_id: string;
  order_id: string;
  kds_station: 'BAR' | 'KITCHEN';
  kds_status: KdsStatus;
  items_json: string;
  started_at: string | null;
  ready_at: string | null;
  created_at: string;
  updated_at: string;
}

interface PrintJobRow {
  id: string;
  outlet_id: string;
  order_id: string | null;
  shift_id: string | null;
  target: 'RECEIPT' | 'BAR' | 'KITCHEN' | 'SHIFT_SUMMARY';
  payload_json: string;
  status: 'PENDING' | 'SENT' | 'PRINTED' | 'FAILED';
  attempts: number;
  created_at: string;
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
  quantity: number;
  allow_variant_selection: number;
}

interface CouponRow {
  id: string;
  code: string;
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

interface IngredientStockRow {
  id: string;
  name: string;
  base_unit: string;
  current_stock: number;
  wac_cost_micros: number;
}

interface SaleMovementRow {
  ingredient_id: string;
  qty_delta: number;
  unit_cost_micros: number;
  total_cost: number;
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
  variants: PreparedVariantSelection[];
}

interface PreparedOrderItem {
  isCustom: boolean;
  productId: string | null;
  productName: string;
  station: Station;
  qty: number;
  unitPriceRp: number;
  variantTotalDeltaRp: number;
  lineTotalRp: number;
  notes: string;
  variants: PreparedVariantSelection[];
  comboChildren: PreparedComboChild[];
}

interface ResolvedOrderContext {
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  externalOrderRef: string | null;
  tableId: string | null;
  standNumber: number | null;
  customerName: string;
  notes: string;
  items: PreparedOrderItem[];
  coupon: CouponRow | null;
  subtotalRp: number;
  discountRp: number;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
  serverTotalRp: number;
  hasCatalogPriceDrift: boolean;
  platformCommissionPct: number;
  platformCommissionRp: number;
}

function roundQty(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeZero(value: number): number {
  return Math.abs(value) <= STOCK_EPSILON ? 0 : value;
}

function parseJsonObject(raw: string): Record<string, unknown> {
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

function parseTicketItems(raw: string): KdsTicketItem[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as KdsTicketItem[]) : [];
  } catch {
    return [];
  }
}

function toSqliteUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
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

function normalizeOptionalCreatedAt(raw: string | undefined): string | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return toSqliteUtc(new Date(ms));
}

function isPrinterTargetEnabled(
  printerConfig: Record<string, unknown>,
  target: 'RECEIPT' | 'BAR' | 'KITCHEN',
): boolean {
  const keyMap: Record<typeof target, { objKey: string; flatKey: string }> = {
    RECEIPT: { objKey: 'receipt', flatKey: 'receiptEnabled' },
    BAR: { objKey: 'bar', flatKey: 'barEnabled' },
    KITCHEN: { objKey: 'kitchen', flatKey: 'kitchenEnabled' },
  };
  const { objKey, flatKey } = keyMap[target];
  const nested = printerConfig[objKey];
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const enabled = (nested as Record<string, unknown>).enabled;
    if (typeof enabled === 'boolean') return enabled;
  }
  const flat = printerConfig[flatKey];
  if (typeof flat === 'boolean') return flat;
  return true;
}

function nextPosOrderNumber(db: DatabaseSync, outletId: string): string {
  const rows = db
    .prepare(
      `SELECT order_number FROM orders
       WHERE outlet_id = ? AND order_number LIKE 'POS-%'`,
    )
    .all(outletId) as Array<{ order_number: string }>;

  let maxNum = 0;
  for (const row of rows) {
    const match = /^POS-(\d+)$/.exec(row.order_number);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  const candidate = `POS-${String(maxNum + 1).padStart(4, '0')}`;
  const exists = db
    .prepare('SELECT 1 FROM orders WHERE outlet_id = ? AND order_number = ?')
    .get(outletId, candidate);
  if (!exists) {
    return candidate;
  }
  return `POS-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function resolveUniqueOfflineOrderNumber(
  db: DatabaseSync,
  outletId: string,
  localOrderNumber: string,
  offlineClientId: string,
): string {
  const trimmed = localOrderNumber.trim();
  const base =
    trimmed || `#OFF-${offlineClientId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'SYNC'}`;
  const existing = db
    .prepare('SELECT 1 FROM orders WHERE outlet_id = ? AND order_number = ?')
    .get(outletId, base);
  if (!existing) {
    return base;
  }
  const shortSuffix =
    offlineClientId.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase() ||
    randomUUID().slice(0, 6).toUpperCase();
  const candidate = `${base}-${shortSuffix}`;
  const secondExists = db
    .prepare('SELECT 1 FROM orders WHERE outlet_id = ? AND order_number = ?')
    .get(outletId, candidate);
  if (!secondExists) {
    return candidate;
  }
  return `${base}-${randomUUID().slice(0, 6).toUpperCase()}`;
}

function resolveDeliveryChannelConfig(
  db: DatabaseSync,
  outletId: string,
  orderType: OrderType,
  rawChannel: DeliveryChannelCode | null | undefined,
  allowInactive = false,
): {
  deliveryChannel: DeliveryChannelCode | null;
  defaultMarkupPct: number;
  commissionPct: number;
} {
  if (orderType !== 'DELIVERY') {
    return { deliveryChannel: null, defaultMarkupPct: 0, commissionPct: 0 };
  }
  const channel = rawChannel ?? null;
  if (!channel) {
    return { deliveryChannel: null, defaultMarkupPct: 0, commissionPct: 0 };
  }

  const row = db
    .prepare(
      `SELECT is_active, default_markup_pct, commission_pct
       FROM delivery_channels
       WHERE outlet_id = ? AND channel_code = ?`,
    )
    .get(outletId, channel) as
    | { is_active: number; default_markup_pct: number; commission_pct: number }
    | undefined;

  if (!row) {
    if (channel === 'CAFE_COURIER') {
      return { deliveryChannel: channel, defaultMarkupPct: 0, commissionPct: 0 };
    }
    throw new OrderError(
      400,
      'CHANNEL_NOT_FOUND',
      "That delivery channel isn't available at this outlet.",
    );
  }
  if (!allowInactive && row.is_active !== 1 && OJOL_CHANNELS.has(channel)) {
    throw new OrderError(
      400,
      'CHANNEL_INACTIVE',
      'That delivery channel is inactive.',
    );
  }
  return {
    deliveryChannel: channel,
    defaultMarkupPct: OJOL_CHANNELS.has(channel) ? row.default_markup_pct : 0,
    commissionPct: OJOL_CHANNELS.has(channel) ? row.commission_pct : 0,
  };
}

function validateAndResolveVariants(
  db: DatabaseSync,
  outletId: string,
  productId: string,
  variantIds: string[],
  enforceRequired: boolean,
  allowInactive = false,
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
      throw new OrderError(
        400,
        'INVALID_VARIANT',
        'Product variant not found or invalid.',
      );
    }

    const rowMap = new Map(rows.map((r) => [r.id, r]));
    for (const vid of uniqueIds) {
      const row = rowMap.get(vid)!;
      if (row.product_id !== productId || (!allowInactive && row.is_active !== 1)) {
        throw new OrderError(
          400,
          'INVALID_VARIANT',
          "The product variant doesn't match or is inactive.",
        );
      }
      const nextCount = (countByGroup.get(row.variant_group_id) ?? 0) + 1;
      if (row.is_multi_select === 0 && nextCount > 1) {
        throw new OrderError(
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
        throw new OrderError(
          400,
          'REQUIRED_VARIANT_MISSING',
          `Choose the required variant "${group.name}".`,
        );
      }
    }
  }

  return selected;
}

function resolveCouponForOrder(
  db: DatabaseSync,
  outletId: string,
  couponCode: string | null | undefined,
  source: 'POS' | 'QR',
  subtotalRp: number,
  strict: boolean,
  options?: {
    isOfflineSync?: boolean;
    referenceTimeMs?: number;
    onCouponBelowMinimum?: (code: string, minOrderAmountRp: number) => void;
  },
): CouponRow | null {
  if (!couponCode || !couponCode.trim()) {
    return null;
  }
  const isOfflineSync = Boolean(options?.isOfflineSync);
  const normalized = couponCode.trim().toUpperCase();
  const row = db
    .prepare(
      `SELECT
         id, code, discount_type, discount_value, max_discount_amount,
         min_order_amount, channel_scope, quota, used_count, valid_from,
         valid_until, is_active
       FROM coupons
       WHERE outlet_id = ? AND code = ?`,
    )
    .get(outletId, normalized) as CouponRow | undefined;

  if (!row) {
    throw new OrderError(
      404,
      'COUPON_NOT_FOUND',
      `Coupon code "${normalized}" not found.`,
    );
  }
  if (!isOfflineSync && row.is_active !== 1) {
    throw new OrderError(
      400,
      'COUPON_INACTIVE',
      `Coupon "${normalized}" is inactive.`,
    );
  }
  if (row.channel_scope !== 'BOTH' && row.channel_scope !== source) {
    throw new OrderError(
      400,
      'COUPON_CHANNEL_MISMATCH',
      `Coupon "${normalized}" doesn't apply to the ${source} channel.`,
    );
  }
  const nowMs = options?.referenceTimeMs ?? Date.now();
  if (row.valid_from) {
    const startMs = parseCouponTimestamp(row.valid_from, false);
    if (Number.isFinite(startMs) && nowMs < startMs) {
      throw new OrderError(
        400,
        'COUPON_NOT_YET_VALID',
        `Coupon "${normalized}" isn't valid yet.`,
      );
    }
  }
  if (row.valid_until) {
    const endMs = parseCouponTimestamp(row.valid_until, true);
    if (Number.isFinite(endMs) && nowMs > endMs) {
      throw new OrderError(
        400,
        'COUPON_EXPIRED',
        `Coupon "${normalized}" has expired.`,
      );
    }
  }
  if (strict) {
    if (!isOfflineSync && row.quota !== null && row.used_count >= row.quota) {
      throw new OrderError(
        409,
        'COUPON_QUOTA_EXCEEDED',
        `The quota for coupon "${normalized}" is used up.`,
      );
    }
    if (subtotalRp < row.min_order_amount) {
      if (isOfflineSync) {
        options?.onCouponBelowMinimum?.(normalized, row.min_order_amount);
        return null;
      }
      throw new OrderError(
        400,
        'COUPON_MIN_ORDER',
        `The order total hasn't reached the Rp ${row.min_order_amount.toLocaleString('id-ID')} minimum for coupon "${normalized}".`,
      );
    }
  }
  return row;
}

function resolveOrderContext(
  db: DatabaseSync,
  outletId: string,
  input: {
    orderType: OrderType;
    deliveryChannel?: DeliveryChannelCode | null;
    externalOrderRef?: string | null;
    tableId?: string | null;
    standNumber?: number | null;
    customerName?: string;
    couponCode?: string | null;
    notes?: string;
    items: OrderItemInput[];
  },
  options: {
    strict: boolean;
    source: 'POS' | 'QR';
    isOfflineSync?: boolean;
    referenceTimeMs?: number;
  },
): ResolvedOrderContext {
  const isOfflineSync = Boolean(options.isOfflineSync);
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new OrderError(
      400,
      'VALIDATION_ERROR',
      'Choose at least 1 item.',
    );
  }

  let tableId: string | null = null;
  if (input.orderType === 'DINE_IN' && input.tableId) {
    const tableRow = db
      .prepare('SELECT id, is_active FROM tables WHERE id = ? AND outlet_id = ?')
      .get(input.tableId, outletId) as { id: string; is_active: number } | undefined;
    if (!tableRow || (!isOfflineSync && tableRow.is_active !== 1)) {
      throw new OrderError(
        404,
        'TABLE_NOT_FOUND',
        'Table not found or inactive.',
      );
    }
    tableId = tableRow.id;
  }

  // Cashier dine-in orders carry a stand number instead of a table. Held drafts may leave it
  // out or keep a stale one; the range is enforced when the order is paid. Offline sync takes
  // whatever the till queued (the request schema limits it to 1..99).
  let standNumber: number | null = null;
  if (input.orderType === 'DINE_IN') {
    const requestedStand = input.standNumber ?? null;
    if (requestedStand === null) {
      if (options.source === 'POS' && options.strict && !isOfflineSync) {
        throw new OrderError(
          400,
          'STAND_REQUIRED',
          'Choose a stand number for this dine-in order.',
        );
      }
    } else {
      if (options.strict && !isOfflineSync) {
        const outletRow = db
          .prepare('SELECT stand_count FROM outlets WHERE id = ?')
          .get(outletId) as { stand_count: number } | undefined;
        const standCount = outletRow?.stand_count ?? DEFAULT_STAND_COUNT;
        if (
          !Number.isInteger(requestedStand) ||
          requestedStand < MIN_STAND_COUNT ||
          requestedStand > standCount
        ) {
          throw new OrderError(
            400,
            'STAND_OUT_OF_RANGE',
            `Stand ${requestedStand} doesn't exist. This outlet has stands ${MIN_STAND_COUNT} to ${standCount}.`,
          );
        }
      }
      standNumber = requestedStand;
    }
  }

  const channelCfg = resolveDeliveryChannelConfig(
    db,
    outletId,
    input.orderType,
    input.deliveryChannel,
    isOfflineSync,
  );

  const preparedItems: PreparedOrderItem[] = [];
  const serverPricingItems: Array<{
    unitPriceRp: number;
    variantsDeltaRp: number;
    qty: number;
  }> = [];
  const catalogPriceDriftItems: string[] = [];
  const offlineAuditNotes: string[] = [];
  for (const item of input.items) {
    if (!Number.isInteger(item.qty) || item.qty <= 0) {
      throw new OrderError(
        400,
        'VALIDATION_ERROR',
        'Item quantities must be whole numbers greater than 0.',
      );
    }
    const cleanNotes = typeof item.notes === 'string' ? item.notes.trim() : '';

    if (item.isCustom) {
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name) {
        throw new OrderError(
          400,
          'VALIDATION_ERROR',
          'Enter a custom item name.',
        );
      }
      if (
        item.unitPriceRp === undefined ||
        !Number.isSafeInteger(item.unitPriceRp) ||
        item.unitPriceRp < 0
      ) {
        throw new OrderError(
          400,
          'VALIDATION_ERROR',
          'The custom item price must be a whole Rupiah amount of 0 or more.',
        );
      }
      const station: Station = item.station ?? 'NONE';
      if (station !== 'BAR' && station !== 'KITCHEN' && station !== 'NONE') {
        throw new OrderError(
          400,
          'VALIDATION_ERROR',
          'Invalid custom item station.',
        );
      }
      preparedItems.push({
        isCustom: true,
        productId: null,
        productName: name,
        station,
        qty: item.qty,
        unitPriceRp: item.unitPriceRp,
        variantTotalDeltaRp: 0,
        lineTotalRp: item.unitPriceRp * item.qty,
        notes: cleanNotes,
        variants: [],
        comboChildren: [],
      });
      serverPricingItems.push({
        unitPriceRp: item.unitPriceRp,
        variantsDeltaRp: 0,
        qty: item.qty,
      });
      continue;
    }

    if (!item.productId) {
      throw new OrderError(
        400,
        'VALIDATION_ERROR',
        'A product ID is required for menu items.',
      );
    }
    const product = db
      .prepare(
        `SELECT id, name, product_type, station, base_price, is_active, manual_available_override
         FROM products
         WHERE id = ? AND outlet_id = ?`,
      )
      .get(item.productId, outletId) as ProductRow | undefined;
    if (!product || (!isOfflineSync && product.is_active !== 1)) {
      throw new OrderError(
        404,
        'PRODUCT_NOT_FOUND',
        'Product not found or inactive.',
      );
    }

    const overrideRows = db
      .prepare(
        `SELECT channel_code, override_price
         FROM product_channel_prices
         WHERE outlet_id = ? AND product_id = ?`,
      )
      .all(outletId, product.id) as Array<{
      channel_code: DeliveryChannelCode;
      override_price: number;
    }>;
    const channelOverrides: Partial<Record<DeliveryChannelCode, number>> = {};
    for (const r of overrideRows) {
      channelOverrides[r.channel_code] = r.override_price;
    }

    const serverUnitPriceRp = resolveUnitPriceRp(
      { priceRp: product.base_price, channelOverrides },
      input.orderType,
      channelCfg.deliveryChannel ?? undefined,
      channelCfg.defaultMarkupPct,
    );
    const hasClientUnitPriceSnapshot =
      isOfflineSync &&
      item.unitPriceRp !== undefined &&
      Number.isSafeInteger(item.unitPriceRp) &&
      item.unitPriceRp >= 0;

    // Offline sync honors client-recorded unitPriceRp snapshot when provided so price
    // edits made before reconnection do not drop already-collected offline transactions,
    // while auditing any mismatch against the live server catalog price.
    const unitPriceRp = hasClientUnitPriceSnapshot
      ? item.unitPriceRp!
      : serverUnitPriceRp;

    if (hasClientUnitPriceSnapshot && unitPriceRp !== serverUnitPriceRp) {
      catalogPriceDriftItems.push(
        `${product.name} (${item.qty}x: offline Rp ${unitPriceRp.toLocaleString('id-ID')} vs server Rp ${serverUnitPriceRp.toLocaleString('id-ID')})`,
      );
    }

    const parentVariants = validateAndResolveVariants(
      db,
      outletId,
      product.id,
      item.variantIds ?? [],
      options.strict,
      isOfflineSync,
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
             ci.quantity,
             ci.allow_variant_selection
           FROM combo_items ci
           INNER JOIN products p ON p.id = ci.component_product_id
           WHERE ci.outlet_id = ? AND ci.combo_product_id = ? AND p.outlet_id = ?
           ORDER BY ci.sort_order ASC, ci.id ASC`,
        )
        .all(outletId, product.id, outletId) as unknown as ComboComponentRow[];

      if (compRows.length === 0) {
        throw new OrderError(
          400,
          'INVALID_COMBO',
          `Combo "${product.name}" has no product components yet.`,
        );
      }

      const selectionMap = new Map<string, string[]>();
      for (const sel of item.comboSelections ?? []) {
        selectionMap.set(sel.componentProductId, sel.variantIds ?? []);
      }

      for (const comp of compRows) {
        const requestedVariantIds = selectionMap.get(comp.component_product_id) ?? [];
        if (requestedVariantIds.length > 0 && comp.allow_variant_selection !== 1) {
          throw new OrderError(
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
          options.strict && comp.allow_variant_selection === 1,
          isOfflineSync,
        );
        const compDeltaPerCombo =
          compVariants.reduce((sum, v) => sum + v.priceDeltaRp, 0) * comp.quantity;
        variantTotalDeltaRp += compDeltaPerCombo;

        comboChildren.push({
          productId: comp.component_product_id,
          productName: comp.component_name,
          station: comp.component_station,
          qty: comp.quantity * item.qty,
          variants: compVariants,
        });
      }
    }

    const lineTotalRp = calculateLineTotalRp(
      unitPriceRp,
      variantTotalDeltaRp,
      item.qty,
    );
    preparedItems.push({
      isCustom: false,
      productId: product.id,
      productName: product.name,
      station: product.station,
      qty: item.qty,
      unitPriceRp,
      variantTotalDeltaRp,
      lineTotalRp,
      notes: cleanNotes,
      variants: parentVariants,
      comboChildren,
    });
    serverPricingItems.push({
      unitPriceRp: serverUnitPriceRp,
      variantsDeltaRp: variantTotalDeltaRp,
      qty: item.qty,
    });
  }

  const taxRuleRow = db
    .prepare(
      `SELECT service_charge_pct, tax_pct, tax_includes_service
       FROM order_type_tax_rules
       WHERE outlet_id = ? AND order_type = ?`,
    )
    .get(outletId, input.orderType) as
    | { service_charge_pct: number; tax_pct: number; tax_includes_service: number }
    | undefined;

  const taxRule = {
    serviceChargePct: taxRuleRow?.service_charge_pct ?? 0,
    taxPct: taxRuleRow?.tax_pct ?? 0,
    taxIncludesService: taxRuleRow ? taxRuleRow.tax_includes_service === 1 : true,
  };

  const rawSubtotal = preparedItems.reduce((sum, i) => sum + i.lineTotalRp, 0);
  const coupon = resolveCouponForOrder(
    db,
    outletId,
    input.couponCode,
    options.source,
    rawSubtotal,
    options.strict,
    {
      isOfflineSync,
      referenceTimeMs: options.referenceTimeMs,
      onCouponBelowMinimum: (code, minOrderAmountRp) => {
        offlineAuditNotes.push(
          `[KUPON_TIDAK_MEMENUHI_MIN: ${code} (min. Rp ${minOrderAmountRp.toLocaleString('id-ID')}, subtotal Rp ${rawSubtotal.toLocaleString('id-ID')})]`,
        );
      },
    },
  );
  if (catalogPriceDriftItems.length > 0) {
    offlineAuditNotes.push(
      `[HARGA_OFFLINE_BERBEDA: ${catalogPriceDriftItems.join('; ')}]`,
    );
  }
  const couponPricing: CouponPricingInput | null = coupon
    ? {
        discountType: coupon.discount_type,
        value: coupon.discount_value,
        maxDiscountRp: coupon.max_discount_amount,
        minSubtotalRp: coupon.min_order_amount,
      }
    : null;

  const totals = calculateOrderTotals({
    items: preparedItems.map((item) => ({
      unitPriceRp: item.unitPriceRp,
      variantsDeltaRp: item.variantTotalDeltaRp,
      qty: item.qty,
    })),
    taxRule,
    coupon: couponPricing,
    platformCommissionPct: channelCfg.commissionPct,
  });

  const hasCatalogPriceDrift = catalogPriceDriftItems.length > 0;
  const serverTotalRp = hasCatalogPriceDrift
    ? calculateOrderTotals({
        items: serverPricingItems,
        taxRule,
        coupon: couponPricing,
        platformCommissionPct: channelCfg.commissionPct,
      }).totalRp
    : totals.totalRp;

  const baseNotes = (input.notes ?? '').trim();
  const combinedNotes = [baseNotes, ...offlineAuditNotes]
    .filter((segment) => segment.length > 0)
    .join(' | ');

  return {
    orderType: input.orderType,
    deliveryChannel: channelCfg.deliveryChannel,
    externalOrderRef: input.externalOrderRef?.trim() || null,
    tableId,
    standNumber,
    customerName: (input.customerName ?? '').trim(),
    notes: combinedNotes,
    items: preparedItems,
    coupon,
    subtotalRp: totals.subtotalRp,
    discountRp: totals.discountRp,
    serviceChargePct: taxRule.serviceChargePct,
    serviceChargeRp: totals.serviceChargeRp,
    taxPct: taxRule.taxPct,
    taxRp: totals.taxRp,
    totalRp: totals.totalRp,
    serverTotalRp,
    hasCatalogPriceDrift,
    platformCommissionPct: channelCfg.commissionPct,
    platformCommissionRp: totals.platformCommissionRp,
  };
}

function insertPreparedOrderItems(
  db: DatabaseSync,
  outletId: string,
  orderId: string,
  items: PreparedOrderItem[],
): void {
  const insertItem = db.prepare(
    `INSERT INTO order_items (
       id, outlet_id, order_id, product_id, combo_parent_item_id, is_custom,
       product_name_snapshot, station, quantity, unit_price, variant_total_delta,
       line_total, unit_cogs_snapshot, notes
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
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
      item.isCustom ? 1 : 0,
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
        0,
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

function validateAndInsertPayments(
  db: DatabaseSync,
  outletId: string,
  orderId: string,
  userId: string,
  totalRp: number,
  payments: OrderPaymentInput[],
  allowedMethods: ReadonlySet<PaymentMethod>,
  options?: { allowAmountDrift?: boolean },
): { paymentSumRp: number; driftRp: number } {
  if (totalRp === 0) {
    if (payments.length > 0 && !options?.allowAmountDrift) {
      throw new OrderError(
        400,
        'PAYMENT_AMOUNT_MISMATCH',
        "An order with a Rp 0 total doesn't need payment.",
      );
    }
    if (payments.length === 0) {
      return { paymentSumRp: 0, driftRp: 0 };
    }
  }

  if (!Array.isArray(payments) || payments.length < 1 || payments.length > 2) {
    throw new OrderError(
      400,
      'VALIDATION_ERROR',
      'Payment must use 1 or at most 2 methods.',
    );
  }

  let sum = 0;
  const insertPayment = db.prepare(
    `INSERT INTO payments (
       id, outlet_id, order_id, method, amount, cash_received, cash_change,
       reference_no, provider, provider_ref, status, confirmed_by_user_id, paid_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', NULL, 'PAID', ?, datetime('now'))`,
  );

  const normalized: Array<{
    method: PaymentMethod;
    amountRp: number;
    cashReceived: number | null;
    cashChange: number | null;
    referenceNo: string | null;
  }> = [];

  for (const p of payments) {
    if (!VALID_PAYMENT_METHODS.has(p.method)) {
      throw new OrderError(
        400,
        'INVALID_PAYMENT_METHOD',
        'Invalid payment method.',
      );
    }
    if (!allowedMethods.has(p.method)) {
      throw new OrderError(
        400,
        'OFFLINE_PAYMENT_NOT_ALLOWED',
        "QRIS/transfer payment isn't available offline. Use cash, EDC card, or a delivery app settlement.",
      );
    }
    if (!Number.isSafeInteger(p.amountRp) || p.amountRp <= 0) {
      throw new OrderError(
        400,
        'VALIDATION_ERROR',
        'The payment amount must be a whole Rupiah amount greater than 0.',
      );
    }

    let cashReceived: number | null = null;
    let cashChange: number | null = null;
    if (p.method === 'CASH') {
      const received = p.tenderRp ?? p.cashReceivedRp ?? p.amountRp;
      if (!Number.isSafeInteger(received) || received < p.amountRp) {
        throw new OrderError(
          400,
          'INSUFFICIENT_CASH',
          'The cash received is less than the amount due.',
        );
      }
      cashReceived = received;
      cashChange = received - p.amountRp;
    }

    sum += p.amountRp;
    normalized.push({
      method: p.method,
      amountRp: p.amountRp,
      cashReceived,
      cashChange,
      referenceNo: p.referenceNo?.trim() || null,
    });
  }

  const driftRp = sum - totalRp;
  if (driftRp !== 0 && !options?.allowAmountDrift) {
    throw new OrderError(
      400,
      'PAYMENT_AMOUNT_MISMATCH',
      `The payment total (Rp ${sum.toLocaleString('id-ID')}) doesn't match the bill (Rp ${totalRp.toLocaleString('id-ID')}).`,
    );
  }

  for (const p of normalized) {
    insertPayment.run(
      randomUUID(),
      outletId,
      orderId,
      p.method,
      p.amountRp,
      p.cashReceived,
      p.cashChange,
      p.referenceNo,
      userId,
    );
  }

  return { paymentSumRp: sum, driftRp };
}

function hydrateOrders(db: DatabaseSync, rows: OrderRow[]): OrderRecord[] {
  if (rows.length === 0) return [];
  const outletId = rows[0].outlet_id;
  const orderIds = rows.map((r) => r.id);
  const placeholders = orderIds.map(() => '?').join(', ');

  const itemRows = db
    .prepare(
      `SELECT
         id, outlet_id, order_id, product_id, combo_parent_item_id, is_custom,
         product_name_snapshot, station, quantity, unit_price, variant_total_delta,
         line_total, unit_cogs_snapshot, notes
       FROM order_items
       WHERE outlet_id = ? AND order_id IN (${placeholders})
       ORDER BY rowid ASC`,
    )
    .all(outletId, ...orderIds) as unknown as OrderItemRow[];

  const itemIds = itemRows.map((i) => i.id);
  const variantsByItem = new Map<string, OrderItemVariantRecord[]>();
  if (itemIds.length > 0) {
    const vPlaceholders = itemIds.map(() => '?').join(', ');
    const variantRows = db
      .prepare(
        `SELECT id, order_item_id, variant_id, variant_group_name_snapshot, variant_name_snapshot, price_delta
         FROM order_item_variants
         WHERE outlet_id = ? AND order_item_id IN (${vPlaceholders})
         ORDER BY rowid ASC`,
      )
      .all(outletId, ...itemIds) as unknown as OrderItemVariantRow[];

    for (const vr of variantRows) {
      const list = variantsByItem.get(vr.order_item_id) ?? [];
      list.push({
        id: vr.id,
        variantId: vr.variant_id,
        groupName: vr.variant_group_name_snapshot,
        name: vr.variant_name_snapshot,
        priceDeltaRp: vr.price_delta,
      });
      variantsByItem.set(vr.order_item_id, list);
    }
  }

  const itemsByOrder = new Map<string, OrderItemRecord[]>();
  for (const ir of itemRows) {
    const list = itemsByOrder.get(ir.order_id) ?? [];
    list.push({
      id: ir.id,
      orderId: ir.order_id,
      productId: ir.product_id,
      comboParentItemId: ir.combo_parent_item_id,
      isCustom: ir.is_custom === 1,
      productName: ir.product_name_snapshot,
      station: ir.station,
      qty: ir.quantity,
      unitPriceRp: ir.unit_price,
      variantTotalDeltaRp: ir.variant_total_delta,
      lineTotalRp: ir.line_total,
      unitCogsSnapshot: ir.unit_cogs_snapshot,
      notes: ir.notes,
      variants: variantsByItem.get(ir.id) ?? [],
    });
    itemsByOrder.set(ir.order_id, list);
  }

  const paymentRows = db
    .prepare(
      `SELECT id, order_id, method, amount, cash_received, cash_change, reference_no,
              provider, provider_ref, status, confirmed_by_user_id, paid_at
       FROM payments
       WHERE outlet_id = ? AND order_id IN (${placeholders})
       ORDER BY rowid ASC`,
    )
    .all(outletId, ...orderIds) as unknown as PaymentRow[];

  const paymentsByOrder = new Map<string, PaymentRecord[]>();
  for (const pr of paymentRows) {
    const list = paymentsByOrder.get(pr.order_id) ?? [];
    list.push({
      id: pr.id,
      orderId: pr.order_id,
      method: pr.method,
      amountRp: pr.amount,
      cashReceivedRp: pr.cash_received,
      cashChangeRp: pr.cash_change,
      referenceNo: pr.reference_no,
      provider: pr.provider,
      providerRef: pr.provider_ref,
      status: pr.status,
      confirmedByUserId: pr.confirmed_by_user_id,
      paidAt: pr.paid_at,
    });
    paymentsByOrder.set(pr.order_id, list);
  }

  const refundRows = db
    .prepare(
      `SELECT id, outlet_id, order_id, refund_shift_id, refund_method, amount, reason,
              restock_decision, approved_by_user_id, processed_by_user_id, refunded_at, created_at
       FROM refunds
       WHERE outlet_id = ? AND order_id IN (${placeholders})`,
    )
    .all(outletId, ...orderIds) as unknown as RefundRow[];

  const refundByOrder = new Map<string, RefundRecord>();
  for (const rr of refundRows) {
    refundByOrder.set(rr.order_id, toRefundRecord(rr));
  }

  return rows.map((row) => ({
    id: row.id,
    outletId: row.outlet_id,
    orderNumber: row.order_number,
    offlineClientId: row.offline_client_id,
    source: row.source,
    orderType: row.order_type,
    deliveryChannel: row.delivery_channel,
    externalOrderRef: row.external_order_ref,
    tableId: row.table_id,
    standNumber: row.stand_number,
    shiftId: row.shift_id,
    cashierId: row.cashier_id,
    customerName: row.customer_name,
    queueNumber: row.queue_number,
    status: row.status,
    subtotalRp: row.subtotal,
    discountRp: row.discount_amount,
    couponId: row.coupon_id,
    serviceChargePct: row.service_charge_pct,
    serviceChargeRp: row.service_charge_amount,
    taxPct: row.tax_pct,
    taxRp: row.tax_amount,
    totalRp: row.total_amount,
    platformCommissionPct: row.platform_commission_pct,
    platformCommissionRp: row.platform_commission_amount,
    totalCogsSnapshot: row.total_cogs_snapshot,
    notes: row.notes,
    paidAt: row.paid_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: itemsByOrder.get(row.id) ?? [],
    payments: paymentsByOrder.get(row.id) ?? [],
    refund: refundByOrder.get(row.id) ?? null,
  }));
}

function toRefundRecord(row: RefundRow): RefundRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    orderId: row.order_id,
    refundShiftId: row.refund_shift_id,
    refundMethod: row.refund_method,
    amountRp: row.amount,
    reason: row.reason,
    restockDecision: row.restock_decision,
    approvedByUserId: row.approved_by_user_id,
    processedByUserId: row.processed_by_user_id,
    refundedAt: row.refunded_at,
    createdAt: row.created_at,
  };
}

function toKdsTicketRecord(row: KdsTicketRow): KdsTicketRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    orderId: row.order_id,
    station: row.kds_station,
    kdsStatus: row.kds_status,
    items: parseTicketItems(row.items_json),
    startedAt: row.started_at,
    readyAt: row.ready_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toPrintJobRecord(row: PrintJobRow): PrintJobRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    orderId: row.order_id,
    shiftId: row.shift_id,
    target: row.target,
    payload: parseJsonObject(row.payload_json),
    status: row.status,
    attempts: row.attempts,
    createdAt: row.created_at,
  };
}

export function getOrderById(
  db: DatabaseSync,
  outletId: string,
  orderId: string,
): OrderRecord {
  const row = db
    .prepare('SELECT * FROM orders WHERE id = ? AND outlet_id = ?')
    .get(orderId, outletId) as unknown as OrderRow | undefined;
  if (!row) {
    throw new OrderError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  }
  return hydrateOrders(db, [row])[0];
}

export function listHoldDrafts(
  db: DatabaseSync,
  outletId: string,
): OrderRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM orders
       WHERE outlet_id = ? AND status = 'DRAFT'
       ORDER BY updated_at DESC, rowid DESC`,
    )
    .all(outletId) as unknown as OrderRow[];
  return hydrateOrders(db, rows);
}

export function listOrders(
  db: DatabaseSync,
  outletId: string,
  filter?: ListOrdersFilter,
): OrderRecord[] {
  const conditions: string[] = ['outlet_id = ?'];
  const params: Array<string | number> = [outletId];

  if (filter?.status) {
    conditions.push('status = ?');
    params.push(filter.status);
  } else {
    conditions.push("status <> 'DRAFT'");
  }
  if (filter?.shiftId) {
    conditions.push('shift_id = ?');
    params.push(filter.shiftId);
  }

  const rawLimit = filter?.limit ?? 50;
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200)
      : 50;
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT * FROM orders
       WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`,
    )
    .all(...params) as unknown as OrderRow[];

  return hydrateOrders(db, rows);
}

export function saveHoldDraft(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  input: SaveHoldDraftInput,
): OrderRecord {
  return withTransaction(db, () => {
    const ctx = resolveOrderContext(db, outletId, input, {
      strict: false,
      source: 'POS',
    });

    let orderId = input.draftId?.trim() || '';
    if (orderId) {
      const existing = db
        .prepare('SELECT id, status FROM orders WHERE id = ? AND outlet_id = ?')
        .get(orderId, outletId) as { id: string; status: OrderStatus } | undefined;
      if (!existing) {
        throw new OrderError(
          404,
          'DRAFT_NOT_FOUND',
          'Draft order not found.',
        );
      }
      if (existing.status !== 'DRAFT') {
        throw new OrderError(
          409,
          'INVALID_ORDER_STATUS',
          "This order has already been processed and can't be edited as a draft.",
        );
      }
      db.prepare('DELETE FROM order_items WHERE outlet_id = ? AND order_id = ?').run(
        outletId,
        orderId,
      );
      db.prepare(
        `UPDATE orders
         SET order_type = ?, delivery_channel = ?, external_order_ref = ?, table_id = ?,
             stand_number = ?, cashier_id = ?, customer_name = ?, subtotal = ?, discount_amount = ?,
             coupon_id = ?, service_charge_pct = ?, service_charge_amount = ?,
             tax_pct = ?, tax_amount = ?, total_amount = ?,
             platform_commission_pct = ?, platform_commission_amount = ?,
             notes = ?, updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(
        ctx.orderType,
        ctx.deliveryChannel,
        ctx.externalOrderRef,
        ctx.tableId,
        ctx.standNumber,
        userId,
        ctx.customerName,
        ctx.subtotalRp,
        ctx.discountRp,
        ctx.coupon?.id ?? null,
        ctx.serviceChargePct,
        ctx.serviceChargeRp,
        ctx.taxPct,
        ctx.taxRp,
        ctx.totalRp,
        ctx.platformCommissionPct,
        ctx.platformCommissionRp,
        ctx.notes,
        orderId,
        outletId,
      );
    } else {
      orderId = randomUUID();
      const draftNumber = `DFT-${randomUUID().slice(0, 8).toUpperCase()}`;
      db.prepare(
        `INSERT INTO orders (
           id, outlet_id, order_number, offline_client_id, source, order_type,
           delivery_channel, external_order_ref, table_id, stand_number, shift_id, cashier_id,
           customer_name, status, subtotal, discount_amount, coupon_id,
           service_charge_pct, service_charge_amount, tax_pct, tax_amount,
           total_amount, platform_commission_pct, platform_commission_amount,
           total_cogs_snapshot, notes
         ) VALUES (?, ?, ?, NULL, 'POS', ?, ?, ?, ?, ?, NULL, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      ).run(
        orderId,
        outletId,
        draftNumber,
        ctx.orderType,
        ctx.deliveryChannel,
        ctx.externalOrderRef,
        ctx.tableId,
        ctx.standNumber,
        userId,
        ctx.customerName,
        ctx.subtotalRp,
        ctx.discountRp,
        ctx.coupon?.id ?? null,
        ctx.serviceChargePct,
        ctx.serviceChargeRp,
        ctx.taxPct,
        ctx.taxRp,
        ctx.totalRp,
        ctx.platformCommissionPct,
        ctx.platformCommissionRp,
        ctx.notes,
      );
    }

    insertPreparedOrderItems(db, outletId, orderId, ctx.items);
    return getOrderById(db, outletId, orderId);
  });
}

export function deleteHoldDraft(
  db: DatabaseSync,
  outletId: string,
  draftId: string,
): void {
  withTransaction(db, () => {
    const existing = db
      .prepare('SELECT id, status FROM orders WHERE id = ? AND outlet_id = ?')
      .get(draftId, outletId) as { id: string; status: OrderStatus } | undefined;
    if (!existing) {
      throw new OrderError(
        404,
        'DRAFT_NOT_FOUND',
        'Draft order not found.',
      );
    }
    if (existing.status !== 'DRAFT') {
      throw new OrderError(
        409,
        'INVALID_ORDER_STATUS',
        'Only draft orders can be deleted.',
      );
    }
    db.prepare('DELETE FROM orders WHERE id = ? AND outlet_id = ?').run(
      draftId,
      outletId,
    );
  });
}

/**
 * Atomically transitions a DRAFT, AWAITING_PAYMENT, or AWAITING_VERIFICATION order
 * to PAID: expands/resolves BOM for regular & combo items, validates/deducts stock,
 * records SALE movements & COGS snapshots, consumes coupon quota, splits BAR/KITCHEN
 * KDS tickets (tagging combo children with [Combo <comboName>]), queues print jobs,
 * marks a QR DINE_IN table OCCUPIED, and recomputes product availability.
 *
 * Exported for reuse by Plan 3 QR table ordering (qrOrderService.ts).
 */
export function finalizeOrderToPaid(
  db: DatabaseSync,
  outletId: string,
  orderId: string,
  options?: FinalizeOrderOptions,
): PaidOrderResult {
  return withTransaction(db, () => {
    const orderRow = db
      .prepare('SELECT * FROM orders WHERE id = ? AND outlet_id = ?')
      .get(orderId, outletId) as unknown as OrderRow | undefined;
    if (!orderRow) {
      throw new OrderError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }
    if (!FINALIZABLE_STATUSES.has(orderRow.status)) {
      throw new OrderError(
        409,
        'INVALID_ORDER_STATUS',
        "This order can't be processed for payment.",
      );
    }

    // Load items; if a caller created a COMBO parent row without child rows, expand them now.
    let itemRows = db
      .prepare(
        `SELECT
           id, outlet_id, order_id, product_id, combo_parent_item_id, is_custom,
           product_name_snapshot, station, quantity, unit_price, variant_total_delta,
           line_total, unit_cogs_snapshot, notes
         FROM order_items
         WHERE outlet_id = ? AND order_id = ?
         ORDER BY rowid ASC`,
      )
      .all(outletId, orderId) as unknown as OrderItemRow[];

    const productIds = [
      ...new Set(
        itemRows
          .map((i) => i.product_id)
          .filter((id): id is string => id !== null),
      ),
    ];
    const productMap = new Map<string, ProductRow>();
    if (productIds.length > 0) {
      const placeholders = productIds.map(() => '?').join(', ');
      const prodRows = db
        .prepare(
          `SELECT id, name, product_type, station, base_price, is_active, manual_available_override
           FROM products
           WHERE outlet_id = ? AND id IN (${placeholders})`,
        )
        .all(outletId, ...productIds) as unknown as ProductRow[];
      for (const p of prodRows) {
        productMap.set(p.id, p);
      }
    }

    const existingChildParentIds = new Set(
      itemRows
        .filter((i) => i.combo_parent_item_id !== null)
        .map((i) => i.combo_parent_item_id as string),
    );
    let expandedAnyCombo = false;
    const insertChild = db.prepare(
      `INSERT INTO order_items (
         id, outlet_id, order_id, product_id, combo_parent_item_id, is_custom,
         product_name_snapshot, station, quantity, unit_price, variant_total_delta,
         line_total, unit_cogs_snapshot, notes
       ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 0, 0, 0, 0, '')`,
    );
    for (const item of itemRows) {
      if (item.is_custom === 1 || !item.product_id || item.combo_parent_item_id !== null) {
        continue;
      }
      const prod = productMap.get(item.product_id);
      if (prod?.product_type === 'COMBO' && !existingChildParentIds.has(item.id)) {
        const compRows = db
          .prepare(
            `SELECT
               ci.component_product_id,
               p.name AS component_name,
               p.station AS component_station,
               ci.quantity,
               ci.allow_variant_selection
             FROM combo_items ci
             INNER JOIN products p ON p.id = ci.component_product_id
             WHERE ci.outlet_id = ? AND ci.combo_product_id = ? AND p.outlet_id = ?
             ORDER BY ci.sort_order ASC, ci.id ASC`,
          )
          .all(outletId, prod.id, outletId) as unknown as ComboComponentRow[];
        for (const comp of compRows) {
          insertChild.run(
            randomUUID(),
            outletId,
            orderId,
            comp.component_product_id,
            item.id,
            comp.component_name,
            comp.component_station,
            comp.quantity * item.quantity,
          );
          expandedAnyCombo = true;
        }
      }
    }

    if (expandedAnyCombo) {
      itemRows = db
        .prepare(
          `SELECT
             id, outlet_id, order_id, product_id, combo_parent_item_id, is_custom,
             product_name_snapshot, station, quantity, unit_price, variant_total_delta,
             line_total, unit_cogs_snapshot, notes
           FROM order_items
           WHERE outlet_id = ? AND order_id = ?
           ORDER BY rowid ASC`,
        )
        .all(outletId, orderId) as unknown as OrderItemRow[];
      const missingProductIds = [
        ...new Set(
          itemRows
            .map((i) => i.product_id)
            .filter((id): id is string => id !== null && !productMap.has(id)),
        ),
      ];
      if (missingProductIds.length > 0) {
        const placeholders = missingProductIds.map(() => '?').join(', ');
        const prodRows = db
          .prepare(
            `SELECT id, name, product_type, station, base_price, is_active, manual_available_override
             FROM products
             WHERE outlet_id = ? AND id IN (${placeholders})`,
          )
          .all(outletId, ...missingProductIds) as unknown as ProductRow[];
        for (const p of prodRows) {
          productMap.set(p.id, p);
        }
      }
    }

    const itemById = new Map(itemRows.map((i) => [i.id, i]));
    const childrenByParent = new Map<string, OrderItemRow[]>();
    for (const item of itemRows) {
      if (item.combo_parent_item_id) {
        const list = childrenByParent.get(item.combo_parent_item_id) ?? [];
        list.push(item);
        childrenByParent.set(item.combo_parent_item_id, list);
      }
    }

    // Load variants for all order items
    const itemIds = itemRows.map((i) => i.id);
    const variantsByItem = new Map<string, OrderItemVariantRow[]>();
    const variantIds: string[] = [];
    if (itemIds.length > 0) {
      const placeholders = itemIds.map(() => '?').join(', ');
      const vRows = db
        .prepare(
          `SELECT id, order_item_id, variant_id, variant_group_name_snapshot, variant_name_snapshot, price_delta
           FROM order_item_variants
           WHERE outlet_id = ? AND order_item_id IN (${placeholders})
           ORDER BY rowid ASC`,
        )
        .all(outletId, ...itemIds) as unknown as OrderItemVariantRow[];
      for (const vr of vRows) {
        const list = variantsByItem.get(vr.order_item_id) ?? [];
        list.push(vr);
        variantsByItem.set(vr.order_item_id, list);
        if (vr.variant_id) variantIds.push(vr.variant_id);
      }
    }

    // Load recipes & variant recipe rules
    const allProductIds = [...productMap.keys()];
    const recipesByProduct = new Map<string, RecipeLine[]>();
    if (allProductIds.length > 0) {
      const placeholders = allProductIds.map(() => '?').join(', ');
      const rRows = db
        .prepare(
          `SELECT product_id, ingredient_id, qty, role_tag
           FROM product_recipes
           WHERE outlet_id = ? AND product_id IN (${placeholders})`,
        )
        .all(outletId, ...allProductIds) as Array<{
        product_id: string;
        ingredient_id: string;
        qty: number;
        role_tag: string | null;
      }>;
      for (const r of rRows) {
        const list = recipesByProduct.get(r.product_id) ?? [];
        list.push({
          ingredientId: r.ingredient_id,
          qty: r.qty,
          roleTag: r.role_tag,
        });
        recipesByProduct.set(r.product_id, list);
      }
    }

    const rulesByVariant = new Map<string, VariantRecipeRule[]>();
    const uniqueVariantIds = [...new Set(variantIds)];
    if (uniqueVariantIds.length > 0) {
      const placeholders = uniqueVariantIds.map(() => '?').join(', ');
      const ruleRows = db
        .prepare(
          `SELECT variant_id, rule_type, target_role_tag, target_ingredient_id,
                  replacement_ingredient_id, qty, scale_factor
           FROM variant_recipe_rules
           WHERE outlet_id = ? AND variant_id IN (${placeholders})`,
        )
        .all(outletId, ...uniqueVariantIds) as Array<{
        variant_id: string;
        rule_type: RecipeRuleType;
        target_role_tag: string | null;
        target_ingredient_id: string | null;
        replacement_ingredient_id: string | null;
        qty: number | null;
        scale_factor: number | null;
      }>;
      for (const rr of ruleRows) {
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

    // Load outlet ingredients for stock validation, deduction, and WAC snapshots
    const ingRows = db
      .prepare(
        `SELECT id, name, base_unit, current_stock, wac_cost_micros
         FROM ingredients
         WHERE outlet_id = ?`,
      )
      .all(outletId) as unknown as IngredientStockRow[];
    const ingredientMap = new Map(ingRows.map((i) => [i.id, i]));
    const wacMap = new Map(ingRows.map((i) => [i.id, i.wac_cost_micros]));

    const totalIngredientUsage = new Map<string, number>();
    const strictIngredientUsage = new Map<string, number>();
    const unitCogsByItemId = new Map<string, number>();
    let totalOrderCogsRp = 0;

    // Resolve BOM & COGS for leaf items (regular items, combo children, custom items)
    for (const item of itemRows) {
      const childList = childrenByParent.get(item.id) ?? [];
      const prod = item.product_id ? productMap.get(item.product_id) : undefined;
      const isComboParent =
        childList.length > 0 || prod?.product_type === 'COMBO';
      if (isComboParent) {
        continue;
      }
      if (item.is_custom === 1 || !item.product_id) {
        unitCogsByItemId.set(item.id, 0);
        continue;
      }

      const baseRecipe = recipesByProduct.get(item.product_id) ?? [];
      const itemVariants = variantsByItem.get(item.id) ?? [];
      const appliedRules: VariantRecipeRule[] = [];
      for (const iv of itemVariants) {
        if (iv.variant_id) {
          appliedRules.push(...(rulesByVariant.get(iv.variant_id) ?? []));
        }
      }

      const singleUsage = resolveItemIngredientUsage(baseRecipe, appliedRules, 1);
      const unitCogsRp = computeItemCogsRp(singleUsage, wacMap);
      unitCogsByItemId.set(item.id, unitCogsRp);
      totalOrderCogsRp += unitCogsRp * item.quantity;

      const totalUsage = resolveItemIngredientUsage(
        baseRecipe,
        appliedRules,
        item.quantity,
      );
      const parentItem = item.combo_parent_item_id
        ? itemById.get(item.combo_parent_item_id)
        : undefined;
      const parentProd = parentItem?.product_id
        ? productMap.get(parentItem.product_id)
        : undefined;
      const skipStrictStockCheck =
        prod?.manual_available_override === 1 ||
        parentProd?.manual_available_override === 1;

      for (const [ingredientId, usedQty] of totalUsage) {
        totalIngredientUsage.set(
          ingredientId,
          (totalIngredientUsage.get(ingredientId) ?? 0) + usedQty,
        );
        if (!skipStrictStockCheck) {
          strictIngredientUsage.set(
            ingredientId,
            (strictIngredientUsage.get(ingredientId) ?? 0) + usedQty,
          );
        }
      }
    }

    // Roll up child COGS onto combo parent items (per 1 combo unit)
    for (const item of itemRows) {
      const childList = childrenByParent.get(item.id);
      if (childList && childList.length > 0) {
        const totalChildCogs = childList.reduce(
          (sum, child) => sum + (unitCogsByItemId.get(child.id) ?? 0) * child.quantity,
          0,
        );
        unitCogsByItemId.set(item.id, Math.round(totalChildCogs / item.quantity));
      }
    }

    // Validate accumulated ingredient stock across the entire order unless allowed negative
    if (!options?.allowNegativeStock) {
      const shortages: Array<{
        ingredientId: string;
        name: string;
        neededQty: number;
        availableQty: number;
        baseUnit: string;
      }> = [];
      for (const [ingredientId, neededQty] of strictIngredientUsage) {
        const ing = ingredientMap.get(ingredientId);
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
        throw new OrderError(
          409,
          'STOCK_DEPLETED',
          `Not enough ingredient stock: ${summary}.`,
          `STOCK_DEPLETED: ${summary}`,
          { shortages },
        );
      }
    }

    // Deduct ingredient stock & insert SALE stock_movements
    const negativeStockIngredients: NegativeStockIngredient[] = [];
    let hasStockAnomaly = false;
    const updateStock = db.prepare(
      `UPDATE ingredients
       SET current_stock = ?, updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    );
    const insertMovement = db.prepare(
      `INSERT INTO stock_movements (
         id, outlet_id, ingredient_id, movement_type, qty_delta, balance_after,
         unit_cost_micros, total_cost, reference_type, reference_id, notes, user_id
       ) VALUES (?, ?, ?, 'SALE', ?, ?, ?, ?, 'ORDER', ?, ?, ?)`,
    );
    const actorId = options?.confirmedByUserId ?? orderRow.cashier_id ?? null;

    for (const [ingredientId, rawUsedQty] of totalIngredientUsage) {
      const ing = ingredientMap.get(ingredientId);
      if (!ing) {
        throw new OrderError(
          404,
          'INGREDIENT_NOT_FOUND',
          "A recipe ingredient wasn't found in the outlet inventory.",
        );
      }
      const usedQty = roundQty(rawUsedQty);
      if (usedQty <= 0) continue;

      const balanceAfter = normalizeZero(roundQty(ing.current_stock - usedQty));
      const totalCost = Math.round((usedQty * ing.wac_cost_micros) / 1000);

      updateStock.run(balanceAfter, ingredientId, outletId);
      insertMovement.run(
        randomUUID(),
        outletId,
        ingredientId,
        -usedQty,
        balanceAfter,
        ing.wac_cost_micros,
        totalCost === 0 ? 0 : totalCost,
        orderId,
        `Penjualan ${orderRow.order_number}`,
        actorId,
      );

      if (balanceAfter < -STOCK_EPSILON) {
        hasStockAnomaly = true;
        negativeStockIngredients.push({
          ingredientId,
          name: ing.name,
          balanceAfter,
          baseUnit: ing.base_unit,
        });
      }
    }

    // Persist COGS snapshots on order_items and orders
    const updateItemCogs = db.prepare(
      `UPDATE order_items SET unit_cogs_snapshot = ? WHERE id = ? AND outlet_id = ?`,
    );
    for (const [itemId, unitCogs] of unitCogsByItemId) {
      updateItemCogs.run(unitCogs, itemId, outletId);
    }

    db.prepare(
      `UPDATE orders
       SET status = 'PAID',
           total_cogs_snapshot = ?,
           paid_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(totalOrderCogsRp, orderId, outletId);

    // Record coupon usage atomically if a coupon was applied
    if (orderRow.coupon_id) {
      const couponUpdate = options?.allowCouponQuotaOverflow
        ? db
            .prepare(
              `UPDATE coupons
               SET used_count = used_count + 1, updated_at = datetime('now')
               WHERE id = ? AND outlet_id = ?`,
            )
            .run(orderRow.coupon_id, outletId)
        : db
            .prepare(
              `UPDATE coupons
               SET used_count = used_count + 1, updated_at = datetime('now')
               WHERE id = ? AND outlet_id = ? AND (quota IS NULL OR used_count < quota)`,
            )
            .run(orderRow.coupon_id, outletId);
      if (couponUpdate.changes !== 1) {
        throw new OrderError(
          409,
          'COUPON_QUOTA_EXCEEDED',
          "This coupon's quota is used up.",
        );
      }
      db.prepare(
        `INSERT INTO coupon_usages (id, outlet_id, coupon_id, order_id, discount_amount)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        outletId,
        orderRow.coupon_id,
        orderId,
        orderRow.discount_amount,
      );
    }

    // QR table orders still mark their table OCCUPIED (released from the QR queue). Cashier
    // dine-in orders use stand numbers and never change a table's status.
    if (
      orderRow.source === 'QR' &&
      orderRow.order_type === 'DINE_IN' &&
      orderRow.table_id
    ) {
      db.prepare(
        `UPDATE tables SET status = 'OCCUPIED', updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(orderRow.table_id, outletId);
    }

    // Split into BAR / KITCHEN KDS tickets (skip NONE and skip combo parents with children)
    const ticketItemsByStation = new Map<'BAR' | 'KITCHEN', KdsTicketItem[]>();
    for (const item of itemRows) {
      const hasChildren = (childrenByParent.get(item.id)?.length ?? 0) > 0;
      if (hasChildren) {
        continue;
      }
      if (item.station !== 'BAR' && item.station !== 'KITCHEN') {
        continue;
      }
      const parentItem = item.combo_parent_item_id
        ? itemById.get(item.combo_parent_item_id)
        : undefined;
      const comboParentName = parentItem ? parentItem.product_name_snapshot : null;
      const displayName = comboParentName
        ? `${item.product_name_snapshot} [Combo ${comboParentName}]`
        : item.product_name_snapshot;
      const variantNames = (variantsByItem.get(item.id) ?? []).map(
        (v) => v.variant_name_snapshot,
      );
      const list = ticketItemsByStation.get(item.station) ?? [];
      list.push({
        orderItemId: item.id,
        productName: item.product_name_snapshot,
        displayName,
        comboParentName,
        qty: item.quantity,
        variants: variantNames,
        notes: item.notes,
      });
      ticketItemsByStation.set(item.station, list);
    }

    const kdsTickets: KdsTicketRecord[] = [];
    const insertTicket = db.prepare(
      `INSERT INTO kds_tickets (id, outlet_id, order_id, kds_station, kds_status, items_json)
       VALUES (?, ?, ?, ?, 'QUEUED', ?)`,
    );
    for (const station of ['BAR', 'KITCHEN'] as const) {
      const ticketItems = ticketItemsByStation.get(station);
      if (!ticketItems || ticketItems.length === 0) continue;
      const ticketId = randomUUID();
      insertTicket.run(
        ticketId,
        outletId,
        orderId,
        station,
        JSON.stringify(ticketItems),
      );
      const row = db
        .prepare('SELECT * FROM kds_tickets WHERE id = ? AND outlet_id = ?')
        .get(ticketId, outletId) as unknown as KdsTicketRow;
      kdsTickets.push(toKdsTicketRecord(row));
    }

    // Queue print jobs according to outlets.printer_config_json (default enabled)
    const outletRow = db
      .prepare('SELECT name, printer_config_json FROM outlets WHERE id = ?')
      .get(outletId) as { name: string; printer_config_json: string } | undefined;
    const printerConfig = parseJsonObject(outletRow?.printer_config_json ?? '{}');

    const hydratedOrder = getOrderById(db, outletId, orderId);
    const printJobs: PrintJobRecord[] = [];
    const insertPrintJob = db.prepare(
      `INSERT INTO print_jobs (id, outlet_id, order_id, shift_id, target, payload_json, status, attempts)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 0)`,
    );

    if (isPrinterTargetEnabled(printerConfig, 'RECEIPT')) {
      const jobId = randomUUID();
      const receiptPayload = {
        outletName: outletRow?.name ?? '',
        orderId: hydratedOrder.id,
        orderNumber: hydratedOrder.orderNumber,
        orderType: hydratedOrder.orderType,
        deliveryChannel: hydratedOrder.deliveryChannel,
        customerName: hydratedOrder.customerName,
        tableId: hydratedOrder.tableId,
        items: hydratedOrder.items.filter((i) => i.comboParentItemId === null).map((i) => ({
          name: i.productName,
          qty: i.qty,
          unitPriceRp: i.unitPriceRp,
          lineTotalRp: i.lineTotalRp,
          variants: i.variants.map((v) => v.name),
          notes: i.notes,
        })),
        subtotalRp: hydratedOrder.subtotalRp,
        discountRp: hydratedOrder.discountRp,
        serviceChargeRp: hydratedOrder.serviceChargeRp,
        taxRp: hydratedOrder.taxRp,
        totalRp: hydratedOrder.totalRp,
        payments: hydratedOrder.payments.map((p) => ({
          method: p.method,
          amountRp: p.amountRp,
          cashReceivedRp: p.cashReceivedRp,
          cashChangeRp: p.cashChangeRp,
        })),
      };
      insertPrintJob.run(
        jobId,
        outletId,
        orderId,
        hydratedOrder.shiftId,
        'RECEIPT',
        JSON.stringify(receiptPayload),
      );
      const jobRow = db
        .prepare('SELECT * FROM print_jobs WHERE id = ? AND outlet_id = ?')
        .get(jobId, outletId) as unknown as PrintJobRow;
      printJobs.push(toPrintJobRecord(jobRow));
    }

    for (const ticket of kdsTickets) {
      if (!isPrinterTargetEnabled(printerConfig, ticket.station)) {
        continue;
      }
      const jobId = randomUUID();
      const stationPayload = {
        orderId: hydratedOrder.id,
        orderNumber: hydratedOrder.orderNumber,
        orderType: hydratedOrder.orderType,
        station: ticket.station,
        tableId: hydratedOrder.tableId,
        customerName: hydratedOrder.customerName,
        items: ticket.items,
      };
      insertPrintJob.run(
        jobId,
        outletId,
        orderId,
        hydratedOrder.shiftId,
        ticket.station,
        JSON.stringify(stationPayload),
      );
      const jobRow = db
        .prepare('SELECT * FROM print_jobs WHERE id = ? AND outlet_id = ?')
        .get(jobId, outletId) as unknown as PrintJobRow;
      printJobs.push(toPrintJobRecord(jobRow));
    }

    // Recompute product & variant availability (`Auto-Habis`)
    recomputeProductAvailabilityForOutlet(db, outletId);

    const result: PaidOrderResult = {
      order: hydratedOrder,
      kdsTickets,
      printJobs,
      hasStockAnomaly,
      negativeStockIngredients,
    };

    afterCommit(db, () => {
      const hub = getRealtimeHub(db);
      if (!hub) return;
      const orderPayload = {
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        status: result.order.status,
        tableId: result.order.tableId,
        queueNumber: result.order.queueNumber,
        updatedAt: result.order.updatedAt,
      };
      hub.publish(outletId, 'pos', 'order.updated', orderPayload);
      hub.publish(
        outletId,
        `order:${result.order.id}`,
        'order.updated',
        orderPayload,
      );
      for (const ticket of result.kdsTickets) {
        hub.publish(outletId, 'kds', 'kds.ticket.created', {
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
      hub.publish(
        outletId,
        'pos',
        'catalog.availability.updated',
        catalogPayload,
      );
      hub.publish(
        outletId,
        'catalog',
        'catalog.availability.updated',
        catalogPayload,
      );
    });

    return result;
  });
}

export function checkoutPosOrder(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  input: CheckoutPosOrderInput,
): PaidOrderResult {
  return withTransaction(db, () => {
    const activeShift = getActiveShift(db, outletId);
    if (!activeShift) {
      throw new OrderError(
        409,
        'NO_ACTIVE_SHIFT',
        'No shift is open right now. Open a shift before taking payment.',
      );
    }

    const ctx = resolveOrderContext(db, outletId, input, {
      strict: true,
      source: 'POS',
    });

    const orderNumber = nextPosOrderNumber(db, outletId);
    let orderId = input.draftId?.trim() || '';

    if (orderId) {
      const existing = db
        .prepare('SELECT id, status FROM orders WHERE id = ? AND outlet_id = ?')
        .get(orderId, outletId) as { id: string; status: OrderStatus } | undefined;
      if (!existing) {
        throw new OrderError(
          404,
          'DRAFT_NOT_FOUND',
          'Draft order not found.',
        );
      }
      if (existing.status !== 'DRAFT') {
        throw new OrderError(
          409,
          'INVALID_ORDER_STATUS',
          'This draft order has already been paid or cancelled.',
        );
      }
      db.prepare('DELETE FROM order_items WHERE outlet_id = ? AND order_id = ?').run(
        outletId,
        orderId,
      );
      db.prepare(
        `UPDATE orders
         SET order_number = ?, order_type = ?, delivery_channel = ?, external_order_ref = ?,
             table_id = ?, stand_number = ?, shift_id = ?, cashier_id = ?, customer_name = ?,
             subtotal = ?, discount_amount = ?, coupon_id = ?,
             service_charge_pct = ?, service_charge_amount = ?,
             tax_pct = ?, tax_amount = ?, total_amount = ?,
             platform_commission_pct = ?, platform_commission_amount = ?,
             notes = ?, updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(
        orderNumber,
        ctx.orderType,
        ctx.deliveryChannel,
        ctx.externalOrderRef,
        ctx.tableId,
        ctx.standNumber,
        activeShift.id,
        userId,
        ctx.customerName,
        ctx.subtotalRp,
        ctx.discountRp,
        ctx.coupon?.id ?? null,
        ctx.serviceChargePct,
        ctx.serviceChargeRp,
        ctx.taxPct,
        ctx.taxRp,
        ctx.totalRp,
        ctx.platformCommissionPct,
        ctx.platformCommissionRp,
        ctx.notes,
        orderId,
        outletId,
      );
    } else {
      orderId = randomUUID();
      db.prepare(
        `INSERT INTO orders (
           id, outlet_id, order_number, offline_client_id, source, order_type,
           delivery_channel, external_order_ref, table_id, stand_number, shift_id, cashier_id,
           customer_name, status, subtotal, discount_amount, coupon_id,
           service_charge_pct, service_charge_amount, tax_pct, tax_amount,
           total_amount, platform_commission_pct, platform_commission_amount,
           total_cogs_snapshot, notes
         ) VALUES (?, ?, ?, NULL, 'POS', ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      ).run(
        orderId,
        outletId,
        orderNumber,
        ctx.orderType,
        ctx.deliveryChannel,
        ctx.externalOrderRef,
        ctx.tableId,
        ctx.standNumber,
        activeShift.id,
        userId,
        ctx.customerName,
        ctx.subtotalRp,
        ctx.discountRp,
        ctx.coupon?.id ?? null,
        ctx.serviceChargePct,
        ctx.serviceChargeRp,
        ctx.taxPct,
        ctx.taxRp,
        ctx.totalRp,
        ctx.platformCommissionPct,
        ctx.platformCommissionRp,
        ctx.notes,
      );
    }

    insertPreparedOrderItems(db, outletId, orderId, ctx.items);
    validateAndInsertPayments(
      db,
      outletId,
      orderId,
      userId,
      ctx.totalRp,
      input.payments,
      VALID_PAYMENT_METHODS,
    );

    return finalizeOrderToPaid(db, outletId, orderId, {
      allowNegativeStock: false,
      confirmedByUserId: userId,
    });
  });
}

export function syncOfflineOrders(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  batch: OfflineOrderPayload[],
): SyncResult[] {
  const results: SyncResult[] = [];

  for (const payload of batch) {
    const offlineClientId =
      typeof payload.offlineClientId === 'string'
        ? payload.offlineClientId.trim()
        : '';
    const localOrderNumber =
      typeof payload.localOrderNumber === 'string'
        ? payload.localOrderNumber.trim()
        : '';

    if (!offlineClientId) {
      results.push({
        offlineClientId,
        localOrderNumber,
        ok: false,
        duplicate: false,
        hasStockAnomaly: false,
        error: 'An offline transaction ID (offlineClientId) is required.',
        code: 'VALIDATION_ERROR',
      });
      continue;
    }

    try {
      const result = withTransaction(db, (): SyncResult => {
        // RF-2.1: Idempotency check by (outlet_id, offline_client_id)
        const existing = db
          .prepare(
            'SELECT id FROM orders WHERE outlet_id = ? AND offline_client_id = ?',
          )
          .get(outletId, offlineClientId) as { id: string } | undefined;

        if (existing) {
          const existingOrder = getOrderById(db, outletId, existing.id);
          const anomalyRow = db
            .prepare(
              `SELECT 1 FROM stock_movements
               WHERE outlet_id = ? AND reference_type = 'ORDER'
                 AND reference_id = ? AND balance_after < ?
               LIMIT 1`,
            )
            .get(outletId, existing.id, -STOCK_EPSILON);
          return {
            offlineClientId,
            localOrderNumber: localOrderNumber || existingOrder.orderNumber,
            ok: true,
            duplicate: true,
            orderId: existingOrder.id,
            orderNumber: existingOrder.orderNumber,
            order: existingOrder,
            hasStockAnomaly: Boolean(anomalyRow),
            hasPricingDrift:
              existingOrder.notes.includes('[SELISIH_SINKRON:') ||
              existingOrder.notes.includes('[HARGA_OFFLINE_BERBEDA:'),
          };
        }

        // Enforce offline payment boundary before creating any rows
        for (const p of payload.payments ?? []) {
          if (!VALID_PAYMENT_METHODS.has(p.method)) {
            throw new OrderError(
              400,
              'INVALID_PAYMENT_METHOD',
              'Invalid payment method.',
            );
          }
          if (!OFFLINE_ALLOWED_PAYMENT_METHODS.has(p.method)) {
            throw new OrderError(
              400,
              'OFFLINE_PAYMENT_NOT_ALLOWED',
              "QRIS/transfer payment isn't available offline. Use cash, EDC card, or a delivery app settlement.",
            );
          }
        }

        const activeShift = getActiveShift(db, outletId);
        const parsedCreatedAtMs = Date.parse(payload.createdAt);
        const referenceTimeMs = Number.isFinite(parsedCreatedAtMs)
          ? parsedCreatedAtMs
          : Date.now();
        const ctx = resolveOrderContext(db, outletId, payload, {
          strict: true,
          source: 'POS',
          isOfflineSync: true,
          referenceTimeMs,
        });

        const orderId = randomUUID();
        const orderNumber = resolveUniqueOfflineOrderNumber(
          db,
          outletId,
          localOrderNumber,
          offlineClientId,
        );
        const createdAtSql = normalizeOptionalCreatedAt(payload.createdAt);

        if (createdAtSql) {
          db.prepare(
            `INSERT INTO orders (
               id, outlet_id, order_number, offline_client_id, source, order_type,
               delivery_channel, external_order_ref, table_id, stand_number, shift_id, cashier_id,
               customer_name, status, subtotal, discount_amount, coupon_id,
               service_charge_pct, service_charge_amount, tax_pct, tax_amount,
               total_amount, platform_commission_pct, platform_commission_amount,
               total_cogs_snapshot, notes, created_at, updated_at
             ) VALUES (?, ?, ?, ?, 'POS', ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, datetime('now'))`,
          ).run(
            orderId,
            outletId,
            orderNumber,
            offlineClientId,
            ctx.orderType,
            ctx.deliveryChannel,
            ctx.externalOrderRef,
            ctx.tableId,
            ctx.standNumber,
            activeShift?.id ?? null,
            userId,
            ctx.customerName,
            ctx.subtotalRp,
            ctx.discountRp,
            ctx.coupon?.id ?? null,
            ctx.serviceChargePct,
            ctx.serviceChargeRp,
            ctx.taxPct,
            ctx.taxRp,
            ctx.totalRp,
            ctx.platformCommissionPct,
            ctx.platformCommissionRp,
            ctx.notes,
            createdAtSql,
          );
        } else {
          db.prepare(
            `INSERT INTO orders (
               id, outlet_id, order_number, offline_client_id, source, order_type,
               delivery_channel, external_order_ref, table_id, stand_number, shift_id, cashier_id,
               customer_name, status, subtotal, discount_amount, coupon_id,
               service_charge_pct, service_charge_amount, tax_pct, tax_amount,
               total_amount, platform_commission_pct, platform_commission_amount,
               total_cogs_snapshot, notes
             ) VALUES (?, ?, ?, ?, 'POS', ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
          ).run(
            orderId,
            outletId,
            orderNumber,
            offlineClientId,
            ctx.orderType,
            ctx.deliveryChannel,
            ctx.externalOrderRef,
            ctx.tableId,
            ctx.standNumber,
            activeShift?.id ?? null,
            userId,
            ctx.customerName,
            ctx.subtotalRp,
            ctx.discountRp,
            ctx.coupon?.id ?? null,
            ctx.serviceChargePct,
            ctx.serviceChargeRp,
            ctx.taxPct,
            ctx.taxRp,
            ctx.totalRp,
            ctx.platformCommissionPct,
            ctx.platformCommissionRp,
            ctx.notes,
          );
        }

        insertPreparedOrderItems(db, outletId, orderId, ctx.items);
        const { paymentSumRp, driftRp } = validateAndInsertPayments(
          db,
          outletId,
          orderId,
          userId,
          ctx.totalRp,
          payload.payments,
          OFFLINE_ALLOWED_PAYMENT_METHODS,
          { allowAmountDrift: true },
        );

        if (driftRp !== 0) {
          const driftNote = `[SELISIH_SINKRON: diterima Rp ${paymentSumRp.toLocaleString('id-ID')} vs hitung server Rp ${ctx.totalRp.toLocaleString('id-ID')}]`;
          const nextNotes = ctx.notes ? `${ctx.notes} | ${driftNote}` : driftNote;
          db.prepare(
            `UPDATE orders SET notes = ?, updated_at = datetime('now')
             WHERE id = ? AND outlet_id = ?`,
          ).run(nextNotes, orderId, outletId);
        }

        const finalized = finalizeOrderToPaid(db, outletId, orderId, {
          allowNegativeStock: true,
          allowCouponQuotaOverflow: true,
          confirmedByUserId: userId,
        });

        const hasPricingDrift = driftRp !== 0 || ctx.hasCatalogPriceDrift;
        const pricingDriftRp = ctx.hasCatalogPriceDrift
          ? paymentSumRp - ctx.serverTotalRp
          : driftRp;

        return {
          offlineClientId,
          localOrderNumber: localOrderNumber || finalized.order.orderNumber,
          ok: true,
          duplicate: false,
          orderId: finalized.order.id,
          orderNumber: finalized.order.orderNumber,
          order: finalized.order,
          hasStockAnomaly: finalized.hasStockAnomaly,
          negativeStockIngredients: finalized.negativeStockIngredients,
          hasPricingDrift,
          pricingDriftRp,
        };
      });
      results.push(result);
    } catch (err) {
      if (err instanceof OrderError) {
        results.push({
          offlineClientId,
          localOrderNumber,
          ok: false,
          duplicate: false,
          hasStockAnomaly: false,
          error: err.userMessage,
          code: err.code,
        });
      } else {
        throw err;
      }
    }
  }

  return results;
}

/**
 * Full-order Void & Refund (RF-2.3 cross-shift safe):
 * Never mutates payments.status or orders.shift_id so closed shift summaries remain
 * immutable. CASH refunds require an active open shift and reduce its expected cash.
 */
export function voidAndRefundOrder(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  orderId: string,
  input: VoidRefundOrderInput,
): VoidRefundResult {
  const cleanReason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!cleanReason) {
    throw new OrderError(
      400,
      'VALIDATION_ERROR',
      'Enter a void/refund reason.',
    );
  }
  if (cleanReason.length > 500) {
    throw new OrderError(
      400,
      'VALIDATION_ERROR',
      'The void/refund reason can be at most 500 characters.',
    );
  }
  if (input.restockDecision !== 'RESTOCK' && input.restockDecision !== 'WASTE') {
    throw new OrderError(
      400,
      'VALIDATION_ERROR',
      'The stock decision must be RESTOCK or WASTE.',
    );
  }
  if (!VALID_PAYMENT_METHODS.has(input.refundMethod)) {
    throw new OrderError(
      400,
      'INVALID_PAYMENT_METHOD',
      'Invalid refund method.',
    );
  }

  const pinResult = verifyOwnerPin(db, outletId, input.ownerPin);
  if (!pinResult.valid || !pinResult.ownerId) {
    throw new OrderError(
      401,
      'INVALID_OWNER_PIN',
      'Invalid owner PIN.',
    );
  }
  const approvedByOwnerId = pinResult.ownerId;

  return withTransaction(db, () => {
    const orderRow = db
      .prepare('SELECT * FROM orders WHERE id = ? AND outlet_id = ?')
      .get(orderId, outletId) as unknown as OrderRow | undefined;
    if (!orderRow) {
      throw new OrderError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }

    const existingRefund = db
      .prepare('SELECT id FROM refunds WHERE order_id = ? AND outlet_id = ?')
      .get(orderId, outletId) as { id: string } | undefined;
    if (
      existingRefund ||
      orderRow.status === 'REFUNDED' ||
      orderRow.status === 'VOIDED'
    ) {
      throw new OrderError(
        409,
        'ALREADY_REFUNDED',
        'This order has already been voided or refunded.',
      );
    }

    if (!REFUNDABLE_STATUSES.has(orderRow.status)) {
      throw new OrderError(
        409,
        'INVALID_ORDER_STATUS',
        'Only paid orders can be voided or refunded.',
      );
    }

    const isZeroAmount = orderRow.total_amount === 0;
    let refundId: string | null = null;
    let refundShiftId: string | null = null;

    if (isZeroAmount) {
      // Rp0 orders (RF-2.4) cannot be inserted into refunds (CHECK amount > 0);
      // transition directly to VOIDED without requiring an active cash shift.
      const voidNote = `[VOID: ${cleanReason} (${input.restockDecision})]`;
      const baseNotes = (orderRow.notes ?? '').trim();
      const nextNotes = baseNotes ? `${baseNotes} | ${voidNote}` : voidNote;
      db.prepare(
        `UPDATE orders SET status = 'VOIDED', notes = ?, updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(nextNotes, orderId, outletId);
    } else {
      const activeShift = getActiveShift(db, outletId);
      if (input.refundMethod === 'CASH' && !activeShift) {
        throw new OrderError(
          409,
          'NO_ACTIVE_SHIFT',
          'No shift is open right now. Open a shift first for a cash refund.',
        );
      }
      refundShiftId = activeShift?.id ?? null;

      refundId = randomUUID();
      db.prepare(
        `INSERT INTO refunds (
           id, outlet_id, order_id, refund_shift_id, refund_method, amount,
           reason, restock_decision, approved_by_user_id, processed_by_user_id, refunded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      ).run(
        refundId,
        outletId,
        orderId,
        refundShiftId,
        input.refundMethod,
        orderRow.total_amount,
        cleanReason,
        input.restockDecision,
        approvedByOwnerId,
        userId,
      );

      // Preserve orders.shift_id and payments.status so closed shift history stays immutable (RF-2.3)
      db.prepare(
        `UPDATE orders SET status = 'REFUNDED', updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(orderId, outletId);
    }

    // Cancel open KDS tickets (QUEUED or PREPARING)
    const cancelledTickets = db
      .prepare(
        `SELECT id, kds_station FROM kds_tickets
         WHERE order_id = ? AND outlet_id = ? AND kds_status IN ('QUEUED', 'PREPARING')`,
      )
      .all(orderId, outletId) as Array<{
      id: string;
      kds_station: 'BAR' | 'KITCHEN';
    }>;

    db.prepare(
      `DELETE FROM kds_tickets
       WHERE order_id = ? AND outlet_id = ? AND kds_status IN ('QUEUED', 'PREPARING')`,
    ).run(orderId, outletId);

    const stockRefId = refundId ?? orderId;
    const saleMovements = db
      .prepare(
        `SELECT ingredient_id, qty_delta, unit_cost_micros, total_cost
         FROM stock_movements
         WHERE outlet_id = ? AND reference_type = 'ORDER'
           AND reference_id = ? AND movement_type = 'SALE'`,
      )
      .all(outletId, orderId) as unknown as SaleMovementRow[];

    if (input.restockDecision === 'RESTOCK') {
      const updateStock = db.prepare(
        `UPDATE ingredients SET current_stock = ?, updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      );
      const insertRestock = db.prepare(
        `INSERT INTO stock_movements (
           id, outlet_id, ingredient_id, movement_type, qty_delta, balance_after,
           unit_cost_micros, total_cost, reference_type, reference_id, notes, user_id
         ) VALUES (?, ?, ?, 'VOID_RESTOCK', ?, ?, ?, ?, 'ORDER_REFUND', ?, ?, ?)`,
      );
      for (const mv of saleMovements) {
        const restoreQty = roundQty(Math.abs(mv.qty_delta));
        if (restoreQty <= 0) continue;
        const ing = db
          .prepare('SELECT current_stock FROM ingredients WHERE id = ? AND outlet_id = ?')
          .get(mv.ingredient_id, outletId) as { current_stock: number } | undefined;
        if (!ing) continue;
        const nextBalance = normalizeZero(roundQty(ing.current_stock + restoreQty));
        updateStock.run(nextBalance, mv.ingredient_id, outletId);
        insertRestock.run(
          randomUUID(),
          outletId,
          mv.ingredient_id,
          restoreQty,
          nextBalance,
          mv.unit_cost_micros,
          mv.total_cost,
          stockRefId,
          cleanReason,
          userId,
        );
      }
      recomputeProductAvailabilityForOutlet(db, outletId);
    } else {
      const insertWaste = db.prepare(
        `INSERT INTO stock_movements (
           id, outlet_id, ingredient_id, movement_type, qty_delta, balance_after,
           unit_cost_micros, total_cost, reference_type, reference_id, notes, user_id
         ) VALUES (?, ?, ?, 'WASTE', 0, ?, ?, ?, 'VOID_WASTE', ?, ?, ?)`,
      );
      for (const mv of saleMovements) {
        const ing = db
          .prepare('SELECT current_stock FROM ingredients WHERE id = ? AND outlet_id = ?')
          .get(mv.ingredient_id, outletId) as { current_stock: number } | undefined;
        if (!ing) continue;
        insertWaste.run(
          randomUUID(),
          outletId,
          mv.ingredient_id,
          ing.current_stock,
          mv.unit_cost_micros,
          mv.total_cost,
          stockRefId,
          cleanReason,
          userId,
        );
      }
    }

    const scheduleVoidRefundEvents = (
      status: 'VOIDED' | 'REFUNDED',
      updatedAt: string,
    ): void => {
      afterCommit(db, () => {
        const hub = getRealtimeHub(db);
        if (!hub) return;
        const orderPayload = {
          orderId,
          orderNumber: orderRow.order_number,
          status,
          tableId: orderRow.table_id,
          updatedAt,
        };
        hub.publish(outletId, 'pos', 'order.updated', orderPayload);
        hub.publish(outletId, `order:${orderId}`, 'order.updated', orderPayload);
        if (cancelledTickets.length > 0) {
          for (const ticket of cancelledTickets) {
            hub.publish(outletId, 'kds', 'kds.ticket.updated', {
              ticketId: ticket.id,
              orderId,
              orderNumber: orderRow.order_number,
              station: ticket.kds_station,
              cancelled: true,
              updatedAt,
            });
          }
        } else {
          hub.publish(outletId, 'kds', 'kds.ticket.updated', {
            orderId,
            orderNumber: orderRow.order_number,
            status,
            cancelled: true,
            updatedAt,
          });
        }
        if (input.restockDecision === 'RESTOCK') {
          const catalogPayload = {
            reason: 'VOID_RESTOCK',
            orderId,
            updatedAt,
          };
          hub.publish(
            outletId,
            'pos',
            'catalog.availability.updated',
            catalogPayload,
          );
          hub.publish(
            outletId,
            'catalog',
            'catalog.availability.updated',
            catalogPayload,
          );
        }
      });
    };

    if (isZeroAmount || !refundId) {
      const nowIso = new Date().toISOString();
      scheduleVoidRefundEvents('VOIDED', nowIso);
      return {
        id: null,
        outletId,
        orderId,
        orderStatus: 'VOIDED',
        refundShiftId: null,
        refundMethod: input.refundMethod,
        amountRp: 0,
        reason: cleanReason,
        restockDecision: input.restockDecision,
        approvedByUserId: approvedByOwnerId,
        processedByUserId: userId,
        refundedAt: nowIso,
        createdAt: nowIso,
      };
    }

    const row = db
      .prepare('SELECT * FROM refunds WHERE id = ? AND outlet_id = ?')
      .get(refundId, outletId) as unknown as RefundRow;
    const record = toRefundRecord(row);
    scheduleVoidRefundEvents('REFUNDED', record.refundedAt);
    return { ...record, orderStatus: 'REFUNDED' };
  });
}
