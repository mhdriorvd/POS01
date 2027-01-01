import type { DatabaseSync } from 'node:sqlite';
import { standLabelSql } from '../../shared/stands';
import type {
  DeliveryChannelCode,
  KdsStatus,
  OrderStatus,
  OrderType,
} from '../../shared/types';
import { afterCommit, withTransaction } from '../db/transaction';
import { getRealtimeHub, type RealtimeHub } from '../realtime/hub';
import type { KdsTicketItem } from './orderService';

export type KdsStationFilter = 'ALL' | 'BAR' | 'KITCHEN';
export type KdsQueueStatusFilter = 'ACTIVE' | 'READY';

export interface ListKdsTicketsFilter {
  station?: KdsStationFilter;
  status?: KdsQueueStatusFilter;
}

export interface KdsTicketItemView {
  orderItemId: string;
  name: string;
  qty: number;
  comboTag: string | null;
  variants: string[];
  variantsText: string;
  note: string;
}

export interface KdsTicketView {
  id: string;
  outletId: string;
  orderId: string;
  orderNumber: string;
  source: 'POS' | 'QR';
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  externalOrderRef: string | null;
  locationLabel: string;
  station: 'BAR' | 'KITCHEN';
  status: KdsStatus;
  orderStatus: OrderStatus;
  createdAt: string;
  startedAt: string | null;
  readyAt: string | null;
  updatedAt: string;
  items: KdsTicketItemView[];
}

export interface KdsSlaConfig {
  slaWarnMinutes: number;
  slaCriticalMinutes: number;
}

export class KdsError extends Error {
  readonly status: 400 | 404 | 409;
  readonly code: string;
  readonly userMessage: string;

  constructor(
    status: 400 | 404 | 409,
    code: string,
    userMessage: string,
    technicalMessage?: string,
  ) {
    super(technicalMessage ?? userMessage);
    this.name = 'KdsError';
    this.status = status;
    this.code = code;
    this.userMessage = userMessage;
  }
}

interface KdsTicketJoinedRow {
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
  order_number: string;
  source: 'POS' | 'QR';
  order_type: OrderType;
  delivery_channel: DeliveryChannelCode | null;
  external_order_ref: string | null;
  table_id: string | null;
  stand_number: number | null;
  customer_name: string;
  queue_number: string | null;
  order_status: OrderStatus;
  order_updated_at: string;
  table_label: string | null;
}

const DELIVERY_CHANNEL_LABELS: Record<DeliveryChannelCode, string> = {
  GOFOOD: 'GoFood',
  GRABFOOD: 'GrabFood',
  SHOPEEFOOD: 'ShopeeFood',
  CAFE_COURIER: 'Cafe courier',
};

const ADVANCE_ALLOWED_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'PAID',
  'IN_PROGRESS',
  'READY',
]);

const UNDO_ALLOWED_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'IN_PROGRESS',
  'READY',
]);

const TICKET_SELECT_SQL = `
  SELECT
    kt.id,
    kt.outlet_id,
    kt.order_id,
    kt.kds_station,
    kt.kds_status,
    kt.items_json,
    kt.started_at,
    kt.ready_at,
    kt.created_at,
    kt.updated_at,
    o.order_number,
    o.source,
    o.order_type,
    o.delivery_channel,
    o.external_order_ref,
    o.table_id,
    o.stand_number,
    o.customer_name,
    o.queue_number,
    o.status AS order_status,
    o.updated_at AS order_updated_at,
    COALESCE(t.label, ${standLabelSql('o')}) AS table_label
  FROM kds_tickets kt
  INNER JOIN orders o
    ON o.id = kt.order_id AND o.outlet_id = kt.outlet_id
  LEFT JOIN tables t
    ON t.id = o.table_id AND t.outlet_id = o.outlet_id
`;

export function normalizeSqliteUtcToIso(raw: string): string;
export function normalizeSqliteUtcToIso(raw: string | null): string | null;
export function normalizeSqliteUtcToIso(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const normalized = trimmed.includes('T')
    ? trimmed
    : trimmed.replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:\d{2}$/.test(normalized)
    ? normalized
    : `${normalized}Z`;
  const parsed = Date.parse(withZone);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : trimmed;
}

