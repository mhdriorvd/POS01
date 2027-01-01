import type { DatabaseSync } from 'node:sqlite';
import type {
  IngredientType,
  OrderStatus,
  OrderType,
  PaymentMethod,
  ProductType,
} from '../../shared/types';
import { parseUtcTimestampMs } from './paymentProvider';
import { getActiveShift, getShiftSummary, type ShiftSummary } from './shiftService';

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const PAID_ORDER_STATUSES: ReadonlyArray<OrderStatus> = [
  'PAID',
  'IN_PROGRESS',
  'READY',
  'COMPLETED',
  'VOIDED',
  'REFUNDED',
];

const ALL_PAYMENT_METHODS: ReadonlyArray<PaymentMethod> = [
  'CASH',
  'QRIS_POS',
  'QRIS_TABLE',
  'CARD',
  'TRANSFER',
  'GOFOOD_SETTLEMENT',
  'GRABFOOD_SETTLEMENT',
  'SHOPEEFOOD_SETTLEMENT',
];

export type ReportExportType =
  | 'orders'
  | 'products'
  | 'inventory'
  | 'waste'
  | 'shifts';

export class ReportError extends Error {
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
    this.name = 'ReportError';
    this.status = status;
    this.code = code;
    this.userMessage = userMessage;
  }
}

export interface ReportDateRangeInput {
  fromIso?: string;
  toIso?: string;
}

export interface ResolvedReportDateRange {
  fromIso: string;
  toIso: string;
  fromMs: number;
  toMs: number;
  dateSlug: string;
}

export interface ChannelBreakdownEntry {
  orderCount: number;
  subtotalRp: number;
  totalRp: number;
}

export interface HourlyOrderBucket {
  hour: number;
  label: string;
  count: number;
  totalRp: number;
}

export interface DailyBucket {
  /** WIB calendar day as a `YYYY-MM-DD` slug. */
  date: string;
  orderCount: number;
  totalRp: number;
}

export interface CategorySales {
  /** `null` groups items whose menu has no category (or no menu at all, like a custom line). */
  categoryId: string | null;
  categoryName: string | null;
  sortOrder: number | null;
  qtySold: number;
  /** Sum of top-level `line_total` of paid orders; refunds are not subtracted. */
  itemSalesRp: number;
}

export interface FinancialSummary {
  fromIso: string;
  toIso: string;
  orderCount: number;
  refundCount: number;
  grossSalesRp: number;
  discountRp: number;
  refundsRp: number;
  refundedNetSubtotalRp: number;
  ojolCommissionRp: number;
  netSalesRp: number;
  serviceChargeRp: number;
  taxRp: number;
  totalCogsRp: number;
  grossProfitRp: number;
  grossMarginPct: number;
  byPaymentMethod: Record<PaymentMethod, number>;
  byOrderType: Record<OrderType, ChannelBreakdownEntry>;
  bySource: Record<'POS' | 'QR', ChannelBreakdownEntry>;
  hourlyOrderCounts: HourlyOrderBucket[];
  dailyBuckets: DailyBucket[];
  paymentMethodCounts: Record<PaymentMethod, number>;
  salesByCategory: CategorySales[];
}

export interface ProductPerformanceItem {
  productId: string | null;
  productName: string;
  productType: ProductType | 'CUSTOM';
  qtySold: number;
  grossSalesRp: number;
  totalCogsRp: number;
  grossProfitRp: number;
  marginPct: number;
}

export interface ProductPerformanceReport {
  fromIso: string;
  toIso: string;
  items: ProductPerformanceItem[];
}

export interface LowStockItem {
  id: string;
  sku: string;
  name: string;
  ingredientType: IngredientType;
  baseUnit: string;
  currentStock: number;
  minStock: number;
  deficitQty: number;
  wacCostMicros: number;
}

export interface IngredientValuationItem {
  id: string;
  sku: string;
  name: string;
  ingredientType: IngredientType;
  baseUnit: string;
  currentStock: number;
  minStock: number;
  wacCostMicros: number;
  valuationRp: number;
}

export interface WasteReportItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  qtyLost: number;
  unitCostMicros: number;
  totalCostRp: number;
  notes: string;
  userName: string | null;
  createdAt: string;
}

export interface OpnameReportItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  systemQty: number;
  actualQty: number;
  diffQty: number;
  reason: string;
  userName: string | null;
  createdAt: string;
}

export interface BatchProductionReportItem {
  id: string;
  subRecipeIngredientId: string;
  subRecipeName: string;
  baseUnit: string;
  batchMultiplier: number;
  theoreticalYield: number;
  actualYield: number;
  totalCostRp: number;
  unitCostMicros: number;
  notes: string;
  userName: string | null;
  createdAt: string;
}

export interface InventoryReport {
  fromIso: string;
  toIso: string;
  lowStockItems: LowStockItem[];
  totalInventoryValuationRp: number;
  ingredientsValuation: IngredientValuationItem[];
  wasteSummary: {
    totalEvents: number;
    totalCostRp: number;
    items: WasteReportItem[];
  };
  opnameSummary: {
    totalEvents: number;
    totalAbsDiffQty: number;
    items: OpnameReportItem[];
  };
  batchProductions: BatchProductionReportItem[];
}

export interface ShiftReport {
  fromIso: string;
  toIso: string;
  activeShift: ShiftSummary | null;
  shifts: ShiftSummary[];
}

/** One paid order taken back: a refund row, or an Rp0 order voided without one. */
export interface VoidRefundEntry {
  orderId: string;
  orderNumber: string;
  /** `VOID` is an Rp0 order (nothing to pay back), `REFUND` returned money. */
  kind: 'VOID' | 'REFUND';
  amountRp: number;
  /** How the money went back. `null` for a void, which returned nothing. */
  refundMethod: PaymentMethod | null;
  reason: string;
  restockDecision: 'RESTOCK' | 'WASTE';
  /** The owner whose PIN approved it. `null` for a void, which does not record it. */
  approvedByName: string | null;
  processedByName: string | null;
  /** When it happened, as stored (UTC `YYYY-MM-DD HH:MM:SS`). */
  at: string;
}

