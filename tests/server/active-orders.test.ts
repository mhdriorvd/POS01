import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb, withTransaction } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret } from '../../src/server/lib/crypto';
import {
  createRealtimeHub,
  type RealtimeEvent,
} from '../../src/server/realtime/hub';
import {
  completeReadyOrder,
  getActiveOrderSummary,
  listActiveOrders,
  type ActiveOrderSummary,
  type ActiveOrdersResult,
} from '../../src/server/services/activeOrdersService';
import { createSession } from '../../src/server/services/authService';
import {
  createCategory,
  createProduct,
  createTable,
  createTableArea,
} from '../../src/server/services/catalogService';
import {
  advanceKdsTicket,
  undoKdsTicket,
} from '../../src/server/services/kdsService';
import {
  OrderError,
  checkoutPosOrder,
  voidAndRefundOrder,
  type PaidOrderResult,
} from '../../src/server/services/orderService';
import {
  getFinancialSummary,
  getProductPerformance,
} from '../../src/server/services/reportService';
import { openShift } from '../../src/server/services/shiftService';

const NOW_MS = Date.parse('2026-12-28T10:00:00.000+07:00');
// 10:00 WIB on the 28th, in the SQLite text format (UTC) that datetime('now') writes.
const PINNED_CREATED_AT = '2026-12-28 03:00:00';

interface TestEnv {
  db: DatabaseSync;
  outletId: string;
  ownerId: string;
  ownerToken: string;
  cashierToken: string;
  baristaToken: string;
  kitchenToken: string;
  bar: { id: string };
  kitchen: { id: string };
  combo: { id: string };
}

function setupEnv(): TestEnv {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  openShift(db, outletId, ownerId, 100_000);

  const cashierId = 'user-cashier-1';
  const baristaId = 'user-barista-1';
  const kitchenId = 'user-kitchen-1';
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Kasir Satu', NULL, NULL, ?, 'CASHIER', 1)`,
  ).run(cashierId, outletId, hashSecret('5678'));
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Barista Satu', NULL, NULL, ?, 'BARISTA', 1)`,
  ).run(baristaId, outletId, hashSecret('9012'));
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Dapur Satu', NULL, NULL, ?, 'KITCHEN', 1)`,
  ).run(kitchenId, outletId, hashSecret('3456'));

  const cat = createCategory(db, outletId, { name: 'Menu', sortOrder: 1 });
  const bar = createProduct(db, outletId, {
    categoryId: cat.id,
    name: 'Kopi Susu',
    productType: 'REGULAR',
    station: 'BAR',
    priceRp: 20_000,
  });
  const kitchen = createProduct(db, outletId, {
    categoryId: cat.id,
    name: 'Roti Bakar',
    productType: 'REGULAR',
    station: 'KITCHEN',
    priceRp: 20_000,
  });
  const combo = createProduct(db, outletId, {
    categoryId: cat.id,
    name: 'Paket Hemat',
    productType: 'COMBO',
    station: 'NONE',
    priceRp: 35_000,
    comboItems: [
      { productId: bar.id, qty: 1 },
      { productId: kitchen.id, qty: 1 },
    ],
  });

  return {
    db,
    outletId,
    ownerId,
    ownerToken: createSession(db, ownerId, outletId).token,
    cashierToken: createSession(db, cashierId, outletId).token,
    baristaToken: createSession(db, baristaId, outletId).token,
    kitchenToken: createSession(db, kitchenId, outletId).token,
    bar,
    kitchen,
    combo,
  };
}

/**
 * Checks out an order and pins its created_at (UTC) so service tests, which use
 * the fixed NOW_MS, never depend on the wall clock. Pass `null` to keep the
 * wall clock, for tests that go through the route (it reads Date.now()).
 */
function checkoutPinned(
  env: TestEnv,
  input: Parameters<typeof checkoutPosOrder>[3],
  createdAt: string | null = PINNED_CREATED_AT,
): PaidOrderResult {
  const result = checkoutPosOrder(env.db, env.outletId, env.ownerId, input);
  if (createdAt !== null) {
    setCreatedAt(env, result.order.id, createdAt);
  }
  return result;
}

