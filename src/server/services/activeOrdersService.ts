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
import {
  formatOrderLocationLabel,
  normalizeSqliteUtcToIso,
} from './kdsService';
import { OrderError } from './orderService';
import { parseUtcTimestampMs } from './paymentProvider';
import { resolveReportDateRange } from './reportService';

export interface ActiveOrderStation {
  station: 'BAR' | 'KITCHEN';
  status: KdsStatus;
}

export interface ActiveOrderSummary {
  id: string;
  orderNumber: string;
  orderType: OrderType;
  source: 'POS' | 'QR';
  customerName: string;
  queueNumber: string | null;
  tableCode: string | null;
  /** The table label, or `Stand N` for a cashier order with a stand number. */
  tableLabel: string | null;
  standNumber: number | null;
  deliveryChannel: DeliveryChannelCode | null;
  externalOrderRef: string | null;
  /** Same text the KDS card shows. */
  locationLabel: string;
  status: OrderStatus;
  createdAt: string;
  /** Latest ticket ready_at when every ticket is READY, otherwise null. */
  readyAt: string | null;
  /** One entry per ticket, BAR before KITCHEN. */
  stations: ActiveOrderStation[];
}

export interface ActiveOrdersResult {
  ready: ActiveOrderSummary[];
  inKitchen: ActiveOrderSummary[];
}

interface ActiveOrderTicketRow {
  id: string;
  order_number: string;
  source: 'POS' | 'QR';
  order_type: OrderType;
  delivery_channel: DeliveryChannelCode | null;
  external_order_ref: string | null;
  customer_name: string;
  queue_number: string | null;
  status: OrderStatus;
  created_at: string;
  table_code: string | null;
  table_label: string | null;
  stand_number: number | null;
  kds_station: 'BAR' | 'KITCHEN';
  kds_status: KdsStatus;
  ready_at: string | null;
}

interface ActiveOrderGroup {
  head: ActiveOrderTicketRow;
  tickets: ActiveOrderTicketRow[];
}

const ACTIVE_ORDER_STATUSES = ['PAID', 'IN_PROGRESS', 'READY'] as const;
const MS_PER_DAY = 86_400_000;

const ORDER_TICKETS_SQL = `
  SELECT
    o.id,
    o.order_number,
    o.source,
    o.order_type,
    o.delivery_channel,
    o.external_order_ref,
    o.customer_name,
    o.queue_number,
    o.status,
    o.created_at,
    t.code AS table_code,
    COALESCE(t.label, ${standLabelSql('o')}) AS table_label,
    o.stand_number,
    kt.kds_station,
    kt.kds_status,
    kt.ready_at
  FROM orders o
  INNER JOIN kds_tickets kt
    ON kt.order_id = o.id AND kt.outlet_id = o.outlet_id
  LEFT JOIN tables t
    ON t.id = o.table_id AND t.outlet_id = o.outlet_id
`;

function loadOrderGroups(
  db: DatabaseSync,
  outletId: string,
  condition: string,
  params: string[],
): ActiveOrderGroup[] {
  const rows = db
    .prepare(
      `${ORDER_TICKETS_SQL}
       WHERE o.outlet_id = ? AND ${condition}
       ORDER BY o.rowid ASC, kt.kds_station ASC`,
    )
    .all(outletId, ...params) as unknown as ActiveOrderTicketRow[];

  const groups = new Map<string, ActiveOrderGroup>();
  for (const row of rows) {
    const group = groups.get(row.id);
    if (group) {
      group.tickets.push(row);
    } else {
      groups.set(row.id, { head: row, tickets: [row] });
    }
  }
  return [...groups.values()];
}

function latestReadyAt(tickets: ActiveOrderTicketRow[]): string | null {
  if (!tickets.every((t) => t.kds_status === 'READY')) {
    return null;
  }
  let latestRaw: string | null = null;
  let latestMs = -Infinity;
  for (const ticket of tickets) {
    const ms = parseUtcTimestampMs(ticket.ready_at);
    if (ms !== null && ms > latestMs) {
      latestMs = ms;
      latestRaw = ticket.ready_at;
    }
  }
  return normalizeSqliteUtcToIso(latestRaw);
}

function toSummary(group: ActiveOrderGroup): ActiveOrderSummary {
  const { head, tickets } = group;
  return {
    id: head.id,
    orderNumber: head.order_number,
    orderType: head.order_type,
    source: head.source,
    customerName: head.customer_name,
    queueNumber: head.queue_number,
    tableCode: head.table_code,
    tableLabel: head.table_label,
    standNumber: head.stand_number,
    deliveryChannel: head.delivery_channel,
    externalOrderRef: head.external_order_ref,
    locationLabel: formatOrderLocationLabel({
      orderType: head.order_type,
      tableLabel: head.table_label,
      customerName: head.customer_name,
      queueNumber: head.queue_number,
      deliveryChannel: head.delivery_channel,
      externalOrderRef: head.external_order_ref,
    }),
    status: head.status,
    createdAt: normalizeSqliteUtcToIso(head.created_at),
    readyAt: latestReadyAt(tickets),
    stations: tickets.map((t) => ({
      station: t.kds_station,
      status: t.kds_status,
    })),
  };
}

function msOrInfinity(iso: string | null): number {
  return parseUtcTimestampMs(iso) ?? Infinity;
}

/**
 * Lists today's (WIB) orders that went to the KDS and are not picked up yet:
 * `ready` once every ticket is ready, oldest ready first; `inKitchen`
 * otherwise, oldest created first.
 */
