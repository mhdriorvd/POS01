import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret } from '../../src/server/lib/crypto';
import { createFailedAttemptLimiter } from '../../src/server/lib/rateLimit';
import type { AppEnv } from '../../src/server/middleware/auth';
import { createRealtimeHub, type RealtimeEvent } from '../../src/server/realtime/hub';
import { createQrRoutes, createSlidingWindowLimiter } from '../../src/server/routes/qr';
import { createSession } from '../../src/server/services/authService';
import {
  createCategory,
  createCoupon,
  createProduct,
  createTable,
  createTableArea,
  deleteTable,
  setManualOverride,
  updateOutletProfile,
} from '../../src/server/services/catalogService';
import {
  createIngredient,
  recordStockIn,
} from '../../src/server/services/inventoryService';
import {
  confirmQrOrderByCashier,
  createQrOrder,
  markQrOrderSubmitted,
} from '../../src/server/services/qrOrderService';
import { closeShift, openShift } from '../../src/server/services/shiftService';

interface TestEnv {
  db: DatabaseSync;
  outletId: string;
  ownerId: string;
  cashierId: string;
  baristaId: string;
  kitchenId: string;
  ownerToken: string;
  cashierToken: string;
  baristaToken: string;
  kitchenToken: string;
}

function setupEnv(): TestEnv {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  updateOutletProfile(db, outletId, {
    name: 'Kafe Senja',
    address: 'Jl. Kopi No. 12',
    phone: '081234567890',
    staticQrisUrl: '/images/qris-static.png',
    demoPaymentEnabled: false,
  });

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
     VALUES (?, ?, 'Kitchen Satu', NULL, NULL, ?, 'KITCHEN', 1)`,
  ).run(kitchenId, outletId, hashSecret('3456'));

  return {
    db,
    outletId,
    ownerId,
    cashierId,
    baristaId,
    kitchenId,
    ownerToken: createSession(db, ownerId, outletId).token,
    cashierToken: createSession(db, cashierId, outletId).token,
    baristaToken: createSession(db, baristaId, outletId).token,
    kitchenToken: createSession(db, kitchenId, outletId).token,
  };
}

function setupOtherOutlet(db: DatabaseSync): {
  otherOutletId: string;
  otherOwnerId: string;
  otherCashierToken: string;
} {
  const otherOutletId = 'outlet-2';
  const otherOwnerId = 'user-owner-2';
  const otherCashierId = 'user-cashier-2';
  db.prepare(
    `INSERT INTO outlets (id, name, address, phone, language)
     VALUES (?, 'Kafe Cabang Dua', 'Jl. Teh No. 99', '089900001111', 'id')`,
  ).run(otherOutletId);
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Owner Dua', 'owner2@kafe.local', ?, ?, 'OWNER', 1)`,
  ).run(otherOwnerId, otherOutletId, hashSecret('pw222222'), hashSecret('2222'));
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Kasir Dua', NULL, NULL, ?, 'CASHIER', 1)`,
  ).run(otherCashierId, otherOutletId, hashSecret('4444'));
  db.prepare(
    `INSERT INTO order_type_tax_rules (id, outlet_id, order_type, service_charge_pct, tax_pct, tax_includes_service)
     VALUES ('tax-dine-in-2', ?, 'DINE_IN', 5, 10, 1)`,
  ).run(otherOutletId);

  return {
    otherOutletId,
    otherOwnerId,
    otherCashierToken: createSession(db, otherCashierId, otherOutletId).token,
  };
}