function placeBarOrder(
  env: TestEnv,
  createdAt: string | null = PINNED_CREATED_AT,
): PaidOrderResult {
  return checkoutPinned(
    env,
    {
      orderType: 'TAKEAWAY',
      items: [{ productId: env.bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22_000 }],
    },
    createdAt,
  );
}

function placeComboOrder(
  env: TestEnv,
  createdAt: string | null = PINNED_CREATED_AT,
): PaidOrderResult {
  return checkoutPinned(
    env,
    {
      orderType: 'TAKEAWAY',
      items: [{ productId: env.combo.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 38_500 }],
    },
    createdAt,
  );
}

function ticketIdOf(order: PaidOrderResult, station: 'BAR' | 'KITCHEN'): string {
  return order.kdsTickets.find((t) => t.station === station)!.id;
}

function markReady(env: TestEnv, order: PaidOrderResult): void {
  for (const ticket of order.kdsTickets) {
    advanceKdsTicket(env.db, null, env.outletId, ticket.id, 'READY');
  }
}

function setCreatedAt(env: TestEnv, orderId: string, value: string): void {
  env.db
    .prepare('UPDATE orders SET created_at = ? WHERE id = ?')
    .run(value, orderId);
}

function setTicketReadyAt(env: TestEnv, orderId: string, value: string): void {
  env.db
    .prepare('UPDATE kds_tickets SET ready_at = ? WHERE order_id = ?')
    .run(value, orderId);
}

function setStatus(env: TestEnv, orderId: string, status: string): void {
  env.db
    .prepare('UPDATE orders SET status = ? WHERE id = ?')
    .run(status, orderId);
}

function ids(list: ActiveOrderSummary[]): string[] {
  return list.map((o) => o.id);
}