export function listActiveOrders(
  db: DatabaseSync,
  outletId: string,
  nowMs: number = Date.now(),
): ActiveOrdersResult {
  const { fromMs, toMs } = resolveReportDateRange({}, nowMs);
  const statusList = ACTIVE_ORDER_STATUSES.map((s) => `'${s}'`).join(', ');
  // Coarse lower bound so the scan does not grow with the shop's lifetime. Both
  // SQLite text ("YYYY-MM-DD hh:mm:ss") and ISO ("YYYY-MM-DDThh:mm:ss.sssZ")
  // sort after a plain "YYYY-MM-DD" of the same day. A day of slack covers the
  // WIB/UTC offset; the exact WIB day is still checked below.
  const createdFloor = new Date(fromMs - MS_PER_DAY).toISOString().slice(0, 10);
  const groups = loadOrderGroups(
    db,
    outletId,
    `o.status IN (${statusList}) AND o.created_at >= ?`,
    [createdFloor],
  );

  const ready: ActiveOrderSummary[] = [];
  const inKitchen: ActiveOrderSummary[] = [];
  for (const group of groups) {
    const createdMs = parseUtcTimestampMs(group.head.created_at);
    if (createdMs === null || createdMs < fromMs || createdMs > toMs) {
      continue;
    }
    const summary = toSummary(group);
    if (summary.status === 'READY') {
      ready.push(summary);
    } else {
      inKitchen.push(summary);
    }
  }

  ready.sort(
    (a, b) =>
      msOrInfinity(a.readyAt ?? a.createdAt) -
      msOrInfinity(b.readyAt ?? b.createdAt),
  );
  inKitchen.sort(
    (a, b) => msOrInfinity(a.createdAt) - msOrInfinity(b.createdAt),
  );
  return { ready, inKitchen };
}

/**
 * Returns one order of the outlet in the list shape, whatever its status or
 * day. Null when the order does not exist, belongs to another outlet or has no
 * KDS tickets.
 */
export function getActiveOrderSummary(
  db: DatabaseSync,
  outletId: string,
  orderId: string,
): ActiveOrderSummary | null {
  const [group] = loadOrderGroups(db, outletId, 'o.id = ?', [orderId]);
  return group ? toSummary(group) : null;
}

interface CompletableOrderRow {
  order_number: string;
  status: OrderStatus;
  table_id: string | null;
  queue_number: string | null;
  updated_at: string;
}

const COMPLETE_ORDER_SQL = `
  SELECT order_number, status, table_id, queue_number, updated_at
  FROM orders
  WHERE id = ? AND outlet_id = ?
`;

function orderNotFound(): OrderError {
  return new OrderError(404, 'ORDER_NOT_FOUND', 'Order not found.');
}

function notCompletableError(status: OrderStatus): OrderError {
  switch (status) {
    case 'COMPLETED':
      return new OrderError(
        409,
        'ORDER_ALREADY_COMPLETED',
        'This order was already picked up.',
      );
    case 'PAID':
    case 'IN_PROGRESS':
    case 'AWAITING_PAYMENT':
    case 'AWAITING_VERIFICATION':
    case 'DRAFT':
      return new OrderError(
        409,
        'ORDER_NOT_READY',
        "This order isn't ready yet.",
      );
    default:
      return new OrderError(
        409,
        'ORDER_NOT_COMPLETABLE',
        "This order can't be completed.",
      );
  }
}

/**
 * Marks a READY order as picked up (READY -> COMPLETED) and tells the POS and
 * KDS screens. Only READY orders can be completed; the order status itself
 * comes from the KDS tickets, so this never touches them.
 */
export function completeReadyOrder(
  db: DatabaseSync,
  hub: RealtimeHub | null | undefined,
  outletId: string,
  orderId: string,
): ActiveOrderSummary {
  return withTransaction(db, () => {
    const existing = db
      .prepare(COMPLETE_ORDER_SQL)
      .get(orderId, outletId) as unknown as CompletableOrderRow | undefined;
    if (!existing) {
      throw orderNotFound();
    }
    if (existing.status !== 'READY') {
      throw notCompletableError(existing.status);
    }

    db.prepare(
      `UPDATE orders
       SET status = 'COMPLETED',
           completed_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ? AND status = 'READY'`,
    ).run(orderId, outletId);

    // READY comes from KDS tickets, so a READY order always has them; if the
    // summary is missing anyway, rolling back is safer than a half-known order.
    const summary = getActiveOrderSummary(db, outletId, orderId);
    const updated = db
      .prepare(COMPLETE_ORDER_SQL)
      .get(orderId, outletId) as unknown as CompletableOrderRow | undefined;
    if (!summary || !updated) {
      throw orderNotFound();
    }

    afterCommit(db, () => {
      const targetHub = hub ?? getRealtimeHub(db);
      if (!targetHub) {
        return;
      }
      const payload = {
        orderId,
        orderNumber: updated.order_number,
        status: 'COMPLETED',
        tableId: updated.table_id,
        queueNumber: updated.queue_number,
        updatedAt: normalizeSqliteUtcToIso(updated.updated_at),
      };
      targetHub.publish(outletId, 'pos', 'order.updated', payload);
      targetHub.publish(outletId, 'kds', 'order.updated', payload);
      targetHub.publish(outletId, `order:${orderId}`, 'order.updated', payload);
    });
    return summary;
  });
}