export interface VoidRefundReport {
  fromIso: string;
  toIso: string;
  /** Newest first. */
  entries: VoidRefundEntry[];
  /** Money paid back in the range. Voids add nothing. */
  totalRefundedRp: number;
}

interface PaidOrderRow {
  id: string;
  order_number: string;
  source: 'POS' | 'QR';
  order_type: OrderType;
  delivery_channel: string | null;
  customer_name: string;
  status: OrderStatus;
  subtotal: number;
  discount_amount: number;
  manual_discount_amount: number;
  service_charge_amount: number;
  tax_amount: number;
  total_amount: number;
  platform_commission_amount: number;
  notes: string;
  paid_at: string;
}

interface RefundRow {
  order_id: string;
  refund_method: PaymentMethod;
  amount: number;
  restock_decision: 'RESTOCK' | 'WASTE';
  refunded_at: string;
  subtotal: number;
  discount_amount: number;
  manual_discount_amount: number;
  service_charge_amount: number;
  tax_amount: number;
  platform_commission_amount: number;
}

interface ZeroOrderRestockRow {
  order_id: string;
  created_at: string;
}

interface PaymentAmountRow {
  order_id: string;
  method: PaymentMethod;
  amount: number;
}

interface TopLevelItemCogsRow {
  order_id: string;
  line_cogs: number;
}

interface CategoryItemRow {
  order_id: string;
  category_id: string | null;
  category_name: string | null;
  category_sort_order: number | null;
  quantity: number;
  line_total: number;
}

interface ProductPerfItemRow {
  order_id: string;
  product_id: string | null;
  product_name_snapshot: string;
  is_custom: number;
  product_type: ProductType | null;
  quantity: number;
  line_total: number;
  unit_cogs_snapshot: number;
}

interface IngredientRow {
  id: string;
  sku: string;
  name: string;
  ingredient_type: IngredientType;
  base_unit: string;
  current_stock: number;
  min_stock: number;
  wac_cost_micros: number;
}

interface WasteRow {
  id: string;
  ingredient_id: string;
  ingredient_name: string;
  base_unit: string;
  qty_delta: number;
  unit_cost_micros: number;
  total_cost: number;
  notes: string;
  user_name: string | null;
  created_at: string;
}

interface OpnameRow {
  id: string;
  ingredient_id: string;
  ingredient_name: string;
  base_unit: string;
  system_qty: number;
  actual_qty: number;
  diff_qty: number;
  reason: string;
  user_name: string | null;
  created_at: string;
}

interface BatchRow {
  id: string;
  sub_recipe_ingredient_id: string;
  sub_recipe_name: string;
  base_unit: string;
  batch_multiplier: number;
  theoretical_yield: number;
  actual_yield: number;
  total_cost: number;
  unit_cost_micros: number;
  notes: string;
  user_name: string | null;
  created_at: string;
}

