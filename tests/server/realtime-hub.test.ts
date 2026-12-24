import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/server/app';
import { afterCommit, openDb, withTransaction } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import {
  generateOpaqueToken,
  hashOpaqueToken,
  hashSecret,
  verifyOpaqueToken,
} from '../../src/server/lib/crypto';
import type { AppEnv } from '../../src/server/middleware/auth';
import {
  attachRealtimeHub,
  createRealtimeHub,
  getRealtimeHub,
  type RealtimeHub,
} from '../../src/server/realtime/hub';
import {
  createEventRoutes,
} from '../../src/server/routes/events';
import { createSession } from '../../src/server/services/authService';
import { createProduct } from '../../src/server/services/catalogService';
import {
  createIngredient,
  produceBatch,
  recordStockIn,
  recordStockOpname,
  recordWaste,
  saveSubRecipeFormula,
} from '../../src/server/services/inventoryService';
import {
  checkoutPosOrder,
  finalizeOrderToPaid,
  saveHoldDraft,
  syncOfflineOrders,
  voidAndRefundOrder,
} from '../../src/server/services/orderService';
import { openShift } from '../../src/server/services/shiftService';

interface ParsedSseFrame {
  comment?: string;
  event?: string;
  data?: string;
}

function parseSseFrames(chunk: string): ParsedSseFrame[] {
  const frames: ParsedSseFrame[] = [];
  const blocks = chunk.split(/\n\n+/);
  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block) continue;
    const lines = block.split(/\r?\n/);
    if (lines.every((l) => l.startsWith(':'))) {
      frames.push({ comment: lines.map((l) => l.slice(1).trim()).join('\n') });
      continue;
    }
    let event: string | undefined;
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    frames.push({ event, data: dataLines.join('\n') });
  }
  return frames;
}

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (accumulated: string) => boolean,
  timeoutMs = 2000,
): Promise<string> {
  const decoder = new TextDecoder();
  let accumulated = '';
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const remaining = Math.max(10, deadline - Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`SSE read timeout. Buffer:\n${accumulated}`)),
          remaining,
        );
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    if (next.done) {
      break;
    }
    accumulated += decoder.decode(next.value, { stream: true });
    if (predicate(accumulated)) {
      return accumulated;
    }
  }
  throw new Error(`SSE condition not met within ${timeoutMs}ms. Buffer:\n${accumulated}`);
}

function setupEnv(): {
  db: DatabaseSync;
  hub: RealtimeHub;
  app: Hono<AppEnv>;
  outletId: string;
  otherOutletId: string;
  ownerId: string;
  cashierId: string;
  baristaId: string;
  kitchenId: string;
  ownerToken: string;
  cashierToken: string;
  baristaToken: string;
  kitchenToken: string;
  otherOwnerToken: string;
} {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });

  const cashierId = 'user-cashier-1';
  const baristaId = 'user-barista-1';
  const kitchenId = 'user-kitchen-1';
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Kasir', NULL, NULL, ?, 'CASHIER', 1)`,
  ).run(cashierId, outletId, hashSecret('5678'));
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Barista', NULL, NULL, ?, 'BARISTA', 1)`,
  ).run(baristaId, outletId, hashSecret('9012'));
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Dapur', NULL, NULL, ?, 'KITCHEN', 1)`,
  ).run(kitchenId, outletId, hashSecret('3456'));

  const otherOutletId = 'outlet-2';
  const otherOwnerId = 'user-owner-2';
  db.prepare(`INSERT INTO outlets (id, name) VALUES (?, 'Outlet Dua')`).run(
    otherOutletId,
  );
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Owner Dua', NULL, NULL, ?, 'OWNER', 1)`,
  ).run(otherOwnerId, otherOutletId, hashSecret('7777'));

  const ownerToken = createSession(db, ownerId, outletId).token;
  const cashierToken = createSession(db, cashierId, outletId).token;
  const baristaToken = createSession(db, baristaId, outletId).token;
  const kitchenToken = createSession(db, kitchenId, outletId).token;
  const otherOwnerToken = createSession(db, otherOwnerId, otherOutletId).token;

  const hub = createRealtimeHub();
  const app = createApp(db, hub);

  return {
    db,
    hub,
    app,
    outletId,
    otherOutletId,
    ownerId,
    cashierId,
    baristaId,
    kitchenId,
    ownerToken,
    cashierToken,
    baristaToken,
    kitchenToken,
    otherOwnerToken,
  };
}

