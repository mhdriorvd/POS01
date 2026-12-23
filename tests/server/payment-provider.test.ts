import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { openDb, withTransaction } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createRealtimeHub } from '../../src/server/realtime/hub';
import {
  ManualQrisProvider,
  MockPaymentProvider,
  QR_PAYMENT_WINDOW_MS,
  expireStaleQrOrders,
  expireStaleQrOrdersAllOutlets,
  getPaymentProvider,
} from '../../src/server/services/paymentProvider';

function setupDb(): {
  db: DatabaseSync;
  outletId: string;
  otherOutletId: string;
  ownerId: string;
} {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  const otherOutletId = 'outlet-2';
  db.prepare(`INSERT INTO outlets (id, name) VALUES (?, 'Outlet Dua')`).run(
    otherOutletId,
  );
  return { db, outletId, otherOutletId, ownerId };
}

function insertQrOrder(
  db: DatabaseSync,
  params: {
    id: string;
    outletId: string;
    orderNumber: string;
    source?: 'POS' | 'QR';
    status: string;
    expiresAt: string | null;
    rejectReason?: string | null;
  },
): void {
  db.prepare(
    `INSERT INTO orders (
       id, outlet_id, order_number, source, order_type, status,
       subtotal, discount_amount, service_charge_amount, tax_amount, total_amount,
       reject_reason, expires_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'DINE_IN', ?, 30000, 0, 1500, 3150, 34650, ?, ?, '2026-12-22T23:45:00.000Z', '2026-12-22T23:45:00.000Z')`,
  ).run(
    params.id,
    params.outletId,
    params.orderNumber,
    params.source ?? 'QR',
    params.status,
    params.rejectReason ?? null,
    params.expiresAt,
  );
}

