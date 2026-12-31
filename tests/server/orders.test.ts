import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret } from '../../src/server/lib/crypto';
import { createSession } from '../../src/server/services/authService';
import {
  createCategory,
  createCoupon,
  createProduct,
  createTable,
  createTableArea,
  setManualOverride,
} from '../../src/server/services/catalogService';
import {
  createIngredient,
  recomputeProductAvailabilityForOutlet,
  recordStockIn,
} from '../../src/server/services/inventoryService';
import {
  OrderError,
  checkoutPosOrder,
  deleteHoldDraft,
  finalizeOrderToPaid,
  listHoldDrafts,
  saveHoldDraft,
  syncOfflineOrders,
  voidAndRefundOrder,
} from '../../src/server/services/orderService';
import {
  calculateShiftExpectedCash,
  closeShift,
  getShiftSummary,
  openShift,
} from '../../src/server/services/shiftService';

function setupEnv(): {
  db: DatabaseSync;
  outletId: string;
  ownerId: string;
  cashierId: string;
  baristaId: string;
  ownerToken: string;
  cashierToken: string;
  baristaToken: string;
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
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Kasir Utama', NULL, NULL, ?, 'CASHIER', 1)`,
  ).run(cashierId, outletId, hashSecret('5678'));
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Barista Satu', NULL, NULL, ?, 'BARISTA', 1)`,
  ).run(baristaId, outletId, hashSecret('9012'));

  const ownerToken = createSession(db, ownerId, outletId).token;
  const cashierToken = createSession(db, cashierId, outletId).token;
  const baristaToken = createSession(db, baristaId, outletId).token;

  return {
    db,
    outletId,
    ownerId,
    cashierId,
    baristaId,
    ownerToken,
    cashierToken,
    baristaToken,
  };
}

function getStock(db: DatabaseSync, ingredientId: string): number {
  return (
    db
      .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
      .get(ingredientId) as { current_stock: number }
  ).current_stock;
}