function formatComboTag(
  comboParentName: string | null | undefined,
): string | null {
  const trimmed =
    typeof comboParentName === 'string' ? comboParentName.trim() : '';
  if (!trimmed) {
    return null;
  }
  return /^(paket|combo)\b/i.test(trimmed) ? trimmed : `Combo ${trimmed}`;
}

export interface OrderLocationFields {
  orderType: OrderType;
  tableLabel: string | null;
  customerName: string;
  queueNumber: string | null;
  deliveryChannel: DeliveryChannelCode | null;
  externalOrderRef: string | null;
}

/**
 * Builds the text a KDS card shows for where an order goes (table, takeaway
 * customer and queue, or delivery channel and reference).
 */
export function formatOrderLocationLabel(fields: OrderLocationFields): string {
  if (fields.orderType === 'DINE_IN') {
    return fields.tableLabel?.trim() || 'Dine in';
  }
  if (fields.orderType === 'TAKEAWAY') {
    const customer = fields.customerName.trim();
    const queue = fields.queueNumber?.trim() ?? '';
    if (customer && queue) {
      return `Takeaway - ${customer} (queue ${queue})`;
    }
    if (customer) {
      return `Takeaway - ${customer}`;
    }
    if (queue) {
      return `Takeaway - queue ${queue}`;
    }
    return 'Takeaway';
  }
  const channelLabel = fields.deliveryChannel
    ? DELIVERY_CHANNEL_LABELS[fields.deliveryChannel]
    : 'Courier';
  const ref = fields.externalOrderRef?.trim() ?? '';
  return ref ? `${channelLabel} ${ref}` : channelLabel;
}

function formatLocationLabel(row: KdsTicketJoinedRow): string {
  return formatOrderLocationLabel({
    orderType: row.order_type,
    tableLabel: row.table_label,
    customerName: row.customer_name,
    queueNumber: row.queue_number,
    deliveryChannel: row.delivery_channel,
    externalOrderRef: row.external_order_ref,
  });
}

function parseTicketItemsView(raw: string): KdsTicketItemView[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed.map((entry) => {
    const item = (entry ?? {}) as Partial<KdsTicketItem>;
    const variants = Array.isArray(item.variants)
      ? item.variants.filter((v): v is string => typeof v === 'string')
      : [];
    return {
      orderItemId: String(item.orderItemId ?? ''),
      name: String(item.productName ?? ''),
      qty: typeof item.qty === 'number' ? item.qty : 1,
      comboTag: formatComboTag(item.comboParentName),
      variants,
      variantsText: variants.join(', '),
      note: typeof item.notes === 'string' ? item.notes : '',
    };
  });
}

function toKdsTicketView(row: KdsTicketJoinedRow): KdsTicketView {
  return {
    id: row.id,
    outletId: row.outlet_id,
    orderId: row.order_id,
    orderNumber: row.order_number,
    source: row.source,
    orderType: row.order_type,
    deliveryChannel: row.delivery_channel,
    externalOrderRef: row.external_order_ref,
    locationLabel: formatLocationLabel(row),
    station: row.kds_station,
    status: row.kds_status,
    orderStatus: row.order_status,
    createdAt: normalizeSqliteUtcToIso(row.created_at),
    startedAt: normalizeSqliteUtcToIso(row.started_at),
    readyAt: normalizeSqliteUtcToIso(row.ready_at),
    updatedAt: normalizeSqliteUtcToIso(row.updated_at),
    items: parseTicketItemsView(row.items_json),
  };
}

function getTicketJoinedRow(
  db: DatabaseSync,
  outletId: string,
  ticketId: string,
): KdsTicketJoinedRow | undefined {
  return db
    .prepare(
      `${TICKET_SELECT_SQL}
       WHERE kt.id = ? AND kt.outlet_id = ?`,
    )
    .get(ticketId, outletId) as unknown as KdsTicketJoinedRow | undefined;
}