describe('listActiveOrders', () => {
  it('lists an order as ready only when every ticket is ready', () => {
    const env = setupEnv();
    const order = placeComboOrder(env);

    advanceKdsTicket(env.db, null, env.outletId, ticketIdOf(order, 'BAR'), 'READY');
    const half = listActiveOrders(env.db, env.outletId, NOW_MS);
    expect(half.ready).toEqual([]);
    expect(half.inKitchen).toHaveLength(1);
    expect(half.inKitchen[0].id).toBe(order.order.id);
    expect(half.inKitchen[0].status).toBe('IN_PROGRESS');
    expect(half.inKitchen[0].readyAt).toBeNull();
    expect(half.inKitchen[0].stations).toEqual([
      { station: 'BAR', status: 'READY' },
      { station: 'KITCHEN', status: 'QUEUED' },
    ]);

    advanceKdsTicket(env.db, null, env.outletId, ticketIdOf(order, 'KITCHEN'), 'READY');
    const full = listActiveOrders(env.db, env.outletId, NOW_MS);
    expect(full.ready).toHaveLength(1);
    expect(full.ready[0].id).toBe(order.order.id);
    expect(full.ready[0].status).toBe('READY');
    expect(full.ready[0].readyAt).toMatch(/Z$/);
    expect(full.ready[0].stations).toEqual([
      { station: 'BAR', status: 'READY' },
      { station: 'KITCHEN', status: 'READY' },
    ]);
    expect(full.inKitchen).toEqual([]);

    env.db.close();
  });

  it('shows a combo with a ready bar and a making kitchen as in the kitchen', () => {
    const env = setupEnv();
    const order = placeComboOrder(env);
    advanceKdsTicket(env.db, null, env.outletId, ticketIdOf(order, 'BAR'), 'READY');
    advanceKdsTicket(env.db, null, env.outletId, ticketIdOf(order, 'KITCHEN'), 'PREPARING');

    const result = listActiveOrders(env.db, env.outletId, NOW_MS);
    expect(result.ready).toEqual([]);
    expect(result.inKitchen[0].stations).toEqual([
      { station: 'BAR', status: 'READY' },
      { station: 'KITCHEN', status: 'PREPARING' },
    ]);

    env.db.close();
  });

  it('moves an order back to inKitchen after a ticket undo', () => {
    const env = setupEnv();
    const order = placeComboOrder(env);
    markReady(env, order);
    expect(ids(listActiveOrders(env.db, env.outletId, NOW_MS).ready)).toEqual([
      order.order.id,
    ]);

    undoKdsTicket(env.db, null, env.outletId, ticketIdOf(order, 'KITCHEN'));

    const result = listActiveOrders(env.db, env.outletId, NOW_MS);
    expect(result.ready).toEqual([]);
    expect(ids(result.inKitchen)).toEqual([order.order.id]);
    expect(result.inKitchen[0].readyAt).toBeNull();
    expect(result.inKitchen[0].stations).toEqual([
      { station: 'BAR', status: 'READY' },
      { station: 'KITCHEN', status: 'PREPARING' },
    ]);

    env.db.close();
  });

  it('keeps to the WIB day', () => {
    const env = setupEnv();
    const yesterday = placeBarOrder(env);
    const today = placeBarOrder(env);
    const twoDaysAgo = placeBarOrder(env);
    const twoDaysAgoIso = placeBarOrder(env);
    const dayStart = placeBarOrder(env);
    const dayEnd = placeBarOrder(env);
    const nextDay = placeBarOrder(env);
    for (const o of [
      yesterday,
      today,
      twoDaysAgo,
      twoDaysAgoIso,
      dayStart,
      dayEnd,
      nextDay,
    ]) {
      markReady(env, o);
    }
    // 16:50 UTC on the 27th is 23:50 WIB on the 27th (SQLite text format).
    setCreatedAt(env, yesterday.order.id, '2026-12-27 16:50:00');
    // 17:05 UTC on the 27th is 00:05 WIB on the 28th (ISO format from offline sync).
    setCreatedAt(env, today.order.id, '2026-12-27T17:05:00.000Z');
    setCreatedAt(env, twoDaysAgo.order.id, '2026-12-26 10:00:00');
    setCreatedAt(env, twoDaysAgoIso.order.id, '2026-12-26T00:00:00.000Z');
    // Exactly 00:00:00 WIB and 23:59:59 WIB on the 28th are in; 00:00:00 WIB on the 29th is out.
    setCreatedAt(env, dayStart.order.id, '2026-12-27 17:00:00');
    setCreatedAt(env, dayEnd.order.id, '2026-12-28 16:59:59');
    setCreatedAt(env, nextDay.order.id, '2026-12-28 17:00:00');

    const result = listActiveOrders(env.db, env.outletId, NOW_MS);
    expect(ids(result.ready).sort()).toEqual(
      [today.order.id, dayStart.order.id, dayEnd.order.id].sort(),
    );
    expect(result.inKitchen).toEqual([]);
    expect(
      result.ready.find((o) => o.id === today.order.id)?.createdAt,
    ).toBe('2026-12-27T17:05:00.000Z');

    env.db.close();
  });

  it('orders ready by oldest readyAt and inKitchen by oldest createdAt', () => {
    const env = setupEnv();
    const readyA = placeBarOrder(env);
    const readyB = placeBarOrder(env);
    const readyC = placeBarOrder(env);
    for (const o of [readyA, readyB, readyC]) markReady(env, o);
    // createdAt order is A, C, B; readyAt order is B, C, A.
    setCreatedAt(env, readyA.order.id, '2026-12-28 01:00:00');
    setCreatedAt(env, readyC.order.id, '2026-12-28 01:10:00');
    setCreatedAt(env, readyB.order.id, '2026-12-28 01:30:00');
    setTicketReadyAt(env, readyA.order.id, '2026-12-28 02:30:00');
    setTicketReadyAt(env, readyC.order.id, '2026-12-28 02:20:00');
    setTicketReadyAt(env, readyB.order.id, '2026-12-28 02:10:00');

    const queuedX = placeBarOrder(env);
    const queuedY = placeBarOrder(env);
    const queuedZ = placeBarOrder(env);
    setCreatedAt(env, queuedX.order.id, '2026-12-28 01:40:00');
    setCreatedAt(env, queuedY.order.id, '2026-12-28T01:20:00.000Z');
    setCreatedAt(env, queuedZ.order.id, '2026-12-28 01:50:00');

    const result = listActiveOrders(env.db, env.outletId, NOW_MS);
    expect(ids(result.ready)).toEqual([
      readyB.order.id,
      readyC.order.id,
      readyA.order.id,
    ]);
    expect(result.ready.map((o) => o.readyAt)).toEqual([
      '2026-12-28T02:10:00.000Z',
      '2026-12-28T02:20:00.000Z',
      '2026-12-28T02:30:00.000Z',
    ]);
    expect(ids(result.inKitchen)).toEqual([
      queuedY.order.id,
      queuedX.order.id,
      queuedZ.order.id,
    ]);

    env.db.close();
  });

  it('uses the latest ticket ready_at as readyAt', () => {
    const env = setupEnv();
    const order = placeComboOrder(env);
    markReady(env, order);
    env.db
      .prepare(
        `UPDATE kds_tickets SET ready_at = '2026-12-28 02:00:00'
         WHERE order_id = ? AND kds_station = 'BAR'`,
      )
      .run(order.order.id);
    env.db
      .prepare(
        `UPDATE kds_tickets SET ready_at = '2026-12-28 02:07:00'
         WHERE order_id = ? AND kds_station = 'KITCHEN'`,
      )
      .run(order.order.id);

    const result = listActiveOrders(env.db, env.outletId, NOW_MS);
    expect(result.ready[0].readyAt).toBe('2026-12-28T02:07:00.000Z');

    env.db.close();
  });

  it('leaves out orders without KDS tickets, other outlets, COMPLETED, VOIDED and CANCELLED orders', () => {
    const env = setupEnv();
    const kept = placeBarOrder(env);
    const noTickets = placeBarOrder(env);
    const completed = placeBarOrder(env);
    const voided = placeBarOrder(env);
    const cancelled = placeBarOrder(env);
    const refunded = placeBarOrder(env);

    env.db
      .prepare('DELETE FROM kds_tickets WHERE order_id = ?')
      .run(noTickets.order.id);
    markReady(env, completed);
    setStatus(env, completed.order.id, 'COMPLETED');
    setStatus(env, voided.order.id, 'VOIDED');
    setStatus(env, cancelled.order.id, 'CANCELLED');
    setStatus(env, refunded.order.id, 'REFUNDED');

    const result = listActiveOrders(env.db, env.outletId, NOW_MS);
    expect(result.ready).toEqual([]);
    expect(ids(result.inKitchen)).toEqual([kept.order.id]);

    env.db
      .prepare(
        `INSERT INTO outlets (id, name, address, phone, language)
         VALUES ('outlet-2', 'Cabang Dua', 'Jl. Teh 99', '08111111111', 'id')`,
      )
      .run();
    expect(listActiveOrders(env.db, 'outlet-2', NOW_MS)).toEqual({
      ready: [],
      inKitchen: [],
    });

    env.db.close();
  });

  it('uses the KDS location label', () => {
    const env = setupEnv();
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, {
      area: 'Indoor',
      code: 'T04',
      label: 'Meja 04',
      capacity: 4,
    });

    const takeaway = checkoutPinned(env, {
      orderType: 'TAKEAWAY',
      customerName: 'Budi',
      items: [{ productId: env.bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22_000 }],
    });
    env.db
      .prepare("UPDATE orders SET queue_number = '12' WHERE id = ?")
      .run(takeaway.order.id);
    const dineIn = checkoutPinned(env, {
      orderType: 'DINE_IN',
      standNumber: 7,
      items: [{ productId: env.bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 23_100 }],
    });
    // A QR order still goes by its table: same shape as a paid QR order, no stand number.
    const qrDineIn = checkoutPinned(env, {
      orderType: 'DINE_IN',
      standNumber: 7,
      items: [{ productId: env.bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 23_100 }],
    });
    env.db
      .prepare(
        "UPDATE orders SET source = 'QR', table_id = ?, stand_number = NULL WHERE id = ?",
      )
      .run(table.id, qrDineIn.order.id);
    const delivery = checkoutPinned(env, {
      orderType: 'DELIVERY',
      deliveryChannel: 'GOFOOD',
      externalOrderRef: '#GF-882',
      items: [{ productId: env.kitchen.id, qty: 2 }],
      payments: [{ method: 'GOFOOD_SETTLEMENT', amountRp: 48_000 }],
    });

    const result = listActiveOrders(env.db, env.outletId, NOW_MS);
    const byId = new Map(result.inKitchen.map((o) => [o.id, o]));
    expect(byId.get(takeaway.order.id)?.locationLabel).toBe(
      'Takeaway - Budi (queue 12)',
    );
    expect(byId.get(takeaway.order.id)?.customerName).toBe('Budi');
    expect(byId.get(takeaway.order.id)?.queueNumber).toBe('12');
    expect(byId.get(dineIn.order.id)?.locationLabel).toBe('Stand 7');
    expect(byId.get(dineIn.order.id)?.standNumber).toBe(7);
    expect(byId.get(dineIn.order.id)?.tableCode).toBeNull();
    expect(byId.get(dineIn.order.id)?.tableLabel).toBe('Stand 7');
    expect(byId.get(qrDineIn.order.id)?.locationLabel).toBe('Meja 04');
    expect(byId.get(qrDineIn.order.id)?.standNumber).toBeNull();
    expect(byId.get(qrDineIn.order.id)?.tableCode).toBe(table.code);
    expect(byId.get(qrDineIn.order.id)?.tableLabel).toBe('Meja 04');
    expect(byId.get(takeaway.order.id)?.standNumber).toBeNull();
    expect(byId.get(takeaway.order.id)?.tableLabel).toBeNull();
    expect(byId.get(delivery.order.id)?.locationLabel).toBe('GoFood #GF-882');
    expect(byId.get(delivery.order.id)?.deliveryChannel).toBe('GOFOOD');
    expect(byId.get(delivery.order.id)?.externalOrderRef).toBe('#GF-882');

    env.db.close();
  });
});

