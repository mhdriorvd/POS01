import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret } from '../../src/server/lib/crypto';
import {
  ShiftError,
  calculateShiftExpectedCash,
  closeShift,
  getActiveShift,
  listShiftHistory,
  openShift,
  recordCashMovement,
} from '../../src/server/services/shiftService';
import type { PaymentMethod } from '../../src/shared/types';

function setupDb(): {
  db: DatabaseSync;
  outletId: string;
  ownerId: string;
} {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  return { db, outletId, ownerId };
}

function seedSecondOutlet(db: DatabaseSync): {
  outletId: string;
  ownerId: string;
} {
  const outletId = 'outlet-other';
  const ownerId = 'user-owner-other';
  db.prepare(
    `INSERT INTO outlets (id, name, address, phone, language)
     VALUES (?, 'Kafe Cabang', '', '', 'id')`,
  ).run(outletId);
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, 'Pemilik Cabang', 'cabang@kafe.local', ?, ?, 'OWNER', 1)`,
  ).run(ownerId, outletId, hashSecret('password123'), hashSecret('4321'));
  return { outletId, ownerId };
}

function seedStaffUser(
  db: DatabaseSync,
  outletId: string,
  opts: {
    id: string;
    name: string;
    role: 'CASHIER' | 'BARISTA' | 'KITCHEN';
    pin: string;
  },
): void {
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, ?, NULL, NULL, ?, ?, 1)`,
  ).run(opts.id, outletId, opts.name, hashSecret(opts.pin), opts.role);
}

function insertOrderWithPayment(
  db: DatabaseSync,
  opts: {
    id: string;
    outletId: string;
    shiftId: string;
    cashierId: string;
    orderNumber: string;
    amountRp: number;
    method: PaymentMethod;
    paymentStatus?: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';
    orderStatus?: 'PAID' | 'COMPLETED' | 'REFUNDED' | 'VOIDED';
  },
): void {
  db.prepare(
    `INSERT INTO orders (
       id, outlet_id, order_number, source, order_type, shift_id, cashier_id,
       status, subtotal, total_amount, paid_at
     ) VALUES (?, ?, ?, 'POS', 'TAKEAWAY', ?, ?, ?, ?, ?, datetime('now'))`,
  ).run(
    opts.id,
    opts.outletId,
    opts.orderNumber,
    opts.shiftId,
    opts.cashierId,
    opts.orderStatus ?? 'PAID',
    opts.amountRp,
    opts.amountRp,
  );
  db.prepare(
    `INSERT INTO payments (
       id, outlet_id, order_id, method, amount, status, confirmed_by_user_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `pay-${opts.id}`,
    opts.outletId,
    opts.id,
    opts.method,
    opts.amountRp,
    opts.paymentStatus ?? 'PAID',
    opts.cashierId,
  );
}

function insertRefund(
  db: DatabaseSync,
  opts: {
    id: string;
    outletId: string;
    orderId: string;
    refundShiftId: string;
    refundMethod: PaymentMethod;
    amountRp: number;
    userId: string;
    reason?: string;
  },
): void {
  db.prepare(
    `INSERT INTO refunds (
       id, outlet_id, order_id, refund_shift_id, refund_method, amount,
       reason, restock_decision, approved_by_user_id, processed_by_user_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'WASTE', ?, ?)`,
  ).run(
    opts.id,
    opts.outletId,
    opts.orderId,
    opts.refundShiftId,
    opts.refundMethod,
    opts.amountRp,
    opts.reason ?? 'Pesanan dibatalkan pelanggan',
    opts.userId,
    opts.userId,
  );
}

async function loginByEmail(
  app: ReturnType<typeof createApp>,
  email: string,
  password = 'password123',
): Promise<string> {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token: string };
  return body.token;
}

async function switchToUserByPin(
  app: ReturnType<typeof createApp>,
  currentToken: string,
  pin: string,
): Promise<string> {
  const res = await app.request('/api/auth/switch-pin', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${currentToken}`,
    },
    body: JSON.stringify({ pin }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token: string };
  return body.token;
}

function authHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