describe('RealtimeHub channel routing', () => {
  it('delivers events only to matching outlet and channel subscribers and cleans up on unsubscribe', () => {
    const hub = createRealtimeHub();
    const kdsFn = vi.fn();
    const posFn = vi.fn();
    const otherOutletFn = vi.fn();

    const offKds = hub.subscribe('outlet-1', 'kds', kdsFn);
    const offPos = hub.subscribe('outlet-1', 'pos', posFn);
    const offOther = hub.subscribe('outlet-2', 'kds', otherOutletFn);

    expect(hub.listenerCount('outlet-1', 'kds')).toBe(1);
    expect(hub.listenerCount()).toBe(3);

    hub.publish('outlet-1', 'kds', 'kds.ticket.created', { ticketId: 't1' });
    expect(kdsFn).toHaveBeenCalledWith({
      event: 'kds.ticket.created',
      data: { ticketId: 't1' },
    });
    expect(posFn).not.toHaveBeenCalled();
    expect(otherOutletFn).not.toHaveBeenCalled();

    offKds();
    offKds(); // idempotent
    expect(hub.listenerCount('outlet-1', 'kds')).toBe(0);

    hub.publish('outlet-1', 'kds', 'kds.ticket.updated', { ticketId: 't1' });
    expect(kdsFn).toHaveBeenCalledTimes(1);

    offPos();
    offOther();
    expect(hub.listenerCount()).toBe(0);
  });

  it('isolates subscriber errors and prevents composite key collisions', () => {
    const hub = createRealtimeHub();
    const badFn = vi.fn(() => {
      throw new Error('listener boom');
    });
    const goodFn = vi.fn();
    const collisionFn = vi.fn();

    hub.subscribe('a:b', 'c', collisionFn);
    hub.subscribe('a', 'b:c', badFn);
    hub.subscribe('a', 'b:c', goodFn);

    expect(() =>
      hub.publish('a', 'b:c', 'order.updated', { orderId: 'o1' }),
    ).not.toThrow();
    expect(badFn).toHaveBeenCalledTimes(1);
    expect(goodFn).toHaveBeenCalledTimes(1);
    expect(collisionFn).not.toHaveBeenCalled();
  });

  it('attaches and retrieves hubs per DatabaseSync instance', () => {
    const db = openDb(':memory:');
    expect(getRealtimeHub(db)).toBeUndefined();
    const hub = createRealtimeHub();
    attachRealtimeHub(db, hub);
    expect(getRealtimeHub(db)).toBe(hub);
    db.close();
  });
});

describe('Opaque tracking token helpers', () => {
  it('generates high-entropy opaque tokens and verifies SHA-256 hashes in constant time', () => {
    const token = generateOpaqueToken();
    const other = generateOpaqueToken();
    expect(token).not.toBe(other);
    expect(token.length).toBeGreaterThanOrEqual(32);

    const hash = hashOpaqueToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyOpaqueToken(token, hash)).toBe(true);
    expect(verifyOpaqueToken(other, hash)).toBe(false);
    expect(verifyOpaqueToken('', hash)).toBe(false);
    expect(verifyOpaqueToken(token, null)).toBe(false);
    expect(verifyOpaqueToken(token, 'not-a-hex-hash')).toBe(false);
  });
});