describe('QR Table Menu orders (RF-3.1, RF-3.2, RF-3.5)', () => {
  it('blocks accumulated multi-item ingredient shortage (RF-3.1), ignores forged client price (RF-3.2), and handles mid-transfer depletion at confirm (RF-3.5)', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId, ownerId } = seedDefaultOutlet(db);
    openShift(db, outletId, ownerId, 100_000);

    const oat = createIngredient(db, outletId, {
      name: 'Susu Oat',
      sku: 'M-OAT',
      ingredientType: 'RAW',
      baseUnit: 'ml',
      minStock: 100,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: oat.id,
      qtyBase: 250,
      totalCostRp: 25_000,
    });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
    const p1 = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Oat Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 30000,
      baseRecipe: [{ ingredientId: oat.id, qty: 120 }],
    });
    const p2 = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Matcha Oat',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 32000,
      baseRecipe: [{ ingredientId: oat.id, qty: 120 }],
    });
    createTableArea(db, outletId, { name: 'Indoor' });
    const table = createTable(db, outletId, {
      area: 'Indoor',
      label: 'Meja 04',
    });
    const hub = createRealtimeHub();

    // RF-3.1: 2x p1 (240ml) + 1x p2 (120ml) = 360ml > 250ml available
    await expect(
      createQrOrder(db, hub, {
        tableCode: 'IND-01',
        qrToken: table.qrToken,
        items: [
          { productId: p1.id, qty: 2 },
          { productId: p2.id, qty: 1 },
        ],
      }),
    ).rejects.toThrow('INSUFFICIENT_STOCK');

    // No soft stock lock before payment
    expect(
      (
        db
          .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
          .get(oat.id) as { current_stock: number }
      ).current_stock,
    ).toBe(250);

    // RF-3.2: valid qty (1x p1 = 120ml) with forged client price Rp1 -> server charges real Rp30.000 + 5% + 10% = Rp34.650
    const created = await createQrOrder(db, hub, {
      tableCode: 'IND-01',
      qrToken: table.qrToken,
      items: [{ productId: p1.id, qty: 1, forgedUnitPriceRp: 1 } as never],
    });
    expect(created.order.orderNumber).toBe('#QR-001');
    expect(created.order.status).toBe('AWAITING_PAYMENT');
    expect(created.order.totalRp).toBe(34650);
    expect(created.trackingToken.length).toBeGreaterThan(20);
    expect(created.paymentInstruction.totalRp).toBe(34650);
    expect('totalCogsSnapshot' in created.order).toBe(false);

    // Still no stock deduction before cashier confirmation
    expect(
      (
        db
          .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
          .get(oat.id) as { current_stock: number }
      ).current_stock,
    ).toBe(250);

    const posEvents: RealtimeEvent[] = [];
    const orderEvents: RealtimeEvent[] = [];
    hub.subscribe(outletId, 'pos', (e) => posEvents.push(e));
    hub.subscribe(outletId, `order:${created.order.id}`, (e) =>
      orderEvents.push(e),
    );

    const submitted = markQrOrderSubmitted(
      db,
      hub,
      created.order.id,
      created.trackingToken,
      {},
    );
    expect(submitted.order.status).toBe('AWAITING_VERIFICATION');
    expect(posEvents.some((e) => e.event === 'qr.order.pending')).toBe(true);
    expect(orderEvents.some((e) => e.event === 'order.updated')).toBe(true);

    // Simulate stock running out before cashier taps Konfirmasi lunas (RF-3.5)
    db.prepare('UPDATE ingredients SET current_stock = 0 WHERE id = ?').run(
      oat.id,
    );
    expect(() =>
      confirmQrOrderByCashier(db, hub, outletId, ownerId, created.order.id, {
        allowNegativeStock: false,
      }),
    ).toThrow('STOCK_DEPLETED');

    // Failed confirm must roll back cleanly (order still AWAITING_VERIFICATION, payment still PENDING)
    expect(
      (
        db
          .prepare('SELECT status, shift_id FROM orders WHERE id = ?')
          .get(created.order.id) as { status: string; shift_id: string | null }
      ),
    ).toEqual({ status: 'AWAITING_VERIFICATION', shift_id: null });
    expect(
      (
        db
          .prepare('SELECT status FROM payments WHERE order_id = ?')
          .get(created.order.id) as { status: string }
      ).status,
    ).toBe('PENDING');

    const kdsEvents: RealtimeEvent[] = [];
    const catalogEvents: RealtimeEvent[] = [];
    hub.subscribe(outletId, 'kds', (e) => kdsEvents.push(e));
    hub.subscribe(outletId, 'catalog', (e) => catalogEvents.push(e));

    const forced = confirmQrOrderByCashier(
      db,
      hub,
      outletId,
      ownerId,
      created.order.id,
      { allowNegativeStock: true },
    );
    expect(forced.order.status).toBe('PAID');
    expect(forced.hasStockAnomaly).toBe(true);
    expect(
      (
        db
          .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
          .get(oat.id) as { current_stock: number }
      ).current_stock,
    ).toBe(-120);
    expect(kdsEvents.some((e) => e.event === 'kds.ticket.created')).toBe(true);
    expect(
      catalogEvents.some((e) => e.event === 'catalog.availability.updated'),
    ).toBe(true);
  });

  it('accumulates ingredient usage across combos and variant recipe rules, while honoring manual override', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 50_000);

    const milk = createIngredient(env.db, env.outletId, {
      name: 'Susu Segar',
      sku: 'M-REG',
      ingredientType: 'RAW',
      baseUnit: 'ml',
      minStock: 100,
    });
    const oat = createIngredient(env.db, env.outletId, {
      name: 'Susu Oat',
      sku: 'M-OAT',
      ingredientType: 'RAW',
      baseUnit: 'ml',
      minStock: 100,
    });
    recordStockIn(env.db, env.outletId, env.ownerId, {
      ingredientId: milk.id,
      qtyBase: 1000,
      totalCostRp: 20_000,
    });
    recordStockIn(env.db, env.outletId, env.ownerId, {
      ingredientId: oat.id,
      qtyBase: 250,
      totalCostRp: 25_000,
    });

    const cat = createCategory(env.db, env.outletId, {
      name: 'Menu',
      sortOrder: 1,
      kind: 'DRINK',
    });
    const latte = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Kopi Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25000,
      baseRecipe: [{ ingredientId: milk.id, qty: 120, roleTag: 'MILK' }],
      variantGroups: [
        {
          name: 'Susu',
          isRequired: true,
          isMultiSelect: false,
          variants: [
            { name: 'Regular', priceDeltaRp: 0, isDefault: true, rules: [] },
            {
              name: 'Oat',
              priceDeltaRp: 6000,
              rules: [
                {
                  ruleType: 'REPLACE',
                  targetRoleTag: 'MILK',
                  replacementIngredientId: oat.id,
                },
              ],
            },
          ],
        },
        {
          name: 'Ukuran',
          isRequired: false,
          isMultiSelect: false,
          variants: [
            {
              name: 'Upsize',
              priceDeltaRp: 5000,
              rules: [
                {
                  ruleType: 'SCALE',
                  targetRoleTag: 'MILK',
                  scaleFactor: 1.5,
                },
              ],
            },
          ],
        },
      ],
    });
    const croissant = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Croissant',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 20000,
      baseRecipe: [],
    });
    const combo = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Paket Pagi',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 40000,
      comboItems: [
        { productId: latte.id, qty: 1, allowVariantSelection: true },
        { productId: croissant.id, qty: 1, allowVariantSelection: false },
      ],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, {
      area: 'Indoor',
      label: 'Meja 01',
    });

    const oatVariantId = latte.variantGroups[0].variants.find(
      (v) => v.name === 'Oat',
    )!.id;
    const upsizeVariantId = latte.variantGroups[1].variants.find(
      (v) => v.name === 'Upsize',
    )!.id;
    const hub = createRealtimeHub();
    const app = createApp(env.db, hub);

    // 1x latte (Oat + Upsize = 180ml) + 1x combo (Oat = 120ml) => 300ml > 250ml Susu Oat
    const res = await app.request('/api/qr/IND-01/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        qrToken: table.qrToken,
        items: [
          {
            productId: latte.id,
            qty: 1,
            variantIds: [oatVariantId, upsizeVariantId],
          },
          {
            productId: combo.id,
            qty: 1,
            comboSelections: [
              { componentProductId: latte.id, variantIds: [oatVariantId] },
            ],
          },
        ],
      }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      code: string;
      error: string;
      details: { shortages: Array<{ name: string; neededQty: number; availableQty: number }> };
    };
    expect(body.code).toBe('INSUFFICIENT_STOCK');
    expect(body.error).toContain('Susu Oat');
    expect(body.details.shortages[0]).toMatchObject({
      name: 'Susu Oat',
      neededQty: 300,
      availableQty: 250,
    });

    // If combo has manual_available_override = 1, only the regular latte (180ml <= 250ml) is strictly checked
    setManualOverride(env.db, env.outletId, combo.id, true);
    const okRes = await app.request('/api/qr/IND-01/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        qrToken: table.qrToken,
        items: [
          {
            productId: latte.id,
            qty: 1,
            variantIds: [oatVariantId, upsizeVariantId],
          },
          {
            productId: combo.id,
            qty: 1,
            comboSelections: [
              { componentProductId: latte.id, variantIds: [oatVariantId] },
            ],
          },
        ],
      }),
    });
    expect(okRes.status).toBe(201);
    const okBody = (await okRes.json()) as {
      order: { id: string; items: Array<{ comboParentItemId: string | null }>; totalRp: number };
      trackingToken: string;
    };
    // Subtotal: latte (25000 + 6000 + 5000 = 36000) + combo (40000 + 6000 = 46000) = 82000
    // Service 5% = 4100; PB1 10% of 86100 = 8610; Total = 94710
    expect(okBody.order.totalRp).toBe(94710);
    expect(okBody.order.items.some((i) => i.comboParentItemId !== null)).toBe(
      true,
    );
  });

  it('refuses a menu still at Rp0 as an order line with 409 PRODUCT_NO_PRICE', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 50_000);
    const food = createCategory(env.db, env.outletId, { name: 'Food', sortOrder: 1, kind: 'FOOD' });
    const friedRice = createProduct(env.db, env.outletId, {
      categoryId: food.id,
      name: 'Fried Rice',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 0,
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, { area: 'Indoor', label: 'Meja 07' });
    const app = createApp(env.db, createRealtimeHub());

    const orderRes = await app.request('/api/qr/IND-01/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ qrToken: table.qrToken, items: [{ productId: friedRice.id, qty: 1 }] }),
    });
    expect(orderRes.status).toBe(409);
    const body = (await orderRes.json()) as { code: string; message?: string; error?: string };
    expect(body.code).toBe('PRODUCT_NO_PRICE');
  });

  it('hides add-on categories from the public menu and refuses an add-on item as an order line', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 50_000);
    const coffee = createCategory(env.db, env.outletId, { name: 'Coffee', sortOrder: 1, kind: 'DRINK' });
    const syrup = createCategory(env.db, env.outletId, { name: 'Syrup', sortOrder: 2, isAddon: true });
    const hazelnut = createProduct(env.db, env.outletId, {
      categoryId: syrup.id,
      name: 'Hazelnut',
      productType: 'REGULAR',
      station: 'NONE',
      priceRp: 5000,
    });
    const latte = createProduct(env.db, env.outletId, {
      categoryId: coffee.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 28000,
      addonCategoryIds: [syrup.id],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, { area: 'Indoor', label: 'Meja 05' });
    const app = createApp(env.db, createRealtimeHub());

    const menuRes = await app.request(`/api/qr/IND-01?t=${table.qrToken}`);
    expect(menuRes.status).toBe(200);
    const menu = (await menuRes.json()) as {
      categories: { name: string }[];
      products: { id: string; name: string; variantGroups: { name: string }[] }[];
    };
    expect(menu.categories.map((c) => c.name)).toEqual(['Coffee']);
    expect(menu.products.map((p) => p.name)).toEqual(['Latte']);
    expect(menu.products.find((p) => p.id === latte.id)!.variantGroups.map((g) => g.name)).toEqual(['Syrup']);

    const orderRes = await app.request('/api/qr/IND-01/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ qrToken: table.qrToken, items: [{ productId: hazelnut.id, qty: 1 }] }),
    });
    expect(orderRes.status).toBe(404);
    expect(((await orderRes.json()) as { code: string }).code).toBe('PRODUCT_NOT_FOUND');
  });

  it('serves read-only public menu when cafe is closed, blocks checkout with 503 CAFE_CLOSED, and strips COGS/internal fields', async () => {
    const env = setupEnv();
    const ing = createIngredient(env.db, env.outletId, {
      name: 'Biji Kopi',
      sku: 'B-01',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 100,
    });
    recordStockIn(env.db, env.outletId, env.ownerId, {
      ingredientId: ing.id,
      qtyBase: 500,
      totalCostRp: 50_000,
    });
    const activeCat = createCategory(env.db, env.outletId, {
      name: 'Kopi',
      sortOrder: 1,
      kind: 'DRINK',
    });
    const hiddenCat = createCategory(env.db, env.outletId, {
      name: 'Arsip',
      sortOrder: 2,
      isActive: false,
      kind: 'DRINK',
    });
    const pActive = createProduct(env.db, env.outletId, {
      categoryId: activeCat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 22000,
      baseRecipe: [{ ingredientId: ing.id, qty: 18 }],
    });
    createProduct(env.db, env.outletId, {
      categoryId: hiddenCat.id,
      name: 'Menu Nonaktif',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 10000,
      isActive: false,
    });
    createTableArea(env.db, env.outletId, { name: 'Outdoor' });
    const table = createTable(env.db, env.outletId, {
      area: 'Outdoor',
      label: 'Meja 02',
    });

    const app = createApp(env.db, createRealtimeHub());

    // Invalid token -> 403
    const badTok = await app.request('/api/qr/OUT-01?t=salah-token');
    expect(badTok.status).toBe(403);

    // Missing token -> 403
    const noTok = await app.request('/api/qr/OUT-01');
    expect(noTok.status).toBe(403);

    // Unknown table -> 404
    const noTable = await app.request(`/api/qr/IND-99?t=${table.qrToken}`);
    expect(noTable.status).toBe(404);

    // Valid token while closed -> 200 with isOpen: false and no COGS/recipe leakage
    const menuRes = await app.request(`/api/qr/OUT-01?t=${table.qrToken}`);
    expect(menuRes.status).toBe(200);
    const menu = (await menuRes.json()) as {
      isOpen: boolean;
      outlet: { name: string; logoUrl: string | null; staticQrisUrl: string | null; demoPaymentEnabled: boolean };
      table: Record<string, unknown>;
      taxRule: { orderType: string; serviceChargePct: number; taxPct: number; taxIncludesService: boolean };
      categories: Array<{ name: string }>;
      products: Array<Record<string, unknown>>;
    };
    expect(menu.isOpen).toBe(false);
    expect(menu.outlet.name).toBe('Kafe Senja');
    expect(menu.outlet.staticQrisUrl).toBe('/images/qris-static.png');
    expect(menu.outlet.demoPaymentEnabled).toBe(false);
    expect(menu.table).toMatchObject({
      id: table.id,
      code: 'OUT-01',
      label: 'Meja 02',
      area: 'Outdoor',
    });
    expect('qrToken' in menu.table).toBe(false);
    expect(menu.taxRule).toMatchObject({
      orderType: 'DINE_IN',
      serviceChargePct: 5,
      taxPct: 10,
      taxIncludesService: true,
    });
    expect(menu.categories.map((c) => c.name)).toEqual(['Kopi']);
    expect(menu.products).toHaveLength(1);
    const prod = menu.products[0];
    expect(prod.name).toBe('Americano');
    expect('estimatedCogsRp' in prod).toBe(false);
    expect('normalMarginPct' in prod).toBe(false);
    expect('ojolNetMarginPct' in prod).toBe(false);
    expect('baseRecipe' in prod).toBe(false);
    expect('manualAvailableOverride' in prod).toBe(false);

    // Checkout while closed -> 503 CAFE_CLOSED
    const closedCheckout = await app.request('/api/qr/OUT-01/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        qrToken: table.qrToken,
        items: [{ productId: pActive.id, qty: 1 }],
      }),
    });
    expect(closedCheckout.status).toBe(503);
    expect(((await closedCheckout.json()) as { code: string }).code).toBe(
      'CAFE_CLOSED',
    );
  });

  it('enforces coupon rules strictly on QR checkout and validate-coupon preview (RF-3.2)', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 100_000);
    const cat = createCategory(env.db, env.outletId, { name: 'Minuman', kind: 'DRINK' });
    const coffee = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Kopi Susu',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 30000,
      baseRecipe: [],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, {
      area: 'Indoor',
      label: 'Meja 03',
    });

    createCoupon(env.db, env.outletId, {
      code: 'QRHEMAT',
      name: 'Diskon QR 10rb',
      discountType: 'FIXED',
      discountValue: 10000,
      minOrderAmount: 25000,
      channelScope: 'QR',
      quota: 5,
    });
    createCoupon(env.db, env.outletId, {
      code: 'POSONLY',
      name: 'Cashier only',
      discountType: 'FIXED',
      discountValue: 5000,
      channelScope: 'POS',
    });
    createCoupon(env.db, env.outletId, {
      code: 'EXPIRED',
      name: 'Sudah Habis Waktu',
      discountType: 'FIXED',
      discountValue: 5000,
      channelScope: 'BOTH',
      validUntil: '2020-01-01',
    });
    createCoupon(env.db, env.outletId, {
      code: 'FULLQUOTA',
      name: 'Kuota Habis',
      discountType: 'FIXED',
      discountValue: 5000,
      channelScope: 'BOTH',
      quota: 0,
    });
    createCoupon(env.db, env.outletId, {
      code: 'FREE100',
      name: 'Gratis 100%',
      discountType: 'PERCENT',
      discountValue: 100,
      channelScope: 'QR',
    });

    const app = createApp(env.db, createRealtimeHub());

    // Preview valid QR coupon
    const previewOk = await app.request('/api/qr/IND-01/validate-coupon', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        qrToken: table.qrToken,
        couponCode: 'qrhemat',
        items: [{ productId: coffee.id, qty: 1, unitPriceRp: 1 }],
      }),
    });
    expect(previewOk.status).toBe(200);
    const previewBody = (await previewOk.json()) as {
      valid: boolean;
      subtotalRp: number;
      discountRp: number;
      totalRp: number;
    };
    // Subtotal 30000 - 10000 = 20000; svc 5% = 1000; pb1 10% of 21000 = 2100; total = 23100
    expect(previewBody).toMatchObject({
      valid: true,
      subtotalRp: 30000,
      discountRp: 10000,
      totalRp: 23100,
    });

    // Reject POS-only, expired, unknown, quota-exceeded, below-minimum
    for (const [code, expectedStatus] of [
      ['POSONLY', 400],
      ['EXPIRED', 400],
      ['TIDAKADA', 400],
      ['FULLQUOTA', 409],
    ] as const) {
      const res = await app.request('/api/qr/IND-01/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          qrToken: table.qrToken,
          couponCode: code,
          items: [{ productId: coffee.id, qty: 1 }],
        }),
      });
      expect(res.status, `coupon ${code}`).toBe(expectedStatus);
    }

    // Reject custom item injection
    const customRes = await app.request('/api/qr/IND-01/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        qrToken: table.qrToken,
        items: [{ isCustom: true, name: 'Hack', unitPriceRp: 1, qty: 1 }],
      }),
    });
    expect(customRes.status).toBe(400);

    // 100% coupon -> totalRp = 0, no CHECK error on payments, confirms cleanly
    const freeRes = await app.request('/api/qr/IND-01/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        qrToken: table.qrToken,
        couponCode: 'FREE100',
        items: [{ productId: coffee.id, qty: 1 }],
      }),
    });
    expect(freeRes.status).toBe(201);
    const freeBody = (await freeRes.json()) as {
      order: { id: string; totalRp: number };
      trackingToken: string;
    };
    expect(freeBody.order.totalRp).toBe(0);

    const confirmFree = await app.request(
      `/api/pos/qr-queue/${freeBody.order.id}/confirm`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.cashierToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
    expect(confirmFree.status).toBe(200);
    expect(
      ((await confirmFree.json()) as { order: { status: string } }).order
        .status,
    ).toBe('PAID');
  });

  it('handles mark-paid proof validation, idempotency, expiry sweep (RF-3.4), tracking, and MockPaymentProvider demo settlement', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 100_000);
    const ing = createIngredient(env.db, env.outletId, {
      name: 'Kopi',
      sku: 'K-1',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 10,
    });
    recordStockIn(env.db, env.outletId, env.ownerId, {
      ingredientId: ing.id,
      qtyBase: 200,
      totalCostRp: 20_000,
    });
    const cat = createCategory(env.db, env.outletId, { name: 'Kopi', kind: 'DRINK' });
    const coffee = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Espresso',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20000,
      baseRecipe: [{ ingredientId: ing.id, qty: 18 }],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, {
      area: 'Indoor',
      label: 'Meja 05',
    });
    const hub = createRealtimeHub();
    const app = createApp(env.db, hub);

    const createdRes = await app.request('/api/qr/IND-01/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        qrToken: table.qrToken,
        customerName: 'Budi',
        items: [{ productId: coffee.id, qty: 1 }],
      }),
    });
    const created = (await createdRes.json()) as {
      order: { id: string; orderNumber: string };
      trackingToken: string;
    };

    // Wrong tracking token -> 403
    expect(
      (
        await app.request(`/api/qr/orders/${created.order.id}/mark-paid`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ trackingToken: 'wrong-token' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(
          `/api/qr/orders/${created.order.id}/track?token=wrong-token`,
        )
      ).status,
    ).toBe(403);

    // Invalid proof URLs rejected with 400
    for (const badProof of [
      'javascript:alert(1)',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'ftp://example.com/a.png',
    ]) {
      const badRes = await app.request(
        `/api/qr/orders/${created.order.id}/mark-paid`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            trackingToken: created.trackingToken,
            paymentProofUrl: badProof,
          }),
        },
      );
      expect(badRes.status).toBe(400);
    }

    // Valid mark-paid with data URL proof
    const markRes = await app.request(
      `/api/qr/orders/${created.order.id}/mark-paid`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          trackingToken: created.trackingToken,
          paymentProofUrl: 'data:image/png;base64,iVBORw0KGgo=',
        }),
      },
    );
    expect(markRes.status).toBe(200);
    expect(
      ((await markRes.json()) as { order: { status: string } }).order.status,
    ).toBe('AWAITING_VERIFICATION');

    // Idempotent retry
    const retryRes = await app.request(
      `/api/qr/orders/${created.order.id}/mark-paid`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          trackingToken: created.trackingToken,
          paymentProofUrl: 'https://cdn.example.com/proof.jpg',
        }),
      },
    );
    expect(retryRes.status).toBe(200);

    // Force expiry (RF-3.4) -> track sweeps & broadcasts CANCELLED, mark-paid returns 409 ORDER_EXPIRED
    env.db
      .prepare(`UPDATE orders SET expires_at = ? WHERE id = ?`)
      .run('2020-01-01T00:00:00.000Z', created.order.id);
    const expiredEvents: RealtimeEvent[] = [];
    hub.subscribe(env.outletId, `order:${created.order.id}`, (e) =>
      expiredEvents.push(e),
    );
    const expiredMark = await app.request(
      `/api/qr/orders/${created.order.id}/mark-paid`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ trackingToken: created.trackingToken }),
      },
    );
    expect(expiredMark.status).toBe(409);
    expect(((await expiredMark.json()) as { code: string }).code).toBe(
      'ORDER_EXPIRED',
    );
    expect(
      expiredEvents.some(
        (e) =>
          e.event === 'order.updated' &&
          (e.data as { status: string }).status === 'CANCELLED',
      ),
    ).toBe(true);
    // Zero stock impact on expiry
    expect(
      (
        env.db
          .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
          .get(ing.id) as { current_stock: number }
      ).current_stock,
    ).toBe(200);

    // Tracking returns cancelled order with rejectionReason and e-receipt, no COGS
    const trackExpired = await app.request(
      `/api/qr/orders/${created.order.id}/track?token=${encodeURIComponent(created.trackingToken)}`,
    );
    expect(trackExpired.status).toBe(200);
    const trackBody = (await trackExpired.json()) as {
      order: Record<string, unknown>;
      stations: Array<{ station: string; status: string }>;
      receipt: Record<string, unknown>;
    };
    expect(trackBody.order.status).toBe('CANCELLED');
    expect(trackBody.order.rejectionReason).toBeTruthy();
    expect('totalCogsSnapshot' in trackBody.order).toBe(false);
    expect(trackBody.receipt).toMatchObject({
      outletName: 'Kafe Senja',
      outletAddress: 'Jl. Kopi No. 12',
      outletPhone: '081234567890',
      tableLabel: 'Meja 05',
      subtotalRp: 20000,
      discountRp: 0,
      serviceChargeRp: 1000,
      taxRp: 2100,
      totalRp: 23100,
    });

    // Demo payment disabled -> 403
    const demoOrderRes = await app.request('/api/qr/IND-01/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        qrToken: table.qrToken,
        items: [{ productId: coffee.id, qty: 1 }],
      }),
    });
    const demoOrder = (await demoOrderRes.json()) as {
      order: { id: string };
      trackingToken: string;
    };
    const disabledDemo = await app.request(
      `/api/qr/orders/${demoOrder.order.id}/mark-paid`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          trackingToken: demoOrder.trackingToken,
          simulateDemoPay: true,
        }),
      },
    );
    expect(disabledDemo.status).toBe(403);

    // Enable demo payment -> settles immediately via MockPaymentProvider
    updateOutletProfile(env.db, env.outletId, { demoPaymentEnabled: true });
    const enabledDemo = await app.request(
      `/api/qr/orders/${demoOrder.order.id}/mark-paid`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          trackingToken: demoOrder.trackingToken,
          simulateDemoPay: true,
        }),
      },
    );
    expect(enabledDemo.status).toBe(200);
    const demoSettled = (await enabledDemo.json()) as {
      order: { status: string; tableId: string };
    };
    expect(demoSettled.order.status).toBe('PAID');
    expect(
      (
        env.db
          .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
          .get(ing.id) as { current_stock: number }
      ).current_stock,
    ).toBe(182);

    // Tracking paid order shows BAR KDS ticket station status + paymentMethod
    const trackPaid = await app.request(
      `/api/qr/orders/${demoOrder.order.id}/track?token=${encodeURIComponent(demoOrder.trackingToken)}`,
    );
    expect(trackPaid.status).toBe(200);
    const trackPaidBody = (await trackPaid.json()) as {
      stations: Array<{ station: string; status: string }>;
      receipt: { paymentMethod: string | null; paidAt: string | null };
    };
    expect(trackPaidBody.stations).toEqual([
      expect.objectContaining({ station: 'BAR', status: 'QUEUED' }),
    ]);
    expect(trackPaidBody.receipt.paymentMethod).toBe('QRIS_TABLE');
    expect(trackPaidBody.receipt.paidAt).toBeTruthy();
  });

  it('supports Kasir QR queue, reject, RBAC, COGS redaction, and outlet isolation, with no occupied tables or table release', async () => {
    const env = setupEnv();
    const { otherCashierToken } = setupOtherOutlet(env.db);
    openShift(env.db, env.outletId, env.ownerId, 100_000);

    const ing = createIngredient(env.db, env.outletId, {
      name: 'Kopi',
      sku: 'K-2',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 10,
    });
    recordStockIn(env.db, env.outletId, env.ownerId, {
      ingredientId: ing.id,
      qtyBase: 100,
      totalCostRp: 50_000,
    });
    const cat = createCategory(env.db, env.outletId, { name: 'Kopi', kind: 'DRINK' });
    const coffee = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 30000,
      baseRecipe: [{ ingredientId: ing.id, qty: 20 }],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, {
      area: 'Indoor',
      label: 'Meja 06',
    });

    const hub = createRealtimeHub();
    const app = createApp(env.db, hub);

    // RBAC checks
    expect((await app.request('/api/pos/qr-queue')).status).toBe(401);
    expect(
      (
        await app.request('/api/pos/qr-queue', {
          headers: { authorization: `Bearer ${env.baristaToken}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/pos/qr-queue', {
          headers: { authorization: `Bearer ${env.kitchenToken}` },
        })
      ).status,
    ).toBe(403);

    // Create 2 QR orders and mark both paid
    const o1 = await createQrOrder(env.db, hub, {
      tableCode: 'IND-01',
      qrToken: table.qrToken,
      items: [{ productId: coffee.id, qty: 1 }],
    });
    markQrOrderSubmitted(env.db, hub, o1.order.id, o1.trackingToken, {});

    const o2 = await createQrOrder(env.db, hub, {
      tableCode: 'IND-01',
      qrToken: table.qrToken,
      items: [{ productId: coffee.id, qty: 1 }],
    });
    markQrOrderSubmitted(env.db, hub, o2.order.id, o2.trackingToken, {});

    // Cashier queue redacts COGS; Owner queue keeps COGS
    const cashierQueue = (await (
      await app.request('/api/pos/qr-queue', {
        headers: { authorization: `Bearer ${env.cashierToken}` },
      })
    ).json()) as {
      pendingOrders: Array<Record<string, unknown>>;
    };
    expect(cashierQueue.pendingOrders).toHaveLength(2);
    expect('totalCogsSnapshot' in cashierQueue.pendingOrders[0]).toBe(false);

    const ownerQueue = (await (
      await app.request('/api/pos/qr-queue', {
        headers: { authorization: `Bearer ${env.ownerToken}` },
      })
    ).json()) as { pendingOrders: Array<Record<string, unknown>> };
    expect('totalCogsSnapshot' in ownerQueue.pendingOrders[0]).toBe(true);

    // Outlet isolation: Cashier of Outlet 2 cannot see/confirm/reject Outlet 1
    const otherQueue = (await (
      await app.request('/api/pos/qr-queue', {
        headers: { authorization: `Bearer ${otherCashierToken}` },
      })
    ).json()) as { pendingOrders: unknown[] };
    expect(otherQueue.pendingOrders).toHaveLength(0);
    expect(
      (
        await app.request(`/api/pos/qr-queue/${o1.order.id}/confirm`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${otherCashierToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/pos/qr-queue/${o1.order.id}/reject`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${otherCashierToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ reason: 'Salah outlet' }),
        })
      ).status,
    ).toBe(404);

    // Reject requires non-empty reason
    expect(
      (
        await app.request(`/api/pos/qr-queue/${o1.order.id}/reject`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${env.cashierToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ reason: '   ' }),
        })
      ).status,
    ).toBe(400);

    // Reject o1 -> CANCELLED, broadcast to customer tracker, zero stock deduction
    const rejectEvents: RealtimeEvent[] = [];
    hub.subscribe(env.outletId, `order:${o1.order.id}`, (e) =>
      rejectEvents.push(e),
    );
    const rejRes = await app.request(`/api/pos/qr-queue/${o1.order.id}/reject`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.cashierToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ reason: 'Bukti transfer tidak sesuai' }),
    });
    expect(rejRes.status).toBe(200);
    expect(
      rejectEvents.some(
        (e) =>
          e.event === 'order.updated' &&
          (e.data as { reason?: string }).reason ===
            'Bukti transfer tidak sesuai',
      ),
    ).toBe(true);
    expect(
      (
        env.db
          .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
          .get(ing.id) as { current_stock: number }
      ).current_stock,
    ).toBe(100);

    // Confirm o2 -> PAID. The queue has no occupiedTables.
    const confRes = await app.request(
      `/api/pos/qr-queue/${o2.order.id}/confirm`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.cashierToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
    expect(confRes.status).toBe(200);

    const queueAfter = (await (
      await app.request('/api/pos/qr-queue', {
        headers: { authorization: `Bearer ${env.cashierToken}` },
      })
    ).json()) as Record<string, unknown>;
    expect(queueAfter.pendingOrders).toHaveLength(0);
    expect('occupiedTables' in queueAfter).toBe(false);

    // The release route is gone, for the owning outlet and for another one
    for (const token of [env.cashierToken, otherCashierToken]) {
      const relRes = await app.request(`/api/pos/tables/${table.id}/release`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(relRes.status).toBe(404);
    }

    // Confirm fails with 409 NO_ACTIVE_SHIFT if shift closed
    closeShift(env.db, env.outletId, env.ownerId, 100_000, 'Close');
    openShift(env.db, env.outletId, env.ownerId, 100_000);
    const o3 = await createQrOrder(env.db, hub, {
      tableCode: 'IND-01',
      qrToken: table.qrToken,
      items: [{ productId: coffee.id, qty: 1 }],
    });
    closeShift(env.db, env.outletId, env.ownerId, 100_000, 'Tutup lagi');
    const noShiftRes = await app.request(
      `/api/pos/qr-queue/${o3.order.id}/confirm`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.cashierToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
    expect(noShiftRes.status).toBe(409);
    expect(((await noShiftRes.json()) as { code: string }).code).toBe(
      'NO_ACTIVE_SHIFT',
    );
  });

  it('enforces sliding-window rate limiting (429 RATE_LIMITED) on public QR endpoints', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 50_000);
    const cat = createCategory(env.db, env.outletId, { name: 'Kopi', kind: 'DRINK' });
    const coffee = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Tubruk',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 15000,
      baseRecipe: [],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, {
      area: 'Indoor',
      label: 'Meja 07',
    });
    const hub = createRealtimeHub();
    const app = createApp(env.db, hub);

    // Default limit on POST /api/qr/:tableCode/orders is 10 req / 60s per IP+table
    for (let i = 0; i < 10; i++) {
      const res = await app.request('/api/qr/IND-01/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.10',
        },
        body: JSON.stringify({
          qrToken: table.qrToken,
          items: [{ productId: coffee.id, qty: 1 }],
        }),
      });
      expect(res.status, `request ${i + 1}`).toBe(201);
    }
    const blockedOrder = await app.request('/api/qr/IND-01/orders', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.10',
      },
      body: JSON.stringify({
        qrToken: table.qrToken,
        items: [{ productId: coffee.id, qty: 1 }],
      }),
    });
    expect(blockedOrder.status).toBe(429);
    expect(((await blockedOrder.json()) as { code: string }).code).toBe(
      'RATE_LIMITED',
    );

    // Configurable limiter on createQrRoutes for deterministic coupon/mark-paid/probe checks
    const customApp = new Hono<AppEnv>();
    customApp.use('*', async (c, next) => {
      c.set('db', env.db);
      c.set('realtimeHub', hub);
      await next();
    });
    customApp.route(
      '/api/qr',
      createQrRoutes({
        couponMaxRequests: 2,
        couponWindowMs: 60_000,
        invalidTokenMaxFailures: 2,
        invalidTokenWindowMs: 60_000,
      }),
    );

    for (let i = 0; i < 2; i++) {
      await customApp.request('/api/qr/IND-01/validate-coupon', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.11',
        },
        body: JSON.stringify({
          qrToken: table.qrToken,
          couponCode: 'NONE',
          items: [{ productId: coffee.id, qty: 1 }],
        }),
      });
    }
    const blockedCoupon = await customApp.request(
      '/api/qr/IND-01/validate-coupon',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.11',
        },
        body: JSON.stringify({
          qrToken: table.qrToken,
          couponCode: 'NONE',
          items: [{ productId: coffee.id, qty: 1 }],
        }),
      },
    );
    expect(blockedCoupon.status).toBe(429);

    for (let i = 0; i < 2; i++) {
      const r = await customApp.request('/api/qr/IND-01?t=bad', {
        headers: { 'x-forwarded-for': '203.0.113.12' },
      });
      expect(r.status).toBe(403);
    }
    const blockedProbe = await customApp.request('/api/qr/IND-01?t=bad', {
      headers: { 'x-forwarded-for': '203.0.113.12' },
    });
    expect(blockedProbe.status).toBe(429);
  });

  it('opens the menu with the upper case code, with a lower case address, and with stray spaces', async () => {
    const env = setupEnv();
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, { area: 'Indoor', label: 'Meja 1' });
    expect(table.code).toBe('IND-01');
    const app = createApp(env.db, createRealtimeHub());

    for (const address of ['IND-01', 'ind-01', 'Ind-01', '%20IND-01%20']) {
      const res = await app.request(`/api/qr/${address}?t=${table.qrToken}`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { table: { id: string; code: string } };
      expect(body.table).toMatchObject({ id: table.id, code: 'IND-01' });
    }
    // The token still has to match, and an unknown number is not a table.
    expect((await app.request(`/api/qr/ind-01?t=wrong`)).status).toBe(403);
    expect((await app.request(`/api/qr/IND-02?t=${table.qrToken}`)).status).toBe(404);
    expect((await app.request(`/api/qr/IND-1?t=${table.qrToken}`)).status).toBe(404);
  });

  it('orders from a table through a lower case address as well as an upper case one', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 100_000);
    const cat = createCategory(env.db, env.outletId, { name: 'Kopi', kind: 'DRINK' });
    const coffee = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20000,
      baseRecipe: [],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, { area: 'Indoor', label: 'Meja 1' });
    const app = createApp(env.db, createRealtimeHub());
    const order = (address: string) =>
      app.request(`/api/qr/${address}/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ qrToken: table.qrToken, items: [{ productId: coffee.id, qty: 1 }] }),
      });
    const upper = await order('IND-01');
    expect(upper.status).toBe(201);
    const lower = await order('ind-01');
    expect(lower.status).toBe(201);
    const coupon = await app.request('/api/qr/ind-01/validate-coupon', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ qrToken: table.qrToken, couponCode: 'NOPE', items: [{ productId: coffee.id, qty: 1 }] }),
    });
    // The table is found; only the coupon is unknown.
    expect(coupon.status).not.toBe(404);
    expect(
      (
        env.db
          .prepare('SELECT COUNT(*) AS c FROM orders WHERE table_id = ?')
          .get(table.id) as { c: number }
      ).c,
    ).toBe(2);
  });

  it('stops answering to an old code after the tables are recoded, and keeps the printed token', async () => {
    const migrationsDir = fileURLToPath(new URL('../../src/server/db/migrations', import.meta.url));
    const db = openDb(':memory:');
    db.exec(`CREATE TABLE _migrations (filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));`);
    for (const filename of readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql') && f < '014')
      .sort()) {
      db.exec(readFileSync(join(migrationsDir, filename), 'utf8'));
      db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
    }
    seedDefaultOutlet(db, { ownerEmail: 'owner@kafe.local', ownerPassword: 'password123', ownerPin: '1234' });
    const outletId = (db.prepare('SELECT id FROM outlets LIMIT 1').get() as { id: string }).id;
    db.prepare("INSERT INTO table_areas (id, outlet_id, name) VALUES ('area-1', ?, 'Indoor')").run(outletId);
    db.prepare(
      `INSERT INTO tables (id, outlet_id, area, code, label, qr_token)
       VALUES ('t-old', ?, 'Indoor', 'a01', 'Meja 1', 'printed-token-123')`,
    ).run(outletId);

    runMigrations(db);
    const app = createApp(db, createRealtimeHub());

    // The sticker's old address is gone; the new address works with the token that was printed.
    const oldAddress = await app.request('/api/qr/a01?t=printed-token-123');
    expect(oldAddress.status).toBe(404);
    expect(((await oldAddress.json()) as { code: string }).code).toBe('TABLE_NOT_FOUND');
    const newAddress = await app.request('/api/qr/IND-01?t=printed-token-123');
    expect(newAddress.status).toBe(200);
    expect(((await newAddress.json()) as { table: { code: string } }).table.code).toBe('IND-01');
    expect((db.prepare("SELECT qr_token FROM tables WHERE id = 't-old'").get() as { qr_token: string }).qr_token).toBe(
      'printed-token-123',
    );
  });

  it('answers 404 for a deleted table on every QR address, as for a table that never existed', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 100_000);
    const cat = createCategory(env.db, env.outletId, { name: 'Kopi', kind: 'DRINK' });
    const coffee = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20000,
      baseRecipe: [],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, { area: 'Indoor', label: 'Meja 1' });
    const app = createApp(env.db, createRealtimeHub());
    const call = (path: string, method = 'GET') =>
      app.request(path, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(method === 'GET'
          ? {}
          : {
              body: JSON.stringify({
                qrToken: table.qrToken,
                couponCode: 'X',
                items: [{ productId: coffee.id, qty: 1 }],
              }),
            }),
      });

    expect((await call(`/api/qr/IND-01?t=${table.qrToken}`)).status).toBe(200);
    deleteTable(env.db, env.outletId, table.id);

    const unknown = await call(`/api/qr/IND-77?t=${table.qrToken}`);
    for (const [path, method] of [
      [`/api/qr/IND-01?t=${table.qrToken}`, 'GET'],
      [`/api/qr/ind-01?t=${table.qrToken}`, 'GET'],
      ['/api/qr/IND-01/orders', 'POST'],
      ['/api/qr/IND-01/validate-coupon', 'POST'],
    ] as const) {
      const res = await call(path, method);
      expect(res.status, path).toBe(404);
      expect(((await res.json()) as { code: string }).code).toBe('TABLE_NOT_FOUND');
    }
    expect(unknown.status).toBe(404);
    expect(env.db.prepare('SELECT COUNT(*) AS c FROM orders').get()).toEqual({ c: 0 });
  });

  it('keeps a table with a pending QR order from being deleted until the cashier has confirmed it', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 100_000);
    const cat = createCategory(env.db, env.outletId, { name: 'Kopi', kind: 'DRINK' });
    const coffee = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20000,
      baseRecipe: [],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, { area: 'Indoor', label: 'Meja 1' });
    const hub = createRealtimeHub();

    // Waiting for the guest to pay.
    const created = await createQrOrder(env.db, hub, {
      tableCode: table.code,
      qrToken: table.qrToken,
      items: [{ productId: coffee.id, qty: 1 }],
    });
    expect(created.order.status).toBe('AWAITING_PAYMENT');
    // The message names the order, the same number the guest and the cashier see.
    const openMessage = `Order ${created.order.orderNumber} on this table is still open. Finish or cancel it first.`;
    expect(() => deleteTable(env.db, env.outletId, table.id)).toThrow(openMessage);

    // Paid by the guest, waiting for the cashier to check it.
    markQrOrderSubmitted(env.db, hub, created.order.id, created.trackingToken, {});
    expect(
      (env.db.prepare('SELECT status FROM orders WHERE id = ?').get(created.order.id) as { status: string }).status,
    ).toBe('AWAITING_VERIFICATION');
    expect(() => deleteTable(env.db, env.outletId, table.id)).toThrow(openMessage);
    expect(
      (env.db.prepare('SELECT deleted_at FROM tables WHERE id = ?').get(table.id) as { deleted_at: string | null })
        .deleted_at,
    ).toBeNull();

    // The cashier confirms it: the order is paid and nothing is left to settle, so the table can go
    // (a paid order may stay PAID for good, e.g. one with nothing for the kitchen).
    confirmQrOrderByCashier(env.db, hub, env.outletId, env.cashierId, created.order.id);
    expect(
      (env.db.prepare('SELECT status FROM orders WHERE id = ?').get(created.order.id) as { status: string }).status,
    ).toBe('PAID');

    // The order keeps pointing at the deleted table, so its label still shows on it.
    expect(deleteTable(env.db, env.outletId, table.id)).toEqual({ deletedId: table.id });
    expect(
      (env.db.prepare('SELECT table_id FROM orders WHERE id = ?').get(created.order.id) as { table_id: string }).table_id,
    ).toBe(table.id);
  });

  it('Fix Round 1 regressions: bounds proof URL length, classifies rejected orders properly, evicts limiter keys, and keeps demo settlement exclusively in settleQrOrderDemo', async () => {
    const env = setupEnv();
    openShift(env.db, env.outletId, env.ownerId, 100_000);
    updateOutletProfile(env.db, env.outletId, { demoPaymentEnabled: true });

    const cat = createCategory(env.db, env.outletId, { name: 'Kopi', kind: 'DRINK' });
    const coffee = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20000,
      baseRecipe: [],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const table = createTable(env.db, env.outletId, {
      area: 'Indoor',
      label: 'Meja 08',
    });
    const hub = createRealtimeHub();
    const app = createApp(env.db, hub);

    // 1. Bounded paymentProofUrl for http(s), relative /, and oversized schema bound
    const created = await createQrOrder(env.db, hub, {
      tableCode: 'IND-01',
      qrToken: table.qrToken,
      items: [{ productId: coffee.id, qty: 1 }],
    });
    const overLongHttps = `https://example.com/${'a'.repeat(2040)}.png`;
    const overLongRelative = `/${'b'.repeat(2050)}.png`;
    const overLongData = `data:image/png;base64,${'A'.repeat(2_000_001)}`;
    for (const badProof of [overLongHttps, overLongRelative, overLongData]) {
      const res = await app.request(`/api/qr/orders/${created.order.id}/mark-paid`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          trackingToken: created.trackingToken,
          paymentProofUrl: badProof,
        }),
      });
      expect(res.status).toBe(400);
    }

    // 2. Cashier-rejected order past its original 15-min window returns INVALID_ORDER_STATUS, not ORDER_EXPIRED
    const rejectRes = await app.request(`/api/pos/qr-queue/${created.order.id}/reject`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.cashierToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ reason: 'Nominal kurang' }),
    });
    expect(rejectRes.status).toBe(200);
    env.db
      .prepare(`UPDATE orders SET expires_at = ? WHERE id = ?`)
      .run('2020-01-01T00:00:00.000Z', created.order.id);

    const markRejected = await app.request(`/api/qr/orders/${created.order.id}/mark-paid`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ trackingToken: created.trackingToken }),
    });
    expect(markRejected.status).toBe(409);
    expect(((await markRejected.json()) as { code: string }).code).toBe(
      'INVALID_ORDER_STATUS',
    );

    const confirmRejected = await app.request(
      `/api/pos/qr-queue/${created.order.id}/confirm`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.cashierToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
    expect(confirmRejected.status).toBe(409);
    expect(((await confirmRejected.json()) as { code: string }).code).toBe(
      'INVALID_ORDER_STATUS',
    );

    // 3. createSlidingWindowLimiter evicts expired idle keys and enforces maxKeys bound
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-23T12:00:00.000Z'));
      const limiter = createSlidingWindowLimiter(2, 1000, 3);
      expect(limiter.consume('ip-1')).toBe(true);
      expect(limiter.consume('ip-2')).toBe(true);
      expect(limiter.consume('ip-3')).toBe(true);
      expect(limiter.size()).toBe(3);

      // Exceeding maxKeys within same window evicts oldest key so size stays bounded
      expect(limiter.consume('ip-4')).toBe(true);
      expect(limiter.size()).toBe(3);

      // After window elapses, sweep evicts expired keys
      vi.setSystemTime(new Date('2026-12-23T12:00:02.000Z'));
      expect(limiter.consume('ip-5')).toBe(true);
      expect(limiter.size()).toBe(1);
    } finally {
      vi.useRealTimers();
    }

    // 4. markQrOrderSubmitted no longer accepts simulateDemoPay shortcut; only transitions to AWAITING_VERIFICATION
    const demoCheckOrder = await createQrOrder(env.db, hub, {
      tableCode: 'IND-01',
      qrToken: table.qrToken,
      items: [{ productId: coffee.id, qty: 1 }],
    });
    const resSubmitted = markQrOrderSubmitted(
      env.db,
      hub,
      demoCheckOrder.order.id,
      demoCheckOrder.trackingToken,
      { simulateDemoPay: true } as never,
    );
    expect(resSubmitted.order.status).toBe('AWAITING_VERIFICATION');
    expect(resSubmitted.demoSettled).toBeUndefined();
  });

  it('Final Review fixes: bounds createFailedAttemptLimiter, partitions QR probe buckets per target scope, and loads payment proof on demand', async () => {
    // 1. Bounded createFailedAttemptLimiter with expired-key sweep and maxKeys eviction
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-23T12:00:00.000Z'));
      const limiter = createFailedAttemptLimiter(2, 1000, 3);
      limiter.recordFailure('k1');
      limiter.recordFailure('k2');
      limiter.recordFailure('k3');
      expect(limiter.size()).toBe(3);

      limiter.recordFailure('k4');
      expect(limiter.size()).toBe(3);
      expect(limiter.isBlocked('k1')).toBe(false);

      vi.setSystemTime(new Date('2026-12-23T12:00:02.000Z'));
      limiter.recordFailure('k5');
      expect(limiter.size()).toBe(1);
    } finally {
      vi.useRealTimers();
    }

    // 2. Partitioned invalid-token buckets behind shared NAT IP
    const env = setupEnv();
    const { otherCashierToken } = setupOtherOutlet(env.db);
    openShift(env.db, env.outletId, env.ownerId, 100_000);
    const cat = createCategory(env.db, env.outletId, { name: 'Kopi', kind: 'DRINK' });
    const coffee = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Cappuccino',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25000,
      baseRecipe: [],
    });
    createTableArea(env.db, env.outletId, { name: 'Indoor' });
    const tableA = createTable(env.db, env.outletId, {
      area: 'Indoor',
      label: 'Meja 11',
    });
    const tableB = createTable(env.db, env.outletId, {
      area: 'Indoor',
      label: 'Meja 12',
    });
    const hub = createRealtimeHub();
    const scopedApp = new Hono<AppEnv>();
    scopedApp.use('*', async (c, next) => {
      c.set('db', env.db);
      c.set('realtimeHub', hub);
      await next();
    });
    scopedApp.route(
      '/api/qr',
      createQrRoutes({
        invalidTokenMaxFailures: 2,
        invalidTokenWindowMs: 60_000,
      }),
    );

    const natHeaders = { 'x-forwarded-for': '198.51.100.77' };
    expect(
      (await scopedApp.request('/api/qr/IND-01?t=stale', { headers: natHeaders })).status,
    ).toBe(403);
    expect(
      (await scopedApp.request('/api/qr/IND-01?t=stale', { headers: natHeaders })).status,
    ).toBe(403);
    expect(
      (await scopedApp.request(`/api/qr/IND-01?t=${tableA.qrToken}`, { headers: natHeaders }))
        .status,
    ).toBe(429);

    // Different table behind the same NAT IP is NOT locked out
    expect(
      (await scopedApp.request(`/api/qr/IND-02?t=${tableB.qrToken}`, { headers: natHeaders }))
        .status,
    ).toBe(200);

    // Track probe bucket is scoped per orderId
    const o1 = await createQrOrder(env.db, hub, {
      tableCode: 'IND-02',
      qrToken: tableB.qrToken,
      items: [{ productId: coffee.id, qty: 1 }],
    });
    const o2 = await createQrOrder(env.db, hub, {
      tableCode: 'IND-02',
      qrToken: tableB.qrToken,
      items: [{ productId: coffee.id, qty: 1 }],
    });
    expect(
      (
        await scopedApp.request(`/api/qr/orders/${o1.order.id}/track?token=bad`, {
          headers: natHeaders,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await scopedApp.request(`/api/qr/orders/${o1.order.id}/track?token=bad`, {
          headers: natHeaders,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await scopedApp.request(
          `/api/qr/orders/${o1.order.id}/track?token=${encodeURIComponent(o1.trackingToken)}`,
          { headers: natHeaders },
        )
      ).status,
    ).toBe(429);
    expect(
      (
        await scopedApp.request(
          `/api/qr/orders/${o2.order.id}/track?token=${encodeURIComponent(o2.trackingToken)}`,
          { headers: natHeaders },
        )
      ).status,
    ).toBe(200);

    // 3. Proof photo omitted from SSE payload and queue list; served via /api/pos/qr-queue/:id/proof
    const posEvents: RealtimeEvent[] = [];
    hub.subscribe(env.outletId, 'pos', (e) => posEvents.push(e));
    const sampleProof = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    markQrOrderSubmitted(env.db, hub, o2.order.id, o2.trackingToken, {
      paymentProofUrl: sampleProof,
    });

    const pendingEvt = posEvents.find((e) => e.event === 'qr.order.pending');
    expect(pendingEvt).toBeDefined();
    const pendingEvtData = pendingEvt!.data as Record<string, unknown>;
    expect(pendingEvtData.hasPaymentProof).toBe(true);
    expect('paymentProofUrl' in pendingEvtData).toBe(false);

    const app = createApp(env.db, hub);
    const queueRes = await app.request('/api/pos/qr-queue', {
      headers: { authorization: `Bearer ${env.cashierToken}` },
    });
    expect(queueRes.status).toBe(200);
    const queueBody = (await queueRes.json()) as {
      pendingOrders: Array<{ id: string; hasPaymentProof: boolean; paymentProofUrl: string | null }>;
    };
    const queuedOrder = queueBody.pendingOrders.find((p) => p.id === o2.order.id)!;
    expect(queuedOrder.hasPaymentProof).toBe(true);
    expect(queuedOrder.paymentProofUrl).toBeNull();

    // Proof endpoint RBAC and outlet isolation
    expect(
      (
        await app.request(`/api/pos/qr-queue/${o2.order.id}/proof`, {
          headers: { authorization: `Bearer ${env.baristaToken}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/pos/qr-queue/${o2.order.id}/proof`, {
          headers: { authorization: `Bearer ${otherCashierToken}` },
        })
      ).status,
    ).toBe(404);

    const proofRes = await app.request(`/api/pos/qr-queue/${o2.order.id}/proof`, {
      headers: { authorization: `Bearer ${env.cashierToken}` },
    });
    expect(proofRes.status).toBe(200);
    expect(await proofRes.json()).toEqual({
      orderId: o2.order.id,
      orderNumber: o2.order.orderNumber,
      paymentProofUrl: sampleProof,
    });
  });
});
