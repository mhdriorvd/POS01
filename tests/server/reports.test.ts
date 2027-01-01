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
} from '../../src/server/services/catalogService';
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
  saveHoldDraft,
  voidAndRefundOrder,
} from '../../src/server/services/orderService';
import {
  getFinancialSummary,
  getInventoryReport,
  getProductPerformance,
  getShiftReport,
  getVoidRefundReport,
  toSafeCsv,
} from '../../src/server/services/reportService';
import {
  closeShift,
  openShift,
  recordCashMovement,
} from '../../src/server/services/shiftService';

function setupEnv(): {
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

  const insertUser = db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, ?, NULL, NULL, ?, ?, 1)`,
  );
  insertUser.run(cashierId, outletId, 'Kasir Satu', hashSecret('5678'), 'CASHIER');
  insertUser.run(baristaId, outletId, 'Barista Satu', hashSecret('9012'), 'BARISTA');
  insertUser.run(kitchenId, outletId, 'Dapur Satu', hashSecret('3456'), 'KITCHEN');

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

function getTodayWibDateSlug(): string {
  const shifted = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

describe('Financial/HPP reports (RF-4.1), refunds, inventory, shifts, and CSV safety (RF-4.4)', () => {
  it('keeps historical HPP immutable after later WAC hikes, separates GoFood settlement + commission, and avoids Combo double-counting', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K1',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 100,
    });
    const roti = createIngredient(db, outletId, {
      name: 'Roti',
      sku: 'R1',
      ingredientType: 'RAW',
      baseUnit: 'pcs',
      minStock: 5,
    });
    // Kopi: Rp200/g => 20g = Rp4.000; Roti: Rp5.000/pcs => 1pcs = Rp5.000
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 1000,
      totalCostRp: 200_000,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: roti.id,
      qtyBase: 20,
      totalCostRp: 100_000,
    });

    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
    const americano = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      channelPrices: [{ channelCode: 'GOFOOD', overridePriceRp: 26_000 }],
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }],
    });
    const croissant = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Croissant',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 18_000,
      baseRecipe: [{ ingredientId: roti.id, qty: 1 }],
    });
    const combo = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Paket Pagi',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 35_000,
      comboItems: [
        { productId: americano.id, qty: 1 },
        { productId: croissant.id, qty: 1 },
      ],
    });

    // GoFood order: subtotal 26.000, 20% commission = 5.200, COGS = 4.000
    checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DELIVERY',
      deliveryChannel: 'GOFOOD',
      externalOrderRef: 'GF-100',
      items: [{ productId: americano.id, qty: 1 }],
      payments: [{ method: 'GOFOOD_SETTLEMENT', amountRp: 26_000 }],
    });

    // Combo takeaway order: subtotal 35.000, PB1 10% = 3.500, total = 38.500, COGS = 4.000 + 5.000 = 9.000
    const comboResult = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: combo.id, qty: 1 }],
      payments: [{ method: 'QRIS_POS', amountRp: 38_500 }],
    });
    expect(comboResult.order.totalCogsSnapshot).toBe(9_000);

    // Draft order must NOT be included in financial reports
    saveHoldDraft(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: americano.id, qty: 2 }],
    });

    // RF-4.1: Later purchase doubles coffee price to ~Rp202+/g (let's make sure WAC hikes substantially)
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 2000,
      totalCostRp: 1_000_000,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: roti.id,
      qtyBase: 50,
      totalCostRp: 500_000,
    });

    const summary = getFinancialSummary(db, outletId, {
      fromIso: '2020-01-01T00:00:00.000Z',
      toIso: '2030-01-01T00:00:00.000Z',
    });

    expect(summary.orderCount).toBe(2);
    expect(summary.refundCount).toBe(0);
    expect(summary.grossSalesRp).toBe(61_000);
    expect(summary.discountRp).toBe(0);
    expect(summary.refundsRp).toBe(0);
    expect(summary.ojolCommissionRp).toBe(5_200);
    expect(summary.serviceChargeRp).toBe(0);
    expect(summary.taxRp).toBe(3_500);
    expect(summary.netSalesRp).toBe(55_800); // 61.000 - 5.200
    expect(summary.totalCogsRp).toBe(13_000); // 4.000 + 9.000 (no combo double count, immutable snapshot)
    expect(summary.grossProfitRp).toBe(42_800); // 55.800 - 13.000
    expect(summary.grossMarginPct).toBe(76.7); // round(42800/55800 * 1000) / 10
    expect(summary.byPaymentMethod.GOFOOD_SETTLEMENT).toBe(26_000);
    expect(summary.byPaymentMethod.QRIS_POS).toBe(38_500);
    expect(summary.byPaymentMethod.CASH).toBe(0);
    expect(summary.byPaymentMethod.GRABFOOD_SETTLEMENT).toBe(0);
    expect(summary.byPaymentMethod.SHOPEEFOOD_SETTLEMENT).toBe(0);
    expect(summary.byOrderType.DELIVERY).toEqual({
      orderCount: 1,
      subtotalRp: 26_000,
      totalRp: 26_000,
    });
    expect(summary.byOrderType.TAKEAWAY).toEqual({
      orderCount: 1,
      subtotalRp: 35_000,
      totalRp: 38_500,
    });
    expect(summary.byOrderType.DINE_IN).toEqual({
      orderCount: 0,
      subtotalRp: 0,
      totalRp: 0,
    });
    expect(summary.bySource.POS).toEqual({
      orderCount: 2,
      subtotalRp: 61_000,
      totalRp: 64_500,
    });
    expect(summary.bySource.QR).toEqual({
      orderCount: 0,
      subtotalRp: 0,
      totalRp: 0,
    });

    // Product performance must NOT double-count combo child rows
    const perf = getProductPerformance(db, outletId, {
      fromIso: '2020-01-01T00:00:00.000Z',
      toIso: '2030-01-01T00:00:00.000Z',
    });
    expect(perf.items).toHaveLength(2);
    const comboPerf = perf.items.find((i) => i.productId === combo.id);
    const americanoPerf = perf.items.find((i) => i.productId === americano.id);
    expect(comboPerf).toMatchObject({
      productName: 'Paket Pagi',
      productType: 'COMBO',
      qtySold: 1,
      grossSalesRp: 35_000,
      totalCogsRp: 9_000,
      grossProfitRp: 26_000,
      marginPct: 74.3,
    });
    expect(americanoPerf).toMatchObject({
      productName: 'Americano',
      productType: 'REGULAR',
      qtySold: 1,
      grossSalesRp: 26_000,
      totalCogsRp: 4_000,
      grossProfitRp: 22_000,
      marginPct: 84.6,
    });
  });

  it('lists the voids and refunds of a day, newest first, with reason, method and who approved', async () => {
    const { db, outletId, ownerId, cashierId, ownerToken } = setupEnv();
    openShift(db, outletId, ownerId, 100_000);
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
    const menu = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      baseRecipe: [],
    });
    const checkout = () =>
      checkoutPosOrder(db, outletId, ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId: menu.id, qty: 1 }],
        payments: [{ method: 'CASH', amountRp: 22_000 }],
      });

    // Refunded on 2 Dec 11:00 WIB by the cashier, approved with the owner PIN
    const early = checkout();
    voidAndRefundOrder(db, outletId, cashierId, early.order.id, {
      ownerPin: '1234',
      reason: 'Salah pesan',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    db.prepare(`UPDATE refunds SET refunded_at = '2026-12-02 04:00:00' WHERE order_id = ?`).run(
      early.order.id,
    );

    // Refunded on 2 Dec 15:00 WIB through QRIS
    const late = checkout();
    voidAndRefundOrder(db, outletId, ownerId, late.order.id, {
      ownerPin: '1234',
      reason: 'Minuman tumpah',
      restockDecision: 'WASTE',
      refundMethod: 'QRIS_POS',
    });
    db.prepare(`UPDATE refunds SET refunded_at = '2026-12-02 08:00:00' WHERE order_id = ?`).run(
      late.order.id,
    );

    // Refunded on 3 Dec: another day, not listed
    const nextDay = checkout();
    voidAndRefundOrder(db, outletId, ownerId, nextDay.order.id, {
      ownerPin: '1234',
      reason: 'Besoknya',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    db.prepare(`UPDATE refunds SET refunded_at = '2026-12-03 04:00:00' WHERE order_id = ?`).run(
      nextDay.order.id,
    );

    // An Rp0 order voided on 2 Dec 13:00 WIB keeps its reason only in the notes
    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, subtotal, total_amount, notes, paid_at, updated_at)
       VALUES ('ord-zero', ?, 'POS-ZERO', 'POS', 'TAKEAWAY', 'VOIDED', 0, 0,
               'Free tasting | [VOID: Tester (WASTE)]', '2026-12-02 05:30:00', '2026-12-02 06:00:00')`,
    ).run(outletId);

    const report = getVoidRefundReport(db, outletId, {
      fromIso: '2026-12-02',
      toIso: '2026-12-02',
    });

    expect(report.entries.map((e) => e.orderId)).toEqual([
      late.order.id,
      'ord-zero',
      early.order.id,
    ]);
    expect(report.totalRefundedRp).toBe(44_000);

    const [lateEntry, zeroEntry, earlyEntry] = report.entries;
    expect(lateEntry).toMatchObject({
      kind: 'REFUND',
      amountRp: 22_000,
      refundMethod: 'QRIS_POS',
      reason: 'Minuman tumpah',
      restockDecision: 'WASTE',
      at: '2026-12-02 08:00:00',
    });
    expect(earlyEntry).toMatchObject({
      kind: 'REFUND',
      reason: 'Salah pesan',
      restockDecision: 'RESTOCK',
      approvedByName: expect.any(String),
      processedByName: 'Kasir Satu',
    });
    expect(earlyEntry.orderNumber).toBe(early.order.orderNumber);
    expect(zeroEntry).toEqual({
      orderId: 'ord-zero',
      orderNumber: 'POS-ZERO',
      kind: 'VOID',
      amountRp: 0,
      refundMethod: null,
      reason: 'Tester',
      restockDecision: 'WASTE',
      approvedByName: null,
      processedByName: null,
      at: '2026-12-02 06:00:00',
    });

    // The route returns the same list for the owner
    const res = await createApp(db).request('/api/reports/refunds?from=2026-12-02&to=2026-12-02', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entries: Array<{ orderId: string }> };
    expect(body.entries.map((e) => e.orderId)).toEqual([
      late.order.id,
      'ord-zero',
      early.order.id,
    ]);
  });

  it('keeps prior-day reports immutable on cross-day refunds and differentiates RESTOCK vs WASTE COGS', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K1',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 10,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 500,
      totalCostRp: 100_000, // Rp200/g
    });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
    const menu = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }], // COGS = Rp4.000
    });

    // Order 1 paid Day 1 with CASH (takeaway: 20.000 + 2.000 PB1 = 22.000)
    const o1 = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: menu.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22_000 }],
    });
    // Backdate Order 1 to Day 1: 2026-12-01 03:15:00 UTC (= 10:15 WIB)
    db.prepare(`UPDATE orders SET paid_at = '2026-12-01 03:15:00' WHERE id = ?`).run(
      o1.order.id,
    );

    // Order 2 paid Day 1 with QRIS_TABLE (subtotal 20.000, total 22.000)
    const o2 = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: menu.id, qty: 1 }],
      payments: [{ method: 'QRIS_TABLE', amountRp: 22_000 }],
    });
    db.prepare(`UPDATE orders SET paid_at = '2026-12-01 03:45:00' WHERE id = ?`).run(
      o2.order.id,
    );

    // Refund Order 1 on Day 2 with RESTOCK (reverses COGS on Day 2)
    voidAndRefundOrder(db, outletId, ownerId, o1.order.id, {
      ownerPin: '1234',
      reason: 'Pelanggan batal esok hari',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    db.prepare(
      `UPDATE refunds SET refunded_at = '2026-12-02 04:00:00' WHERE order_id = ?`,
    ).run(o1.order.id);

    // Refund Order 2 on Day 2 with WASTE via CASH (retains COGS, reduces CASH on Day 2)
    voidAndRefundOrder(db, outletId, ownerId, o2.order.id, {
      ownerPin: '1234',
      reason: 'Minuman tumpah',
      restockDecision: 'WASTE',
      refundMethod: 'CASH',
    });
    db.prepare(
      `UPDATE refunds SET refunded_at = '2026-12-02 05:00:00' WHERE order_id = ?`,
    ).run(o2.order.id);

    const day1 = getFinancialSummary(db, outletId, {
      fromIso: '2026-12-01T00:00:00.000+07:00',
      toIso: '2026-12-01T23:59:59.999+07:00',
    });
    expect(day1.orderCount).toBe(2);
    expect(day1.refundCount).toBe(0);
    expect(day1.grossSalesRp).toBe(40_000);
    expect(day1.refundsRp).toBe(0);
    expect(day1.refundedNetSubtotalRp).toBe(0);
    expect(day1.taxRp).toBe(4_000);
    expect(day1.netSalesRp).toBe(40_000);
    expect(day1.totalCogsRp).toBe(8_000);
    expect(day1.byPaymentMethod.CASH).toBe(22_000);
    expect(day1.byPaymentMethod.QRIS_TABLE).toBe(22_000);
    // 03:15 and 03:45 UTC = 10:xx WIB
    expect(day1.hourlyOrderCounts).toEqual([
      { hour: 10, label: '10:00', count: 2, totalRp: 44_000 },
    ]);

    const day2 = getFinancialSummary(db, outletId, {
      fromIso: '2026-12-02T00:00:00.000+07:00',
      toIso: '2026-12-02T23:59:59.999+07:00',
    });
    expect(day2.orderCount).toBe(0);
    expect(day2.refundCount).toBe(2);
    expect(day2.grossSalesRp).toBe(0);
    expect(day2.refundsRp).toBe(44_000);
    expect(day2.refundedNetSubtotalRp).toBe(40_000);
    expect(day2.taxRp).toBe(-4_000);
    expect(day2.netSalesRp).toBe(-40_000);
    // Only o1 (RESTOCK, Rp4.000) reverses COGS; o2 (WASTE) keeps COGS
    expect(day2.totalCogsRp).toBe(-4_000);
    expect(day2.byPaymentMethod.CASH).toBe(-44_000);
    expect(day2.byPaymentMethod.QRIS_TABLE).toBe(0);
    expect(day2.hourlyOrderCounts).toEqual([]);

    // Both days combined: tax cancels to 0, netSales cancels to 0, RESTOCK COGS cancels, WASTE COGS stays 4.000
    const combined = getFinancialSummary(db, outletId, {
      fromIso: '2026-12-01T00:00:00.000+07:00',
      toIso: '2026-12-02T23:59:59.999+07:00',
    });
    expect(combined.taxRp).toBe(0);
    expect(combined.netSalesRp).toBe(0);
    expect(combined.totalCogsRp).toBe(4_000);
    expect(combined.byPaymentMethod.CASH).toBe(-22_000);
    expect(combined.byPaymentMethod.QRIS_TABLE).toBe(22_000);
  });

  it('reconciles same-day and cross-day full refunds of taxed+service DINE_IN, Ojol, and Rp0 RESTOCK voided orders to zero', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K-REF',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 10,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 500,
      totalCostRp: 100_000, // Rp200/g
    });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
    const menu = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Cappuccino',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      channelPrices: [{ channelCode: 'GOFOOD', overridePriceRp: 26_000 }],
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }], // COGS = Rp4.000
    });
    createCoupon(db, outletId, {
      code: 'GRATIS100',
      name: 'Gratis 100%',
      discountType: 'FIXED',
      discountValue: 20_000,
    });

    // 1. Same-day DINE_IN refund (subtotal 20.000 + service 1.000 + PB1 2.100 = 23.100)
    const dineIn = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      standNumber: 5,
      items: [{ productId: menu.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 23_100 }],
    });
    db.prepare(`UPDATE orders SET paid_at = '2026-12-05 03:00:00' WHERE id = ?`).run(
      dineIn.order.id,
    );
    voidAndRefundOrder(db, outletId, ownerId, dineIn.order.id, {
      ownerPin: '1234',
      reason: 'Batal hari sama',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    db.prepare(
      `UPDATE refunds SET refunded_at = '2026-12-05 04:00:00' WHERE order_id = ?`,
    ).run(dineIn.order.id);

    const sameDay = getFinancialSummary(db, outletId, {
      fromIso: '2026-12-05T00:00:00.000+07:00',
      toIso: '2026-12-05T23:59:59.999+07:00',
    });
    expect(sameDay.refundsRp).toBe(23_100);
    expect(sameDay.refundedNetSubtotalRp).toBe(20_000);
    expect(sameDay.serviceChargeRp).toBe(0);
    expect(sameDay.taxRp).toBe(0);
    expect(sameDay.netSalesRp).toBe(0);
    expect(sameDay.totalCogsRp).toBe(0);
    expect(sameDay.grossProfitRp).toBe(0);
    expect(sameDay.byPaymentMethod.CASH).toBe(0);

    // 2. Cross-day DINE_IN + GoFood + Rp0 FREE coupon VOIDED (all RESTOCK)
    const d1DineIn = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DINE_IN',
      standNumber: 5,
      items: [{ productId: menu.id, qty: 1 }],
      payments: [{ method: 'QRIS_POS', amountRp: 23_100 }],
    });
    const d1Gofood = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'DELIVERY',
      deliveryChannel: 'GOFOOD',
      externalOrderRef: 'GF-REF-1',
      items: [{ productId: menu.id, qty: 1 }],
      payments: [{ method: 'GOFOOD_SETTLEMENT', amountRp: 26_000 }],
    });
    const d1Free = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      couponCode: 'GRATIS100',
      items: [{ productId: menu.id, qty: 1 }],
      payments: [],
    });
    expect(d1Free.order.totalRp).toBe(0);

    for (const id of [d1DineIn.order.id, d1Gofood.order.id, d1Free.order.id]) {
      db.prepare(`UPDATE orders SET paid_at = '2026-12-06 03:00:00' WHERE id = ?`).run(
        id,
      );
    }

    voidAndRefundOrder(db, outletId, ownerId, d1DineIn.order.id, {
      ownerPin: '1234',
      reason: 'Refund lintas hari',
      restockDecision: 'RESTOCK',
      refundMethod: 'QRIS_POS',
    });
    voidAndRefundOrder(db, outletId, ownerId, d1Gofood.order.id, {
      ownerPin: '1234',
      reason: 'Batal GoFood',
      restockDecision: 'RESTOCK',
      refundMethod: 'GOFOOD_SETTLEMENT',
    });
    voidAndRefundOrder(db, outletId, ownerId, d1Free.order.id, {
      ownerPin: '1234',
      reason: 'Void order gratis',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });

    db.prepare(
      `UPDATE refunds SET refunded_at = '2026-12-07 04:00:00' WHERE order_id IN (?, ?)`,
    ).run(d1DineIn.order.id, d1Gofood.order.id);
    db.prepare(
      `UPDATE stock_movements SET created_at = '2026-12-07 04:00:00'
       WHERE reference_type = 'ORDER_REFUND' AND movement_type = 'VOID_RESTOCK' AND reference_id = ?`,
    ).run(d1Free.order.id);

    const day1 = getFinancialSummary(db, outletId, {
      fromIso: '2026-12-06T00:00:00.000+07:00',
      toIso: '2026-12-06T23:59:59.999+07:00',
    });
    const day2 = getFinancialSummary(db, outletId, {
      fromIso: '2026-12-07T00:00:00.000+07:00',
      toIso: '2026-12-07T23:59:59.999+07:00',
    });

    // Day 1 stays 100% immutable
    expect(day1.orderCount).toBe(3);
    expect(day1.refundCount).toBe(0);
    expect(day1.refundsRp).toBe(0);
    expect(day1.serviceChargeRp).toBe(1_000);
    expect(day1.taxRp).toBe(2_100);
    expect(day1.ojolCommissionRp).toBe(5_200);
    expect(day1.netSalesRp).toBe(40_800); // 20.000 + (26.000 - 5.200) + 0
    expect(day1.totalCogsRp).toBe(12_000); // 3 * 4.000

    // Day 1 + Day 2 reconciles to exact 0 across every financial metric
    expect(day1.netSalesRp + day2.netSalesRp).toBe(0);
    expect(day1.serviceChargeRp + day2.serviceChargeRp).toBe(0);
    expect(day1.taxRp + day2.taxRp).toBe(0);
    expect(day1.ojolCommissionRp + day2.ojolCommissionRp).toBe(0);
    expect(day1.totalCogsRp + day2.totalCogsRp).toBe(0);
    expect(day1.grossProfitRp + day2.grossProfitRp).toBe(0);
    const totalPaymentDelta =
      Object.values(day1.byPaymentMethod).reduce((a, b) => a + b, 0) +
      Object.values(day2.byPaymentMethod).reduce((a, b) => a + b, 0);
    expect(totalPaymentDelta).toBe(0);
    expect(day2.refundsRp).toBe(49_100); // 23.100 + 26.000
  });

  it('reverses refunded and voided items in getProductPerformance (RESTOCK vs WASTE, cross-day immutability)', () => {
    const { db, outletId, ownerId } = setupEnv();
    openShift(db, outletId, ownerId, 100_000);

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K-PERF',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 10,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 500,
      totalCostRp: 100_000, // Rp200/g
    });
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
    const americano = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }], // COGS Rp4.000
    });
    const latte = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25_000,
      baseRecipe: [{ ingredientId: coffee.id, qty: 20 }], // COGS Rp4.000
    });
    createCoupon(db, outletId, {
      code: 'FREEAMERICANO',
      name: 'Gratis Americano',
      discountType: 'FIXED',
      discountValue: 20_000,
    });

    // Day 1: 1 Americano (refunded Day 2 with RESTOCK), 1 Latte (refunded Day 2 with WASTE), 1 Rp0 Americano (voided Day 2 with RESTOCK)
    const oRes = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: americano.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 22_000 }],
    });
    const oWaste = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: latte.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 27_500 }],
    });
    const oZeroRes = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      couponCode: 'FREEAMERICANO',
      items: [{ productId: americano.id, qty: 1 }],
      payments: [],
    });
    for (const id of [oRes.order.id, oWaste.order.id, oZeroRes.order.id]) {
      db.prepare(`UPDATE orders SET paid_at = '2026-12-10 03:00:00' WHERE id = ?`).run(
        id,
      );
    }

    // Refund/void all three on Day 2
    voidAndRefundOrder(db, outletId, ownerId, oRes.order.id, {
      ownerPin: '1234',
      reason: 'Refund restock',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    voidAndRefundOrder(db, outletId, ownerId, oWaste.order.id, {
      ownerPin: '1234',
      reason: 'Refund waste',
      restockDecision: 'WASTE',
      refundMethod: 'CASH',
    });
    voidAndRefundOrder(db, outletId, ownerId, oZeroRes.order.id, {
      ownerPin: '1234',
      reason: 'Void gratis restock',
      restockDecision: 'RESTOCK',
      refundMethod: 'CASH',
    });
    db.prepare(
      `UPDATE refunds SET refunded_at = '2026-12-11 04:00:00' WHERE order_id IN (?, ?)`,
    ).run(oRes.order.id, oWaste.order.id);
    db.prepare(
      `UPDATE stock_movements SET created_at = '2026-12-11 04:00:00'
       WHERE reference_type = 'ORDER_REFUND' AND movement_type = 'VOID_RESTOCK' AND reference_id = ?`,
    ).run(oZeroRes.order.id);

    // Day 1 remains immutable
    const day1 = getProductPerformance(db, outletId, {
      fromIso: '2026-12-10T00:00:00.000+07:00',
      toIso: '2026-12-10T23:59:59.999+07:00',
    });
    expect(day1.items.find((i) => i.productId === americano.id)).toMatchObject({
      qtySold: 2,
      grossSalesRp: 40_000,
      totalCogsRp: 8_000,
      grossProfitRp: 32_000,
    });
    expect(day1.items.find((i) => i.productId === latte.id)).toMatchObject({
      qtySold: 1,
      grossSalesRp: 25_000,
      totalCogsRp: 4_000,
      grossProfitRp: 21_000,
    });

    // Day 2 shows exact negative reversals (WASTE retains COGS so totalCogsRp is 0 on Day 2)
    const day2 = getProductPerformance(db, outletId, {
      fromIso: '2026-12-11T00:00:00.000+07:00',
      toIso: '2026-12-11T23:59:59.999+07:00',
    });
    expect(day2.items.find((i) => i.productId === americano.id)).toMatchObject({
      qtySold: -2,
      grossSalesRp: -40_000,
      totalCogsRp: -8_000,
      grossProfitRp: -32_000,
    });
    expect(day2.items.find((i) => i.productId === latte.id)).toMatchObject({
      qtySold: -1,
      grossSalesRp: -25_000,
      totalCogsRp: 0,
      grossProfitRp: -25_000,
    });

    // Combined Day 1 + Day 2: Americano (all RESTOCK) nets to 0 and is omitted; Latte (WASTE) retains COGS loss
    const combined = getProductPerformance(db, outletId, {
      fromIso: '2026-12-10T00:00:00.000+07:00',
      toIso: '2026-12-11T23:59:59.999+07:00',
    });
    expect(combined.items.find((i) => i.productId === americano.id)).toBeUndefined();
    expect(combined.items).toEqual([
      {
        productId: latte.id,
        productName: 'Latte',
        productType: 'REGULAR',
        qtySold: 0,
        grossSalesRp: 0,
        totalCogsRp: 4_000,
        grossProfitRp: -4_000,
        marginPct: 0,
      },
    ]);

    // Same-day Rp0 WASTE void reverses qty & sales while retaining COGS
    const oZeroWaste = checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      couponCode: 'FREEAMERICANO',
      items: [{ productId: americano.id, qty: 1 }],
      payments: [],
    });
    db.prepare(`UPDATE orders SET paid_at = '2026-12-12 03:00:00' WHERE id = ?`).run(
      oZeroWaste.order.id,
    );
    voidAndRefundOrder(db, outletId, ownerId, oZeroWaste.order.id, {
      ownerPin: '1234',
      reason: 'Tumpah gratis',
      restockDecision: 'WASTE',
      refundMethod: 'CASH',
    });
    db.prepare(
      `UPDATE stock_movements SET created_at = '2026-12-12 04:00:00'
       WHERE reference_type = 'VOID_WASTE' AND movement_type = 'WASTE' AND reference_id = ?`,
    ).run(oZeroWaste.order.id);
    const sameDayZeroWaste = getProductPerformance(db, outletId, {
      fromIso: '2026-12-12T00:00:00.000+07:00',
      toIso: '2026-12-12T23:59:59.999+07:00',
    });
    expect(sameDayZeroWaste.items).toEqual([
      {
        productId: americano.id,
        productName: 'Americano',
        productType: 'REGULAR',
        qtySold: 0,
        grossSalesRp: 0,
        totalCogsRp: 4_000,
        grossProfitRp: -4_000,
        marginPct: 0,
      },
    ]);
  });

  it('returns honest zeros and empty hourlyOrderCounts on a fresh outlet', () => {
    const { db, outletId } = setupEnv();
    const summary = getFinancialSummary(db, outletId, {
      fromIso: '2026-12-01T00:00:00.000+07:00',
      toIso: '2026-12-01T23:59:59.999+07:00',
    });
    expect(summary.orderCount).toBe(0);
    expect(summary.grossSalesRp).toBe(0);
    expect(summary.netSalesRp).toBe(0);
    expect(summary.totalCogsRp).toBe(0);
    expect(summary.grossProfitRp).toBe(0);
    expect(summary.grossMarginPct).toBe(0);
    expect(summary.hourlyOrderCounts).toEqual([]);
    expect(Object.values(summary.byPaymentMethod).every((v) => v === 0)).toBe(
      true,
    );
    expect(summary.dailyBuckets).toEqual([]);
    expect(Object.values(summary.paymentMethodCounts).every((v) => v === 0)).toBe(
      true,
    );
  });

  describe('dailyBuckets and paymentMethodCounts', () => {
    function setupCafe(): {
      db: DatabaseSync;
      outletId: string;
      ownerId: string;
      productId: string;
    } {
      const { db, outletId, ownerId } = setupEnv();
      openShift(db, outletId, ownerId, 100_000);
      const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
      const menu = createProduct(db, outletId, {
        categoryId: cat.id,
        name: 'Latte',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 20_000,
      });
      return { db, outletId, ownerId, productId: menu.id };
    }

    // Takeaway Latte: 20.000 + 10% PB1 = 22.000.
    function payTakeaway(
      env: ReturnType<typeof setupCafe>,
      paidAtUtc: string,
      payments: Array<{ method: 'CASH' | 'QRIS_POS'; amountRp: number }>,
    ): string {
      const result = checkoutPosOrder(env.db, env.outletId, env.ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId: env.productId, qty: 1 }],
        payments,
      });
      env.db
        .prepare(`UPDATE orders SET paid_at = ? WHERE id = ?`)
        .run(paidAtUtc, result.order.id);
      return result.order.id;
    }

    it('returns one bucket per WIB day with zeros for days without orders', () => {
      const env = setupCafe();
      // 10:15 WIB on day 1 and day 3
      payTakeaway(env, '2026-12-01 03:15:00', [{ method: 'CASH', amountRp: 22_000 }]);
      payTakeaway(env, '2026-12-03 03:15:00', [{ method: 'CASH', amountRp: 22_000 }]);
      payTakeaway(env, '2026-12-03 04:15:00', [{ method: 'CASH', amountRp: 22_000 }]);

      const summary = getFinancialSummary(env.db, env.outletId, {
        fromIso: '2026-12-01T00:00:00.000+07:00',
        toIso: '2026-12-03T23:59:59.999+07:00',
      });

      expect(summary.dailyBuckets).toEqual([
        { date: '2026-12-01', orderCount: 1, totalRp: 22_000 },
        { date: '2026-12-02', orderCount: 0, totalRp: 0 },
        { date: '2026-12-03', orderCount: 2, totalRp: 44_000 },
      ]);
    });

    it('lands an order paid at 00:30 WIB (17:30 UTC the previous day) on the WIB day', () => {
      const env = setupCafe();
      // 2026-12-01 17:30 UTC = 2026-12-02 00:30 WIB
      payTakeaway(env, '2026-12-01 17:30:00', [{ method: 'CASH', amountRp: 22_000 }]);
      // 2026-12-01 16:59:59 UTC = 2026-12-01 23:59:59 WIB
      payTakeaway(env, '2026-12-01 16:59:59', [{ method: 'CASH', amountRp: 22_000 }]);

      const summary = getFinancialSummary(env.db, env.outletId, {
        fromIso: '2026-12-01T00:00:00.000+07:00',
        toIso: '2026-12-02T23:59:59.999+07:00',
      });

      expect(summary.dailyBuckets).toEqual([
        { date: '2026-12-01', orderCount: 1, totalRp: 22_000 },
        { date: '2026-12-02', orderCount: 1, totalRp: 22_000 },
      ]);
    });

    it('keeps every day of a 31+ day range in ascending order', () => {
      const env = setupCafe();
      // 10:15 WIB on 2026-12-05
      payTakeaway(env, '2026-12-05 03:15:00', [{ method: 'CASH', amountRp: 22_000 }]);

      const summary = getFinancialSummary(env.db, env.outletId, {
        fromIso: '2026-12-01T00:00:00.000+07:00',
        toIso: '2027-01-10T23:59:59.999+07:00',
      });

      // Dec 1 .. Jan 10 = 31 + 10 days
      expect(summary.dailyBuckets).toHaveLength(41);
      expect(summary.dailyBuckets[0]?.date).toBe('2026-12-01');
      expect(summary.dailyBuckets[30]?.date).toBe('2026-12-31');
      expect(summary.dailyBuckets[31]?.date).toBe('2027-01-01');
      expect(summary.dailyBuckets[40]?.date).toBe('2027-01-10');
      const dates = summary.dailyBuckets.map((b) => b.date);
      expect(dates).toEqual([...dates].sort());
      expect(new Set(dates).size).toBe(41);
      expect(summary.dailyBuckets.filter((b) => b.orderCount > 0)).toEqual([
        { date: '2026-12-05', orderCount: 1, totalRp: 22_000 },
      ]);
    });

    it('returns no daily buckets when the range has no paid orders', () => {
      const env = setupCafe();
      const summary = getFinancialSummary(env.db, env.outletId, {
        fromIso: '2026-12-01T00:00:00.000+07:00',
        toIso: '2026-12-03T23:59:59.999+07:00',
      });
      expect(summary.dailyBuckets).toEqual([]);
    });

    it('counts a split CASH + QRIS_POS order once per method and leaves unused methods at 0', () => {
      const env = setupCafe();
      payTakeaway(env, '2026-12-01 03:15:00', [
        { method: 'CASH', amountRp: 12_000 },
        { method: 'QRIS_POS', amountRp: 10_000 },
      ]);

      const summary = getFinancialSummary(env.db, env.outletId, {
        fromIso: '2026-12-01T00:00:00.000+07:00',
        toIso: '2026-12-01T23:59:59.999+07:00',
      });

      expect(summary.paymentMethodCounts).toEqual({
        CASH: 1,
        QRIS_POS: 1,
        QRIS_TABLE: 0,
        CARD: 0,
        TRANSFER: 0,
        GOFOOD_SETTLEMENT: 0,
        GRABFOOD_SETTLEMENT: 0,
        SHOPEEFOOD_SETTLEMENT: 0,
      });
    });

    it('ignores payments of orders outside the range and does not change counts on refund', () => {
      const env = setupCafe();
      const inRange = payTakeaway(env, '2026-12-01 03:15:00', [
        { method: 'CASH', amountRp: 22_000 },
      ]);
      payTakeaway(env, '2026-12-01 04:15:00', [{ method: 'QRIS_POS', amountRp: 22_000 }]);
      // Outside the range below
      payTakeaway(env, '2026-12-02 03:15:00', [{ method: 'CASH', amountRp: 22_000 }]);

      voidAndRefundOrder(env.db, env.outletId, env.ownerId, inRange, {
        ownerPin: '1234',
        reason: 'Pelanggan batal',
        restockDecision: 'WASTE',
        refundMethod: 'CASH',
      });
      // The refund is stamped with the real clock; bring it into the tested day (12:00 WIB) so it counts
      env.db
        .prepare(`UPDATE refunds SET refunded_at = '2026-12-01 05:00:00' WHERE order_id = ?`)
        .run(inRange);

      const summary = getFinancialSummary(env.db, env.outletId, {
        fromIso: '2026-12-01T00:00:00.000+07:00',
        toIso: '2026-12-01T23:59:59.999+07:00',
      });

      // The refund is part of the range: it is counted and it cancels the cash that came in
      expect(summary.refundCount).toBe(1);
      expect(summary.refundsRp).toBe(22_000);
      expect(summary.byPaymentMethod.CASH).toBe(0);
      // ...but a refund does not take a payment away from the counts
      expect(summary.paymentMethodCounts.CASH).toBe(1);
      expect(summary.paymentMethodCounts.QRIS_POS).toBe(1);
      expect(summary.paymentMethodCounts.CARD).toBe(0);
    });
  });

  describe('salesByCategory', () => {
    function setupBakery(): {
      db: DatabaseSync;
      outletId: string;
      ownerId: string;
      rotiId: string;
      kopiId: string;
      croissantId: string;
      latteId: string;
    } {
      const { db, outletId, ownerId } = setupEnv();
      openShift(db, outletId, ownerId, 100_000);
      // Created in the opposite order to their sortOrder, so the test proves the catalog order is used.
      const kopi = createCategory(db, outletId, { name: 'Kopi', sortOrder: 2, kind: 'DRINK' });
      const roti = createCategory(db, outletId, { name: 'Roti', sortOrder: 1, kind: 'FOOD' });
      const latte = createProduct(db, outletId, {
        categoryId: kopi.id,
        name: 'Latte',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 20_000,
      });
      const croissant = createProduct(db, outletId, {
        categoryId: roti.id,
        name: 'Croissant',
        productType: 'REGULAR',
        station: 'KITCHEN',
        priceRp: 15_000,
      });
      return {
        db,
        outletId,
        ownerId,
        rotiId: roti.id,
        kopiId: kopi.id,
        croissantId: croissant.id,
        latteId: latte.id,
      };
    }

    // Takeaway adds 10% PB1 on top of the item total, so the cash must cover item total * 1.1.
    function payTakeaway(
      env: ReturnType<typeof setupBakery>,
      paidAtUtc: string,
      productId: string,
      qty: number,
      itemTotalRp: number,
    ): void {
      const result = checkoutPosOrder(env.db, env.outletId, env.ownerId, {
        orderType: 'TAKEAWAY',
        items: [{ productId, qty }],
        payments: [{ method: 'CASH', amountRp: Math.round(itemTotalRp * 1.1) }],
      });
      env.db
        .prepare(`UPDATE orders SET paid_at = ? WHERE id = ?`)
        .run(paidAtUtc, result.order.id);
    }

    const december1 = {
      fromIso: '2026-12-01T00:00:00.000+07:00',
      toIso: '2026-12-01T23:59:59.999+07:00',
    };

    it('groups top-level item sales of paid orders in the range by category, in catalog order', () => {
      const env = setupBakery();
      // 10:15 and 11:15 WIB on the range day
      payTakeaway(env, '2026-12-01 03:15:00', env.latteId, 2, 40_000);
      payTakeaway(env, '2026-12-01 04:15:00', env.croissantId, 1, 15_000);
      // The next day, outside the range
      payTakeaway(env, '2026-12-02 03:15:00', env.latteId, 1, 20_000);

      const summary = getFinancialSummary(env.db, env.outletId, december1);

      expect(summary.salesByCategory).toEqual([
        {
          categoryId: env.rotiId,
          categoryName: 'Roti',
          sortOrder: 1,
          qtySold: 1,
          itemSalesRp: 15_000,
        },
        {
          categoryId: env.kopiId,
          categoryName: 'Kopi',
          sortOrder: 2,
          qtySold: 2,
          itemSalesRp: 40_000,
        },
      ]);
    });

    it('puts items without a category last as one null entry', () => {
      const env = setupBakery();
      payTakeaway(env, '2026-12-01 03:15:00', env.latteId, 2, 40_000);
      payTakeaway(env, '2026-12-01 04:15:00', env.croissantId, 1, 15_000);
      env.db.prepare(`UPDATE products SET category_id = NULL WHERE id = ?`).run(env.croissantId);

      const summary = getFinancialSummary(env.db, env.outletId, december1);

      expect(summary.salesByCategory).toEqual([
        {
          categoryId: env.kopiId,
          categoryName: 'Kopi',
          sortOrder: 2,
          qtySold: 2,
          itemSalesRp: 40_000,
        },
        { categoryId: null, categoryName: null, sortOrder: null, qtySold: 1, itemSalesRp: 15_000 },
      ]);
    });

    it('returns an empty list when the range has no paid orders', () => {
      const env = setupBakery();
      payTakeaway(env, '2026-12-02 03:15:00', env.latteId, 1, 20_000);

      const summary = getFinancialSummary(env.db, env.outletId, december1);

      expect(summary.salesByCategory).toEqual([]);
    });
  });

  describe('a range that ends part way through a day', () => {
    it('counts only what was paid up to an ISO time given as the end, for the same-time comparison', () => {
      const env = (() => {
        const { db, outletId, ownerId } = setupEnv();
        openShift(db, outletId, ownerId, 100_000);
        const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
        const menu = createProduct(db, outletId, {
          categoryId: cat.id,
          name: 'Latte',
          productType: 'REGULAR',
          station: 'BAR',
          priceRp: 20_000,
        });
        return { db, outletId, ownerId, productId: menu.id };
      })();
      const payAt = (paidAtUtc: string) => {
        const result = checkoutPosOrder(env.db, env.outletId, env.ownerId, {
          orderType: 'TAKEAWAY',
          items: [{ productId: env.productId, qty: 1 }],
          payments: [{ method: 'CASH', amountRp: 22_000 }],
        });
        env.db
          .prepare(`UPDATE orders SET paid_at = ? WHERE id = ?`)
          .run(paidAtUtc, result.order.id);
      };
      // 2026-12-01 in WIB: 08:00, 11:59 and 15:30
      payAt('2026-12-01 01:00:00');
      payAt('2026-12-01 04:59:00');
      payAt('2026-12-01 08:30:00');

      // The shape the Daily summary sends: the whole date as from, the same time of day as to
      const upToNoon = getFinancialSummary(env.db, env.outletId, {
        fromIso: '2026-12-01',
        toIso: '2026-12-01T05:00:00.000Z',
      });
      expect(upToNoon.orderCount).toBe(2);
      expect(upToNoon.netSalesRp).toBe(40_000);
      expect(upToNoon.dailyBuckets).toEqual([
        { date: '2026-12-01', orderCount: 2, totalRp: 44_000 },
      ]);

      const wholeDay = getFinancialSummary(env.db, env.outletId, {
        fromIso: '2026-12-01',
        toIso: '2026-12-01',
      });
      expect(wholeDay.orderCount).toBe(3);
      expect(wholeDay.netSalesRp).toBe(60_000);
    });
  });

  it('excludes DRAFT, AWAITING_PAYMENT, AWAITING_VERIFICATION, and CANCELLED orders', () => {
    const { db, outletId, ownerId } = setupEnv();
    const cat = createCategory(db, outletId, { name: 'Teh', sortOrder: 1, kind: 'DRINK' });
    const tea = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Teh',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 10_000,
    });

    saveHoldDraft(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      items: [{ productId: tea.id, qty: 1 }],
    });
    for (const status of [
      'AWAITING_PAYMENT',
      'AWAITING_VERIFICATION',
      'CANCELLED',
    ]) {
      db.prepare(
        `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, subtotal, total_amount, paid_at)
         VALUES (?, ?, ?, 'QR', 'DINE_IN', ?, 10000, 10000, NULL)`,
      ).run(`ord-${status}`, outletId, `QR-${status}`, status);
    }

    const summary = getFinancialSummary(db, outletId, {
      fromIso: '2020-01-01T00:00:00.000Z',
      toIso: '2030-01-01T00:00:00.000Z',
    });
    expect(summary.orderCount).toBe(0);
    expect(summary.grossSalesRp).toBe(0);
  });

  it('computes inventory valuation, low-stock items, waste, opname, and batch production reports', () => {
    const { db, outletId, ownerId } = setupEnv();
    const sugar = createIngredient(db, outletId, {
      name: 'Gula Pasir',
      sku: 'G1',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 200,
    });
    const inactive = createIngredient(db, outletId, {
      name: 'Sirup Lama',
      sku: 'OLD1',
      ingredientType: 'RAW',
      baseUnit: 'ml',
      minStock: 500,
      isActive: false,
    });
    const syrup = createIngredient(db, outletId, {
      name: 'Simple Syrup',
      sku: 'SR1',
      ingredientType: 'SUB_RECIPE',
      baseUnit: 'ml',
      minStock: 500,
      subRecipeYieldQty: 1000,
    });

    recordStockIn(db, outletId, ownerId, {
      ingredientId: sugar.id,
      qtyBase: 1000,
      totalCostRp: 20_000, // Rp20/g
    });
    saveSubRecipeFormula(db, outletId, syrup.id, {
      yieldQty: 1000,
      lines: [{ ingredientId: sugar.id, qty: 500 }],
    });
    produceBatch(db, outletId, ownerId, {
      subRecipeId: syrup.id,
      batchMultiplier: 1,
      actualYieldQty: 1000,
      note: 'Batch pagi',
    });
    // Now sugar = 500g (Rp10.000), syrup = 1000ml (Rp10.000)
    recordWaste(db, outletId, ownerId, {
      ingredientId: sugar.id,
      qtyBase: 100,
      reason: 'Tumpah',
      note: '+cek formula',
    });
    // Sugar = 400g; opname drops it to 150g (low stock <= 200!)
    recordStockOpname(db, outletId, ownerId, {
      items: [{ ingredientId: sugar.id, physicalStock: 150, note: 'Selisih timbangan' }],
    });

    const report = getInventoryReport(db, outletId, {
      fromIso: '2020-01-01T00:00:00.000Z',
      toIso: '2030-01-01T00:00:00.000Z',
    });

    expect(inactive.isActive).toBe(false);
    expect(report.lowStockItems).toHaveLength(1);
    expect(report.lowStockItems[0]).toMatchObject({
      id: sugar.id,
      currentStock: 150,
      minStock: 200,
      deficitQty: 50,
    });
    // 150g * Rp20 = 3.000 + 1000ml * Rp10 = 10.000 => 13.000
    expect(report.totalInventoryValuationRp).toBe(13_000);
    expect(report.wasteSummary.totalEvents).toBe(1);
    expect(report.wasteSummary.totalCostRp).toBe(2_000);
    expect(report.opnameSummary.totalEvents).toBe(1);
    expect(report.opnameSummary.items[0].diffQty).toBe(-250);
    expect(report.batchProductions).toHaveLength(1);
    expect(report.batchProductions[0]).toMatchObject({
      subRecipeIngredientId: syrup.id,
      subRecipeName: 'Simple Syrup',
      actualYield: 1000,
      totalCostRp: 10_000,
      notes: 'Batch pagi',
    });
  });

  it('reports active shift live summary and immutable closed shift variance in range', () => {
    const { db, outletId, ownerId, cashierId } = setupEnv();
    const s1 = openShift(db, outletId, cashierId, 100_000);
    recordCashMovement(db, outletId, cashierId, {
      type: 'CASH_IN',
      amountRp: 50_000,
      note: 'Modal tambahan',
    });
    closeShift(db, outletId, cashierId, 145_000, 'Kurang Rp5.000');

    const s2 = openShift(db, outletId, ownerId, 200_000);

    const report = getShiftReport(db, outletId, {
      fromIso: '2020-01-01T00:00:00.000Z',
      toIso: '2030-01-01T00:00:00.000Z',
    });
    expect(report.activeShift?.id).toBe(s2.id);
    expect(report.activeShift?.openingCashRp).toBe(200_000);
    expect(report.shifts).toHaveLength(2);
    const closed = report.shifts.find((s) => s.id === s1.id);
    expect(closed).toMatchObject({
      status: 'CLOSED',
      expectedCashRp: 150_000,
      actualCashRp: 145_000,
      varianceRp: -5_000,
      openedByName: 'Kasir Satu',
      closedByName: 'Kasir Satu',
    });
  });

  it('neutralizes spreadsheet formula prefixes and quotes RFC-4180 cells in CSV (RF-4.4)', () => {
    const csv = toSafeCsv(
      ['Note', 'Total', 'Info'],
      [
        ['=SUM(A1:A2)', 26_000, 'normal'],
        ['+1234', -500, null],
        ['-50', 0, undefined],
        ['@cmd', 100, '  =CMD("x")'],
        ['\t=1+1', 200, '\r=2+2'],
        ['Halo, "Dunia"\nBaris 2', 300, 'Biasa'],
      ],
    );

    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('Note,Total,Info');
    expect(lines[1]).toBe("\"'=SUM(A1:A2)\",26000,normal");
    expect(lines[2]).toBe("\"'+1234\",-500,");
    expect(lines[3]).toBe("\"'-50\",0,");
    expect(lines[4]).toBe("\"'@cmd\",100,\"'  =CMD(\"\"x\"\")\"");
    expect(lines[5]).toBe("\"'\t=1+1\",200,\"'\r=2+2\"");
    expect(csv).toContain('"Halo, ""Dunia""\nBaris 2",300,Biasa');
  });
});