function roundQty(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function getWibDateSlugFromMs(ms: number): string {
  const shifted = new Date(ms + WIB_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatWibDateTime(raw: string | null | undefined): string {
  const ms = parseUtcTimestampMs(raw);
  if (ms === null) {
    return '';
  }
  const shifted = new Date(ms + WIB_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

function parseReportBoundaryMs(
  raw: string,
  edge: 'start' | 'end',
  label: string,
): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new ReportError(
      400,
      'VALIDATION_ERROR',
      `The ${label} date parameter can't be empty.`,
    );
  }

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      throw new ReportError(
        400,
        'VALIDATION_ERROR',
        `Invalid ${label} date.`,
      );
    }
    const suffix = edge === 'start' ? '00:00:00.000+07:00' : '23:59:59.999+07:00';
    return Date.parse(`${trimmed}T${suffix}`);
  }

  const datePrefixMatch = /^(\d{4})-(\d{2})-(\d{2})[T ]/.exec(trimmed);
  if (!datePrefixMatch) {
    throw new ReportError(
      400,
      'VALIDATION_ERROR',
      `Invalid ${label} date format.`,
    );
  }
  const year = Number(datePrefixMatch[1]);
  const month = Number(datePrefixMatch[2]);
  const day = Number(datePrefixMatch[3]);
  if (!isValidCalendarDate(year, month, day)) {
    throw new ReportError(
      400,
      'VALIDATION_ERROR',
      `Invalid ${label} date.`,
    );
  }

  const parsedMs = parseUtcTimestampMs(trimmed);
  if (parsedMs === null) {
    throw new ReportError(
      400,
      'VALIDATION_ERROR',
      `Invalid ${label} date format.`,
    );
  }
  return parsedMs;
}

export function resolveReportDateRange(
  input: ReportDateRangeInput = {},
  nowMs = Date.now(),
): ResolvedReportDateRange {
  const todayWibSlug = getWibDateSlugFromMs(nowMs);
  const fromMs =
    input.fromIso !== undefined
      ? parseReportBoundaryMs(input.fromIso, 'start', 'start (from)')
      : Date.parse(`${todayWibSlug}T00:00:00.000+07:00`);
  const toMs =
    input.toIso !== undefined
      ? parseReportBoundaryMs(input.toIso, 'end', 'end (to)')
      : Date.parse(`${todayWibSlug}T23:59:59.999+07:00`);

  if (fromMs > toMs) {
    throw new ReportError(
      400,
      'VALIDATION_ERROR',
      "The start date can't be later than the end date.",
    );
  }

  return {
    fromIso: new Date(fromMs).toISOString(),
    toIso: new Date(toMs).toISOString(),
    fromMs,
    toMs,
    dateSlug: getWibDateSlugFromMs(fromMs),
  };
}

function isInRange(rawTs: string | null | undefined, fromMs: number, toMs: number): boolean {
  const ms = parseUtcTimestampMs(rawTs);
  return ms !== null && ms >= fromMs && ms <= toMs;
}

function loadPaidOrdersInRange(
  db: DatabaseSync,
  outletId: string,
  fromMs: number,
  toMs: number,
): PaidOrderRow[] {
  const statusPlaceholders = PAID_ORDER_STATUSES.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT
         id, order_number, source, order_type, delivery_channel, customer_name,
         status, subtotal, discount_amount, manual_discount_amount,
         service_charge_amount, tax_amount, total_amount,
         platform_commission_amount, notes, paid_at
       FROM orders
       WHERE outlet_id = ?
         AND paid_at IS NOT NULL
         AND status IN (${statusPlaceholders})
       ORDER BY paid_at ASC, rowid ASC`,
    )
    .all(outletId, ...PAID_ORDER_STATUSES) as unknown as PaidOrderRow[];

  return rows.filter((row) => isInRange(row.paid_at, fromMs, toMs));
}

function loadTopLevelCogsByOrder(
  db: DatabaseSync,
  outletId: string,
): Map<string, number> {
  // Filter combo_parent_item_id IS NULL so combo child COGS (already rolled up onto the parent) are never double-counted.
  const rows = db
    .prepare(
      `SELECT order_id, COALESCE(SUM(unit_cogs_snapshot * quantity), 0) AS line_cogs
       FROM order_items
       WHERE outlet_id = ?
         AND combo_parent_item_id IS NULL
       GROUP BY order_id`,
    )
    .all(outletId) as unknown as TopLevelItemCogsRow[];

  return new Map(rows.map((row) => [row.order_id, row.line_cogs]));
}

function loadSalesByCategory(
  db: DatabaseSync,
  outletId: string,
  paidOrderIds: Set<string>,
): CategorySales[] {
  if (paidOrderIds.size === 0) {
    return [];
  }
  // Top-level lines only: combo children are already rolled up onto their parent line.
  const rows = db
    .prepare(
      `SELECT
         oi.order_id,
         c.id AS category_id,
         c.name AS category_name,
         c.sort_order AS category_sort_order,
         oi.quantity,
         oi.line_total
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id AND p.outlet_id = oi.outlet_id
       LEFT JOIN categories c ON c.id = p.category_id AND c.outlet_id = p.outlet_id
       WHERE oi.outlet_id = ?
         AND oi.combo_parent_item_id IS NULL`,
    )
    .all(outletId) as unknown as CategoryItemRow[];

  const grouped = new Map<string | null, CategorySales>();
  for (const row of rows) {
    if (!paidOrderIds.has(row.order_id)) {
      continue;
    }
    const entry = grouped.get(row.category_id) ?? {
      categoryId: row.category_id,
      categoryName: row.category_name,
      sortOrder: row.category_sort_order,
      qtySold: 0,
      itemSalesRp: 0,
    };
    entry.qtySold += row.quantity;
    entry.itemSalesRp += row.line_total;
    grouped.set(row.category_id, entry);
  }

  // Catalog order (sort order, then name); items without a category close the list.
  const uncategorised = grouped.get(null);
  grouped.delete(null);
  const categorised = Array.from(grouped.values()).sort(
    (a, b) =>
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
      (a.categoryName ?? '').localeCompare(b.categoryName ?? ''),
  );
  return uncategorised ? [...categorised, uncategorised] : categorised;
}

function emptyPaymentMethodMap(): Record<PaymentMethod, number> {
  return {
    CASH: 0,
    QRIS_POS: 0,
    QRIS_TABLE: 0,
    CARD: 0,
    TRANSFER: 0,
    GOFOOD_SETTLEMENT: 0,
    GRABFOOD_SETTLEMENT: 0,
    SHOPEEFOOD_SETTLEMENT: 0,
  };
}

function emptyBreakdownEntry(): ChannelBreakdownEntry {
  return { orderCount: 0, subtotalRp: 0, totalRp: 0 };
}

export function getFinancialSummary(
  db: DatabaseSync,
  outletId: string,
  range?: ReportDateRangeInput,
): FinancialSummary {
  const resolved = resolveReportDateRange(range);
  const paidOrders = loadPaidOrdersInRange(db, outletId, resolved.fromMs, resolved.toMs);
  const paidOrderIds = new Set(paidOrders.map((o) => o.id));

  let grossSalesRp = 0;
  let discountRp = 0;
  let paidOjolCommissionRp = 0;
  let paidServiceChargeRp = 0;
  let paidTaxRp = 0;

  const byOrderType: Record<OrderType, ChannelBreakdownEntry> = {
    DINE_IN: emptyBreakdownEntry(),
    TAKEAWAY: emptyBreakdownEntry(),
    DELIVERY: emptyBreakdownEntry(),
  };
  const bySource: Record<'POS' | 'QR', ChannelBreakdownEntry> = {
    POS: emptyBreakdownEntry(),
    QR: emptyBreakdownEntry(),
  };
  const hourlyMap = new Map<number, { count: number; totalRp: number }>();
  const dailyMap = new Map<number, { count: number; totalRp: number }>();

  for (const order of paidOrders) {
    grossSalesRp += order.subtotal;
    discountRp += order.discount_amount + order.manual_discount_amount;
    paidOjolCommissionRp += order.platform_commission_amount;
    paidServiceChargeRp += order.service_charge_amount;
    paidTaxRp += order.tax_amount;

    byOrderType[order.order_type].orderCount += 1;
    byOrderType[order.order_type].subtotalRp += order.subtotal;
    byOrderType[order.order_type].totalRp += order.total_amount;

    bySource[order.source].orderCount += 1;
    bySource[order.source].subtotalRp += order.subtotal;
    bySource[order.source].totalRp += order.total_amount;

    const paidMs = parseUtcTimestampMs(order.paid_at);
    if (paidMs !== null) {
      const wibHour = new Date(paidMs + WIB_OFFSET_MS).getUTCHours();
      const bucket = hourlyMap.get(wibHour) ?? { count: 0, totalRp: 0 };
      bucket.count += 1;
      bucket.totalRp += order.total_amount;
      hourlyMap.set(wibHour, bucket);

      const wibDayIndex = Math.floor((paidMs + WIB_OFFSET_MS) / DAY_MS);
      const dayBucket = dailyMap.get(wibDayIndex) ?? { count: 0, totalRp: 0 };
      dayBucket.count += 1;
      dayBucket.totalRp += order.total_amount;
      dailyMap.set(wibDayIndex, dayBucket);
    }
  }

  const byPaymentMethod = emptyPaymentMethodMap();
  const paymentMethodCounts = emptyPaymentMethodMap();
  if (paidOrderIds.size > 0) {
    const paymentRows = db
      .prepare(
        `SELECT order_id, method, amount
         FROM payments
         WHERE outlet_id = ? AND status = 'PAID'`,
      )
      .all(outletId) as unknown as PaymentAmountRow[];

    for (const payment of paymentRows) {
      if (paidOrderIds.has(payment.order_id)) {
        if (ALL_PAYMENT_METHODS.includes(payment.method)) {
          byPaymentMethod[payment.method] += payment.amount;
          paymentMethodCounts[payment.method] += 1;
        }
      }
    }
  }

  // Refunds are attributed to their refunded_at window so closed prior days stay immutable (PRD §8.2 #8).
  // Decompose each full-order refund back into its order components so tax/service/commission reverse cleanly
  // while refundsRp and byPaymentMethod reflect the exact total cash/funds returned.
  const allRefunds = db
    .prepare(
      `SELECT
         r.order_id,
         r.refund_method,
         r.amount,
         r.restock_decision,
         r.refunded_at,
         o.subtotal,
         o.discount_amount,
         o.manual_discount_amount,
         o.service_charge_amount,
         o.tax_amount,
         o.platform_commission_amount
       FROM refunds r
       INNER JOIN orders o ON o.id = r.order_id AND o.outlet_id = r.outlet_id
       WHERE r.outlet_id = ?`,
    )
    .all(outletId) as unknown as RefundRow[];
  const refundsInRange = allRefunds.filter((r) =>
    isInRange(r.refunded_at, resolved.fromMs, resolved.toMs),
  );

  let refundsRp = 0;
  let refundedNetSubtotalRp = 0;
  let refundedServiceChargeRp = 0;
  let refundedTaxRp = 0;
  let refundedOjolCommissionRp = 0;
  const restockedOrderIds = new Set<string>();
  for (const refund of refundsInRange) {
    refundsRp += refund.amount;
    refundedNetSubtotalRp += Math.max(
      0,
      refund.subtotal - refund.discount_amount - refund.manual_discount_amount,
    );
    refundedServiceChargeRp += refund.service_charge_amount;
    refundedTaxRp += refund.tax_amount;
    refundedOjolCommissionRp += refund.platform_commission_amount;
    if (ALL_PAYMENT_METHODS.includes(refund.refund_method)) {
      byPaymentMethod[refund.refund_method] -= refund.amount;
    }
    if (refund.restock_decision === 'RESTOCK') {
      restockedOrderIds.add(refund.order_id);
    }
  }

  // Rp0 VOIDED orders have no row in `refunds` (CHECK amount > 0); detect RESTOCK voids via VOID_RESTOCK movements.
  const zeroOrderRestocks = db
    .prepare(
      `SELECT DISTINCT sm.reference_id AS order_id, sm.created_at
       FROM stock_movements sm
       INNER JOIN orders o ON o.id = sm.reference_id AND o.outlet_id = sm.outlet_id
       WHERE sm.outlet_id = ?
         AND sm.movement_type = 'VOID_RESTOCK'
         AND sm.reference_type = 'ORDER_REFUND'
         AND o.status = 'VOIDED'
         AND o.total_amount = 0`,
    )
    .all(outletId) as unknown as ZeroOrderRestockRow[];
  for (const row of zeroOrderRestocks) {
    if (isInRange(row.created_at, resolved.fromMs, resolved.toMs)) {
      restockedOrderIds.add(row.order_id);
    }
  }

  const cogsByOrder = loadTopLevelCogsByOrder(db, outletId);
  let totalCogsRp = 0;
  for (const order of paidOrders) {
    totalCogsRp += cogsByOrder.get(order.id) ?? 0;
  }
  // WASTE refunds retain COGS because ingredients were consumed/wasted; RESTOCK refunds/voids reverse COGS.
  for (const restockedOrderId of restockedOrderIds) {
    totalCogsRp -= cogsByOrder.get(restockedOrderId) ?? 0;
  }

  const serviceChargeRp = paidServiceChargeRp - refundedServiceChargeRp;
  const taxRp = paidTaxRp - refundedTaxRp;
  const ojolCommissionRp = paidOjolCommissionRp - refundedOjolCommissionRp;
  const netSalesRp = grossSalesRp - discountRp - refundedNetSubtotalRp - ojolCommissionRp;
  const grossProfitRp = netSalesRp - totalCogsRp;
  const grossMarginPct =
    netSalesRp > 0 ? Math.round((grossProfitRp / netSalesRp) * 1000) / 10 : 0;

  const hourlyOrderCounts: HourlyOrderBucket[] =
    paidOrders.length === 0
      ? []
      : Array.from(hourlyMap.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([hour, data]) => ({
            hour,
            label: `${String(hour).padStart(2, '0')}:00`,
            count: data.count,
            totalRp: data.totalRp,
          }));

  // One bucket per WIB calendar day from the range start through the day of `toMs - 1`,
  // so days without orders are present with zeros. An order sitting exactly on the
  // range edge still extends the series to its own day instead of being dropped.
  const dailyBuckets: DailyBucket[] = [];
  if (paidOrders.length > 0) {
    const firstDayIndex = Math.floor((resolved.fromMs + WIB_OFFSET_MS) / DAY_MS);
    let lastDayIndex = Math.max(
      firstDayIndex,
      Math.floor((resolved.toMs - 1 + WIB_OFFSET_MS) / DAY_MS),
    );
    for (const dayIndex of dailyMap.keys()) {
      lastDayIndex = Math.max(lastDayIndex, dayIndex);
    }
    for (let dayIndex = firstDayIndex; dayIndex <= lastDayIndex; dayIndex += 1) {
      const data = dailyMap.get(dayIndex);
      dailyBuckets.push({
        date: getWibDateSlugFromMs(dayIndex * DAY_MS - WIB_OFFSET_MS),
        orderCount: data?.count ?? 0,
        totalRp: data?.totalRp ?? 0,
      });
    }
  }

  return {
    fromIso: resolved.fromIso,
    toIso: resolved.toIso,
    orderCount: paidOrders.length,
    refundCount: refundsInRange.length,
    grossSalesRp,
    discountRp,
    refundsRp,
    refundedNetSubtotalRp,
    ojolCommissionRp,
    netSalesRp,
    serviceChargeRp,
    taxRp,
    totalCogsRp,
    grossProfitRp,
    grossMarginPct,
    byPaymentMethod,
    byOrderType,
    bySource,
    hourlyOrderCounts,
    dailyBuckets,
    paymentMethodCounts,
    salesByCategory: loadSalesByCategory(db, outletId, paidOrderIds),
  };
}

interface ZeroOrderVoidMovementRow {
  order_id: string;
  movement_type: 'VOID_RESTOCK' | 'WASTE';
  created_at: string;
}

function loadZeroOrderVoidIdsInRange(
  db: DatabaseSync,
  outletId: string,
  fromMs: number,
  toMs: number,
): { restockedIds: Set<string>; wastedIds: Set<string> } {
  // Rp0 VOIDED orders have no row in `refunds` (CHECK amount > 0); detect them via stock_movements.
  const rows = db
    .prepare(
      `SELECT DISTINCT sm.reference_id AS order_id, sm.movement_type, sm.created_at
       FROM stock_movements sm
       INNER JOIN orders o ON o.id = sm.reference_id AND o.outlet_id = sm.outlet_id
       WHERE sm.outlet_id = ?
         AND (
           (sm.movement_type = 'VOID_RESTOCK' AND sm.reference_type = 'ORDER_REFUND')
           OR (sm.movement_type = 'WASTE' AND sm.reference_type = 'VOID_WASTE')
         )
         AND o.status = 'VOIDED'
         AND o.total_amount = 0`,
    )
    .all(outletId) as unknown as ZeroOrderVoidMovementRow[];

  const restockedIds = new Set<string>();
  const wastedIds = new Set<string>();
  for (const row of rows) {
    if (!isInRange(row.created_at, fromMs, toMs)) {
      continue;
    }
    if (row.movement_type === 'VOID_RESTOCK') {
      restockedIds.add(row.order_id);
    } else {
      wastedIds.add(row.order_id);
    }
  }
  return { restockedIds, wastedIds };
}

export function getProductPerformance(
  db: DatabaseSync,
  outletId: string,
  range?: ReportDateRangeInput,
): ProductPerformanceReport {
  const resolved = resolveReportDateRange(range);
  const paidOrders = loadPaidOrdersInRange(db, outletId, resolved.fromMs, resolved.toMs);
  const paidOrderIds = new Set(paidOrders.map((o) => o.id));

  // Reverse refunded/voided top-level items in their refund/void window so prior days stay immutable.
  const allRefunds = db
    .prepare(
      `SELECT order_id, restock_decision, refunded_at
       FROM refunds
       WHERE outlet_id = ?`,
    )
    .all(outletId) as unknown as Array<{
    order_id: string;
    restock_decision: 'RESTOCK' | 'WASTE';
    refunded_at: string;
  }>;

  const refundedOrderIds = new Set<string>();
  const restockedOrderIds = new Set<string>();
  for (const refund of allRefunds) {
    if (!isInRange(refund.refunded_at, resolved.fromMs, resolved.toMs)) {
      continue;
    }
    refundedOrderIds.add(refund.order_id);
    if (refund.restock_decision === 'RESTOCK') {
      restockedOrderIds.add(refund.order_id);
    }
  }

  const zeroOrderVoids = loadZeroOrderVoidIdsInRange(
    db,
    outletId,
    resolved.fromMs,
    resolved.toMs,
  );
  for (const orderId of zeroOrderVoids.restockedIds) {
    refundedOrderIds.add(orderId);
    restockedOrderIds.add(orderId);
  }
  for (const orderId of zeroOrderVoids.wastedIds) {
    refundedOrderIds.add(orderId);
  }

  if (paidOrderIds.size === 0 && refundedOrderIds.size === 0) {
    return {
      fromIso: resolved.fromIso,
      toIso: resolved.toIso,
      items: [],
    };
  }

  const itemRows = db
    .prepare(
      `SELECT
         oi.order_id,
         oi.product_id,
         oi.product_name_snapshot,
         oi.is_custom,
         p.product_type,
         oi.quantity,
         oi.line_total,
         oi.unit_cogs_snapshot
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id AND p.outlet_id = oi.outlet_id
       WHERE oi.outlet_id = ?
         AND oi.combo_parent_item_id IS NULL`,
    )
    .all(outletId) as unknown as ProductPerfItemRow[];

  const grouped = new Map<
    string,
    {
      productId: string | null;
      productName: string;
      productType: ProductType | 'CUSTOM';
      qtySold: number;
      grossSalesRp: number;
      totalCogsRp: number;
    }
  >();

  for (const row of itemRows) {
    const isPaid = paidOrderIds.has(row.order_id);
    const isRefunded = refundedOrderIds.has(row.order_id);
    if (!isPaid && !isRefunded) {
      continue;
    }
    const key = row.product_id
      ? `p:${row.product_id}`
      : `c:${row.product_name_snapshot}`;
    const existing = grouped.get(key) ?? {
      productId: row.product_id,
      productName: row.product_name_snapshot,
      productType:
        row.is_custom === 1
          ? 'CUSTOM'
          : (row.product_type ?? 'REGULAR'),
      qtySold: 0,
      grossSalesRp: 0,
      totalCogsRp: 0,
    };
    if (isPaid) {
      existing.qtySold += row.quantity;
      existing.grossSalesRp += row.line_total;
      existing.totalCogsRp += row.unit_cogs_snapshot * row.quantity;
    }
    if (isRefunded) {
      existing.qtySold -= row.quantity;
      existing.grossSalesRp -= row.line_total;
      // WASTE refunds/voids retain COGS because ingredients were consumed/wasted.
      if (restockedOrderIds.has(row.order_id)) {
        existing.totalCogsRp -= row.unit_cogs_snapshot * row.quantity;
      }
    }
    grouped.set(key, existing);
  }

  const items: ProductPerformanceItem[] = Array.from(grouped.values())
    .filter(
      (entry) =>
        entry.qtySold !== 0 ||
        entry.grossSalesRp !== 0 ||
        entry.totalCogsRp !== 0,
    )
    .map((entry) => {
      const grossProfitRp = entry.grossSalesRp - entry.totalCogsRp;
      const marginPct =
        entry.grossSalesRp > 0
          ? Math.round((grossProfitRp / entry.grossSalesRp) * 1000) / 10
          : 0;
      return {
        ...entry,
        grossProfitRp,
        marginPct,
      };
    })
    .sort((a, b) => {
      if (b.qtySold !== a.qtySold) return b.qtySold - a.qtySold;
      if (b.grossSalesRp !== a.grossSalesRp) return b.grossSalesRp - a.grossSalesRp;
      return a.productName.localeCompare(b.productName, 'id');
    });

  return {
    fromIso: resolved.fromIso,
    toIso: resolved.toIso,
    items,
  };
}

export function getInventoryReport(
  db: DatabaseSync,
  outletId: string,
  range?: ReportDateRangeInput,
): InventoryReport {
  const resolved = resolveReportDateRange(range);

  const ingredientRows = db
    .prepare(
      `SELECT
         id, sku, name, ingredient_type, base_unit,
         current_stock, min_stock, wac_cost_micros
       FROM ingredients
       WHERE outlet_id = ? AND is_active = 1
       ORDER BY name ASC`,
    )
    .all(outletId) as unknown as IngredientRow[];

  const ingredientsValuation: IngredientValuationItem[] = ingredientRows.map((row) => ({
    id: row.id,
    sku: row.sku,
    name: row.name,
    ingredientType: row.ingredient_type,
    baseUnit: row.base_unit,
    currentStock: row.current_stock,
    minStock: row.min_stock,
    wacCostMicros: row.wac_cost_micros,
    valuationRp: Math.round((Math.max(0, row.current_stock) * row.wac_cost_micros) / 1000),
  }));

  const totalInventoryValuationRp = ingredientsValuation.reduce(
    (sum, item) => sum + item.valuationRp,
    0,
  );

  const lowStockItems: LowStockItem[] = ingredientRows
    .filter((row) => row.current_stock <= row.min_stock)
    .map((row) => ({
      id: row.id,
      sku: row.sku,
      name: row.name,
      ingredientType: row.ingredient_type,
      baseUnit: row.base_unit,
      currentStock: row.current_stock,
      minStock: row.min_stock,
      deficitQty: Math.max(0, roundQty(row.min_stock - row.current_stock)),
      wacCostMicros: row.wac_cost_micros,
    }))
    .sort((a, b) => {
      if (b.deficitQty !== a.deficitQty) return b.deficitQty - a.deficitQty;
      return a.name.localeCompare(b.name, 'id');
    });

  const wasteRows = db
    .prepare(
      `SELECT
         sm.id, sm.ingredient_id, i.name AS ingredient_name, i.base_unit,
         sm.qty_delta, sm.unit_cost_micros, sm.total_cost, sm.notes,
         u.name AS user_name, sm.created_at
       FROM stock_movements sm
       INNER JOIN ingredients i ON i.id = sm.ingredient_id
       LEFT JOIN users u ON u.id = sm.user_id
       WHERE sm.outlet_id = ? AND sm.movement_type = 'WASTE'
       ORDER BY sm.created_at DESC, sm.rowid DESC`,
    )
    .all(outletId) as unknown as WasteRow[];

  const wasteItems: WasteReportItem[] = wasteRows
    .filter((row) => isInRange(row.created_at, resolved.fromMs, resolved.toMs))
    .map((row) => ({
      id: row.id,
      ingredientId: row.ingredient_id,
      ingredientName: row.ingredient_name,
      baseUnit: row.base_unit,
      qtyLost: roundQty(Math.abs(row.qty_delta)),
      unitCostMicros: row.unit_cost_micros,
      totalCostRp: Math.abs(row.total_cost),
      notes: row.notes,
      userName: row.user_name,
      createdAt: row.created_at,
    }));

  const opnameRows = db
    .prepare(
      `SELECT
         so.id, so.ingredient_id, i.name AS ingredient_name, i.base_unit,
         so.system_qty, so.actual_qty, so.diff_qty, so.reason,
         u.name AS user_name, so.created_at
       FROM stock_opnames so
       INNER JOIN ingredients i ON i.id = so.ingredient_id
       LEFT JOIN users u ON u.id = so.user_id
       WHERE so.outlet_id = ?
       ORDER BY so.created_at DESC, so.rowid DESC`,
    )
    .all(outletId) as unknown as OpnameRow[];

  const opnameItems: OpnameReportItem[] = opnameRows
    .filter((row) => isInRange(row.created_at, resolved.fromMs, resolved.toMs))
    .map((row) => ({
      id: row.id,
      ingredientId: row.ingredient_id,
      ingredientName: row.ingredient_name,
      baseUnit: row.base_unit,
      systemQty: row.system_qty,
      actualQty: row.actual_qty,
      diffQty: row.diff_qty,
      reason: row.reason,
      userName: row.user_name,
      createdAt: row.created_at,
    }));

  const batchRows = db
    .prepare(
      `SELECT
         bp.id, bp.sub_recipe_ingredient_id, i.name AS sub_recipe_name, i.base_unit,
         bp.batch_multiplier, bp.theoretical_yield, bp.actual_yield,
         bp.total_cost, bp.unit_cost_micros, bp.notes,
         u.name AS user_name, bp.created_at
       FROM batch_productions bp
       INNER JOIN ingredients i ON i.id = bp.sub_recipe_ingredient_id
       LEFT JOIN users u ON u.id = bp.user_id
       WHERE bp.outlet_id = ?
       ORDER BY bp.created_at DESC, bp.rowid DESC`,
    )
    .all(outletId) as unknown as BatchRow[];

  const batchProductions: BatchProductionReportItem[] = batchRows
    .filter((row) => isInRange(row.created_at, resolved.fromMs, resolved.toMs))
    .map((row) => ({
      id: row.id,
      subRecipeIngredientId: row.sub_recipe_ingredient_id,
      subRecipeName: row.sub_recipe_name,
      baseUnit: row.base_unit,
      batchMultiplier: row.batch_multiplier,
      theoreticalYield: row.theoretical_yield,
      actualYield: row.actual_yield,
      totalCostRp: row.total_cost,
      unitCostMicros: row.unit_cost_micros,
      notes: row.notes,
      userName: row.user_name,
      createdAt: row.created_at,
    }));

  return {
    fromIso: resolved.fromIso,
    toIso: resolved.toIso,
    lowStockItems,
    totalInventoryValuationRp,
    ingredientsValuation,
    wasteSummary: {
      totalEvents: wasteItems.length,
      totalCostRp: wasteItems.reduce((sum, item) => sum + item.totalCostRp, 0),
      items: wasteItems,
    },
    opnameSummary: {
      totalEvents: opnameItems.length,
      totalAbsDiffQty: roundQty(
        opnameItems.reduce((sum, item) => sum + Math.abs(item.diffQty), 0),
      ),
      items: opnameItems,
    },
    batchProductions,
  };
}

export function getShiftReport(
  db: DatabaseSync,
  outletId: string,
  range?: ReportDateRangeInput,
): ShiftReport {
  const resolved = resolveReportDateRange(range);
  const active = getActiveShift(db, outletId);
  const activeShift = active ? getShiftSummary(db, outletId, active.id) : null;

  const shiftRows = db
    .prepare(
      `SELECT id, opened_at
       FROM shifts
       WHERE outlet_id = ?
       ORDER BY opened_at DESC, rowid DESC`,
    )
    .all(outletId) as Array<{ id: string; opened_at: string }>;

  const shifts = shiftRows
    .filter((row) => isInRange(row.opened_at, resolved.fromMs, resolved.toMs))
    .map((row) => getShiftSummary(db, outletId, row.id));

  return {
    fromIso: resolved.fromIso,
    toIso: resolved.toIso,
    activeShift,
    shifts,
  };
}

// An Rp0 void keeps its reason only in the order notes, as `[VOID: <reason> (RESTOCK|WASTE)]`.
const VOID_NOTE_PATTERN = /\[VOID: ([\s\S]*?) \((RESTOCK|WASTE)\)\]/g;

function parseVoidNote(notes: string): { reason: string; restockDecision: 'RESTOCK' | 'WASTE' } {
  let last: RegExpExecArray | null = null;
  for (const match of notes.matchAll(VOID_NOTE_PATTERN)) last = match;
  if (!last) return { reason: '', restockDecision: 'RESTOCK' };
  return { reason: last[1].trim(), restockDecision: last[2] as 'RESTOCK' | 'WASTE' };
}

/**
 * Paid orders taken back in the range, by when they were taken back (the same window the
 * financial summary uses, so a refund today of yesterday's order shows today).
 */
export function getVoidRefundReport(
  db: DatabaseSync,
  outletId: string,
  range?: ReportDateRangeInput,
): VoidRefundReport {
  const resolved = resolveReportDateRange(range);
  const entries: VoidRefundEntry[] = [];

  const refundRows = db
    .prepare(
      `SELECT r.order_id, o.order_number, r.amount, r.refund_method, r.reason,
              r.restock_decision, r.refunded_at,
              approver.name AS approved_by_name, processor.name AS processed_by_name
       FROM refunds r
       INNER JOIN orders o ON o.id = r.order_id AND o.outlet_id = r.outlet_id
       LEFT JOIN users approver ON approver.id = r.approved_by_user_id
       LEFT JOIN users processor ON processor.id = r.processed_by_user_id
       WHERE r.outlet_id = ?`,
    )
    .all(outletId) as unknown as Array<{
    order_id: string;
    order_number: string;
    amount: number;
    refund_method: PaymentMethod;
    reason: string;
    restock_decision: 'RESTOCK' | 'WASTE';
    refunded_at: string;
    approved_by_name: string | null;
    processed_by_name: string | null;
  }>;
  for (const row of refundRows) {
    if (!isInRange(row.refunded_at, resolved.fromMs, resolved.toMs)) continue;
    entries.push({
      orderId: row.order_id,
      orderNumber: row.order_number,
      kind: 'REFUND',
      amountRp: row.amount,
      refundMethod: row.refund_method,
      reason: row.reason,
      restockDecision: row.restock_decision,
      approvedByName: row.approved_by_name,
      processedByName: row.processed_by_name,
      at: row.refunded_at,
    });
  }

  // Rp0 voids have no refund row (CHECK amount > 0); the order turns VOIDED when it happens.
  const voidRows = db
    .prepare(
      `SELECT o.id, o.order_number, o.notes, o.updated_at
       FROM orders o
       WHERE o.outlet_id = ? AND o.status = 'VOIDED'
         AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.order_id = o.id)`,
    )
    .all(outletId) as unknown as Array<{
    id: string;
    order_number: string;
    notes: string;
    updated_at: string;
  }>;
  for (const row of voidRows) {
    if (!isInRange(row.updated_at, resolved.fromMs, resolved.toMs)) continue;
    const { reason, restockDecision } = parseVoidNote(row.notes ?? '');
    entries.push({
      orderId: row.id,
      orderNumber: row.order_number,
      kind: 'VOID',
      amountRp: 0,
      refundMethod: null,
      reason,
      restockDecision,
      approvedByName: null,
      processedByName: null,
      at: row.updated_at,
    });
  }

  entries.sort(
    (a, b) => (parseUtcTimestampMs(b.at) ?? 0) - (parseUtcTimestampMs(a.at) ?? 0),
  );

  return {
    fromIso: resolved.fromIso,
    toIso: resolved.toIso,
    entries,
    totalRefundedRp: entries.reduce((sum, entry) => sum + entry.amountRp, 0),
  };
}

function formatCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  // Neutralize spreadsheet formula triggers including optional leading whitespace/CR/LF.
  const needsFormulaEscape =
    /^[\t\r]/.test(value) || /^[ \t\r\n]*[=+\-@]/.test(value);
  if (needsFormulaEscape) {
    return `"'${value.replace(/"/g, '""')}"`;
  }

  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }

  return value;
}