describe('Order checkout, Combo KDS split, Offline Sync (RF-2.1), and Cross-Shift Refund (RF-2.3)', () => {
  it('keeps Hold Draft free of stock/KDS/table/coupon side effects, then converts draft to PAID with BOM, COGS, Combo KDS split, print jobs, and no OCCUPIED table', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K1',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 50,
    });
    const roti = createIngredient(db, outletId, {
      name: 'Roti',
      sku: 'R1',
      ingredientType: 'RAW',
      baseUnit: 'pcs',
      minStock: 2,
    });
    // Kopi: 200g for Rp 40,000 => 200 Rp/g (200_000 micros/g) => 20g = Rp 4,000
    // Roti: 10pcs for Rp 50,000 => 5,000 Rp/pcs => 1pcs = Rp 5,000
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 200,
      totalCostRp: 40_000,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: roti.id,
      qtyBase: 10,
      totalCostRp: 50_000,
    });

    createTableArea(db, outletId, { name: 'Indoor' });
    const table = createTable(db, outletId, {
      area: 'Indoor',
      code: 'm1',
      label: 'Meja 1',
      capacity: 4,
    });
    const cat = createCategory(db, outletId, { name: 'Combo', sortOrder: 1 });
    const pBar = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });
    const pKit = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Croissant',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: roti.id, qty: 1 }],
    });
    const combo = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Paket Pagi',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 40_000,
      comboItems: [
        { productId: pBar.id, qty: 1 },
        { productId: pKit.id, qty: 1 },
      ],
    });
    const coupon = createCoupon(db, outletId, {
      code: 'PAGI10',
      name: 'Diskon Pagi',
      discountType: 'FIXED',
      discountValue: 10_000,
      quota: 1,
    });

    // Save Hold Draft
    const draft = saveHoldDraft(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      tableId: table.id,
      customerName: 'Budi',
      couponCode: 'PAGI10',
      items: [{ productId: combo.id, qty: 1 }],
    });
    expect(draft.status).toBe('DRAFT');
    expect(listHoldDrafts(db, outletId)).toHaveLength(1);
    expect(getStock(db, coffee.id)).toBe(200);
    expect(getStock(db, roti.id)).toBe(10);
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM kds_tickets').get() as { c: number }).c,
    ).toBe(0);
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM print_jobs').get() as { c: number }).c,
    ).toBe(0);
    expect(
      (db.prepare('SELECT status FROM tables WHERE id = ?').get(table.id) as { status: string })
        .status,
    ).toBe('AVAILABLE');
    expect(
      (db.prepare('SELECT used_count FROM coupons WHERE id = ?').get(coupon.id) as { used_count: number })
        .used_count,
    ).toBe(0);

    // Convert draft to PAID without coupon: 40_000 + 2_000 service + 4_200 PB1 = 46_200
    const paid = checkoutPosOrder(db, outletId, ownerId, {
      draftId: draft.id,
      orderType: 'DINE_IN',
      tableId: table.id,
      standNumber: 5,
      customerName: 'Budi',
      items: [{ productId: combo.id, qty: 1 }],
      payments: [{ method: 'QRIS_POS', amountRp: 46_200 }],
    });
    expect(paid.order.id).toBe(draft.id);
    expect(paid.order.status).toBe('PAID');
    expect(paid.order.totalRp).toBe(46_200);
    expect(paid.order.totalCogsSnapshot).toBe(9_000);
    expect(listHoldDrafts(db, outletId)).toHaveLength(0);

    // Combo parent + 2 children stored
    const parentItem = paid.order.items.find((i) => i.comboParentItemId === null);
    const childItems = paid.order.items.filter((i) => i.comboParentItemId !== null);
    expect(parentItem?.unitCogsSnapshot).toBe(9_000);
    expect(childItems).toHaveLength(2);
    expect(childItems.find((i) => i.productId === pBar.id)?.unitCogsSnapshot).toBe(4_000);
    expect(childItems.find((i) => i.productId === pKit.id)?.unitCogsSnapshot).toBe(5_000);

    // KDS split into BAR + KITCHEN tagged with [Paket Paket Pagi]
    expect(paid.kdsTickets.map((t) => t.station).sort()).toEqual(['BAR', 'KITCHEN']);
    const barTicketRow = db
      .prepare("SELECT items_json FROM kds_tickets WHERE order_id = ? AND kds_station = 'BAR'")
      .get(paid.order.id) as { items_json: string };
    const kitchenTicketRow = db
      .prepare("SELECT items_json FROM kds_tickets WHERE order_id = ? AND kds_station = 'KITCHEN'")
      .get(paid.order.id) as { items_json: string };
    expect(barTicketRow.items_json).toContain('[Combo Paket Pagi]');
    expect(kitchenTicketRow.items_json).toContain('[Combo Paket Pagi]');

    // Print jobs created: RECEIPT + BAR + KITCHEN
    expect(paid.printJobs.map((j) => j.target).sort()).toEqual(['BAR', 'KITCHEN', 'RECEIPT']);

    // Paying a dine-in order no longer marks a table OCCUPIED
    expect(
      (db.prepare('SELECT status FROM tables WHERE id = ?').get(table.id) as { status: string })
        .status,
    ).toBe('AVAILABLE');

    // BOM deducted & SALE stock_movements recorded
    expect(getStock(db, coffee.id)).toBe(180);
    expect(getStock(db, roti.id)).toBe(9);
    const saleMovements = db
      .prepare(
        "SELECT ingredient_id, qty_delta, total_cost FROM stock_movements WHERE reference_type = 'ORDER' AND reference_id = ?",
      )
      .all(paid.order.id) as Array<{ ingredient_id: string; qty_delta: number; total_cost: number }>;
    expect(saleMovements).toHaveLength(2);
    expect(saleMovements.find((m) => m.ingredient_id === coffee.id)?.total_cost).toBe(4_000);
    expect(saleMovements.find((m) => m.ingredient_id === roti.id)?.total_cost).toBe(5_000);
  });

  it('supports updating and deleting Hold Drafts', () => {
    const { db, outletId, ownerId } = setupEnv();
    const cat = createCategory(db, outletId, { name: 'Minuman', sortOrder: 1 });
    const tea = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Teh Tawar',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 10_000,
    });

    const draft = saveHoldDraft(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: tea.id, qty: 1 }],
    });
    const updated = saveHoldDraft(db, outletId, ownerId, {
      draftId: draft.id,
      orderType: 'TAKEAWAY',
      customerName: 'Siti',
      items: [{ productId: tea.id, qty: 3 }],
    });
    expect(updated.id).toBe(draft.id);
    expect(updated.customerName).toBe('Siti');
    expect(updated.subtotalRp).toBe(30_000);

    deleteHoldDraft(db, outletId, draft.id);
    expect(listHoldDrafts(db, outletId)).toHaveLength(0);
    expect(() => deleteHoldDraft(db, outletId, draft.id)).toThrow(OrderError);
  });

  it('applies variant recipe rules, rejects STOCK_DEPLETED when insufficient, and honors manual_available_override', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 50_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Espresso Blend',
      sku: 'EB1',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });
    const oat = createIngredient(db, outletId, {
      name: 'Susu Oat',
      sku: 'OAT1',
      ingredientType: 'RAW',
      baseUnit: 'ml',
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 30,
      totalCostRp: 30_000,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: oat.id,
      qtyBase: 200,
      totalCostRp: 20_000,
    });

    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Kopi Susu',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20, roleTag: 'coffee' }],
      variantGroups: [
        {
          name: 'Add-on',
          isRequired: false,
          isMultiSelect: true,
          variants: [
            {
              name: 'Susu Oat',
              priceDeltaRp: 5_000,
              rules: [{ ruleType: 'ADD', ingredientId: oat.id, qty: 150 }],
            },
          ],
        },
      ],
    });
    const oatVariantId = latte.variantGroups[0].variants[0].id;

    // 1st order succeeds: 20g coffee (20_000) + 150ml oat (15_000) = 35_000 COGS
    // TAKEAWAY: (20_000 + 5_000) * 1.1 = 27_500
    const first = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: latte.id, qty: 1, variantIds: [oatVariantId] }],
      payments: [{ method: 'CASH', amountRp: 27_500, cashReceivedRp: 50_000 }],
    });
    expect(first.order.totalCogsSnapshot).toBe(35_000);
    expect(first.order.payments[0].cashReceivedRp).toBe(50_000);
    expect(first.order.payments[0].cashChangeRp).toBe(22_500);
    expect(getStock(db, coffee.id)).toBe(10);
    expect(getStock(db, oat.id)).toBe(50);

    // 2nd order blocked by STOCK_DEPLETED (coffee 10 < 20)
    expect(() =>
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId: latte.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 22_000 }],
      }),
    ).toThrowError(OrderError);

    try {
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId: latte.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 22_000 }],
      });
    } catch (err) {
      expect(err).toBeInstanceOf(OrderError);
      expect((err as OrderError).status).toBe(409);
      expect((err as OrderError).code).toBe('STOCK_DEPLETED');
      expect((err as OrderError).userMessage).toContain('Espresso Blend');
    }

    // With manual_available_override = true, checkout proceeds and marks hasStockAnomaly
    setManualOverride(db, outletId, latte.id, true);
    const overridePaid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: latte.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22_000 }],
    });
    expect(overridePaid.hasStockAnomaly).toBe(true);
    expect(getStock(db, coffee.id)).toBe(-10);
  });

  it('RF-2.1: syncs offline orders idempotently, flags negative stock anomalies, resolves order_number collisions, and blocks QRIS_POS/TRANSFER offline', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K1',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 30,
      totalCostRp: 30_000,
    });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const pBar = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });

    const offPayload = {
      offlineClientId: 'uuid-off-1',
      localOrderNumber: '#OFF-001',
      createdAt: new Date().toISOString(),
      orderType: 'TAKEAWAY' as const,
      items: [{ productId: pBar.id, qty: 1 }],
      payments: [{ method: 'CASH' as const, amountRp: 27_500 }],
    };

    const firstSync = syncOfflineOrders(db, outletId, ownerId, [
      offPayload,
      {
        offlineClientId: 'uuid-off-qris',
        localOrderNumber: '#OFF-002',
        createdAt: new Date().toISOString(),
        orderType: 'TAKEAWAY',
        items: [{ productId: pBar.id, qty: 1 }],
        payments: [{ method: 'QRIS_POS', amountRp: 27_500 }],
      },
      {
        offlineClientId: 'uuid-off-transfer',
        localOrderNumber: '#OFF-003',
        createdAt: new Date().toISOString(),
        orderType: 'TAKEAWAY',
        items: [{ productId: pBar.id, qty: 1 }],
        payments: [{ method: 'TRANSFER', amountRp: 27_500 }],
      },
      {
        offlineClientId: 'uuid-off-table-qris',
        localOrderNumber: '#OFF-004',
        createdAt: new Date().toISOString(),
        orderType: 'TAKEAWAY',
        items: [{ productId: pBar.id, qty: 1 }],
        payments: [{ method: 'QRIS_TABLE', amountRp: 27_500 }],
      },
    ]);

    expect(firstSync[0].ok).toBe(true);
    expect(firstSync[0].duplicate).toBe(false);
    expect(firstSync[0].orderNumber).toBe('#OFF-001');
    expect(firstSync[0].hasStockAnomaly).toBe(false);

    // Non-offline payment methods rejected in Indonesian
    for (const idx of [1, 2, 3]) {
      expect(firstSync[idx].ok).toBe(false);
      expect(firstSync[idx].code).toBe('OFFLINE_PAYMENT_NOT_ALLOWED');
    }

    // Re-syncing exact same offlineClientId returns duplicate: true and does NOT deduct stock again
    const retrySync = syncOfflineOrders(db, outletId, ownerId, [offPayload]);
    expect(retrySync[0].ok).toBe(true);
    expect(retrySync[0].duplicate).toBe(true);
    expect(retrySync[0].orderId).toBe(firstSync[0].orderId);
    expect(getStock(db, coffee.id)).toBe(10); // deducted ONCE (30 - 20)
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM kds_tickets WHERE order_id = ?').get(firstSync[0].orderId!) as { c: number }).c,
    ).toBe(1);
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM payments WHERE order_id = ?').get(firstSync[0].orderId!) as { c: number }).c,
    ).toBe(1);

    // Distinct offlineClientId colliding on #OFF-001 gets suffix & allows negative stock anomaly
    const collisionSync = syncOfflineOrders(db, outletId, ownerId, [
      {
        offlineClientId: 'uuid-off-99',
        localOrderNumber: '#OFF-001',
        createdAt: new Date().toISOString(),
        orderType: 'TAKEAWAY',
        items: [{ productId: pBar.id, qty: 1 }],
        payments: [{ method: 'CARD', amountRp: 27_500 }],
      },
    ]);
    expect(collisionSync[0].ok).toBe(true);
    expect(collisionSync[0].duplicate).toBe(false);
    expect(collisionSync[0].orderNumber).not.toBe('#OFF-001');
    expect(collisionSync[0].orderNumber).toContain('#OFF-001-');
    expect(collisionSync[0].hasStockAnomaly).toBe(true);
    expect(collisionSync[0].negativeStockIngredients?.[0].balanceAfter).toBe(-10);
    expect(getStock(db, coffee.id)).toBe(-10);
  });

  it('allows offline sync when no shift is open without mutating closed shifts', () => {
    const { db, outletId, ownerId } = setupEnv();
    const s1 = openShift(db, outletId, ownerId, 50_000);
    const s1Closed = closeShift(db, outletId, ownerId, 50_000);

    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const p = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
    });

    const res = syncOfflineOrders(db, outletId, ownerId, [
      {
        offlineClientId: 'uuid-no-shift',
        localOrderNumber: '#OFF-100',
        createdAt: new Date().toISOString(),
        orderType: 'TAKEAWAY',
        items: [{ productId: p.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 22_000 }],
      },
    ]);
    expect(res[0].ok).toBe(true);
    expect(res[0].order?.shiftId).toBeNull();
    expect(getShiftSummary(db, outletId, s1.id).expectedCashRp).toBe(s1Closed.expectedCashRp);
    expect(calculateShiftExpectedCash(db, s1.id).expectedCashRp).toBe(50_000);
  });

  it('RF-2.3: refunds a closed-shift QRIS_POS order in CASH from the active shift with RESTOCK, keeping closed shift immutable', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K1',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 100,
      totalCostRp: 20_000,
    });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });

    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      standNumber: 5,
      items: [{ productId: latte.id, qty: 1 }],
      payments: [{ method: 'QRIS_POS', amountRp: 28_875 }], // 25_000 + 1_250 + 2_625
    });
    expect(paid.order.totalRp).toBe(28_875);
    expect(getStock(db, coffee.id)).toBe(80);

    const s1Closed = closeShift(db, outletId, ownerId, 100_000);
    const s2 = openShift(db, outletId, ownerId, 100_000);

    const refund = voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
      ownerPin: '1234',
      reason: 'Salah input',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    expect(refund.amountRp).toBe(28_875);
    expect(refund.refundShiftId).toBe(s2.id);
    expect(refund.restockDecision).toBe('RESTOCK');

    // Closed shift immutable; original payment and order.shift_id preserved
    expect(calculateShiftExpectedCash(db, s1Closed.id).expectedCashRp).toBe(100_000);
    expect(getShiftSummary(db, outletId, s1Closed.id).expectedCashRp).toBe(100_000);
    expect(
      (db.prepare('SELECT status FROM payments WHERE order_id = ?').get(paid.order.id) as { status: string }).status,
    ).toBe('PAID');
    expect(
      (db.prepare('SELECT shift_id, status FROM orders WHERE id = ?').get(paid.order.id) as { shift_id: string; status: string }),
    ).toEqual({ shift_id: s1Closed.id, status: 'REFUNDED' });

    // Current shift reduced by cash refund
    expect(calculateShiftExpectedCash(db, s2.id).expectedCashRp).toBe(100_000 - 28_875);

    // Restocked +20g with VOID_RESTOCK movement & open KDS ticket deleted
    expect(getStock(db, coffee.id)).toBe(100);
    const restockRow = db
      .prepare("SELECT movement_type, qty_delta, reference_type, reference_id FROM stock_movements WHERE reference_type = 'ORDER_REFUND'")
      .get() as { movement_type: string; qty_delta: number; reference_type: string; reference_id: string };
    expect(restockRow).toEqual({
      movement_type: 'VOID_RESTOCK',
      qty_delta: 20,
      reference_type: 'ORDER_REFUND',
      reference_id: refund.id,
    });
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM kds_tickets WHERE order_id = ?').get(paid.order.id) as { c: number }).c,
    ).toBe(0);

    // Already refunded rejected
    expect(() =>
      voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
        ownerPin: '1234',
        reason: 'Ulang',
        restockDecision: 'RESTOCK',
        refundMethod: 'CASH',
      }),
    ).toThrowError(OrderError);
  });

  it('handles WASTE void with 0 stock change, WASTE movement, open KDS removal, READY ticket kept, invalid Owner PIN (401), and no-shift CASH refund (409)', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K1',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });
    const roti = createIngredient(db, outletId, {
      name: 'Roti',
      sku: 'R1',
      ingredientType: 'RAW',
      baseUnit: 'pcs',
    });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 100, totalCostRp: 20_000 });
    recordStockIn(db, outletId, ownerId, { ingredientId: roti.id, qtyBase: 10, totalCostRp: 50_000 });

    const cat = createCategory(db, outletId, { name: 'Menu', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });
    const toast = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Toast',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: roti.id, qty: 1 }],
    });

    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [
        { productId: latte.id, qty: 1 },
        { productId: toast.id, qty: 1 },
      ],
      payments: [{ method: 'CASH', amountRp: 49_500 }], // 45_000 + 4_500 PB1
    });

    // Mark BAR ticket as READY while KITCHEN remains QUEUED
    db.prepare(
      "UPDATE kds_tickets SET kds_status = 'READY' WHERE order_id = ? AND kds_station = 'BAR'",
    ).run(paid.order.id);

    // Invalid owner PIN => 401
    try {
      voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
        ownerPin: '9999',
        reason: 'Tumpah',
        restockDecision: 'WASTE',
        refundMethod: 'CASH',
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(OrderError);
      expect((err as OrderError).status).toBe(401);
      expect((err as OrderError).code).toBe('INVALID_OWNER_PIN');
    }

    // Close shift => CASH refund blocked with 409 NO_ACTIVE_SHIFT
    closeShift(db, outletId, ownerId, 149_500);
    try {
      voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
        ownerPin: '1234',
        reason: 'Tumpah',
        restockDecision: 'WASTE',
        refundMethod: 'CASH',
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(OrderError);
      expect((err as OrderError).status).toBe(409);
      expect((err as OrderError).code).toBe('NO_ACTIVE_SHIFT');
    }

    // Non-cash refund allowed even without active shift (refund_shift_id = null)
    const refund = voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
      ownerPin: '1234',
      reason: 'Minuman tumpah',
      restockDecision: 'WASTE',
      refundMethod: 'TRANSFER',
    });
    expect(refund.refundShiftId).toBeNull();
    expect(getStock(db, coffee.id)).toBe(80); // unchanged
    expect(getStock(db, roti.id)).toBe(9); // unchanged

    const wasteMovements = db
      .prepare(
        "SELECT ingredient_id, movement_type, qty_delta, balance_after, total_cost, reference_type, reference_id, notes FROM stock_movements WHERE reference_type = 'VOID_WASTE' AND reference_id = ?",
      )
      .all(refund.id) as Array<{
      ingredient_id: string;
      movement_type: string;
      qty_delta: number;
      balance_after: number;
      total_cost: number;
      reference_type: string;
      reference_id: string;
      notes: string;
    }>;
    expect(wasteMovements).toHaveLength(2);
    expect(wasteMovements.every((m) => m.movement_type === 'WASTE' && m.qty_delta === 0 && m.notes === 'Minuman tumpah')).toBe(true);
    expect(wasteMovements.find((m) => m.ingredient_id === coffee.id)?.balance_after).toBe(80);
    expect(wasteMovements.find((m) => m.ingredient_id === coffee.id)?.total_cost).toBe(4_000);

    // KITCHEN (QUEUED) ticket removed, BAR (READY) remains
    const remainingTickets = db
      .prepare('SELECT kds_station, kds_status FROM kds_tickets WHERE order_id = ?')
      .all(paid.order.id) as Array<{ kds_station: string; kds_status: string }>;
    expect(remainingTickets).toEqual([{ kds_station: 'BAR', kds_status: 'READY' }]);
  });

  it('supports split payment (2 methods), custom item, GOFOOD channel pricing, coupon usage/quota, and 100% coupon zero-total checkout', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 0);

    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const americano = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      channelPrices: [{ channelCode: 'GOFOOD', overridePriceRp: 26_000 }],
    });
    const coupon = createCoupon(db, outletId, {
      code: 'FREE100',
      name: 'Gratis 100%',
      discountType: 'FIXED',
      discountValue: 50_000,
      quota: 1,
    });

    // Split payment + custom item (station KITCHEN, no BOM)
    // TAKEAWAY: (20_000 + 15_000) * 1.1 = 38_500
    const splitPaid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [
        { productId: americano.id, qty: 1 },
        { isCustom: true, name: 'Roti Khusus', unitPriceRp: 15_000, station: 'KITCHEN', qty: 1, notes: 'Tanpa mentega' },
      ],
      payments: [
        { method: 'CASH', amountRp: 20_000, tenderRp: 50_000 },
        { method: 'CARD', amountRp: 18_500, referenceNo: 'EDC-01' },
      ],
    });
    expect(splitPaid.order.totalRp).toBe(38_500);
    expect(splitPaid.order.payments).toHaveLength(2);
    expect(splitPaid.order.payments[0].cashChangeRp).toBe(30_000);
    expect(splitPaid.kdsTickets.map((t) => t.station).sort()).toEqual(['BAR', 'KITCHEN']);

    // GOFOOD delivery uses override price 26_000, 0 service, 0 tax, 20% commission = 5_200
    const gofoodPaid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DELIVERY',
      deliveryChannel: 'GOFOOD',
      externalOrderRef: 'GF-1234',
      items: [{ productId: americano.id, qty: 1 }],
      payments: [{ method: 'GOFOOD_SETTLEMENT', amountRp: 26_000 }],
    });
    expect(gofoodPaid.order.subtotalRp).toBe(26_000);
    expect(gofoodPaid.order.totalRp).toBe(26_000);
    expect(gofoodPaid.order.platformCommissionRp).toBe(5_200);

    // 100% coupon yields totalRp === 0 and accepts payments: []
    const freePaid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      standNumber: 5,
      couponCode: 'free100',
      items: [{ productId: americano.id, qty: 1 }],
      payments: [],
    });
    expect(freePaid.order.totalRp).toBe(0);
    expect(freePaid.order.payments).toHaveLength(0);
    expect(
      (db.prepare('SELECT used_count FROM coupons WHERE id = ?').get(coupon.id) as { used_count: number }).used_count,
    ).toBe(1);
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM coupon_usages WHERE coupon_id = ?').get(coupon.id) as { c: number }).c,
    ).toBe(1);

    // Reusing exhausted coupon rejected with 409 COUPON_QUOTA_EXCEEDED
    try {
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        couponCode: 'FREE100',
        items: [{ productId: americano.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 22_000 }],
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(OrderError);
      expect((err as OrderError).status).toBe(409);
      expect((err as OrderError).code).toBe('COUPON_QUOTA_EXCEEDED');
    }
  });

  it('enforces RBAC (403 for BARISTA), COGS redaction for CASHIER, outlet isolation, and Indonesian errors on HTTP routes', async () => {
    const { db, outletId, ownerId, ownerToken, cashierToken, baristaToken } = setupEnv();
    const app = createApp(db);

    const coffee = createIngredient(db, outletId, { name: 'Kopi', sku: 'K1', ingredientType: 'RAW', baseUnit: 'g' });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 100, totalCostRp: 20_000 });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });
    openShift(db, outletId, ownerId, 50_000);

    // Unauthenticated => 401
    const unauth = await app.request('/api/orders');
    expect(unauth.status).toBe(401);

    // BARISTA => 403
    const baristaRes = await app.request('/api/orders', {
      headers: { Authorization: `Bearer ${baristaToken}` },
    });
    expect(baristaRes.status).toBe(403);

    // Draft create/list/delete via HTTP
    const createDraftRes = await app.request('/api/orders/drafts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderType: 'TAKEAWAY', items: [{ productId: latte.id, qty: 1 }] }),
    });
    expect(createDraftRes.status).toBe(201);
    const createdDraft = (await createDraftRes.json()) as { draft: Record<string, unknown> };
    expect(createdDraft.draft.totalCogsSnapshot).toBeUndefined();

    const listDraftsRes = await app.request('/api/orders/drafts', {
      headers: { Authorization: `Bearer ${cashierToken}` },
    });
    expect(listDraftsRes.status).toBe(200);
    const listedDrafts = (await listDraftsRes.json()) as { drafts: Array<{ id: string }> };
    expect(listedDrafts.drafts).toHaveLength(1);

    const deleteDraftRes = await app.request(`/api/orders/drafts/${listedDrafts.drafts[0].id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cashierToken}` },
    });
    expect(deleteDraftRes.status).toBe(200);

    // Checkout via HTTP as CASHIER redacts COGS
    const checkoutRes = await app.request('/api/orders/checkout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderType: 'TAKEAWAY',
        items: [{ productId: latte.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 27_500, cashReceivedRp: 30_000 }],
      }),
    });
    expect(checkoutRes.status).toBe(201);
    const checkoutBody = (await checkoutRes.json()) as {
      order: { id: string; totalCogsSnapshot?: number; items: Array<{ unitCogsSnapshot?: number }> };
    };
    expect(checkoutBody.order.totalCogsSnapshot).toBeUndefined();
    expect(checkoutBody.order.items[0].unitCogsSnapshot).toBeUndefined();

    // GET /api/orders as CASHIER redacts COGS; OWNER sees COGS
    const cashierList = await app.request('/api/orders', {
      headers: { Authorization: `Bearer ${cashierToken}` },
    });
    expect(cashierList.status).toBe(200);
    const cashierBody = (await cashierList.json()) as {
      orders: Array<{ totalCogsSnapshot?: number; items: Array<{ unitCogsSnapshot?: number }> }>;
    };
    expect(cashierBody.orders[0].totalCogsSnapshot).toBeUndefined();
    expect(cashierBody.orders[0].items[0].unitCogsSnapshot).toBeUndefined();

    const ownerList = await app.request('/api/orders', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(ownerList.status).toBe(200);
    const ownerBody = (await ownerList.json()) as {
      orders: Array<{ totalCogsSnapshot: number; items: Array<{ unitCogsSnapshot: number }> }>;
    };
    expect(ownerBody.orders[0].totalCogsSnapshot).toBe(4_000);
    expect(ownerBody.orders[0].items[0].unitCogsSnapshot).toBe(4_000);

    // Offline sync via HTTP
    const syncRes = await app.request('/api/orders/sync-offline', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orders: [
          {
            offlineClientId: 'http-off-1',
            localOrderNumber: '#OFF-777',
            createdAt: new Date().toISOString(),
            orderType: 'TAKEAWAY',
            items: [{ productId: latte.id, qty: 1 }],
            payments: [{ method: 'CASH', amountRp: 27_500 }],
          },
        ],
      }),
    });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as {
      results: Array<{ ok: boolean; order: { totalCogsSnapshot?: number } }>;
    };
    expect(syncBody.results[0].ok).toBe(true);
    expect(syncBody.results[0].order.totalCogsSnapshot).toBeUndefined();

    // Validation error returns Indonesian copy
    const badRes = await app.request('/api/orders/checkout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderType: 'TAKEAWAY', items: [], payments: [] }),
    });
    expect(badRes.status).toBe(400);
    const badBody = (await badRes.json()) as { error: string };
    expect(badBody.error).toMatch(/item|order|at least/i);

    // Void/Refund invalid PIN returns 401
    const badPinRes = await app.request(`/api/orders/${checkoutBody.order.id}/void-refund`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerPin: '0000',
        reason: 'Salah ketik',
        restockDecision: 'RESTOCK',
        refundMethod: 'CASH',
      }),
    });
    expect(badPinRes.status).toBe(401);

    // Void/Refund valid PIN succeeds
    const refundRes = await app.request(`/api/orders/${checkoutBody.order.id}/void-refund`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerPin: '1234',
        reason: 'Salah ketik',
        restockDecision: 'RESTOCK',
        refundMethod: 'CASH',
      }),
    });
    expect(refundRes.status).toBe(200);
    const refundBody = (await refundRes.json()) as {
      refund: { amountRp: number };
      order: { status: string; totalCogsSnapshot?: number };
    };
    expect(refundBody.refund.amountRp).toBe(27_500);
    expect(refundBody.order.status).toBe('REFUNDED');
    expect(refundBody.order.totalCogsSnapshot).toBeUndefined();

    // Outlet isolation: user from Outlet B cannot see or refund Outlet A's orders
    db.prepare(
      `INSERT INTO outlets (id, name, address, phone, language) VALUES ('outlet-b', 'Cabang B', '', '', 'id')`,
    ).run();
    db.prepare(
      `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
       VALUES ('owner-b', 'outlet-b', 'Pemilik B', 'b@kafe.local', ?, ?, 'OWNER', 1)`,
    ).run(hashSecret('pw'), hashSecret('4321'));
    const tokenB = createSession(db, 'owner-b', 'outlet-b').token;

    const listB = await app.request('/api/orders', {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(((await listB.json()) as { orders: unknown[] }).orders).toHaveLength(0);

    const refundCross = await app.request(`/api/orders/${checkoutBody.order.id}/void-refund`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerPin: '4321',
        reason: 'Akses silang',
        restockDecision: 'RESTOCK',
        refundMethod: 'TRANSFER',
      }),
    });
    expect(refundCross.status).toBe(404);
  });

  it('exports finalizeOrderToPaid for reuse on AWAITING_PAYMENT orders (Plan 3 QR flow)', () => {
    const { db, outletId, ownerId } = setupEnv();
    const coffee = createIngredient(db, outletId, { name: 'Kopi', sku: 'K1', ingredientType: 'RAW', baseUnit: 'g' });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 50, totalCostRp: 10_000 });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const espresso = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Espresso',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 18_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 10 }],
    });

    const orderId = 'qr-order-1';
    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, subtotal, total_amount)
       VALUES (?, ?, 'QR-0001', 'QR', 'DINE_IN', 'AWAITING_PAYMENT', 18000, 18000)`,
    ).run(orderId, outletId);
    db.prepare(
      `INSERT INTO order_items (id, outlet_id, order_id, product_id, product_name_snapshot, station, quantity, unit_price, line_total)
       VALUES ('qr-item-1', ?, ?, ?, 'Espresso', 'BAR', 2, 18000, 36000)`,
    ).run(outletId, orderId, espresso.id);

    const result = finalizeOrderToPaid(db, outletId, orderId);
    expect(result.order.status).toBe('PAID');
    expect(result.order.totalCogsSnapshot).toBe(4_000);
    expect(getStock(db, coffee.id)).toBe(30);
    expect(result.kdsTickets).toHaveLength(1);
    expect(result.kdsTickets[0].station).toBe('BAR');
  });

  it('lazily expands parent-only COMBO rows inside finalizeOrderToPaid (Plan 3 QR flow)', () => {
    const { db, outletId, ownerId } = setupEnv();
    const coffee = createIngredient(db, outletId, { name: 'Kopi', sku: 'K1', ingredientType: 'RAW', baseUnit: 'g' });
    const roti = createIngredient(db, outletId, { name: 'Roti', sku: 'R1', ingredientType: 'RAW', baseUnit: 'pcs' });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 100, totalCostRp: 20_000 });
    recordStockIn(db, outletId, ownerId, { ingredientId: roti.id, qtyBase: 10, totalCostRp: 50_000 });

    const cat = createCategory(db, outletId, { name: 'Combo', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });
    const croissant = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Croissant',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: roti.id, qty: 1 }],
    });
    const combo = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Paket Sarapan',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 40_000,
      comboItems: [
        { productId: latte.id, qty: 1 },
        { productId: croissant.id, qty: 1 },
      ],
    });

    const orderId = 'qr-combo-1';
    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, subtotal, total_amount)
       VALUES (?, ?, 'QR-C001', 'QR', 'DINE_IN', 'AWAITING_PAYMENT', 40000, 40000)`,
    ).run(orderId, outletId);
    db.prepare(
      `INSERT INTO order_items (id, outlet_id, order_id, product_id, product_name_snapshot, station, quantity, unit_price, line_total)
       VALUES ('qr-combo-item-1', ?, ?, ?, 'Paket Sarapan', 'NONE', 1, 40000, 40000)`,
    ).run(outletId, orderId, combo.id);

    const result = finalizeOrderToPaid(db, outletId, orderId);
    expect(result.order.status).toBe('PAID');
    expect(result.order.totalCogsSnapshot).toBe(9_000);
    expect(getStock(db, coffee.id)).toBe(80);
    expect(getStock(db, roti.id)).toBe(9);
    expect(result.order.items.filter((i) => i.comboParentItemId === 'qr-combo-item-1')).toHaveLength(2);
    expect(result.kdsTickets.map((t) => t.station).sort()).toEqual(['BAR', 'KITCHEN']);
    expect(result.kdsTickets.find((t) => t.station === 'BAR')?.items[0].displayName).toContain('[Combo Paket Sarapan]');
  });

  it('rolls back draft conversion cleanly on STOCK_DEPLETED and consumes coupon when converting draft to PAID', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 50_000);

    const coffee = createIngredient(db, outletId, { name: 'Kopi', sku: 'K1', ingredientType: 'RAW', baseUnit: 'g' });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 20, totalCostRp: 4_000 });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });
    const coupon = createCoupon(db, outletId, {
      code: 'HEMAT5K',
      name: 'Hemat 5K',
      discountType: 'FIXED',
      discountValue: 5_000,
      quota: 2,
    });

    const draft = saveHoldDraft(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      couponCode: 'HEMAT5K',
      items: [{ productId: latte.id, qty: 2 }],
    });
    const originalNumber = draft.orderNumber;

    // 2 lattes need 40g, stock is 20g => rollback leaves draft untouched
    expect(() =>
      checkoutPosOrder(db, outletId, ownerId, {
        draftId: draft.id,
        orderType: 'TAKEAWAY',
        couponCode: 'HEMAT5K',
        items: [{ productId: latte.id, qty: 2 }],
        payments: [{ method: 'CASH', amountRp: 49_500 }],
      }),
    ).toThrowError(OrderError);

    const stillDraft = listHoldDrafts(db, outletId);
    expect(stillDraft).toHaveLength(1);
    expect(stillDraft[0].id).toBe(draft.id);
    expect(stillDraft[0].orderNumber).toBe(originalNumber);
    expect(stillDraft[0].status).toBe('DRAFT');
    expect(getStock(db, coffee.id)).toBe(20);
    expect(
      (db.prepare('SELECT used_count FROM coupons WHERE id = ?').get(coupon.id) as { used_count: number }).used_count,
    ).toBe(0);

    // Converting draft with 1 latte + coupon succeeds: (25_000 - 5_000) * 1.1 = 22_000
    const paid = checkoutPosOrder(db, outletId, ownerId, {
      draftId: draft.id,
      orderType: 'TAKEAWAY',
      couponCode: 'HEMAT5K',
      items: [{ productId: latte.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22_000 }],
    });
    expect(paid.order.status).toBe('PAID');
    expect(paid.order.discountRp).toBe(5_000);
    expect(paid.order.totalRp).toBe(22_000);
    expect(
      (db.prepare('SELECT used_count FROM coupons WHERE id = ?').get(coupon.id) as { used_count: number }).used_count,
    ).toBe(1);
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM coupon_usages WHERE order_id = ?').get(paid.order.id) as { c: number }).c,
    ).toBe(1);
  });

  it('handles comboSelections variant rules/COGS roll-up and rejects VARIANT_SELECTION_NOT_ALLOWED', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 50_000);

    const coffee = createIngredient(db, outletId, { name: 'Kopi', sku: 'K1', ingredientType: 'RAW', baseUnit: 'g' });
    const oat = createIngredient(db, outletId, { name: 'Susu Oat', sku: 'O1', ingredientType: 'RAW', baseUnit: 'ml' });
    const roti = createIngredient(db, outletId, { name: 'Roti', sku: 'R1', ingredientType: 'RAW', baseUnit: 'pcs' });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 100, totalCostRp: 20_000 }); // 200 Rp/g
    recordStockIn(db, outletId, ownerId, { ingredientId: oat.id, qtyBase: 500, totalCostRp: 25_000 }); // 50 Rp/ml
    recordStockIn(db, outletId, ownerId, { ingredientId: roti.id, qtyBase: 10, totalCostRp: 50_000 }); // 5000 Rp/pcs

    const cat = createCategory(db, outletId, { name: 'Combo', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
      variantGroups: [
        {
          name: 'Susu',
          isRequired: false,
          isMultiSelect: false,
          variants: [
            {
              name: 'Oat Milk',
              priceDeltaRp: 5_000,
              rules: [{ ruleType: 'ADD', ingredientId: oat.id, qty: 100 }], // +5000 COGS
            },
          ],
        },
      ],
    });
    const rotiProd = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Croissant',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: roti.id, qty: 1 }],
      variantGroups: [
        {
          name: 'Hangatkan',
          isRequired: false,
          isMultiSelect: false,
          variants: [{ name: 'Extra Crispy', priceDeltaRp: 0 }],
        },
      ],
    });
    const oatId = latte.variantGroups[0].variants[0].id;
    const crispyId = rotiProd.variantGroups[0].variants[0].id;

    const combo = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Paket Oat',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 40_000,
      comboItems: [
        { productId: latte.id, qty: 1, allowVariantSelection: true },
        { productId: rotiProd.id, qty: 1, allowVariantSelection: false },
      ],
    });

    // Reject variant selection when allowVariantSelection is false
    try {
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        items: [
          {
            productId: combo.id,
            qty: 1,
            comboSelections: [{ componentProductId: rotiProd.id, variantIds: [crispyId] }],
          },
        ],
        payments: [{ method: 'CASH', amountRp: 44_000 }],
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(OrderError);
      expect((err as OrderError).code).toBe('VARIANT_SELECTION_NOT_ALLOWED');
    }

    // Valid comboSelections on latte: price = (40_000 + 5_000) * 1.1 = 49_500; COGS = 4_000 + 5_000 + 5_000 = 14_000
    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [
        {
          productId: combo.id,
          qty: 1,
          comboSelections: [{ componentProductId: latte.id, variantIds: [oatId] }],
        },
      ],
      payments: [{ method: 'CASH', amountRp: 49_500 }],
    });
    expect(paid.order.totalRp).toBe(49_500);
    expect(paid.order.totalCogsSnapshot).toBe(14_000);
    expect(getStock(db, oat.id)).toBe(400);
    const parent = paid.order.items.find((i) => i.comboParentItemId === null)!;
    const barChild = paid.order.items.find((i) => i.productId === latte.id)!;
    expect(parent.variantTotalDeltaRp).toBe(5_000);
    expect(parent.unitCogsSnapshot).toBe(14_000);
    expect(barChild.variants.map((v) => v.name)).toEqual(['Oat Milk']);

    // Void/refund COMBO order with RESTOCK restores all component ingredients & deletes open BAR+KITCHEN tickets
    const refund = voidAndRefundOrder(db, outletId, ownerId, paid.order.id, {
      ownerPin: '1234',
      reason: 'Batal paket',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    expect(refund.amountRp).toBe(49_500);
    expect(getStock(db, coffee.id)).toBe(100);
    expect(getStock(db, oat.id)).toBe(500);
    expect(getStock(db, roti.id)).toBe(10);
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM kds_tickets WHERE order_id = ?').get(paid.order.id) as { c: number }).c,
    ).toBe(0);
  });

  it('rejects checkoutPosOrder with NO_ACTIVE_SHIFT, INSUFFICIENT_CASH, and PAYMENT_AMOUNT_MISMATCH', () => {
    const { db, outletId, ownerId } = setupEnv();
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const p = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
    });

    try {
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId: p.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 22_000 }],
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as OrderError).code).toBe('NO_ACTIVE_SHIFT');
      expect((err as OrderError).status).toBe(409);
    }

    openShift(db, outletId, ownerId, 50_000);

    try {
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId: p.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 22_000, cashReceivedRp: 10_000 }],
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as OrderError).code).toBe('INSUFFICIENT_CASH');
      expect((err as OrderError).status).toBe(400);
    }

    try {
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId: p.id, qty: 1 }],
        payments: [{ method: 'CARD', amountRp: 20_000 }],
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as OrderError).code).toBe('PAYMENT_AMOUNT_MISMATCH');
      expect((err as OrderError).status).toBe(400);
    }
  });

  it('syncOfflineOrders handles ojol settlements, negative-stock duplicate flag, sale-time coupon dates, inactive products, coupon quota overflow, and price/tax drift', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 50_000);

    const coffee = createIngredient(db, outletId, { name: 'Kopi', sku: 'K1', ingredientType: 'RAW', baseUnit: 'g' });
    recordStockIn(db, outletId, ownerId, { ingredientId: coffee.id, qtyBase: 10, totalCostRp: 2_000 });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });
    const coupon = createCoupon(db, outletId, {
      code: 'OFF10',
      name: 'Kupon Offline',
      discountType: 'FIXED',
      discountValue: 5_000,
      quota: 1,
      validFrom: '2026-12-01',
      validUntil: '2026-12-10',
    });

    // Mark product and coupon inactive AFTER offline sale would have occurred
    db.prepare('UPDATE products SET is_active = 0 WHERE id = ?').run(latte.id);
    db.prepare('UPDATE coupons SET is_active = 0, used_count = 1 WHERE id = ?').run(coupon.id);

    const validSaleTime = '2026-12-05T10:00:00+07:00';
    const expiredSaleTime = '2026-12-20T10:00:00+07:00';

    const negPayload = {
      offlineClientId: 'off-neg-1',
      localOrderNumber: '#OFF-N1',
      createdAt: validSaleTime,
      orderType: 'DELIVERY' as const,
      deliveryChannel: 'GOFOOD' as const,
      couponCode: 'OFF10',
      items: [{ productId: latte.id, qty: 1, unitPriceRp: 24_000 }], // snapshot price
      payments: [{ method: 'GOFOOD_SETTLEMENT' as const, amountRp: 19_000 }], // 24_000 - 5_000
    };

    const res = syncOfflineOrders(db, outletId, ownerId, [
      negPayload,
      {
        offlineClientId: 'off-grab-1',
        localOrderNumber: '#OFF-G1',
        createdAt: validSaleTime,
        orderType: 'DELIVERY',
        deliveryChannel: 'GRABFOOD',
        items: [{ productId: latte.id, qty: 1 }],
        payments: [{ method: 'GRABFOOD_SETTLEMENT', amountRp: 24_000 }],
      },
      {
        offlineClientId: 'off-shopee-1',
        localOrderNumber: '#OFF-S1',
        createdAt: validSaleTime,
        orderType: 'DELIVERY',
        deliveryChannel: 'SHOPEEFOOD',
        items: [{ productId: latte.id, qty: 1 }],
        payments: [{ method: 'SHOPEEFOOD_SETTLEMENT', amountRp: 24_000 }],
      },
      {
        // Coupon was ALREADY expired at offline sale time => rejected
        offlineClientId: 'off-expired-coupon',
        localOrderNumber: '#OFF-EXP',
        createdAt: expiredSaleTime,
        orderType: 'TAKEAWAY',
        couponCode: 'OFF10',
        items: [{ productId: latte.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 16_500 }],
      },
      {
        // Unknown product => still rejected
        offlineClientId: 'off-unknown-prod',
        localOrderNumber: '#OFF-UNK',
        createdAt: validSaleTime,
        orderType: 'TAKEAWAY',
        items: [{ productId: 'missing-product-id', qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 22_000 }],
      },
      {
        // Price/tax drifted since offline sale (no snapshot, server expects 22_000, cash collected 19_800)
        offlineClientId: 'off-drift-1',
        localOrderNumber: '#OFF-DRIFT',
        createdAt: validSaleTime,
        orderType: 'TAKEAWAY',
        items: [{ productId: latte.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 19_800 }],
      },
    ]);

    expect(res[0].ok).toBe(true);
    expect(res[0].hasStockAnomaly).toBe(true);
    expect(res[0].order?.totalRp).toBe(19_000);
    expect(res[1].ok).toBe(true);
    expect(res[2].ok).toBe(true);
    expect(res[3].ok).toBe(false);
    expect(res[3].code).toBe('COUPON_EXPIRED');
    expect(res[4].ok).toBe(false);
    expect(res[4].code).toBe('PRODUCT_NOT_FOUND');
    expect(res[5].ok).toBe(true);
    expect(res[5].hasPricingDrift).toBe(true);
    expect(res[5].pricingDriftRp).toBe(-2_200);
    expect(res[5].order?.notes).toContain('[SELISIH_SINKRON:');

    // Coupon quota overflow incremented cleanly past quota 1 -> 2
    expect(
      (db.prepare('SELECT used_count FROM coupons WHERE id = ?').get(coupon.id) as { used_count: number }).used_count,
    ).toBe(2);

    // Duplicate retry of negative-stock order preserves hasStockAnomaly: true
    const dupRes = syncOfflineOrders(db, outletId, ownerId, [negPayload]);
    expect(dupRes[0].ok).toBe(true);
    expect(dupRes[0].duplicate).toBe(true);
    expect(dupRes[0].hasStockAnomaly).toBe(true);
  });

  it('enforces KITCHEN 403, cross-outlet /drafts isolation, printer_config_json disabling, and shared Owner PIN 429 rate limiting', async () => {
    const { db, outletId, ownerId, cashierToken } = setupEnv();
    const kitchenId = 'user-kitchen-1';
    db.prepare(
      `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
       VALUES (?, ?, 'Staf Dapur', NULL, NULL, ?, 'KITCHEN', 1)`,
    ).run(kitchenId, outletId, hashSecret('3456'));
    const kitchenToken = createSession(db, kitchenId, outletId).token;

    // Disable BAR and KITCHEN print targets while keeping RECEIPT enabled
    db.prepare(
      `UPDATE outlets SET printer_config_json = ? WHERE id = ?`,
    ).run(
      JSON.stringify({ receiptEnabled: true, bar: { enabled: false }, kitchen: { enabled: false } }),
      outletId,
    );

    const cat = createCategory(db, outletId, { name: 'Menu', sortOrder: 1 });
    const barItem = createProduct(db, outletId, { categoryId: cat.id, name: 'Latte', productType: 'REGULAR', station: 'BAR', priceRp: 25_000 });
    const kitItem = createProduct(db, outletId, { categoryId: cat.id, name: 'Roti', productType: 'REGULAR', station: 'KITCHEN', priceRp: 20_000 });
    openShift(db, outletId, ownerId, 50_000);

    const app = createApp(db);
    const otherApp = createApp(db);

    // KITCHEN => 403
    const kitchenRes = await app.request('/api/orders', {
      headers: { Authorization: `Bearer ${kitchenToken}` },
    });
    expect(kitchenRes.status).toBe(403);

    // Draft cross-outlet isolation
    const draft = saveHoldDraft(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: barItem.id, qty: 1 }],
    });
    db.prepare(
      `INSERT INTO outlets (id, name, address, phone, language) VALUES ('outlet-c', 'Cabang C', '', '', 'id')`,
    ).run();
    db.prepare(
      `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
       VALUES ('owner-c', 'outlet-c', 'Pemilik C', 'c@kafe.local', ?, ?, 'OWNER', 1)`,
    ).run(hashSecret('pw'), hashSecret('7777'));
    const tokenC = createSession(db, 'owner-c', 'outlet-c').token;

    const listDraftC = await app.request('/api/orders/drafts', {
      headers: { Authorization: `Bearer ${tokenC}` },
    });
    expect(((await listDraftC.json()) as { drafts: unknown[] }).drafts).toHaveLength(0);
    const delDraftC = await app.request(`/api/orders/drafts/${draft.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenC}` },
    });
    expect(delDraftC.status).toBe(404);

    // Checkout with printer_config_json disabling BAR & KITCHEN print jobs (KDS tickets still created!)
    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [
        { productId: barItem.id, qty: 1 },
        { productId: kitItem.id, qty: 1 },
      ],
      payments: [{ method: 'CASH', amountRp: 49_500 }],
    });
    expect(paid.kdsTickets.map((t) => t.station).sort()).toEqual(['BAR', 'KITCHEN']);
    expect(paid.printJobs.map((j) => j.target)).toEqual(['RECEIPT']);

    // Shared Owner PIN rate limiting: 5 failures on /api/auth/verify-owner-pin + 5 failures on /void-refund => 11th returns 429 on both!
    for (let i = 0; i < 5; i++) {
      const r = await app.request('/api/auth/verify-owner-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '0000' }),
      });
      expect(r.status).toBe(401);
    }
    for (let i = 0; i < 5; i++) {
      const r = await app.request(`/api/orders/${paid.order.id}/void-refund`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerPin: '0000',
          reason: 'Coba tebak PIN',
          restockDecision: 'RESTOCK',
          refundMethod: 'CASH',
        }),
      });
      expect(r.status).toBe(401);
    }

    const blockedRefund = await app.request(`/api/orders/${paid.order.id}/void-refund`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerPin: '1234',
        reason: 'Sudah terblokir',
        restockDecision: 'RESTOCK',
        refundMethod: 'CASH',
      }),
    });
    expect(blockedRefund.status).toBe(429);
    expect(((await blockedRefund.json()) as { code: string }).code).toBe('RATE_LIMITED');

    const blockedAuth = await app.request('/api/auth/verify-owner-pin', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(blockedAuth.status).toBe(429);

    // Independent createApp(db) instance does NOT share rate-limit state
    const otherRes = await otherApp.request('/api/auth/verify-owner-pin', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(otherRes.status).toBe(200);
  });

  it('flags offline unitPriceRp mismatch against live server catalog price and preserves hasPricingDrift on duplicate retry', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 50_000);

    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
    });

    const tamperedPayload = {
      offlineClientId: 'off-tamper-1',
      localOrderNumber: '#OFF-TMP',
      createdAt: '2026-12-05T10:00:00+07:00',
      orderType: 'TAKEAWAY' as const,
      items: [{ productId: latte.id, qty: 2, unitPriceRp: 10_000 }],
      payments: [{ method: 'CASH' as const, amountRp: 22_000 }], // (10_000*2) + 10% PB1
    };

    const [first] = syncOfflineOrders(db, outletId, ownerId, [tamperedPayload]);
    expect(first.ok).toBe(true);
    expect(first.order?.totalRp).toBe(22_000);
    expect(first.hasPricingDrift).toBe(true);
    // Live server total = (25_000*2) + 10% PB1 = 55_000 => drift = 22_000 - 55_000 = -33_000
    expect(first.pricingDriftRp).toBe(-33_000);
    expect(first.order?.notes).toContain('[HARGA_OFFLINE_BERBEDA:');
    expect(first.order?.notes).toContain('Latte');

    const [dup] = syncOfflineOrders(db, outletId, ownerId, [tamperedPayload]);
    expect(dup.ok).toBe(true);
    expect(dup.duplicate).toBe(true);
    expect(dup.hasPricingDrift).toBe(true);
  });

  it('drops below-minimum coupon cleanly during syncOfflineOrders instead of stranding paid offline orders', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 50_000);

    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const kopi = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Espresso',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
    });
    const coupon = createCoupon(db, outletId, {
      code: 'MIN50',
      name: 'Min Belanja 50rb',
      discountType: 'FIXED',
      discountValue: 10_000,
      minOrderAmount: 50_000,
    });

    const [res] = syncOfflineOrders(db, outletId, ownerId, [
      {
        offlineClientId: 'off-min-coupon-1',
        localOrderNumber: '#OFF-MIN1',
        createdAt: '2026-12-05T10:00:00+07:00',
        orderType: 'TAKEAWAY',
        couponCode: 'MIN50',
        items: [{ productId: kopi.id, qty: 1, unitPriceRp: 20_000 }],
        payments: [{ method: 'CASH', amountRp: 22_000 }],
      },
    ]);

    expect(res.ok).toBe(true);
    expect(res.order?.couponId).toBeNull();
    expect(res.order?.discountRp).toBe(0);
    expect(res.order?.totalRp).toBe(22_000);
    expect(res.hasPricingDrift).toBe(false);
    expect(res.order?.notes).toContain('[KUPON_TIDAK_MEMENUHI_MIN: MIN50');
    expect(
      (db.prepare('SELECT used_count FROM coupons WHERE id = ?').get(coupon.id) as { used_count: number }).used_count,
    ).toBe(0);
  });

  it('clamps negative variant price_delta to 0 line total without SQLite CHECK error', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 50_000);

    const cat = createCategory(db, outletId, { name: 'Promo', sortOrder: 1 });
    const prod = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Kopi Hemat',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 10_000,
      variantGroups: [
        {
          name: 'Diskon Ukuran',
          isRequired: true,
          isMultiSelect: false,
          sortOrder: 1,
          variants: [
            { name: 'Super Mini', priceDeltaRp: -15_000, isDefault: true, sortOrder: 1 },
          ],
        },
      ],
    });
    const variantId = prod.variantGroups[0].variants[0].id;

    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: prod.id, qty: 2, variantIds: [variantId] }],
      payments: [],
    });

    expect(paid.order.items[0].lineTotalRp).toBe(0);
    expect(paid.order.subtotalRp).toBe(0);
    expect(paid.order.totalRp).toBe(0);
  });

  it('allows voiding Rp0 (RF-2.4) orders without active shift, deletes open KDS tickets, and handles RESTOCK and WASTE', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 50_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K-RP0',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 40,
      totalCostRp: 8_000,
    });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1 });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte Gratis',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });
    createCoupon(db, outletId, {
      code: 'FREEALL',
      name: 'Gratis 100%',
      discountType: 'FIXED',
      discountValue: 50_000,
    });

    const paidRestock = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      couponCode: 'FREEALL',
      items: [{ productId: latte.id, qty: 1 }],
      payments: [],
    });
    expect(paidRestock.order.totalRp).toBe(0);
    expect(getStock(db, coffee.id)).toBe(20);

    const paidWaste = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      couponCode: 'FREEALL',
      items: [{ productId: latte.id, qty: 1 }],
      payments: [],
    });
    expect(paidWaste.order.totalRp).toBe(0);
    expect(getStock(db, coffee.id)).toBe(0);
    expect(
      recomputeProductAvailabilityForOutlet(db, outletId).products[latte.id].isAvailable,
    ).toBe(false);

    // Close shift => voiding Rp0 orders must still succeed even with CASH refundMethod!
    closeShift(db, outletId, ownerId, 50_000);

    const voidRestock = voidAndRefundOrder(db, outletId, ownerId, paidRestock.order.id, {
      ownerPin: '1234',
      reason: 'Salah input gratis',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    expect(voidRestock).toMatchObject({
      id: null,
      orderStatus: 'VOIDED',
      amountRp: 0,
      refundShiftId: null,
    });
    expect(getStock(db, coffee.id)).toBe(20);
    expect(
      recomputeProductAvailabilityForOutlet(db, outletId).products[latte.id].isAvailable,
    ).toBe(true);
    expect(
      (db.prepare('SELECT status FROM orders WHERE id = ?').get(paidRestock.order.id) as { status: string }).status,
    ).toBe('VOIDED');
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM refunds WHERE order_id = ?').get(paidRestock.order.id) as { c: number }).c,
    ).toBe(0);
    expect(
      (db.prepare('SELECT COUNT(*) as c FROM kds_tickets WHERE order_id = ?').get(paidRestock.order.id) as { c: number }).c,
    ).toBe(0);

    const voidWaste = voidAndRefundOrder(db, outletId, ownerId, paidWaste.order.id, {
      ownerPin: '1234',
      reason: 'Sudah diseduh',
      restockDecision: 'WASTE',
      refundMethod: 'CASH',
    });
    expect(voidWaste.orderStatus).toBe('VOIDED');
    expect(getStock(db, coffee.id)).toBe(20);
    const wasteMv = db
      .prepare(
        "SELECT movement_type, qty_delta, reference_type, reference_id FROM stock_movements WHERE reference_type = 'VOID_WASTE' AND reference_id = ?",
      )
      .get(paidWaste.order.id) as {
      movement_type: string;
      qty_delta: number;
      reference_type: string;
      reference_id: string;
    };
    expect(wasteMv).toEqual({
      movement_type: 'WASTE',
      qty_delta: 0,
      reference_type: 'VOID_WASTE',
      reference_id: paidWaste.order.id,
    });
  });
});