describe('Shift lifecycle and cash reconciliation', () => {
  it('allows only 1 open shift per outlet and computes variance accurately on close', () => {
    const { db, outletId, ownerId } = setupDb();

    expect(getActiveShift(db, outletId)).toBeNull();

    const s1 = openShift(db, outletId, ownerId, 200_000);
    expect(s1.status).toBe('OPEN');
    expect(s1.openingCashRp).toBe(200_000);
    expect(getActiveShift(db, outletId)?.id).toBe(s1.id);
    expect(() => openShift(db, outletId, ownerId, 100_000)).toThrow(
      'SHIFT_ALREADY_OPEN',
    );

    const outMove = recordCashMovement(db, outletId, ownerId, {
      type: 'CASH_OUT',
      amountRp: 25_000,
      note: '  Beli es batu  ',
    });
    const inMove = recordCashMovement(db, outletId, ownerId, {
      type: 'CASH_IN',
      amountRp: 50_000,
      note: 'Tambah uang receh',
    });
    expect(outMove.type).toBe('CASH_OUT');
    expect(outMove.note).toBe('Beli es batu');
    expect(inMove.type).toBe('CASH_IN');

    // Verify DB schema mapping ('IN' / 'OUT', amount, reason)
    const dbRows = db
      .prepare(
        'SELECT movement_type, amount, reason FROM cash_movements WHERE shift_id = ? ORDER BY rowid ASC',
      )
      .all(s1.id) as Array<{
      movement_type: string;
      amount: number;
      reason: string;
    }>;
    expect(dbRows).toEqual([
      { movement_type: 'OUT', amount: 25_000, reason: 'Beli es batu' },
      { movement_type: 'IN', amount: 50_000, reason: 'Tambah uang receh' },
    ]);

    const closed = closeShift(db, outletId, ownerId, 220_000, 'Tutup shift pagi');
    expect(closed.id).toBe(s1.id);
    expect(closed.openingCashRp).toBe(200_000);
    expect(closed.cashSalesRp).toBe(0);
    expect(closed.cashInRp).toBe(50_000);
    expect(closed.cashOutRp).toBe(25_000);
    expect(closed.cashRefundsRp).toBe(0);
    expect(closed.expectedCashRp).toBe(225_000);
    expect(closed.actualCashRp).toBe(220_000);
    expect(closed.varianceRp).toBe(-5_000);
    expect(closed.notes).toBe('Tutup shift pagi');
    expect(closed.status).toBe('CLOSED');
    expect(closed.closedByUserId).toBe(ownerId);
    expect(closed.closedAt).not.toBeNull();
    expect(getActiveShift(db, outletId)).toBeNull();

    // Verify SHIFT_SUMMARY print job was enqueued
    const printJob = db
      .prepare(
        `SELECT target, status, shift_id, payload_json
         FROM print_jobs
         WHERE outlet_id = ? AND shift_id = ?`,
      )
      .get(outletId, s1.id) as
      | {
          target: string;
          status: string;
          shift_id: string;
          payload_json: string;
        }
      | undefined;
    expect(printJob).toBeDefined();
    expect(printJob?.target).toBe('SHIFT_SUMMARY');
    expect(printJob?.status).toBe('PENDING');
    expect(printJob?.shift_id).toBe(s1.id);
    const payload = JSON.parse(printJob!.payload_json) as Record<
      string,
      unknown
    >;
    expect(payload.expectedCashRp).toBe(225_000);
    expect(payload.actualCashRp).toBe(220_000);
    expect(payload.varianceRp).toBe(-5_000);
    expect(payload.cashInRp).toBe(50_000);
    expect(payload.cashOutRp).toBe(25_000);

    // Can open a new shift after closing the first
    const s2 = openShift(db, outletId, ownerId, 150_000);
    expect(s2.id).not.toBe(s1.id);
    expect(s2.status).toBe('OPEN');
  });

  it('accounts for PAID cash sales and cross-shift cash refunds without mutating closed shifts (RF-2.3)', () => {
    const { db, outletId, ownerId } = setupDb();
    seedStaffUser(db, outletId, {
      id: 'user-cashier-1',
      name: 'Kasir Rina',
      role: 'CASHIER',
      pin: '2222',
    });

    // Shift 1: QRIS order + CASH order + non-PAID CASH + CARD order
    const shift1 = openShift(db, outletId, ownerId, 100_000);
    insertOrderWithPayment(db, {
      id: 'ord-qris-1',
      outletId,
      shiftId: shift1.id,
      cashierId: 'user-cashier-1',
      orderNumber: 'ORD-001',
      amountRp: 50_000,
      method: 'QRIS_POS',
    });
    insertOrderWithPayment(db, {
      id: 'ord-cash-1',
      outletId,
      shiftId: shift1.id,
      cashierId: 'user-cashier-1',
      orderNumber: 'ORD-002',
      amountRp: 30_000,
      method: 'CASH',
    });
    insertOrderWithPayment(db, {
      id: 'ord-cash-pending',
      outletId,
      shiftId: shift1.id,
      cashierId: 'user-cashier-1',
      orderNumber: 'ORD-003',
      amountRp: 99_000,
      method: 'CASH',
      paymentStatus: 'PENDING',
    });
    insertOrderWithPayment(db, {
      id: 'ord-card-1',
      outletId,
      shiftId: shift1.id,
      cashierId: 'user-cashier-1',
      orderNumber: 'ORD-004',
      amountRp: 75_000,
      method: 'CARD',
    });

    const shift1Mid = calculateShiftExpectedCash(db, shift1.id);
    expect(shift1Mid).toEqual({
      openingCashRp: 100_000,
      cashSalesRp: 30_000,
      cashInRp: 0,
      cashOutRp: 0,
      cashRefundsRp: 0,
      expectedCashRp: 130_000,
    });

    const shift1Closed = closeShift(db, outletId, 'user-cashier-1', 130_000);
    expect(shift1Closed.expectedCashRp).toBe(130_000);
    expect(shift1Closed.varianceRp).toBe(0);
    expect(shift1Closed.openedByName).toBe('Pemilik Kafe');
    expect(shift1Closed.closedByName).toBe('Kasir Rina');

    // Shift 2: refund Shift 1's QRIS order using CASH from Shift 2's drawer
    const shift2 = openShift(db, outletId, 'user-cashier-1', 200_000);
    insertRefund(db, {
      id: 'ref-1',
      outletId,
      orderId: 'ord-qris-1',
      refundShiftId: shift2.id,
      refundMethod: 'CASH',
      amountRp: 50_000,
      userId: ownerId,
    });
    // Non-cash refund on Shift 2 must NOT reduce Shift 2 drawer cash
    insertRefund(db, {
      id: 'ref-2',
      outletId,
      orderId: 'ord-card-1',
      refundShiftId: shift2.id,
      refundMethod: 'CARD',
      amountRp: 75_000,
      userId: ownerId,
    });

    const shift2Breakdown = calculateShiftExpectedCash(db, shift2.id);
    expect(shift2Breakdown).toEqual({
      openingCashRp: 200_000,
      cashSalesRp: 0,
      cashInRp: 0,
      cashOutRp: 0,
      cashRefundsRp: 50_000,
      expectedCashRp: 150_000,
    });

    // Shift 1 remains strictly immutable
    expect(calculateShiftExpectedCash(db, shift1.id)).toEqual({
      openingCashRp: 100_000,
      cashSalesRp: 30_000,
      cashInRp: 0,
      cashOutRp: 0,
      cashRefundsRp: 0,
      expectedCashRp: 130_000,
    });

    const history = listShiftHistory(db, outletId);
    expect(history).toHaveLength(2);
    // Ordered most recent first (opened_at DESC, rowid DESC)
    expect(history[0].id).toBe(shift2.id);
    expect(history[0].status).toBe('OPEN');
    expect(history[0].expectedCashRp).toBe(150_000);
    expect(history[0].cashRefundsRp).toBe(50_000);
    expect(history[1].id).toBe(shift1.id);
    expect(history[1].status).toBe('CLOSED');
    expect(history[1].expectedCashRp).toBe(130_000);
    expect(history[1].cashSalesRp).toBe(30_000);
    expect(history[1].cashRefundsRp).toBe(0);
    expect(history[1].varianceRp).toBe(0);
  });

  it('validates inputs, enforces NO_ACTIVE_SHIFT, and isolates outlets', () => {
    const { db, outletId, ownerId } = setupDb();
    const other = seedSecondOutlet(db);

    // No open shift errors
    expect(() =>
      recordCashMovement(db, outletId, ownerId, {
        type: 'CASH_IN',
        amountRp: 10_000,
        note: 'Modal tambahan',
      }),
    ).toThrow('NO_ACTIVE_SHIFT');
    expect(() => closeShift(db, outletId, ownerId, 0)).toThrow(
      'NO_ACTIVE_SHIFT',
    );

    // Validation errors
    expect(() => openShift(db, outletId, ownerId, -1)).toThrow(ShiftError);
    expect(() => openShift(db, outletId, ownerId, 100.5)).toThrow(ShiftError);

    const sA = openShift(db, outletId, ownerId, 100_000);
    const sB = openShift(db, other.outletId, other.ownerId, 500_000);

    expect(() =>
      recordCashMovement(db, outletId, ownerId, {
        type: 'CASH_IN',
        amountRp: 0,
        note: 'Tidak valid',
      }),
    ).toThrow(ShiftError);
    expect(() =>
      recordCashMovement(db, outletId, ownerId, {
        type: 'CASH_OUT',
        amountRp: 10_000,
        note: '   ',
      }),
    ).toThrow(ShiftError);
    expect(() => closeShift(db, outletId, ownerId, -500)).toThrow(ShiftError);

    // Outlet B movements & sales must not affect Outlet A
    recordCashMovement(db, other.outletId, other.ownerId, {
      type: 'CASH_IN',
      amountRp: 300_000,
      note: 'Tambahan cabang',
    });
    insertOrderWithPayment(db, {
      id: 'ord-other-cash',
      outletId: other.outletId,
      shiftId: sB.id,
      cashierId: other.ownerId,
      orderNumber: 'CAB-001',
      amountRp: 80_000,
      method: 'CASH',
    });

    expect(calculateShiftExpectedCash(db, sA.id, outletId).expectedCashRp).toBe(
      100_000,
    );
    expect(
      calculateShiftExpectedCash(db, sB.id, other.outletId).expectedCashRp,
    ).toBe(880_000);
    expect(() =>
      calculateShiftExpectedCash(db, sB.id, outletId),
    ).toThrow('SHIFT_NOT_FOUND');
    expect(() =>
      calculateShiftExpectedCash(db, 'missing-shift-id'),
    ).toThrow('SHIFT_NOT_FOUND');
  });
});