describe('afterCommit transaction semantics', () => {
  it('runs callbacks only after outermost commit and discards callbacks on rollback or savepoint rollback', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const events: string[] = [];

    afterCommit(db, () => events.push('outside'));
    expect(events).toEqual(['outside']);

    events.length = 0;
    withTransaction(db, () => {
      afterCommit(db, () => events.push('outer-before'));
      expect(() =>
        withTransaction(db, () => {
          afterCommit(db, () => events.push('inner-rolled-back'));
          throw new Error('inner fail');
        }),
      ).toThrow('inner fail');
      afterCommit(db, () => events.push('outer-after'));
      expect(events).toEqual([]);
    });
    expect(events).toEqual(['outer-before', 'outer-after']);

    events.length = 0;
    expect(() =>
      withTransaction(db, () => {
        afterCommit(db, () => events.push('should-not-run'));
        throw new Error('outer fail');
      }),
    ).toThrow('outer fail');
    expect(events).toEqual([]);

    db.close();
  });
});

describe('GET /api/events SSE endpoint', () => {
  it('validates channel lists and blocks mixed public+staff requests', async () => {
    const { app, db, ownerToken } = setupEnv();
    const headers = { Authorization: `Bearer ${ownerToken}` };

    expect((await app.request('/api/events', { headers })).status).toBe(400);
    expect((await app.request('/api/events?channels=,', { headers })).status).toBe(400);
    expect((await app.request('/api/events?channel=invalid', { headers })).status).toBe(400);
    expect(
      (await app.request('/api/events?channels=pos,order:abc', { headers })).status,
    ).toBe(400);
    expect(
      (await app.request('/api/events?channels=order:a,order:b&token=tok')).status,
    ).toBe(400);

    db.close();
  });

  it('enforces staff RBAC across pos, kds, and catalog channels', async () => {
    const {
      app,
      db,
      hub,
      outletId,
      ownerToken,
      cashierToken,
      baristaToken,
      kitchenToken,
    } = setupEnv();

    // Unauthenticated
    expect((await app.request('/api/events?channel=pos')).status).toBe(401);
    expect(
      (
        await app.request('/api/events?channel=pos', {
          headers: { Authorization: 'Bearer expired-token' },
        })
      ).status,
    ).toBe(401);

    // BARISTA & KITCHEN forbidden on pos
    expect(
      (
        await app.request('/api/events?channel=pos', {
          headers: { Authorization: `Bearer ${baristaToken}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/events?channels=pos,kds', {
          headers: { Authorization: `Bearer ${kitchenToken}` },
        })
      ).status,
    ).toBe(403);

    // BARISTA & KITCHEN allowed on kds & catalog
    for (const token of [baristaToken, kitchenToken, cashierToken, ownerToken]) {
      const controller = new AbortController();
      const res = await app.request('/api/events?channels=kds,catalog', {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      controller.abort();
      await res.body?.cancel();
    }

    // CASHIER & OWNER allowed on pos and receive live scoped events
    const controller = new AbortController();
    const res = await app.request('/api/events?channels=pos,kds', {
      headers: { Authorization: `Bearer ${cashierToken}` },
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    const reader = res.body!.getReader();
    await readUntil(reader, (buf) => buf.includes(':connected'));

    hub.publish('outlet-2', 'pos', 'order.updated', { orderId: 'other' });
    hub.publish(outletId, 'pos', 'order.updated', { orderId: 'ord-1' });
    hub.publish(outletId, 'kds', 'kds.ticket.created', { ticketId: 't-1' });

    const chunk = await readUntil(reader, (buf) => buf.includes('t-1'));
    const frames = parseSseFrames(chunk).filter((f) => f.event);
    expect(frames).toEqual([
      { event: 'order.updated', data: JSON.stringify({ orderId: 'ord-1' }) },
      { event: 'kds.ticket.created', data: JSON.stringify({ ticketId: 't-1' }) },
    ]);

    expect(hub.listenerCount(outletId, 'pos')).toBe(1);
    expect(hub.listenerCount(outletId, 'kds')).toBe(1);

    controller.abort();
    await vi.waitFor(() => {
      expect(hub.listenerCount(outletId, 'pos')).toBe(0);
      expect(hub.listenerCount(outletId, 'kds')).toBe(0);
    });

    db.close();
  });

  it('authenticates public order:<orderId> stream via trackingToken and isolates by order outlet', async () => {
    const { app, db, hub, otherOutletId } = setupEnv();
    const orderId = 'qr-order-1';
    const orderNoHashId = 'qr-order-no-hash';
    const trackingToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(trackingToken);

    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, tracking_token_hash)
       VALUES (?, ?, 'QR-0001', 'QR', 'DINE_IN', 'AWAITING_VERIFICATION', ?)`,
    ).run(orderId, otherOutletId, tokenHash);
    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, tracking_token_hash)
       VALUES (?, ?, 'QR-0002', 'QR', 'DINE_IN', 'AWAITING_VERIFICATION', NULL)`,
    ).run(orderNoHashId, otherOutletId);

    expect(
      (await app.request(`/api/events?channel=order:${orderId}`)).status,
    ).toBe(401);
    expect(
      (await app.request(`/api/events?channel=order:missing&token=${trackingToken}`))
        .status,
    ).toBe(403);
    expect(
      (await app.request(`/api/events?channel=order:${orderId}&token=wrong-token`))
        .status,
    ).toBe(403);
    expect(
      (
        await app.request(
          `/api/events?channel=order:${orderNoHashId}&token=${trackingToken}`,
        )
      ).status,
    ).toBe(403);

    const controller = new AbortController();
    const res = await app.request(
      `/api/events?channel=order:${orderId}&token=${encodeURIComponent(trackingToken)}`,
      { signal: controller.signal },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store, no-transform');
    const reader = res.body!.getReader();
    await readUntil(reader, (buf) => buf.includes(':connected'));

    // Wrong outlet should not leak
    hub.publish('outlet-wrong', `order:${orderId}`, 'order.updated', {
      status: 'WRONG',
    });
    hub.publish(otherOutletId, `order:${orderId}`, 'order.updated', {
      orderId,
      status: 'PAID',
    });

    const chunk = await readUntil(reader, (buf) => buf.includes('PAID'));
    const frames = parseSseFrames(chunk).filter((f) => f.event);
    expect(frames).toEqual([
      {
        event: 'order.updated',
        data: JSON.stringify({ orderId, status: 'PAID' }),
      },
    ]);

    controller.abort();
    await vi.waitFor(() => {
      expect(hub.listenerCount(otherOutletId, `order:${orderId}`)).toBe(0);
    });

    db.close();
  });

  it('emits periodic :heartbeat comments and clears timer on abort', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId, ownerId } = seedDefaultOutlet(db, {
      ownerEmail: 'o@k.local',
      ownerPassword: 'password123',
      ownerPin: '1234',
    });
    const token = createSession(db, ownerId, outletId).token;
    const hub = createRealtimeHub();
    attachRealtimeHub(db, hub);

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('db', db);
      c.set('realtimeHub', hub);
      await next();
    });
    app.route('/api/events', createEventRoutes({ heartbeatIntervalMs: 30 }));

    const controller = new AbortController();
    const res = await app.request('/api/events?channel=kds', {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    const reader = res.body!.getReader();
    const chunk = await readUntil(reader, (buf) => buf.includes(':heartbeat'));
    expect(chunk).toContain(':heartbeat');

    controller.abort();
    await vi.waitFor(() => {
      expect(hub.listenerCount(outletId, 'kds')).toBe(0);
    });

    db.close();
  });

  it('rate-limits repeated invalid/missing public order tokens per IP+order and caps concurrent streams per order', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId } = seedDefaultOutlet(db, {
      ownerEmail: 'o2@k.local',
      ownerPassword: 'password123',
      ownerPin: '1234',
    });
    const hub = createRealtimeHub();
    attachRealtimeHub(db, hub);

    const tokenA = generateOpaqueToken();
    const tokenB = generateOpaqueToken();
    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, tracking_token_hash)
       VALUES (?, ?, 'QR-101', 'QR', 'DINE_IN', 'AWAITING_VERIFICATION', ?)`,
    ).run('ord-a', outletId, hashOpaqueToken(tokenA));
    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, tracking_token_hash)
       VALUES (?, ?, 'QR-102', 'QR', 'DINE_IN', 'AWAITING_VERIFICATION', ?)`,
    ).run('ord-b', outletId, hashOpaqueToken(tokenB));

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('db', db);
      c.set('realtimeHub', hub);
      await next();
    });
    app.route(
      '/api/events',
      createEventRoutes({
        invalidTokenMaxFailures: 2,
        invalidTokenWindowMs: 60_000,
        maxPublicOrderStreams: 2,
      }),
    );

    const ipHeaders = { 'x-forwarded-for': '203.0.113.55' };

    // Two invalid/missing attempts on ord-a block only (ip, ord-a)
    expect(
      (
        await app.request('/api/events?channel=order:ord-a', {
          headers: ipHeaders,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await app.request('/api/events?channel=order:ord-a&token=wrong', {
          headers: ipHeaders,
        })
      ).status,
    ).toBe(403);
    const blocked = await app.request(
      `/api/events?channel=order:ord-a&token=${encodeURIComponent(tokenA)}`,
      { headers: ipHeaders },
    );
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { code: string }).code).toBe(
      'RATE_LIMITED',
    );

    // Same IP can still open ord-b up to maxPublicOrderStreams (2)
    const c1 = new AbortController();
    const c2 = new AbortController();
    const r1 = await app.request(
      `/api/events?channel=order:ord-b&token=${encodeURIComponent(tokenB)}`,
      { headers: ipHeaders, signal: c1.signal },
    );
    const r2 = await app.request(
      `/api/events?channel=order:ord-b&token=${encodeURIComponent(tokenB)}`,
      { headers: ipHeaders, signal: c2.signal },
    );
    expect(r1.status).toBe(200);
    expect(r1.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(r2.status).toBe(200);

    const reader1 = r1.body!.getReader();
    const reader2 = r2.body!.getReader();
    await readUntil(reader1, (buf) => buf.includes(':connected'));
    await readUntil(reader2, (buf) => buf.includes(':connected'));

    const capped = await app.request(
      `/api/events?channel=order:ord-b&token=${encodeURIComponent(tokenB)}`,
      { headers: { 'x-forwarded-for': '203.0.113.56' } },
    );
    expect(capped.status).toBe(429);
    const cappedBody = (await capped.json()) as { code: string; error: string };
    expect(cappedBody.code).toBe('TOO_MANY_CONNECTIONS');
    expect(cappedBody.error).toMatch(/Too many live tracking connections/i);

    c1.abort();
    await vi.waitFor(() => {
      expect(hub.listenerCount(outletId, 'order:ord-b')).toBe(1);
    });

    const c3 = new AbortController();
    const r3 = await app.request(
      `/api/events?channel=order:ord-b&token=${encodeURIComponent(tokenB)}`,
      { headers: { 'x-forwarded-for': '203.0.113.56' }, signal: c3.signal },
    );
    expect(r3.status).toBe(200);

    c2.abort();
    c3.abort();
    await vi.waitFor(() => {
      expect(hub.listenerCount(outletId, 'order:ord-b')).toBe(0);
    });

    db.close();
  });
});

describe('Post-commit SSE emissions from orderService and inventoryService', () => {
  function seedCatalogAndStock(
    db: DatabaseSync,
    outletId: string,
    ownerId: string,
  ) {
    openShift(db, outletId, ownerId, 100_000);
    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K1',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 10,
    });
    const bread = createIngredient(db, outletId, {
      name: 'Roti',
      sku: 'R1',
      ingredientType: 'RAW',
      baseUnit: 'pcs',
      minStock: 1,
    });
    const syrup = createIngredient(db, outletId, {
      name: 'Sirup',
      sku: 'S1',
      ingredientType: 'SUB_RECIPE',
      baseUnit: 'ml',
      minStock: 10,
    });
    saveSubRecipeFormula(db, outletId, syrup.id, {
      yieldQty: 100,
      lines: [{ ingredientId: coffee.id, qty: 10 }],
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 100,
      totalCostRp: 20_000,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: bread.id,
      qtyBase: 5,
      totalCostRp: 25_000,
    });
    const drink = createProduct(db, outletId, {
      name: 'Kopi Hitam',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });
    const food = createProduct(db, outletId, {
      name: 'Roti Bakar',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 15_000,
      baseRecipe: [{ ingredientId: bread.id, qty: 1 }],
    });
    const combo = createProduct(db, outletId, {
      name: 'Paket Pagi',
      productType: 'COMBO',
      station: 'BAR',
      priceRp: 30_000,
      comboItems: [
        { productId: drink.id, qty: 1 },
        { productId: food.id, qty: 1 },
      ],
    });
    return { coffee, bread, syrup, drink, food, combo };
  }

  it('emits order.updated, kds.ticket.created, and catalog.availability.updated only after commit', () => {
    const { db, hub, outletId, ownerId } = setupEnv();
    const { drink, combo } = seedCatalogAndStock(db, outletId, ownerId);

    const posEvents: Array<{ event: string; data: unknown }> = [];
    const kdsEvents: Array<{ event: string; data: unknown }> = [];
    const catalogEvents: Array<{ event: string; data: unknown }> = [];
    hub.subscribe(outletId, 'pos', (e) => posEvents.push(e));
    hub.subscribe(outletId, 'kds', (e) => kdsEvents.push(e));
    hub.subscribe(outletId, 'catalog', (e) => catalogEvents.push(e));

    // Failing checkout (STOCK_DEPLETED) must emit zero events
    expect(() =>
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId: drink.id, qty: 10 }],
        payments: [{ method: 'CASH', amountRp: 220_000 }],
      }),
    ).toThrow(/STOCK_DEPLETED|not enough/i);
    expect(posEvents).toHaveLength(0);
    expect(kdsEvents).toHaveLength(0);
    expect(catalogEvents).toHaveLength(0);

    // Succeeding combo checkout emits order.updated, 2 kds.ticket.created, catalog.availability.updated, and order:<id>
    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: combo.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 33_000 }],
    });

    expect(posEvents.map((e) => e.event)).toEqual([
      'order.updated',
      'catalog.availability.updated',
    ]);
    expect(kdsEvents.map((e) => e.event)).toEqual([
      'kds.ticket.created',
      'kds.ticket.created',
    ]);
    expect(catalogEvents.map((e) => e.event)).toEqual([
      'catalog.availability.updated',
    ]);

    // Standalone finalizeOrderToPaid emits to order:<orderId> as well
    posEvents.length = 0;
    kdsEvents.length = 0;
    catalogEvents.length = 0;
    const draft = saveHoldDraft(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: drink.id, qty: 1 }],
    });
    const orderEvents: Array<{ event: string; data: unknown }> = [];
    hub.subscribe(outletId, `order:${draft.id}`, (e) => orderEvents.push(e));
    finalizeOrderToPaid(db, outletId, draft.id, { confirmedByUserId: ownerId });

    expect(orderEvents).toHaveLength(1);
    expect(orderEvents[0].event).toBe('order.updated');
    expect((orderEvents[0].data as { orderId: string; status: string }).orderId).toBe(
      draft.id,
    );
    expect((orderEvents[0].data as { status: string }).status).toBe('PAID');

    // syncOfflineOrders emits for succeeded order and nothing for failed order
    posEvents.length = 0;
    kdsEvents.length = 0;
    catalogEvents.length = 0;
    const syncResults = syncOfflineOrders(db, outletId, ownerId, [
      {
        offlineClientId: 'off-bad',
        localOrderNumber: '#OFF-BAD',
        createdAt: new Date().toISOString(),
        orderType: 'TAKEAWAY',
        items: [{ productId: drink.id, qty: 1 }],
        payments: [{ method: 'QRIS_POS', amountRp: 22_000 }], // forbidden offline
      },
      {
        offlineClientId: 'off-ok',
        localOrderNumber: '#OFF-OK',
        createdAt: new Date().toISOString(),
        orderType: 'TAKEAWAY',
        items: [{ productId: drink.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 22_000 }],
      },
    ]);
    expect(syncResults[0].ok).toBe(false);
    expect(syncResults[1].ok).toBe(true);
    expect(posEvents.filter((e) => e.event === 'order.updated')).toHaveLength(1);
    expect(kdsEvents.filter((e) => e.event === 'kds.ticket.created')).toHaveLength(1);
    expect(catalogEvents).toHaveLength(1);

    // voidAndRefundOrder: invalid PIN emits zero events
    posEvents.length = 0;
    kdsEvents.length = 0;
    catalogEvents.length = 0;
    expect(() =>
      voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
        ownerPin: '9999',
        reason: 'Salah input',
        restockDecision: 'RESTOCK',
        refundMethod: 'CASH',
      }),
    ).toThrow(/PIN/i);
    expect(posEvents).toHaveLength(0);
    expect(kdsEvents).toHaveLength(0);
    expect(catalogEvents).toHaveLength(0);

    // voidAndRefundOrder RESTOCK emits order.updated, kds.ticket.updated, and catalog.availability.updated
    const paidOrderEvents: Array<{ event: string; data: unknown }> = [];
    hub.subscribe(outletId, `order:${paid.order.id}`, (e) =>
      paidOrderEvents.push(e),
    );
    voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
      ownerPin: '1234',
      reason: 'Pelanggan batal',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    expect(paidOrderEvents.map((e) => e.event)).toEqual(['order.updated']);
    expect(posEvents.map((e) => e.event)).toEqual([
      'order.updated',
      'catalog.availability.updated',
    ]);
    expect(kdsEvents.every((e) => e.event === 'kds.ticket.updated')).toBe(true);
    expect(kdsEvents.length).toBeGreaterThanOrEqual(1);
    expect(catalogEvents.map((e) => e.event)).toEqual([
      'catalog.availability.updated',
    ]);

    // voidAndRefundOrder WASTE does NOT emit catalog.availability.updated
    posEvents.length = 0;
    kdsEvents.length = 0;
    catalogEvents.length = 0;
    voidAndRefundOrder(db, outletId, ownerId, draft.id, {
      ownerPin: '1234',
      reason: 'Tumpah',
      restockDecision: 'WASTE',
      refundMethod: 'CASH',
    });
    expect(posEvents.map((e) => e.event)).toEqual(['order.updated']);
    expect(kdsEvents.every((e) => e.event === 'kds.ticket.updated')).toBe(true);
    expect(catalogEvents).toHaveLength(0);

    db.close();
  });

  it('emits catalog.availability.updated from inventoryService mutations only after commit', () => {
    const { db, hub, outletId, ownerId } = setupEnv();
    const { coffee, syrup } = seedCatalogAndStock(db, outletId, ownerId);

    const posEvents: Array<{ event: string; data: unknown }> = [];
    const catalogEvents: Array<{ event: string; data: unknown }> = [];
    hub.subscribe(outletId, 'pos', (e) => posEvents.push(e));
    hub.subscribe(outletId, 'catalog', (e) => catalogEvents.push(e));

    // Failing opname emits zero events
    expect(() =>
      recordStockOpname(db, outletId, ownerId, {
        items: [{ ingredientId: coffee.id, physicalStock: -5 }],
      }),
    ).toThrow();
    expect(posEvents).toHaveLength(0);
    expect(catalogEvents).toHaveLength(0);

    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 50,
      totalCostRp: 10_000,
    });
    produceBatch(db, outletId, ownerId, {
      subRecipeId: syrup.id,
      batchMultiplier: 1,
    });
    recordStockOpname(db, outletId, ownerId, {
      items: [{ ingredientId: coffee.id, physicalStock: 120 }],
    });
    recordWaste(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 10,
      reason: 'Uji buang',
    });

    expect(posEvents).toHaveLength(4);
    expect(catalogEvents).toHaveLength(4);
    expect(posEvents.every((e) => e.event === 'catalog.availability.updated')).toBe(
      true,
    );
    expect(catalogEvents.every((e) => e.event === 'catalog.availability.updated')).toBe(
      true,
    );
    expect(catalogEvents.map((e) => (e.data as { reason: string }).reason)).toEqual([
      'STOCK_IN',
      'BATCH_PRODUCTION',
      'STOCK_OPNAME',
      'WASTE',
    ]);

    db.close();
  });
});