export function toSafeCsv(
  headers: string[],
  rows: (string | number | null | undefined)[][],
): string {
  const headerLine = headers.map((h) => formatCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => formatCsvCell(cell)).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

export function buildReportCsv(
  db: DatabaseSync,
  outletId: string,
  type: ReportExportType,
  range?: ReportDateRangeInput,
): { filename: string; csv: string } {
  const resolved = resolveReportDateRange(range);
  const filename = `pos01-${type}-${resolved.dateSlug}.csv`;

  if (type === 'orders') {
    const paidOrders = loadPaidOrdersInRange(db, outletId, resolved.fromMs, resolved.toMs);
    const cogsByOrder = loadTopLevelCogsByOrder(db, outletId);
    const headers = [
      'Order no',
      'Paid at (WIB)',
      'Source',
      'Order type',
      'Channel',
      'Status',
      'Customer',
      'Subtotal (Rp)',
      'Discount (Rp)',
      'Service (Rp)',
      'Tax (Rp)',
      'Total (Rp)',
      'Delivery app commission (Rp)',
      'COGS (Rp)',
      'Gross profit (Rp)',
      'Note',
    ];
    const rows = paidOrders.map((order) => {
      const discountTotal = order.discount_amount + order.manual_discount_amount;
      const cogsRp = cogsByOrder.get(order.id) ?? 0;
      const grossProfitRp =
        order.subtotal - discountTotal - order.platform_commission_amount - cogsRp;
      return [
        order.order_number,
        formatWibDateTime(order.paid_at),
        order.source,
        order.order_type,
        order.delivery_channel ?? '',
        order.status,
        order.customer_name,
        order.subtotal,
        discountTotal,
        order.service_charge_amount,
        order.tax_amount,
        order.total_amount,
        order.platform_commission_amount,
        cogsRp,
        grossProfitRp,
        order.notes,
      ];
    });
    return { filename, csv: toSafeCsv(headers, rows) };
  }

  if (type === 'products') {
    const perf = getProductPerformance(db, outletId, {
      fromIso: resolved.fromIso,
      toIso: resolved.toIso,
    });
    const headers = [
      'Menu name',
      'Type',
      'Qty sold',
      'Gross sales (Rp)',
      'Total COGS (Rp)',
      'Gross profit (Rp)',
      'Margin (%)',
    ];
    const rows = perf.items.map((item) => [
      item.productName,
      item.productType,
      item.qtySold,
      item.grossSalesRp,
      item.totalCogsRp,
      item.grossProfitRp,
      item.marginPct,
    ]);
    return { filename, csv: toSafeCsv(headers, rows) };
  }

  if (type === 'inventory') {
    const inv = getInventoryReport(db, outletId, {
      fromIso: resolved.fromIso,
      toIso: resolved.toIso,
    });
    const headers = [
      'SKU',
      'Ingredient name',
      'Type',
      'Unit',
      'Current stock',
      'Minimum stock',
      'WAC per unit (micros)',
      'Valuation (Rp)',
      'Stock status',
    ];
    const rows = inv.ingredientsValuation.map((item) => [
      item.sku,
      item.name,
      item.ingredientType,
      item.baseUnit,
      item.currentStock,
      item.minStock,
      item.wacCostMicros,
      item.valuationRp,
      item.currentStock <= item.minStock ? 'Low' : 'OK',
    ]);
    return { filename, csv: toSafeCsv(headers, rows) };
  }

  if (type === 'waste') {
    const inv = getInventoryReport(db, outletId, {
      fromIso: resolved.fromIso,
      toIso: resolved.toIso,
    });
    const headers = [
      'Time (WIB)',
      'Ingredient name',
      'Qty wasted',
      'Unit',
      'Loss value (Rp)',
      'Note',
      'By',
    ];
    const rows = inv.wasteSummary.items.map((item) => [
      formatWibDateTime(item.createdAt),
      item.ingredientName,
      item.qtyLost,
      item.baseUnit,
      item.totalCostRp,
      item.notes,
      item.userName ?? '',
    ]);
    return { filename, csv: toSafeCsv(headers, rows) };
  }

  const shiftReport = getShiftReport(db, outletId, {
    fromIso: resolved.fromIso,
    toIso: resolved.toIso,
  });
  const headers = [
    'Status',
    'Opened (WIB)',
    'Closed (WIB)',
    'Opened by',
    'Closed by',
    'Opening cash (Rp)',
    'Cash sales (Rp)',
    'Cash in (Rp)',
    'Cash out (Rp)',
    'Cash refunds (Rp)',
    'Expected cash (Rp)',
    'Counted cash (Rp)',
    'Difference (Rp)',
    'Note',
  ];
  const rows = shiftReport.shifts.map((s) => [
    s.status,
    formatWibDateTime(s.openedAt),
    s.closedAt ? formatWibDateTime(s.closedAt) : '',
    s.openedByName ?? '',
    s.closedByName ?? '',
    s.openingCashRp,
    s.cashSalesRp,
    s.cashInRp,
    s.cashOutRp,
    s.cashRefundsRp,
    s.expectedCashRp,
    s.actualCashRp,
    s.varianceRp,
    s.notes,
  ]);
  return { filename, csv: toSafeCsv(headers, rows) };
}