describe('Reports HTTP API RBAC, outlet isolation, validation, and CSV download', () => {
  it('enforces OWNER-only RBAC and returns 401/403 appropriately', async () => {
    const { db, cashierToken, baristaToken, kitchenToken, ownerToken } =
      setupEnv();
    const app = createApp(db);

    const endpoints = [
      '/api/reports/summary',
      '/api/reports/products',
      '/api/reports/inventory',
      '/api/reports/shifts',
      '/api/reports/refunds',
      '/api/reports/export.csv?type=orders',
    ];

    for (const url of endpoints) {
      const unauth = await app.request(url);
      expect(unauth.status).toBe(401);

      for (const token of [cashierToken, baristaToken, kitchenToken]) {
        const denied = await app.request(url, {
          headers: { Authorization: `Bearer ${token}` },
        });
        expect(denied.status).toBe(403);
      }

      const ok = await app.request(url, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      expect(ok.status).toBe(200);
    }
  });

  it('isolates report data by outlet and validates date range + CSV export type', async () => {
    const { db, outletId, ownerId, ownerToken } = setupEnv();
    const app = createApp(db);
    openShift(db, outletId, ownerId, 50_000);

    // Secondary outlet with order & note
    db.prepare(
      `INSERT INTO outlets (id, name, address, phone, language)
       VALUES ('outlet-b', 'Kafe Cabang B', '', '', 'id')`,
    ).run();
    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, subtotal, total_amount, paid_at)
       VALUES ('ord-b-1', 'outlet-b', 'POS-B1', 'POS', 'TAKEAWAY', 'PAID', 99000, 99000, datetime('now'))`,
    ).run();

    // Primary outlet order with formula-injection customer note
    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
    const menu = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Espresso',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 15_000,
    });
    checkoutPosOrder(db, outletId, ownerId, {
      orderType: 'TAKEAWAY',
      customerName: '@tamu',
      notes: '=CMD("calc")',
      items: [{ productId: menu.id, qty: 1 }],
      payments: [{ method: 'CASH', amountRp: 16_500 }],
    });

    const summaryRes = await app.request('/api/reports/summary', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(summaryRes.status).toBe(200);
    const summaryJson = (await summaryRes.json()) as {
      orderCount: number;
      grossSalesRp: number;
    };
    expect(summaryJson.orderCount).toBe(1);
    expect(summaryJson.grossSalesRp).toBe(15_000);

    // Export CSV orders: verify headers + formula neutralization (RF-4.4)
    const csvRes = await app.request('/api/reports/export.csv?type=orders', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(csvRes.headers.get('cache-control')).toBe('no-store');
    expect(csvRes.headers.get('content-disposition')).toBe(
      `attachment; filename="pos01-orders-${getTodayWibDateSlug()}.csv"`,
    );
    const csvText = await csvRes.text();
    expect(csvText).toContain('"\'@tamu"');
    expect(csvText).toContain('"\'=CMD(""calc"")"');
    expect(csvText).not.toContain('POS-B1');

    // Other valid export types (including RF-4.4 waste formula sanitization)
    const sugar = createIngredient(db, outletId, {
      name: 'Gula',
      sku: 'G-CSV',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 10,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: sugar.id,
      qtyBase: 100,
      totalCostRp: 5_000,
    });
    recordWaste(db, outletId, ownerId, {
      ingredientId: sugar.id,
      qtyBase: 10,
      reason: '+123',
      note: 'Tumpah =1+1',
    });

    const wasteCsvRes = await app.request('/api/reports/export.csv?type=waste', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(wasteCsvRes.status).toBe(200);
    const wasteCsvText = await wasteCsvRes.text();
    expect(wasteCsvText).toContain('"\'+123');

    for (const type of ['products', 'inventory', 'shifts']) {
      const res = await app.request(`/api/reports/export.csv?type=${type}`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      expect(res.status).toBe(200);
    }

    // Invalid export type
    const badType = await app.request('/api/reports/export.csv?type=unknown', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(badType.status).toBe(400);

    // Invalid date strings / impossible date / inverted range
    for (const qs of [
      'from=bukan-tanggal',
      'to=2026-02-30',
      'from=2026-12-10&to=2026-12-01',
    ]) {
      const badDate = await app.request(`/api/reports/summary?${qs}`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      expect(badDate.status).toBe(400);
      const body = (await badDate.json()) as { code: string; error: string };
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.error.length).toBeGreaterThan(0);
    }
  });
});
