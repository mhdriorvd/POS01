import type { KdsStatus, OrderType } from '../../../shared/types';
import type {
  ActiveOrderStationDto,
  ActiveOrdersDto,
  ActiveOrderSummaryDto,
  OrderRecordDto,
} from '../../lib/api';

const MS_PER_MINUTE = 60_000;

const STATION_NAMES: Record<ActiveOrderStationDto['station'], string> = {
  BAR: 'Bar',
  KITCHEN: 'Kitchen',
};

const STATION_STATUS_NAMES: Record<KdsStatus, string> = {
  QUEUED: 'Waiting',
  PREPARING: 'Making',
  READY: 'Ready',
};

/** The word on the complete button, and on a KDS ticket whose order is already done. */
export function completeActionLabel(orderType: OrderType): 'Picked up' | 'Served' {
  return orderType === 'DINE_IN' ? 'Served' : 'Picked up';
}

/** The error shown under an order whose complete call failed (not a 409), e.g. on a network error. */
export function completeErrorMessage(
  order: Pick<ActiveOrderSummaryDto, 'orderNumber' | 'orderType'>,
): string {
  const done = order.orderType === 'DINE_IN' ? 'served' : 'picked up';
  return `Couldn't mark order ${order.orderNumber} as ${done}. Try again.`;
}

/**
 * Who a ready order is for: customer name, else the queue number, else the table label, else
 * nothing. Delivery orders use the server's location label (channel and reference, e.g.
 * "GoFood 123"), the same text the KDS shows.
 */
export function readyOrderWho(order: ActiveOrderSummaryDto): string | null {
  if (order.orderType === 'DELIVERY') {
    return order.locationLabel.trim() || null;
  }
  const customer = order.customerName.trim();
  if (customer) return customer;
  const queue = order.queueNumber?.trim() ?? '';
  if (queue) return `queue ${queue}`;
  const table = order.tableLabel?.trim() ?? '';
  return table || null;
}

/** A held (saved, unpaid) dine-in draft and the stand number the customer is holding for it. */
export interface HeldDraftStand {
  id: string;
  standNumber: number;
}

/** The stands held by saved dine-in drafts; drafts without a stand are left out. */
export function heldDraftStands(
  drafts: ReadonlyArray<Pick<OrderRecordDto, 'id' | 'orderType' | 'standNumber'>>,
): HeldDraftStand[] {
  const held: HeldDraftStand[] = [];
  for (const draft of drafts) {
    if (draft.orderType === 'DINE_IN' && draft.standNumber !== null) {
      held.push({ id: draft.id, standNumber: draft.standNumber });
    }
  }
  return held;
}

/**
 * The stand numbers still out with a customer: on an order that is in the kitchen or ready (not
 * yet served), plus the stands of held drafts. The stand picker marks them so the cashier does not
 * hand the same card to two customers; a marked stand can still be picked.
 */
export function busyStandNumbers(
  orders: ActiveOrdersDto | null,
  heldStands: Iterable<number> = [],
): Set<number> {
  const busy = new Set<number>();
  if (orders) {
    for (const order of [...orders.ready, ...orders.inKitchen]) {
      if (order.standNumber !== null) busy.add(order.standNumber);
    }
  }
  for (const stand of heldStands) busy.add(stand);
  return busy;
}

/** Server timestamps are ISO; a bare SQLite `YYYY-MM-DD HH:MM:SS` is read as UTC. */
function parseTimestampMs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:\d{2}$/.test(normalized) ? normalized : `${normalized}Z`;
  const parsed = Date.parse(withZone);
  return Number.isFinite(parsed) ? parsed : null;
}

export function readyAgoLabel(readyAt: string, nowMs: number): string {
  const readyMs = parseTimestampMs(readyAt);
  if (readyMs === null) return 'Ready just now';
  const minutes = Math.floor((nowMs - readyMs) / MS_PER_MINUTE);
  return minutes < 1 ? 'Ready just now' : `Ready ${minutes} min`;
}

/** The toast when orders newly turn ready: named for one order, counted for several. */
export function readyToastMessage(orders: ActiveOrderSummaryDto[]): string {
  if (orders.length === 1) {
    const order = orders[0];
    const who = readyOrderWho(order);
    return who ? `Order ${order.orderNumber} (${who}) is ready` : `Order ${order.orderNumber} is ready`;
  }
  return `${orders.length} orders are ready`;
}

/** One line of the In the kitchen list, e.g. `Bar: Making`. */
export function stationStatusLabel(entry: ActiveOrderStationDto): string {
  return `${STATION_NAMES[entry.station]}: ${STATION_STATUS_NAMES[entry.status]}`;
}