describe('getActiveOrderSummary', () => {
  it('returns one order summary regardless of status or day, with readyAt kept once completed', () => {
    const env = setupEnv();
    const order = placeComboOrder(env);

    const waiting = getActiveOrderSummary(env.db, env.outletId, order.order.id)!;
    expect(waiting.id).toBe(order.order.id);
    expect(waiting.orderNumber).toBe(order.order.orderNumber);
    expect(waiting.source).toBe('POS');
    expect(waiting.status).toBe('PAID');
    expect(waiting.readyAt).toBeNull();

    markReady(env, order);
    setStatus(env, order.order.id, 'COMPLETED');
    setCreatedAt(env, order.order.id, '2026-01-02 03:04:05');

    const done = getActiveOrderSummary(env.db, env.outletId, order.order.id)!;
    expect(done.status).toBe('COMPLETED');
    expect(done.readyAt).toMatch(/Z$/);
    expect(done.createdAt).toBe('2026-01-02T03:04:05.000Z');

    env.db.close();
  });

  it('returns null for unknown orders, other outlets and orders without tickets', () => {
    const env = setupEnv();
    const order = placeBarOrder(env);
    env.db
      .prepare(
        `INSERT INTO outlets (id, name, address, phone, language)
         VALUES ('outlet-2', 'Cabang Dua', 'Jl. Teh 99', '08111111111', 'id')`,
      )
      .run();

    expect(getActiveOrderSummary(env.db, env.outletId, 'missing')).toBeNull();
    expect(getActiveOrderSummary(env.db, 'outlet-2', order.order.id)).toBeNull();

    env.db
      .prepare('DELETE FROM kds_tickets WHERE order_id = ?')
      .run(order.order.id);
    expect(
      getActiveOrderSummary(env.db, env.outletId, order.order.id),
    ).toBeNull();

    env.db.close();
  });
});