describe('Number stands on POS dine-in orders', () => {
  function setupStandEnv() {
    const env = setupEnv();
    const cat = createCategory(env.db, env.outletId, { name: 'Menu', sortOrder: 1 });
    const kopi = createProduct(env.db, env.outletId, {
      categoryId: cat.id,
      name: 'Kopi Susu',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
    });
    openShift(env.db, env.outletId, env.ownerId, 100_000);
    return { ...env, kopi };
  }

  // 20_000 + 5% service charge + 10% PB1 on the taxed base = 23_100 for dine-in.
  const DINE_IN_PAYMENTS = [{ method: 'CASH' as const, amountRp: 23_100 }];
  // 20_000 + 10% PB1 = 22_000 for takeaway.
  const TAKEAWAY_PAYMENTS = [{ method: 'CASH' as const, amountRp: 22_000 }];

  function expectOrderError(
    fn: () => unknown,
    status: number,
    code: string,
    message: string,
  ): void {
    try {
      fn();
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(OrderError);
      expect((err as OrderError).status).toBe(status);
      expect((err as OrderError).code).toBe(code);
      expect((err as OrderError).userMessage).toBe(message);
    }
  }

  it('rejects a POS dine-in checkout without a stand number with STAND_REQUIRED', () => {
    const { db, outletId, ownerId, kopi } = setupStandEnv();

    expectOrderError(
      () =>
        checkoutPosOrder(db, outletId, ownerId, {
          orderType: 'DINE_IN',
          items: [{ productId: kopi.id, qty: 1 }],
          payments: DINE_IN_PAYMENTS,
        }),
      400,
      'STAND_REQUIRED',
      'Choose a stand number for this dine-in order.',
    );
    expectOrderError(
      () =>
        checkoutPosOrder(db, outletId, ownerId, {
          orderType: 'DINE_IN',
          standNumber: null,
          items: [{ productId: kopi.id, qty: 1 }],
          payments: DINE_IN_PAYMENTS,
        }),
      400,
      'STAND_REQUIRED',
      'Choose a stand number for this dine-in order.',
    );
    expect(
      (db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c,
    ).toBe(0);
    db.close();
  });

  it('saves the stand number on a POS dine-in checkout without a table', () => {
    const { db, outletId, ownerId, kopi } = setupStandEnv();
    createTableArea(db, outletId, { name: 'Indoor' });
    const table = createTable(db, outletId, {
      area: 'Indoor',
      code: 'm1',
      label: 'Meja 1',
      capacity: 4,
    });

    const paid = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      standNumber: 12,
      items: [{ productId: kopi.id, qty: 1 }],
      payments: DINE_IN_PAYMENTS,
    });
    expect(paid.order.status).toBe('PAID');
    expect(paid.order.standNumber).toBe(12);
    expect(paid.order.tableId).toBeNull();
    expect(
      (db.prepare('SELECT stand_number FROM orders WHERE id = ?').get(paid.order.id) as {
        stand_number: number | null;
      }).stand_number,
    ).toBe(12);
    expect(
      (db.prepare('SELECT status FROM tables WHERE id = ?').get(table.id) as { status: string })
        .status,
    ).toBe('AVAILABLE');

    // The boundary number itself (outlet default is 30 stands) is fine.
    const last = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      standNumber: 30,
      items: [{ productId: kopi.id, qty: 1 }],
      payments: DINE_IN_PAYMENTS,
    });
    expect(last.order.standNumber).toBe(30);
    db.close();
  });

  it('drops the stand number from non-dine-in orders', () => {
    const { db, outletId, ownerId, kopi } = setupStandEnv();

    const takeaway = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      standNumber: 12,
      items: [{ productId: kopi.id, qty: 1 }],
      payments: TAKEAWAY_PAYMENTS,
    });
    expect(takeaway.order.standNumber).toBeNull();
    expect(
      (db.prepare('SELECT stand_number FROM orders WHERE id = ?').get(takeaway.order.id) as {
        stand_number: number | null;
      }).stand_number,
    ).toBeNull();

    // Even an out-of-range number is ignored when the order is not dine-in.
    const delivery = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DELIVERY',
      deliveryChannel: 'GOFOOD',
      externalOrderRef: 'GF-1',
      standNumber: 99,
      items: [{ productId: kopi.id, qty: 1 }],
      payments: [{ method: 'GOFOOD_SETTLEMENT', amountRp: 24_000 }],
    });
    expect(delivery.order.standNumber).toBeNull();
    db.close();
  });

  it('rejects a stand number above the outlet stand count with STAND_OUT_OF_RANGE', () => {
    const { db, outletId, ownerId, kopi } = setupStandEnv();

    expectOrderError(
      () =>
        checkoutPosOrder(db, outletId, ownerId, {
          orderType: 'DINE_IN',
          standNumber: 31,
          items: [{ productId: kopi.id, qty: 1 }],
          payments: DINE_IN_PAYMENTS,
        }),
      400,
      'STAND_OUT_OF_RANGE',
      "Stand 31 doesn't exist. This outlet has stands 1 to 30.",
    );
    db.close();
  });

  it('lets a held draft keep an out-of-range stand but refuses to pay it (Review Focus 2)', () => {
    const { db, outletId, ownerId, kopi } = setupStandEnv();
    db.prepare('UPDATE outlets SET stand_count = 20 WHERE id = ?').run(outletId);

    // Held drafts are not strict: no stand needed, and a stale number is stored as is.
    const noStand = saveHoldDraft(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      items: [{ productId: kopi.id, qty: 1 }],
    });
    expect(noStand.standNumber).toBeNull();

    const draft = saveHoldDraft(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      standNumber: 25,
      items: [{ productId: kopi.id, qty: 1 }],
    });
    expect(draft.status).toBe('DRAFT');
    expect(draft.standNumber).toBe(25);
    expect(listHoldDrafts(db, outletId).find((d) => d.id === draft.id)?.standNumber).toBe(25);

    // Updating the same draft rewrites the stand number.
    const moved = saveHoldDraft(db, outletId, ownerId, {
      draftId: draft.id,
      orderType: 'DINE_IN',
      standNumber: 9,
      items: [{ productId: kopi.id, qty: 1 }],
    });
    expect(moved.standNumber).toBe(9);
    const stale = saveHoldDraft(db, outletId, ownerId, {
      draftId: draft.id,
      orderType: 'DINE_IN',
      standNumber: 25,
      items: [{ productId: kopi.id, qty: 1 }],
    });
    expect(stale.standNumber).toBe(25);

    expectOrderError(
      () =>
        checkoutPosOrder(db, outletId, ownerId, {
          draftId: draft.id,
          orderType: 'DINE_IN',
          standNumber: 25,
          items: [{ productId: kopi.id, qty: 1 }],
          payments: DINE_IN_PAYMENTS,
        }),
      400,
      'STAND_OUT_OF_RANGE',
      "Stand 25 doesn't exist. This outlet has stands 1 to 20.",
    );
    // The failed payment left the draft untouched.
    expect(
      (db.prepare('SELECT status FROM orders WHERE id = ?').get(draft.id) as { status: string })
        .status,
    ).toBe('DRAFT');

    const paid = checkoutPosOrder(db, outletId, ownerId, {
      draftId: draft.id,
      orderType: 'DINE_IN',
      standNumber: 20,
      items: [{ productId: kopi.id, qty: 1 }],
      payments: DINE_IN_PAYMENTS,
    });
    expect(paid.order.id).toBe(draft.id);
    expect(paid.order.standNumber).toBe(20);
    db.close();
  });

  it('accepts offline-synced dine-in orders with or without a stand number (Review Focus 1)', () => {
    const { db, outletId, ownerId, kopi } = setupStandEnv();
    createTableArea(db, outletId, { name: 'Indoor' });
    const table = createTable(db, outletId, {
      area: 'Indoor',
      code: 'm2',
      label: 'Meja 2',
      capacity: 4,
    });

    // An order queued before the stands release: an active table, no stand number.
    const [legacy] = syncOfflineOrders(db, outletId, ownerId, [
      {
        offlineClientId: 'off-legacy-1',
        localOrderNumber: '#OFF-LEGACY-1',
        createdAt: new Date().toISOString(),
        orderType: 'DINE_IN',
        tableId: table.id,
        items: [{ productId: kopi.id, qty: 1 }],
        payments: DINE_IN_PAYMENTS,
      },
    ]);
    expect(legacy.ok).toBe(true);
    expect(legacy.order?.tableId).toBe(table.id);
    expect(legacy.order?.standNumber).toBeNull();
    expect(
      (db
        .prepare('SELECT stand_number FROM orders WHERE offline_client_id = ?')
        .get('off-legacy-1') as { stand_number: number | null }).stand_number,
    ).toBeNull();

    // No table and no stand at all is also accepted offline.
    const [bare] = syncOfflineOrders(db, outletId, ownerId, [
      {
        offlineClientId: 'off-bare-1',
        localOrderNumber: '#OFF-BARE-1',
        createdAt: new Date().toISOString(),
        orderType: 'DINE_IN',
        items: [{ productId: kopi.id, qty: 1 }],
        payments: DINE_IN_PAYMENTS,
      },
    ]);
    expect(bare.ok).toBe(true);
    expect(bare.order?.standNumber).toBeNull();

    // A queued stand number is kept, and the outlet stand count is not enforced on sync.
    db.prepare('UPDATE outlets SET stand_count = 20 WHERE id = ?').run(outletId);
    const [withStand] = syncOfflineOrders(db, outletId, ownerId, [
      {
        offlineClientId: 'off-stand-1',
        localOrderNumber: '#OFF-STAND-1',
        createdAt: new Date().toISOString(),
        orderType: 'DINE_IN',
        standNumber: 25,
        items: [{ productId: kopi.id, qty: 1 }],
        payments: DINE_IN_PAYMENTS,
      },
    ]);
    expect(withStand.ok).toBe(true);
    expect(withStand.order?.standNumber).toBe(25);
    db.close();
  });

  it('reads and writes standNumber over the HTTP routes', async () => {
    const { db, cashierToken, kopi } = setupStandEnv();
    const app = createApp(db);
    const post = (path: string, body: unknown) =>
      app.request(path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const items = [{ productId: kopi.id, qty: 1 }];

    const missing = await post('/api/orders/checkout', {
      orderType: 'DINE_IN',
      items,
      payments: DINE_IN_PAYMENTS,
    });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({
      error: 'Choose a stand number for this dine-in order.',
      code: 'STAND_REQUIRED',
    });

    const tooHigh = await post('/api/orders/checkout', {
      orderType: 'DINE_IN',
      standNumber: 45,
      items,
      payments: DINE_IN_PAYMENTS,
    });
    expect(tooHigh.status).toBe(400);
    expect(await tooHigh.json()).toEqual({
      error: "Stand 45 doesn't exist. This outlet has stands 1 to 30.",
      code: 'STAND_OUT_OF_RANGE',
    });

    // The request schema only allows whole numbers from 1 to 99.
    for (const standNumber of [0, 100, 2.5]) {
      const res = await post('/api/orders/checkout', {
        orderType: 'DINE_IN',
        standNumber,
        items,
        payments: DINE_IN_PAYMENTS,
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe('VALIDATION_ERROR');
    }

    const ok = await post('/api/orders/checkout', {
      orderType: 'DINE_IN',
      standNumber: 7,
      items,
      payments: DINE_IN_PAYMENTS,
    });
    expect(ok.status).toBe(201);
    const okBody = (await ok.json()) as { order: { standNumber: number | null; tableId: string | null } };
    expect(okBody.order.standNumber).toBe(7);
    expect(okBody.order.tableId).toBeNull();

    const draft = await post('/api/orders/drafts', { orderType: 'DINE_IN', standNumber: 3, items });
    expect(draft.status).toBe(201);
    expect(((await draft.json()) as { draft: { standNumber: number | null } }).draft.standNumber).toBe(3);

    const noStandDraft = await post('/api/orders/drafts', { orderType: 'DINE_IN', standNumber: null, items });
    expect(noStandDraft.status).toBe(201);

    const synced = await post('/api/orders/sync-offline', {
      orders: [
        {
          offlineClientId: 'http-stand-1',
          localOrderNumber: '#OFF-HTTP-1',
          createdAt: new Date().toISOString(),
          orderType: 'DINE_IN',
          standNumber: 4,
          items,
          payments: DINE_IN_PAYMENTS,
        },
      ],
    });
    expect(synced.status).toBe(200);
    const syncedBody = (await synced.json()) as {
      results: Array<{ ok: boolean; order?: { standNumber: number | null } }>;
    };
    expect(syncedBody.results[0].ok).toBe(true);
    expect(syncedBody.results[0].order?.standNumber).toBe(4);
    db.close();
  });
});