function recomputeParentOrderStatus(
  db: DatabaseSync,
  outletId: string,
  orderId: string,
): OrderStatus {
  const rows = db
    .prepare(
      `SELECT kds_status
       FROM kds_tickets
       WHERE outlet_id = ? AND order_id = ?`,
    )
    .all(outletId, orderId) as Array<{ kds_status: KdsStatus }>;

  if (rows.length > 0 && rows.every((r) => r.kds_status === 'READY')) {
    return 'READY';
  }
  if (
    rows.some((r) => r.kds_status === 'PREPARING' || r.kds_status === 'READY')
  ) {
    return 'IN_PROGRESS';
  }
  return 'PAID';
}

function scheduleKdsRealtimeEvents(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  outletId: string,
  row: KdsTicketJoinedRow,
  view: KdsTicketView,
): void {
  afterCommit(db, () => {
    const targetHub = hub ?? getRealtimeHub(db);
    if (!targetHub) {
      return;
    }

    const ticketPayload = {
      ticketId: view.id,
      orderId: view.orderId,
      orderNumber: view.orderNumber,
      station: view.station,
      kdsStatus: view.status,
      status: view.status,
      orderStatus: view.orderStatus,
      startedAt: view.startedAt,
      readyAt: view.readyAt,
      updatedAt: view.updatedAt,
      ticket: view,
    };
    targetHub.publish(outletId, 'kds', 'kds.ticket.updated', ticketPayload);
    targetHub.publish(outletId, 'pos', 'kds.ticket.updated', ticketPayload);

    const orderPayload = {
      orderId: view.orderId,
      orderNumber: view.orderNumber,
      status: view.orderStatus,
      tableId: row.table_id,
      queueNumber: row.queue_number,
      updatedAt: normalizeSqliteUtcToIso(row.order_updated_at) ?? view.updatedAt,
    };
    targetHub.publish(outletId, 'pos', 'order.updated', orderPayload);
    targetHub.publish(outletId, 'kds', 'order.updated', orderPayload);
    targetHub.publish(
      outletId,
      `order:${view.orderId}`,
      'order.updated',
      orderPayload,
    );
  });
}

/**
 * Returns the outlet's configured KDS SLA warning and critical thresholds in minutes.
 */
export function getKdsSlaConfig(
  db: DatabaseSync,
  outletId: string,
): KdsSlaConfig {
  const row = db
    .prepare(
      `SELECT kds_sla_warn_min, kds_sla_critical_min
       FROM outlets
       WHERE id = ?`,
    )
    .get(outletId) as
    | { kds_sla_warn_min: number; kds_sla_critical_min: number }
    | undefined;

  return {
    slaWarnMinutes: row?.kds_sla_warn_min ?? 10,
    slaCriticalMinutes: row?.kds_sla_critical_min ?? 15,
  };
}

/**
 * Lists KDS station tickets for an outlet, excluding cancelled/voided/refunded orders.
 */
export function listKdsTickets(
  db: DatabaseSync,
  outletId: string,
  filter: ListKdsTicketsFilter = {},
): KdsTicketView[] {
  const station = filter.station ?? 'ALL';
  const status = filter.status ?? 'ACTIVE';

  const conditions: string[] = [
    'kt.outlet_id = ?',
    "o.status NOT IN ('CANCELLED', 'VOIDED', 'REFUNDED')",
  ];
  const params: Array<string> = [outletId];

  if (station === 'BAR' || station === 'KITCHEN') {
    conditions.push('kt.kds_station = ?');
    params.push(station);
  }

  let orderClause: string;
  if (status === 'READY') {
    conditions.push("kt.kds_status = 'READY'");
    orderClause = 'ORDER BY kt.ready_at DESC, kt.updated_at DESC, kt.rowid DESC LIMIT 100';
  } else {
    conditions.push("kt.kds_status IN ('QUEUED', 'PREPARING')");
    orderClause = 'ORDER BY kt.created_at ASC, kt.rowid ASC';
  }

  const rows = db
    .prepare(
      `${TICKET_SELECT_SQL}
       WHERE ${conditions.join(' AND ')}
       ${orderClause}`,
    )
    .all(...params) as unknown as KdsTicketJoinedRow[];

  return rows.map(toKdsTicketView);
}