describe('Shifts HTTP API and RBAC', () => {
  it('enforces auth, RBAC, Indonesian validation messages, and full lifecycle', async () => {
    const { db, outletId } = setupDb();
    seedSecondOutlet(db);
    seedStaffUser(db, outletId, {
      id: 'user-cashier',
      name: 'Kasir Budi',
      role: 'CASHIER',
      pin: '2222',
    });
    seedStaffUser(db, outletId, {
      id: 'user-barista',
      name: 'Barista Sari',
      role: 'BARISTA',
      pin: '3333',
    });
    seedStaffUser(db, outletId, {
      id: 'user-kitchen',
      name: 'Dapur Andi',
      role: 'KITCHEN',
      pin: '4444',
    });

    const app = createApp(db);

    // 401 when unauthenticated
    for (const [method, path] of [
      ['GET', '/api/shifts/active'],
      ['POST', '/api/shifts/open'],
      ['POST', '/api/shifts/cash-movement'],
      ['POST', '/api/shifts/close'],
      ['GET', '/api/shifts/history'],
    ] as const) {
      const res = await app.request(path, { method });
      expect(res.status).toBe(401);
    }

    const ownerToken = await loginByEmail(app, 'owner@kafe.local');
    const cashierToken = await switchToUserByPin(
      app,
      await loginByEmail(app, 'owner@kafe.local'),
      '2222',
    );
    const baristaToken = await switchToUserByPin(
      app,
      await loginByEmail(app, 'owner@kafe.local'),
      '3333',
    );
    const kitchenToken = await switchToUserByPin(
      app,
      await loginByEmail(app, 'owner@kafe.local'),
      '4444',
    );
    const otherOwnerToken = await loginByEmail(app, 'cabang@kafe.local');

    // 403 for BARISTA and KITCHEN
    for (const token of [baristaToken, kitchenToken]) {
      expect(
        (await app.request('/api/shifts/active', { headers: authHeaders(token) }))
          .status,
      ).toBe(403);
      expect(
        (
          await app.request('/api/shifts/open', {
            method: 'POST',
            headers: authHeaders(token),
            body: JSON.stringify({ openingCashRp: 100_000 }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request('/api/shifts/cash-movement', {
            method: 'POST',
            headers: authHeaders(token),
            body: JSON.stringify({
              type: 'CASH_IN',
              amountRp: 10_000,
              note: 'Test',
            }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request('/api/shifts/close', {
            method: 'POST',
            headers: authHeaders(token),
            body: JSON.stringify({ actualCashRp: 100_000 }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request('/api/shifts/history', {
            headers: authHeaders(token),
          })
        ).status,
      ).toBe(403);
    }

    // Active shift initially empty
    const emptyActiveRes = await app.request('/api/shifts/active', {
      headers: authHeaders(cashierToken),
    });
    expect(emptyActiveRes.status).toBe(200);
    expect(await emptyActiveRes.json()).toEqual({
      shift: null,
      summary: null,
      cashMovements: [],
    });

    // Validation errors return 400 in Indonesian
    const invalidJsonRes = await app.request('/api/shifts/open', {
      method: 'POST',
      headers: authHeaders(cashierToken),
      body: '{invalid',
    });
    expect(invalidJsonRes.status).toBe(400);
    const invalidJsonBody = (await invalidJsonRes.json()) as {
      error: string;
      code: string;
    };
    expect(invalidJsonBody.code).toBe('INVALID_JSON');

    const badOpenRes = await app.request('/api/shifts/open', {
      method: 'POST',
      headers: authHeaders(cashierToken),
      body: JSON.stringify({ openingCashRp: -5000 }),
    });
    expect(badOpenRes.status).toBe(400);
    const badOpenBody = (await badOpenRes.json()) as { error: string };
    expect(badOpenBody.error).toMatch(/negative/i);

    // Cash movement & close without active shift return 409 NO_ACTIVE_SHIFT
    const noShiftMoveRes = await app.request('/api/shifts/cash-movement', {
      method: 'POST',
      headers: authHeaders(cashierToken),
      body: JSON.stringify({
        type: 'CASH_IN',
        amountRp: 10_000,
        note: 'Uang receh',
      }),
    });
    expect(noShiftMoveRes.status).toBe(409);
    const noShiftMoveBody = (await noShiftMoveRes.json()) as {
      error: string;
      code: string;
    };
    expect(noShiftMoveBody.code).toBe('NO_ACTIVE_SHIFT');
    expect(noShiftMoveBody.error).toMatch(/shift/i);

    const noShiftCloseRes = await app.request('/api/shifts/close', {
      method: 'POST',
      headers: authHeaders(cashierToken),
      body: JSON.stringify({ actualCashRp: 0 }),
    });
    expect(noShiftCloseRes.status).toBe(409);
    const noShiftCloseBody = (await noShiftCloseRes.json()) as {
      error: string;
      code: string;
    };
    expect(noShiftCloseBody.code).toBe('NO_ACTIVE_SHIFT');
    expect(noShiftCloseBody.error).toMatch(/shift/i);

    // CASHIER opens shift
    const openRes = await app.request('/api/shifts/open', {
      method: 'POST',
      headers: authHeaders(cashierToken),
      body: JSON.stringify({ openingCashRp: 200_000 }),
    });
    expect(openRes.status).toBe(201);
    const openBody = (await openRes.json()) as {
      shift: { id: string; openingCashRp: number; status: string };
      summary: { expectedCashRp: number };
    };
    expect(openBody.shift.status).toBe('OPEN');
    expect(openBody.summary.expectedCashRp).toBe(200_000);

    // Duplicate open returns 409 SHIFT_ALREADY_OPEN in Indonesian
    const dupRes = await app.request('/api/shifts/open', {
      method: 'POST',
      headers: authHeaders(ownerToken),
      body: JSON.stringify({ openingCashRp: 100_000 }),
    });
    expect(dupRes.status).toBe(409);
    const dupBody = (await dupRes.json()) as { error: string; code: string };
    expect(dupBody.code).toBe('SHIFT_ALREADY_OPEN');
    expect(dupBody.error).toMatch(/shift/i);

    // Other outlet is unaffected and can open its own shift
    const otherActiveRes = await app.request('/api/shifts/active', {
      headers: authHeaders(otherOwnerToken),
    });
    expect(otherActiveRes.status).toBe(200);
    expect((await otherActiveRes.json()) as { shift: unknown }).toEqual({
      shift: null,
      summary: null,
      cashMovements: [],
    });

    // Cash movement validation errors
    const badMoveRes = await app.request('/api/shifts/cash-movement', {
      method: 'POST',
      headers: authHeaders(cashierToken),
      body: JSON.stringify({
        type: 'CASH_OUT',
        amountRp: 10_000,
        note: '   ',
      }),
    });
    expect(badMoveRes.status).toBe(400);
    expect(((await badMoveRes.json()) as { error: string }).error).toMatch(
      /enter|required/i,
    );

    const badMoveTypeRes = await app.request('/api/shifts/cash-movement', {
      method: 'POST',
      headers: authHeaders(cashierToken),
      body: JSON.stringify({
        type: 'INVALID',
        amountRp: 10_000,
        note: 'Test',
      }),
    });
    expect(badMoveTypeRes.status).toBe(400);

    const badMoveAmountRes = await app.request('/api/shifts/cash-movement', {
      method: 'POST',
      headers: authHeaders(cashierToken),
      body: JSON.stringify({
        type: 'CASH_IN',
        amountRp: 100.5,
        note: 'Pecahan',
      }),
    });
    expect(badMoveAmountRes.status).toBe(400);

    // Record valid cash movement
    const moveRes = await app.request('/api/shifts/cash-movement', {
      method: 'POST',
      headers: authHeaders(cashierToken),
      body: JSON.stringify({
        type: 'CASH_OUT',
        amountRp: 25_000,
        note: 'Beli galon air',
      }),
    });
    expect(moveRes.status).toBe(201);
    const moveBody = (await moveRes.json()) as {
      movement: { type: string; amountRp: number; note: string };
      summary: { expectedCashRp: number; cashOutRp: number };
    };
    expect(moveBody.movement.type).toBe('CASH_OUT');
    expect(moveBody.summary.expectedCashRp).toBe(175_000);
    expect(moveBody.summary.cashOutRp).toBe(25_000);

    // GET active returns shift, summary, and cashMovements
    const activeRes = await app.request('/api/shifts/active', {
      headers: authHeaders(ownerToken),
    });
    expect(activeRes.status).toBe(200);
    const activeBody = (await activeRes.json()) as {
      shift: { id: string };
      summary: { expectedCashRp: number };
      cashMovements: Array<{ note: string; userName: string }>;
    };
    expect(activeBody.shift.id).toBe(openBody.shift.id);
    expect(activeBody.summary.expectedCashRp).toBe(175_000);
    expect(activeBody.cashMovements).toHaveLength(1);
    expect(activeBody.cashMovements[0].note).toBe('Beli galon air');
    expect(activeBody.cashMovements[0].userName).toBe('Kasir Budi');

    // Close shift
    const closeRes = await app.request('/api/shifts/close', {
      method: 'POST',
      headers: authHeaders(ownerToken),
      body: JSON.stringify({ actualCashRp: 180_000, notes: 'Selisih lebih' }),
    });
    expect(closeRes.status).toBe(200);
    const closeBody = (await closeRes.json()) as {
      shift: {
        status: string;
        expectedCashRp: number;
        actualCashRp: number;
        varianceRp: number;
      };
    };
    expect(closeBody.shift.status).toBe('CLOSED');
    expect(closeBody.shift.expectedCashRp).toBe(175_000);
    expect(closeBody.shift.actualCashRp).toBe(180_000);
    expect(closeBody.shift.varianceRp).toBe(5_000);

    // Invalid history limit returns 400
    const badLimitRes = await app.request('/api/shifts/history?limit=abc', {
      headers: authHeaders(ownerToken),
    });
    expect(badLimitRes.status).toBe(400);

    // History returns closed shift scoped to outlet
    const historyRes = await app.request('/api/shifts/history?limit=10', {
      headers: authHeaders(cashierToken),
    });
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as {
      shifts: Array<{ id: string; varianceRp: number }>;
    };
    expect(historyBody.shifts).toHaveLength(1);
    expect(historyBody.shifts[0].id).toBe(openBody.shift.id);
    expect(historyBody.shifts[0].varianceRp).toBe(5_000);

    // Other outlet history stays empty
    const otherHistoryRes = await app.request('/api/shifts/history', {
      headers: authHeaders(otherOwnerToken),
    });
    expect(otherHistoryRes.status).toBe(200);
    expect(
      ((await otherHistoryRes.json()) as { shifts: unknown[] }).shifts,
    ).toHaveLength(0);
  });
});