describe('PaymentProvider adapter (ManualQrisProvider & MockPaymentProvider)', () => {
  it('ManualQrisProvider returns static QRIS instruction with 15-minute window and supports manual confirmation', async () => {
    const provider = new ManualQrisProvider();
    expect(provider.code).toBe('MANUAL_QRIS');

    const nowMs = 1_000_000;
    const instr = await provider.createPayment({
      orderId: 'o1',
      orderNumber: '#QR-001',
      totalRp: 35_000,
      staticQrisUrl: '/qris.png',
      nowMs,
    });

    expect(instr.providerCode).toBe('MANUAL_QRIS');
    expect(instr.orderId).toBe('o1');
    expect(instr.orderNumber).toBe('#QR-001');
    expect(instr.totalRp).toBe(35_000);
    expect(instr.staticQrisUrl).toBe('/qris.png');
    expect(instr.expiresAtMs).toBe(nowMs + QR_PAYMENT_WINDOW_MS);
    expect(instr.expiresAtIso).toBe(
      new Date(nowMs + 15 * 60 * 1000).toISOString(),
    );
    expect(instr.isDemo).toBe(false);
    expect(instr.paymentId.length).toBeGreaterThan(0);

    const noUrlInstr = await provider.createPayment({
      orderId: 'o2',
      orderNumber: '#QR-002',
      totalRp: 15_000,
      nowMs,
    });
    expect(noUrlInstr.staticQrisUrl).toBeNull();

    const confirmed = await provider.confirmManual({
      paymentId: instr.paymentId,
      orderId: 'o1',
      confirmedByUserId: 'cashier-1',
      referenceNo: 'REF-123',
      nowIso: '2026-12-23T01:00:00.000Z',
    });
    expect(confirmed).toEqual({
      ok: true,
      providerCode: 'MANUAL_QRIS',
      paymentId: instr.paymentId,
      orderId: 'o1',
      status: 'PAID',
      paidAtIso: '2026-12-23T01:00:00.000Z',
      referenceNo: 'REF-123',
      isDemo: false,
    });

    await expect(
      provider.confirmManual({
        orderId: 'o1',
        confirmedByUserId: '',
      }),
    ).rejects.toThrow();
  });

  it('MockPaymentProvider supports demo instruction, manual confirm, and validated webhook settlement', async () => {
    const provider = new MockPaymentProvider();
    expect(provider.code).toBe('MOCK');

    const nowMs = 2_000_000;
    const instr = await provider.createPayment({
      orderId: 'o-mock-1',
      orderNumber: '#QR-009',
      totalRp: 42_000,
      staticQrisUrl: '/demo-qris.png',
      nowMs,
    });
    expect(instr.providerCode).toBe('MOCK');
    expect(instr.isDemo).toBe(true);
    expect(instr.expiresAtMs).toBe(nowMs + QR_PAYMENT_WINDOW_MS);

    const settled = await provider.handleWebhook(
      {
        orderId: 'o-mock-1',
        paymentId: instr.paymentId,
        status: 'PAID',
        amountRp: 42_000,
        referenceNo: 'DEMO-OK',
        paidAtIso: '2026-12-23T02:00:00.000Z',
      },
      {},
    );
    expect(settled).toEqual({
      ok: true,
      providerCode: 'MOCK',
      paymentId: instr.paymentId,
      orderId: 'o-mock-1',
      status: 'PAID',
      paidAtIso: '2026-12-23T02:00:00.000Z',
      referenceNo: 'DEMO-OK',
      isDemo: true,
    });

    const failed = await provider.handleWebhook(
      {
        orderId: 'o-mock-1',
        paymentId: 'p-fail',
        status: 'FAILED',
      },
      {},
    );
    expect(failed.ok).toBe(false);
    expect(failed.status).toBe('FAILED');
    expect(failed.paidAtIso).toBeNull();

    await expect(provider.handleWebhook(null, {})).rejects.toThrow();
    await expect(provider.handleWebhook({ status: 'PAID' }, {})).rejects.toThrow();
    await expect(
      provider.handleWebhook({ orderId: 'o1', status: 'UNKNOWN' }, {}),
    ).rejects.toThrow();
    await expect(
      provider.handleWebhook({ orderId: 'o1', amountRp: -100 }, {}),
    ).rejects.toThrow();
    await expect(
      provider.handleWebhook(
        { orderId: 'o1', status: 'PAID' },
        { 'x-mock-signature': 'invalid' },
      ),
    ).rejects.toThrow();
  });

  it('getPaymentProvider selects MockPaymentProvider when demo mode is enabled and ManualQrisProvider otherwise', () => {
    expect(getPaymentProvider({}).code).toBe('MANUAL_QRIS');
    expect(getPaymentProvider({ demoPaymentEnabled: false }).code).toBe(
      'MANUAL_QRIS',
    );
    expect(getPaymentProvider({ demo_payment_enabled: 0 }).code).toBe(
      'MANUAL_QRIS',
    );
    expect(getPaymentProvider({ demoPaymentEnabled: true }).code).toBe('MOCK');
    expect(getPaymentProvider({ demo_payment_enabled: 1 }).code).toBe('MOCK');
  });

  it('reads DB-backed payment status and isolates by outletId', async () => {
    const { db, outletId, otherOutletId, ownerId } = setupDb();
    insertQrOrder(db, {
      id: 'ord-pay-1',
      outletId,
      orderNumber: '#QR-101',
      status: 'PAID',
      expiresAt: null,
    });
    db.prepare(
      `INSERT INTO payments (
         id, outlet_id, order_id, method, amount, reference_no,
         provider, provider_ref, status, confirmed_by_user_id, paid_at
       ) VALUES (?, ?, ?, 'QRIS_TABLE', 34650, 'REF-99', 'MANUAL_QRIS', 'prov-1', 'PENDING', ?, '2026-12-23T00:05:00.000Z')`,
    ).run('pay-1', outletId, 'ord-pay-1', ownerId);

    const provider = getPaymentProvider(
      { demo_payment_enabled: 0 },
      { db, outletId },
    );
    const pendingStatus = await provider.getStatus('pay-1');
    expect(pendingStatus).toEqual({
      providerCode: 'MANUAL_QRIS',
      paymentId: 'pay-1',
      orderId: 'ord-pay-1',
      status: 'PENDING',
      amountRp: 34650,
      paidAtIso: '2026-12-23T00:05:00.000Z',
    });

    // Confirm updates PENDING row in DB when db context is available
    await provider.confirmManual!({
      paymentId: 'pay-1',
      orderId: 'ord-pay-1',
      outletId,
      confirmedByUserId: ownerId,
      referenceNo: 'REF-CONFIRMED',
      nowIso: '2026-12-23T00:06:00.000Z',
    });
    const paidStatus = await provider.getStatus('pay-1');
    expect(paidStatus.status).toBe('PAID');
    expect(paidStatus.paidAtIso).toBe('2026-12-23T00:06:00.000Z');

    // Other outlet must not see pay-1
    const otherProvider = getPaymentProvider(
      { demo_payment_enabled: 0 },
      { db, outletId: otherOutletId },
    );
    expect((await otherProvider.getStatus('pay-1')).status).toBe('NOT_FOUND');

    // MockPaymentProvider webhook also settles PENDING DB payment rows
    db.prepare(
      `INSERT INTO payments (
         id, outlet_id, order_id, method, amount, reference_no,
         provider, provider_ref, status, paid_at
       ) VALUES (?, ?, ?, 'QRIS_TABLE', 34650, NULL, 'MOCK', NULL, 'PENDING', '2026-12-23T00:05:00.000Z')`,
    ).run('pay-mock-1', outletId, 'ord-pay-1');
    const mockProvider = getPaymentProvider(
      { demoPaymentEnabled: true },
      { db, outletId },
    );
    await mockProvider.handleWebhook!(
      {
        paymentId: 'pay-mock-1',
        orderId: 'ord-pay-1',
        status: 'PAID',
        referenceNo: 'MOCK-WH-1',
        paidAtIso: '2026-12-23T00:07:00.000Z',
      },
      {},
    );
    expect(await mockProvider.getStatus('pay-mock-1')).toEqual({
      providerCode: 'MOCK',
      paymentId: 'pay-mock-1',
      orderId: 'ord-pay-1',
      status: 'PAID',
      amountRp: 34650,
      paidAtIso: '2026-12-23T00:07:00.000Z',
    });

    await expect(
      mockProvider.createPayment({
        orderId: '',
        orderNumber: '#QR-1',
        totalRp: 1000,
      }),
    ).rejects.toThrow();
    await expect(
      mockProvider.createPayment({
        orderId: 'o1',
        orderNumber: '#QR-1',
        totalRp: -1,
      }),
    ).rejects.toThrow();

    db.close();
  });
});