/**
 * Advances a KDS ticket forward (QUEUED -> PREPARING/READY, or PREPARING -> READY)
 * and synchronizes parent order status across all station tickets for Combo orders.
 */
export function advanceKdsTicket(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  outletId: string,
  ticketId: string,
  nextStatus: 'PREPARING' | 'READY',
): KdsTicketView {
  return withTransaction(db, () => {
    const existing = getTicketJoinedRow(db, outletId, ticketId);
    if (!existing) {
      throw new KdsError(
        404,
        'KDS_TICKET_NOT_FOUND',
        'KDS ticket not found.',
      );
    }

    if (!ADVANCE_ALLOWED_ORDER_STATUSES.has(existing.order_status)) {
      throw new KdsError(
        409,
        'INVALID_ORDER_STATUS',
        "The order status doesn't allow updating the KDS ticket.",
      );
    }

    const validTransition =
      (existing.kds_status === 'QUEUED' &&
        (nextStatus === 'PREPARING' || nextStatus === 'READY')) ||
      (existing.kds_status === 'PREPARING' && nextStatus === 'READY');

    if (!validTransition) {
      throw new KdsError(
        409,
        'INVALID_TICKET_TRANSITION',
        'Invalid KDS ticket status change.',
      );
    }

    if (nextStatus === 'READY') {
      db.prepare(
        `UPDATE kds_tickets
         SET kds_status = 'READY',
             started_at = COALESCE(started_at, datetime('now')),
             ready_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(ticketId, outletId);
    } else {
      db.prepare(
        `UPDATE kds_tickets
         SET kds_status = 'PREPARING',
             started_at = COALESCE(started_at, datetime('now')),
             updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(ticketId, outletId);
    }

    const nextOrderStatus = recomputeParentOrderStatus(
      db,
      outletId,
      existing.order_id,
    );
    if (nextOrderStatus !== existing.order_status) {
      db.prepare(
        `UPDATE orders
         SET status = ?, updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(nextOrderStatus, existing.order_id, outletId);
    }

    const updated = getTicketJoinedRow(db, outletId, ticketId)!;
    const view = toKdsTicketView(updated);
    scheduleKdsRealtimeEvents(db, hub, outletId, updated, view);
    return view;
  });
}

/**
 * Reverts a READY KDS ticket back to PREPARING and rolls back parent order READY -> IN_PROGRESS.
 */
export function undoKdsTicket(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  outletId: string,
  ticketId: string,
): KdsTicketView {
  return withTransaction(db, () => {
    const existing = getTicketJoinedRow(db, outletId, ticketId);
    if (!existing) {
      throw new KdsError(
        404,
        'KDS_TICKET_NOT_FOUND',
        'KDS ticket not found.',
      );
    }

    if (!ADVANCE_ALLOWED_ORDER_STATUSES.has(existing.order_status)) {
      throw new KdsError(
        409,
        'INVALID_ORDER_STATUS',
        "The order status doesn't allow undoing the ready status.",
      );
    }

    if (existing.kds_status !== 'READY') {
      throw new KdsError(
        409,
        'INVALID_TICKET_TRANSITION',
        'Only READY tickets can go back to the queue.',
      );
    }

    if (!UNDO_ALLOWED_ORDER_STATUSES.has(existing.order_status)) {
      throw new KdsError(
        409,
        'INVALID_ORDER_STATUS',
        "The order status doesn't allow undoing the ready status.",
      );
    }

    db.prepare(
      `UPDATE kds_tickets
       SET kds_status = 'PREPARING',
           ready_at = NULL,
           updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(ticketId, outletId);

    if (existing.order_status === 'READY') {
      db.prepare(
        `UPDATE orders
         SET status = 'IN_PROGRESS', updated_at = datetime('now')
         WHERE id = ? AND outlet_id = ?`,
      ).run(existing.order_id, outletId);
    }

    const updated = getTicketJoinedRow(db, outletId, ticketId)!;
    const view = toKdsTicketView(updated);
    scheduleKdsRealtimeEvents(db, hub, outletId, updated, view);
    return view;
  });
}