describe('GET /api/orders/active', () => {
  it('is limited to owner and cashier and returns summaries without money or items', async () => {
    const env = setupEnv();
    // The route reads Date.now(), so these two keep the wall-clock created_at.
    const readyOrder = placeBarOrder(env, null);
    markReady(env, readyOrder);
    const waitingOrder = placeComboOrder(env, null);
    const app = createApp(env.db);

    const unauth = await app.request('/api/orders/active');
    expect(unauth.status).toBe(401);

    for (const token of [env.baristaToken, env.kitchenToken]) {
      const res = await app.request('/api/orders/active', {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(403);
    }

    for (const token of [env.ownerToken, env.cashierToken]) {
      const res = await app.request('/api/orders/active', {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as ActiveOrdersResult;
      expect(ids(body.ready)).toEqual([readyOrder.order.id]);
      expect(ids(body.inKitchen)).toEqual([waitingOrder.order.id]);

      for (const summary of [...body.ready, ...body.inKitchen]) {
        const keys = Object.keys(summary);
        for (const forbidden of [
          'subtotal',
          'totalAmount',
          'items',
          'totalCogsSnapshot',
        ]) {
          expect(keys).not.toContain(forbidden);
        }
        expect(keys.sort()).toEqual(
          [
            'id',
            'orderNumber',
            'orderType',
            'source',
            'customerName',
            'queueNumber',
            'tableCode',
            'tableLabel',
            'standNumber',
            'deliveryChannel',
            'externalOrderRef',
            'locationLabel',
            'status',
            'createdAt',
            'readyAt',
            'stations',
          ].sort(),
        );
      }
    }

    env.db.close();
  });
});

function expectOrderError(
  fn: () => unknown,
  status: number,
  code: string,
  message: string,
): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(OrderError);
  const err = caught as OrderError;
  expect(err.status).toBe(status);
  expect(err.code).toBe(code);
  expect(err.userMessage).toBe(message);
}

describe('completeReadyOrder', () => {
  it('completes a READY order and takes it off the list', () => {
    const env = setupEnv();
    const order = placeComboOrder(env);
    markReady(env, order);

    const summary = completeReadyOrder(
      env.db,
      null,
      env.outletId,
      order.order.id,
    );

    expect(summary.id).toBe(order.order.id);
    expect(summary.status).toBe('COMPLETED');
    expect(summary.readyAt).toMatch(/Z$/);
    const row = env.db
      .prepare('SELECT status, completed_at, updated_at FROM orders WHERE id = ?')
      .get(order.order.id) as {
      status: string;
      completed_at: string | null;
      updated_at: string | null;
    };
    expect(row.status).toBe('COMPLETED');
    expect(row.completed_at).toBeTruthy();
    expect(row.updated_at).toBeTruthy();

    const result = listActiveOrders(env.db, env.outletId, NOW_MS);
    expect(result.ready).toEqual([]);
    expect(result.inKitchen).toEqual([]);

    env.db.close();
  });

  it('rejects other statuses with 409', () => {
    const env = setupEnv();

    const inProgress = placeComboOrder(env);
    advanceKdsTicket(
      env.db,
      null,
      env.outletId,
      ticketIdOf(inProgress, 'BAR'),
      'READY',
    );
    expectOrderError(
      () => completeReadyOrder(env.db, null, env.outletId, inProgress.order.id),
      409,
      'ORDER_NOT_READY',
      "This order isn't ready yet.",
    );

    const paid = placeBarOrder(env);
    expectOrderError(
      () => completeReadyOrder(env.db, null, env.outletId, paid.order.id),
      409,
      'ORDER_NOT_READY',
      "This order isn't ready yet.",
    );

    const done = placeBarOrder(env);
    markReady(env, done);
    completeReadyOrder(env.db, null, env.outletId, done.order.id);
    expectOrderError(
      () => completeReadyOrder(env.db, null, env.outletId, done.order.id),
      409,
      'ORDER_ALREADY_COMPLETED',
      'This order was already picked up.',
    );

    const voided = placeBarOrder(env);
    markReady(env, voided);
    voidAndRefundOrder(env.db, env.outletId, env.ownerId, voided.order.id, {
      ownerPin: '1234',
      reason: 'Wrong order',
      restockDecision: 'WASTE',
      refundMethod: 'CASH',
    });
    expectOrderError(
      () => completeReadyOrder(env.db, null, env.outletId, voided.order.id),
      409,
      'ORDER_NOT_COMPLETABLE',
      "This order can't be completed.",
    );

    for (const status of ['CANCELLED', 'REFUNDED']) {
      const other = placeBarOrder(env);
      setStatus(env, other.order.id, status);
      expectOrderError(
        () => completeReadyOrder(env.db, null, env.outletId, other.order.id),
        409,
        'ORDER_NOT_COMPLETABLE',
        "This order can't be completed.",
      );
    }

    for (const status of ['DRAFT', 'AWAITING_PAYMENT', 'AWAITING_VERIFICATION']) {
      const other = placeBarOrder(env);
      setStatus(env, other.order.id, status);
      expectOrderError(
        () => completeReadyOrder(env.db, null, env.outletId, other.order.id),
        409,
        'ORDER_NOT_READY',
        "This order isn't ready yet.",
      );
    }

    env.db.close();
  });

  it('rejects an unknown order and an order of another outlet with 404', () => {
    const env = setupEnv();
    const order = placeBarOrder(env);
    markReady(env, order);
    env.db
      .prepare(
        `INSERT INTO outlets (id, name, address, phone, language)
         VALUES ('outlet-2', 'Cabang Dua', 'Jl. Teh 99', '08111111111', 'id')`,
      )
      .run();

    expectOrderError(
      () => completeReadyOrder(env.db, null, 'outlet-2', order.order.id),
      404,
      'ORDER_NOT_FOUND',
      'Order not found.',
    );
    expectOrderError(
      () => completeReadyOrder(env.db, null, env.outletId, 'missing'),
      404,
      'ORDER_NOT_FOUND',
      'Order not found.',
    );
    const row = env.db
      .prepare('SELECT status FROM orders WHERE id = ?')
      .get(order.order.id) as { status: string };
    expect(row.status).toBe('READY');

    // A READY order without tickets should not exist; if it does, nothing changes.
    env.db
      .prepare('DELETE FROM kds_tickets WHERE order_id = ?')
      .run(order.order.id);
    expectOrderError(
      () => completeReadyOrder(env.db, null, env.outletId, order.order.id),
      404,
      'ORDER_NOT_FOUND',
      'Order not found.',
    );
    const after = env.db
      .prepare('SELECT status, completed_at FROM orders WHERE id = ?')
      .get(order.order.id) as { status: string; completed_at: string | null };
    expect(after.status).toBe('READY');
    expect(after.completed_at).toBeNull();

    env.db.close();
  });

  it('publishes order.updated to pos, kds and order:<id> after commit', () => {
    const env = setupEnv();
    const hub = createRealtimeHub();
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, {
      area: 'Indoor',
      code: 'T07',
      label: 'Meja 07',
      capacity: 4,
    });
    const order = checkoutPinned(env, {
      orderType: 'DINE_IN',
      tableId: table.id,
      standNumber: 7,
      items: [{ productId: env.bar.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 23_100 }],
    });
    env.db
      .prepare("UPDATE orders SET queue_number = '7' WHERE id = ?")
      .run(order.order.id);
    markReady(env, order);

    const posEvents: RealtimeEvent[] = [];
    const kdsEvents: RealtimeEvent[] = [];
    const orderEvents: RealtimeEvent[] = [];
    hub.subscribe(env.outletId, 'pos', (e) => posEvents.push(e));
    hub.subscribe(env.outletId, 'kds', (e) => kdsEvents.push(e));
    hub.subscribe(env.outletId, `order:${order.order.id}`, (e) =>
      orderEvents.push(e),
    );

    expect(() =>
      withTransaction(env.db, () => {
        completeReadyOrder(env.db, hub, env.outletId, order.order.id);
        throw new Error('force rollback');
      }),
    ).toThrow('force rollback');
    expect(posEvents).toHaveLength(0);
    expect(kdsEvents).toHaveLength(0);
    expect(orderEvents).toHaveLength(0);

    completeReadyOrder(env.db, hub, env.outletId, order.order.id);

    const updatedAt = (
      env.db
        .prepare('SELECT updated_at FROM orders WHERE id = ?')
        .get(order.order.id) as { updated_at: string }
    ).updated_at;
    const expected = {
      orderId: order.order.id,
      orderNumber: order.order.orderNumber,
      status: 'COMPLETED',
      tableId: table.id,
      queueNumber: '7',
      updatedAt: new Date(`${updatedAt.replace(' ', 'T')}Z`).toISOString(),
    };
    for (const events of [posEvents, kdsEvents, orderEvents]) {
      expect(events.map((e) => e.event)).toEqual(['order.updated']);
      expect(events[0]!.data).toEqual(expected);
    }

    env.db.close();
  });

  it('refuses a KDS undo once the order is completed', () => {
    const env = setupEnv();
    const order = placeBarOrder(env);
    markReady(env, order);
    completeReadyOrder(env.db, null, env.outletId, order.order.id);

    let caught: unknown;
    try {
      undoKdsTicket(env.db, null, env.outletId, ticketIdOf(order, 'BAR'));
    } catch (err) {
      caught = err;
    }
    expect((caught as { code?: string }).code).toBe('INVALID_ORDER_STATUS');
    const row = env.db
      .prepare('SELECT status FROM orders WHERE id = ?')
      .get(order.order.id) as { status: string };
    expect(row.status).toBe('COMPLETED');

    env.db.close();
  });

  it('does not change the report numbers', () => {
    const env = setupEnv();
    const first = placeBarOrder(env);
    const second = placeComboOrder(env);
    markReady(env, first);
    markReady(env, second);
    const range = {
      fromIso: '2020-01-01T00:00:00.000Z',
      toIso: '2100-01-01T00:00:00.000Z',
    };

    const financialBefore = getFinancialSummary(env.db, env.outletId, range);
    const productsBefore = getProductPerformance(env.db, env.outletId, range);
    expect(financialBefore.orderCount).toBe(2);

    completeReadyOrder(env.db, null, env.outletId, first.order.id);
    completeReadyOrder(env.db, null, env.outletId, second.order.id);

    expect(getFinancialSummary(env.db, env.outletId, range)).toEqual(
      financialBefore,
    );
    expect(getProductPerformance(env.db, env.outletId, range)).toEqual(
      productsBefore,
    );

    env.db.close();
  });
});

describe('POST /api/orders/:id/complete', () => {
  it('lets owner, cashier, barista and kitchen complete a ready order and answers 409 the second time', async () => {
    const env = setupEnv();
    const app = createApp(env.db);
    const tokens = [
      env.ownerToken,
      env.cashierToken,
      env.baristaToken,
      env.kitchenToken,
    ];

    for (const token of tokens) {
      const order = placeBarOrder(env);
      markReady(env, order);

      const res = await app.request(`/api/orders/${order.order.id}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { order: ActiveOrderSummary };
      expect(body.order.id).toBe(order.order.id);
      expect(body.order.status).toBe('COMPLETED');
      expect(body.order.readyAt).toMatch(/Z$/);

      const again = await app.request(`/api/orders/${order.order.id}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(again.status).toBe(409);
      expect(await again.json()).toEqual({
        error: 'This order was already picked up.',
        code: 'ORDER_ALREADY_COMPLETED',
      });
    }

    env.db.close();
  });

  it('answers 401 without a token and 404 for an unknown order', async () => {
    const env = setupEnv();
    const app = createApp(env.db);
    const order = placeBarOrder(env);
    markReady(env, order);

    const unauth = await app.request(`/api/orders/${order.order.id}/complete`, {
      method: 'POST',
    });
    expect(unauth.status).toBe(401);

    const missing = await app.request('/api/orders/missing/complete', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.cashierToken}` },
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: 'Order not found.',
      code: 'ORDER_NOT_FOUND',
    });

    const row = env.db
      .prepare('SELECT status FROM orders WHERE id = ?')
      .get(order.order.id) as { status: string };
    expect(row.status).toBe('READY');

    env.db.close();
  });

  it('answers 409 ORDER_NOT_READY for an order still in the kitchen', async () => {
    const env = setupEnv();
    const app = createApp(env.db);
    const order = placeComboOrder(env);

    const res = await app.request(`/api/orders/${order.order.id}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.baristaToken}` },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "This order isn't ready yet.",
      code: 'ORDER_NOT_READY',
    });

    env.db.close();
  });
});