describe('15-min QR expiry sweep (RF-3.4)', () => {
  it('expires AWAITING_PAYMENT & AWAITING_VERIFICATION QR orders past expires_at without touching stock and emits SSE events', () => {
    const { db, outletId, otherOutletId } = setupDb();

    // Seed an ingredient & movement baseline to verify zero stock impact
    db.prepare(
      `INSERT INTO ingredients (id, outlet_id, sku, name, ingredient_type, base_unit, purchase_unit, current_stock)
       VALUES ('ing-1', ?, 'ING-1', 'Susu Oat', 'RAW', 'ml', 'ml', 500)`,
    ).run(outletId);

    // 1. Stale AWAITING_VERIFICATION (ISO 8601 UTC)
    insertQrOrder(db, {
      id: 'o-stale-verify',
      outletId,
      orderNumber: '#QR-001',
      status: 'AWAITING_VERIFICATION',
      expiresAt: '2026-12-23T00:00:00.000Z',
    });
    // 2. Stale AWAITING_PAYMENT (SQLite UTC format) with PENDING payment & empty reject_reason
    insertQrOrder(db, {
      id: 'o-stale-pay',
      outletId,
      orderNumber: '#QR-002',
      status: 'AWAITING_PAYMENT',
      expiresAt: '2026-12-23 00:01:00',
      rejectReason: '',
    });
    db.prepare(
      `INSERT INTO payments (
         id, outlet_id, order_id, method, amount, provider, status, paid_at
       ) VALUES ('pay-stale-1', ?, 'o-stale-pay', 'QRIS_TABLE', 34650, 'MANUAL_QRIS', 'PENDING', '2026-12-22T23:45:00.000Z')`,
    ).run(outletId);
    // 3. Exact boundary expires_at === now (should expire)
    insertQrOrder(db, {
      id: 'o-exact-boundary',
      outletId,
      orderNumber: '#QR-003',
      status: 'AWAITING_PAYMENT',
      expiresAt: '2026-12-23T00:01:00.000Z',
    });
    // 4. Fresh unexpired QR order
    insertQrOrder(db, {
      id: 'o-fresh',
      outletId,
      orderNumber: '#QR-004',
      status: 'AWAITING_VERIFICATION',
      expiresAt: '2026-12-23T00:10:00.000Z',
    });
    // 5. Already PAID QR order with old expires_at (must be skipped)
    insertQrOrder(db, {
      id: 'o-paid',
      outletId,
      orderNumber: '#QR-005',
      status: 'PAID',
      expiresAt: '2026-12-23T00:00:00.000Z',
    });
    // 6. POS draft order (must be skipped even if expires_at set)
    insertQrOrder(db, {
      id: 'o-pos-draft',
      outletId,
      orderNumber: '#POS-001',
      source: 'POS',
      status: 'AWAITING_PAYMENT',
      expiresAt: '2026-12-23T00:00:00.000Z',
    });
    // 7. Other outlet stale QR order (must be isolated)
    insertQrOrder(db, {
      id: 'o-other-outlet',
      outletId: otherOutletId,
      orderNumber: '#QR-999',
      status: 'AWAITING_VERIFICATION',
      expiresAt: '2026-12-23T00:00:00.000Z',
    });

    const hub = createRealtimeHub();
    const trackerVerifySpy = vi.fn();
    const trackerPaySpy = vi.fn();
    const posSpy = vi.fn();
    const otherOutletPosSpy = vi.fn();

    hub.subscribe(outletId, 'order:o-stale-verify', trackerVerifySpy);
    hub.subscribe(outletId, 'order:o-stale-pay', trackerPaySpy);
    hub.subscribe(outletId, 'pos', posSpy);
    hub.subscribe(otherOutletId, 'pos', otherOutletPosSpy);

    const expired = expireStaleQrOrders(
      db,
      outletId,
      hub,
      '2026-12-23T00:01:00.000Z',
    );

    expect(expired).toHaveLength(3);
    expect(new Set(expired)).toEqual(
      new Set(['o-stale-verify', 'o-stale-pay', 'o-exact-boundary']),
    );

    const rowVerify = db
      .prepare('SELECT status, reject_reason FROM orders WHERE id = ?')
      .get('o-stale-verify') as { status: string; reject_reason: string };
    expect(rowVerify.status).toBe('CANCELLED');
    expect(rowVerify.reject_reason).toBe('Waktu pembayaran habis (15 menit).');

    expect(
      (
        db
          .prepare('SELECT status FROM orders WHERE id = ?')
          .get('o-stale-pay') as { status: string }
      ).status,
    ).toBe('CANCELLED');
    expect(
      (
        db
          .prepare('SELECT status FROM payments WHERE id = ?')
          .get('pay-stale-1') as { status: string }
      ).status,
    ).toBe('CANCELLED');
    expect(
      (
        db
          .prepare('SELECT status FROM orders WHERE id = ?')
          .get('o-exact-boundary') as { status: string }
      ).status,
    ).toBe('CANCELLED');

    // Untouched orders
    expect(
      (
        db.prepare('SELECT status FROM orders WHERE id = ?').get('o-fresh') as {
          status: string;
        }
      ).status,
    ).toBe('AWAITING_VERIFICATION');
    expect(
      (
        db.prepare('SELECT status FROM orders WHERE id = ?').get('o-paid') as {
          status: string;
        }
      ).status,
    ).toBe('PAID');
    expect(
      (
        db
          .prepare('SELECT status FROM orders WHERE id = ?')
          .get('o-pos-draft') as { status: string }
      ).status,
    ).toBe('AWAITING_PAYMENT');
    expect(
      (
        db
          .prepare('SELECT status FROM orders WHERE id = ?')
          .get('o-other-outlet') as { status: string }
      ).status,
    ).toBe('AWAITING_VERIFICATION');

    // Zero stock impact
    const ing = db
      .prepare('SELECT current_stock FROM ingredients WHERE id = ?')
      .get('ing-1') as { current_stock: number };
    expect(ing.current_stock).toBe(500);
    const movementsCount = (
      db
        .prepare('SELECT COUNT(*) AS cnt FROM stock_movements')
        .get() as { cnt: number }
    ).cnt;
    expect(movementsCount).toBe(0);

    // Real-time broadcasts on order:<id> and pos
    expect(trackerVerifySpy).toHaveBeenCalledTimes(1);
    expect(trackerVerifySpy.mock.calls[0][0]).toEqual({
      event: 'order.updated',
      data: expect.objectContaining({
        orderId: 'o-stale-verify',
        orderNumber: '#QR-001',
        status: 'CANCELLED',
        reason: 'Waktu pembayaran habis (15 menit).',
        expired: true,
        updatedAt: expect.any(String),
      }),
    });
    expect(trackerPaySpy).toHaveBeenCalledTimes(1);
    expect(posSpy).toHaveBeenCalledTimes(3);
    expect(otherOutletPosSpy).not.toHaveBeenCalled();

    // All-outlets sweep cleans up the remaining outlet
    const allExpired = expireStaleQrOrdersAllOutlets(
      db,
      hub,
      '2026-12-23T00:01:00.000Z',
    );
    expect(allExpired).toEqual(['o-other-outlet']);
    expect(otherOutletPosSpy).toHaveBeenCalledTimes(1);

    db.close();
  });

  it('defers SSE broadcasts until outermost transaction commits and emits nothing on rollback', () => {
    const { db, outletId } = setupDb();
    insertQrOrder(db, {
      id: 'o-tx-1',
      outletId,
      orderNumber: '#QR-500',
      status: 'AWAITING_PAYMENT',
      expiresAt: '2026-12-23T00:00:00.000Z',
    });

    const hub = createRealtimeHub();
    const spy = vi.fn();
    hub.subscribe(outletId, `order:o-tx-1`, spy);
    hub.subscribe(outletId, 'pos', spy);

    expect(() =>
      withTransaction(db, () => {
        const res = expireStaleQrOrders(
          db,
          outletId,
          hub,
          '2026-12-23T00:05:00.000Z',
        );
        expect(res).toEqual(['o-tx-1']);
        expect(spy).not.toHaveBeenCalled();
        throw new Error('force rollback');
      }),
    ).toThrow('force rollback');

    expect(spy).not.toHaveBeenCalled();
    expect(
      (
        db
          .prepare('SELECT status FROM orders WHERE id = ?')
          .get('o-tx-1') as { status: string }
      ).status,
    ).toBe('AWAITING_PAYMENT');

    db.close();
  });
});
