import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/client';

export type ShiftStatus = 'OPEN' | 'CLOSED';
export type CashMovementType = 'CASH_IN' | 'CASH_OUT';
type DbCashMovementType = 'IN' | 'OUT';

export class ShiftError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  readonly code: string;
  readonly userMessage: string;

  constructor(
    status: 400 | 403 | 404 | 409,
    code: string,
    userMessage: string,
    technicalMessage?: string,
  ) {
    super(technicalMessage ?? userMessage);
    this.name = 'ShiftError';
    this.status = status;
    this.code = code;
    this.userMessage = userMessage;
  }
}

export interface Shift {
  id: string;
  outletId: string;
  openedByUserId: string;
  closedByUserId: string | null;
  openingCashRp: number;
  expectedCashRp: number | null;
  actualCashRp: number | null;
  varianceRp: number | null;
  notes: string;
  status: ShiftStatus;
  openedAt: string;
  closedAt: string | null;
}

export interface ShiftCashBreakdown {
  openingCashRp: number;
  cashSalesRp: number;
  cashInRp: number;
  cashOutRp: number;
  cashRefundsRp: number;
  expectedCashRp: number;
}

export interface ShiftSummary
  extends Omit<Shift, 'expectedCashRp'>,
    ShiftCashBreakdown {
  openedByName: string | null;
  closedByName: string | null;
}

export interface CashMovement {
  id: string;
  outletId: string;
  shiftId: string;
  userId: string;
  userName: string | null;
  type: CashMovementType;
  amountRp: number;
  note: string;
  createdAt: string;
}

export interface RecordCashMovementInput {
  type: CashMovementType;
  amountRp: number;
  note: string;
}

interface ShiftRow {
  id: string;
  outlet_id: string;
  opened_by_user_id: string;
  closed_by_user_id: string | null;
  opening_cash: number;
  expected_cash: number | null;
  actual_cash: number | null;
  variance: number | null;
  notes: string;
  status: ShiftStatus;
  opened_at: string;
  closed_at: string | null;
}

interface ShiftWithUsersRow extends ShiftRow {
  opened_by_name: string | null;
  closed_by_name: string | null;
}

interface CashMovementWithUserRow {
  id: string;
  outlet_id: string;
  shift_id: string;
  user_id: string;
  user_name: string | null;
  movement_type: DbCashMovementType;
  amount: number;
  reason: string;
  created_at: string;
}

function toDbMovementType(type: CashMovementType): DbCashMovementType {
  return type === 'CASH_IN' ? 'IN' : 'OUT';
}

function fromDbMovementType(type: DbCashMovementType): CashMovementType {
  return type === 'IN' ? 'CASH_IN' : 'CASH_OUT';
}

function toShift(row: ShiftRow): Shift {
  return {
    id: row.id,
    outletId: row.outlet_id,
    openedByUserId: row.opened_by_user_id,
    closedByUserId: row.closed_by_user_id,
    openingCashRp: row.opening_cash,
    expectedCashRp: row.expected_cash,
    actualCashRp: row.actual_cash,
    varianceRp: row.variance,
    notes: row.notes,
    status: row.status,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
  };
}

function toCashMovement(row: CashMovementWithUserRow): CashMovement {
  return {
    id: row.id,
    outletId: row.outlet_id,
    shiftId: row.shift_id,
    userId: row.user_id,
    userName: row.user_name,
    type: fromDbMovementType(row.movement_type),
    amountRp: row.amount,
    note: row.reason,
    createdAt: row.created_at,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

function requireOutletUser(
  db: DatabaseSync,
  outletId: string,
  userId: string,
): void {
  const row = db
    .prepare('SELECT id FROM users WHERE id = ? AND outlet_id = ?')
    .get(userId, outletId) as { id: string } | undefined;
  if (!row) {
    throw new ShiftError(
      404,
      'USER_NOT_FOUND',
      'Pengguna tidak ditemukan pada outlet ini.',
      'USER_NOT_FOUND: Pengguna tidak ditemukan pada outlet ini.',
    );
  }
}

function getActiveShiftRow(
  db: DatabaseSync,
  outletId: string,
): ShiftRow | undefined {
  return db
    .prepare(
      `SELECT * FROM shifts
       WHERE outlet_id = ? AND status = 'OPEN'
       LIMIT 1`,
    )
    .get(outletId) as ShiftRow | undefined;
}

function requireActiveShiftRow(db: DatabaseSync, outletId: string): ShiftRow {
  const row = getActiveShiftRow(db, outletId);
  if (!row) {
    throw new ShiftError(
      409,
      'NO_ACTIVE_SHIFT',
      'Tidak ada shift aktif saat ini. Buka shift terlebih dahulu.',
      'NO_ACTIVE_SHIFT: Tidak ada shift aktif saat ini.',
    );
  }
  return row;
}

function computeBreakdownForRow(
  db: DatabaseSync,
  outletId: string,
  shiftId: string,
  openingCashRp: number,
): ShiftCashBreakdown {
  const salesRow = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS total
       FROM payments p
       INNER JOIN orders o ON o.id = p.order_id
       WHERE p.outlet_id = ?
         AND o.outlet_id = ?
         AND o.shift_id = ?
         AND p.method = 'CASH'
         AND p.status = 'PAID'`,
    )
    .get(outletId, outletId, shiftId) as { total: number };

  const movementsRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN movement_type = 'IN' THEN amount ELSE 0 END), 0) AS cash_in,
         COALESCE(SUM(CASE WHEN movement_type = 'OUT' THEN amount ELSE 0 END), 0) AS cash_out
       FROM cash_movements
       WHERE outlet_id = ? AND shift_id = ?`,
    )
    .get(outletId, shiftId) as { cash_in: number; cash_out: number };

  const refundsRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM refunds
       WHERE outlet_id = ?
         AND refund_shift_id = ?
         AND refund_method = 'CASH'`,
    )
    .get(outletId, shiftId) as { total: number };

  const cashSalesRp = salesRow.total;
  const cashInRp = movementsRow.cash_in;
  const cashOutRp = movementsRow.cash_out;
  const cashRefundsRp = refundsRow.total;
  const expectedCashRp =
    openingCashRp + cashSalesRp + cashInRp - cashOutRp - cashRefundsRp;

  return {
    openingCashRp,
    cashSalesRp,
    cashInRp,
    cashOutRp,
    cashRefundsRp,
    expectedCashRp,
  };
}

function buildShiftSummary(
  db: DatabaseSync,
  row: ShiftWithUsersRow,
): ShiftSummary {
  const breakdown = computeBreakdownForRow(
    db,
    row.outlet_id,
    row.id,
    row.opening_cash,
  );
  // Closed shifts retain their persisted expected_cash snapshot for immutability (RF-2.3).
  const expectedCashRp =
    row.status === 'CLOSED' && row.expected_cash !== null
      ? row.expected_cash
      : breakdown.expectedCashRp;

  return {
    ...toShift(row),
    ...breakdown,
    expectedCashRp,
    openedByName: row.opened_by_name,
    closedByName: row.closed_by_name,
  };
}

export function getActiveShift(
  db: DatabaseSync,
  outletId: string,
): Shift | null {
  const row = getActiveShiftRow(db, outletId);
  return row ? toShift(row) : null;
}

export function listCashMovements(
  db: DatabaseSync,
  outletId: string,
  shiftId: string,
): CashMovement[] {
  const rows = db
    .prepare(
      `SELECT
         cm.id, cm.outlet_id, cm.shift_id, cm.user_id,
         u.name AS user_name,
         cm.movement_type, cm.amount, cm.reason, cm.created_at
       FROM cash_movements cm
       LEFT JOIN users u ON u.id = cm.user_id
       WHERE cm.outlet_id = ? AND cm.shift_id = ?
       ORDER BY cm.created_at ASC, cm.rowid ASC`,
    )
    .all(outletId, shiftId) as unknown as CashMovementWithUserRow[];

  return rows.map(toCashMovement);
}

export function calculateShiftExpectedCash(
  db: DatabaseSync,
  shiftId: string,
  outletId?: string,
): ShiftCashBreakdown {
  const row = (
    outletId !== undefined
      ? db
          .prepare(
            'SELECT id, outlet_id, opening_cash FROM shifts WHERE id = ? AND outlet_id = ?',
          )
          .get(shiftId, outletId)
      : db
          .prepare(
            'SELECT id, outlet_id, opening_cash FROM shifts WHERE id = ?',
          )
          .get(shiftId)
  ) as { id: string; outlet_id: string; opening_cash: number } | undefined;

  if (!row) {
    throw new ShiftError(
      404,
      'SHIFT_NOT_FOUND',
      'Shift tidak ditemukan.',
      'SHIFT_NOT_FOUND: Shift tidak ditemukan.',
    );
  }

  return computeBreakdownForRow(db, row.outlet_id, row.id, row.opening_cash);
}

export function getShiftSummary(
  db: DatabaseSync,
  outletId: string,
  shiftId: string,
): ShiftSummary {
  const row = db
    .prepare(
      `SELECT
         s.*,
         ou.name AS opened_by_name,
         cu.name AS closed_by_name
       FROM shifts s
       LEFT JOIN users ou ON ou.id = s.opened_by_user_id
       LEFT JOIN users cu ON cu.id = s.closed_by_user_id
       WHERE s.id = ? AND s.outlet_id = ?`,
    )
    .get(shiftId, outletId) as unknown as ShiftWithUsersRow | undefined;

  if (!row) {
    throw new ShiftError(
      404,
      'SHIFT_NOT_FOUND',
      'Shift tidak ditemukan.',
      'SHIFT_NOT_FOUND: Shift tidak ditemukan.',
    );
  }

  return buildShiftSummary(db, row);
}

export function openShift(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  openingCashRp: number,
): Shift {
  return withTransaction(db, () => {
    if (!Number.isInteger(openingCashRp) || openingCashRp < 0) {
      throw new ShiftError(
        400,
        'VALIDATION_ERROR',
        'Kas awal harus berupa bilangan bulat Rupiah dan tidak boleh negatif.',
      );
    }

    requireOutletUser(db, outletId, userId);

    const existing = getActiveShiftRow(db, outletId);
    if (existing) {
      throw new ShiftError(
        409,
        'SHIFT_ALREADY_OPEN',
        'Masih ada shift yang sedang aktif di outlet ini. Tutup shift aktif terlebih dahulu.',
        'SHIFT_ALREADY_OPEN: Masih ada shift yang sedang aktif di outlet ini.',
      );
    }

    const id = randomUUID();
    try {
      db.prepare(
        `INSERT INTO shifts (
           id, outlet_id, opened_by_user_id, opening_cash, notes, status, opened_at
         ) VALUES (?, ?, ?, ?, '', 'OPEN', datetime('now'))`,
      ).run(id, outletId, userId, openingCashRp);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ShiftError(
          409,
          'SHIFT_ALREADY_OPEN',
          'Masih ada shift yang sedang aktif di outlet ini. Tutup shift aktif terlebih dahulu.',
          'SHIFT_ALREADY_OPEN: Masih ada shift yang sedang aktif di outlet ini.',
        );
      }
      throw err;
    }

    const created = db
      .prepare('SELECT * FROM shifts WHERE id = ? AND outlet_id = ?')
      .get(id, outletId) as unknown as ShiftRow;
    return toShift(created);
  });
}

export function recordCashMovement(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  input: RecordCashMovementInput,
): CashMovement {
  return withTransaction(db, () => {
    if (input.type !== 'CASH_IN' && input.type !== 'CASH_OUT') {
      throw new ShiftError(
        400,
        'VALIDATION_ERROR',
        'Tipe kas harus Kas Masuk (CASH_IN) atau Kas Keluar (CASH_OUT).',
      );
    }
    if (!Number.isInteger(input.amountRp) || input.amountRp <= 0) {
      throw new ShiftError(
        400,
        'VALIDATION_ERROR',
        'Nominal kas harus berupa bilangan bulat Rupiah lebih dari 0.',
      );
    }
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (!note) {
      throw new ShiftError(
        400,
        'VALIDATION_ERROR',
        'Catatan kas wajib diisi.',
      );
    }
    if (note.length > 240) {
      throw new ShiftError(
        400,
        'VALIDATION_ERROR',
        'Catatan kas maksimal 240 karakter.',
      );
    }

    requireOutletUser(db, outletId, userId);
    const activeShift = requireActiveShiftRow(db, outletId);

    const id = randomUUID();
    db.prepare(
      `INSERT INTO cash_movements (
         id, outlet_id, shift_id, user_id, movement_type, amount, reason, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    ).run(
      id,
      outletId,
      activeShift.id,
      userId,
      toDbMovementType(input.type),
      input.amountRp,
      note,
    );

    const row = db
      .prepare(
        `SELECT
           cm.id, cm.outlet_id, cm.shift_id, cm.user_id,
           u.name AS user_name,
           cm.movement_type, cm.amount, cm.reason, cm.created_at
         FROM cash_movements cm
         LEFT JOIN users u ON u.id = cm.user_id
         WHERE cm.id = ? AND cm.outlet_id = ?`,
      )
      .get(id, outletId) as unknown as CashMovementWithUserRow;

    return toCashMovement(row);
  });
}

export function closeShift(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  actualCashRp: number,
  notes?: string,
): ShiftSummary {
  return withTransaction(db, () => {
    if (!Number.isInteger(actualCashRp) || actualCashRp < 0) {
      throw new ShiftError(
        400,
        'VALIDATION_ERROR',
        'Kas fisik harus berupa bilangan bulat Rupiah dan tidak boleh negatif.',
      );
    }

    requireOutletUser(db, outletId, userId);
    const activeShift = requireActiveShiftRow(db, outletId);
    const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

    const breakdown = computeBreakdownForRow(
      db,
      outletId,
      activeShift.id,
      activeShift.opening_cash,
    );
    const varianceRp = actualCashRp - breakdown.expectedCashRp;

    const updateResult = db
      .prepare(
        `UPDATE shifts
         SET closed_by_user_id = ?,
             expected_cash = ?,
             actual_cash = ?,
             variance = ?,
             notes = ?,
             status = 'CLOSED',
             closed_at = datetime('now')
         WHERE id = ? AND outlet_id = ? AND status = 'OPEN'`,
      )
      .run(
        userId,
        breakdown.expectedCashRp,
        actualCashRp,
        varianceRp,
        cleanNotes,
        activeShift.id,
        outletId,
      );

    if (updateResult.changes !== 1) {
      throw new ShiftError(
        409,
        'NO_ACTIVE_SHIFT',
        'Tidak ada shift aktif saat ini. Buka shift terlebih dahulu.',
        'NO_ACTIVE_SHIFT: Tidak ada shift aktif saat ini.',
      );
    }

    const summary = getShiftSummary(db, outletId, activeShift.id);

    const printPayload = {
      shiftId: summary.id,
      outletId: summary.outletId,
      openedByUserId: summary.openedByUserId,
      openedByName: summary.openedByName,
      closedByUserId: summary.closedByUserId,
      closedByName: summary.closedByName,
      openedAt: summary.openedAt,
      closedAt: summary.closedAt,
      openingCashRp: summary.openingCashRp,
      cashSalesRp: summary.cashSalesRp,
      cashInRp: summary.cashInRp,
      cashOutRp: summary.cashOutRp,
      cashRefundsRp: summary.cashRefundsRp,
      expectedCashRp: summary.expectedCashRp,
      actualCashRp: summary.actualCashRp,
      varianceRp: summary.varianceRp,
      notes: summary.notes,
    };

    db.prepare(
      `INSERT INTO print_jobs (
         id, outlet_id, order_id, shift_id, target, payload_json, status, attempts
       ) VALUES (?, ?, NULL, ?, 'SHIFT_SUMMARY', ?, 'PENDING', 0)`,
    ).run(randomUUID(), outletId, summary.id, JSON.stringify(printPayload));

    return summary;
  });
}

export function listShiftHistory(
  db: DatabaseSync,
  outletId: string,
  limit = 50,
): ShiftSummary[] {
  const safeLimit =
    Number.isFinite(limit) && limit > 0
      ? Math.min(Math.max(Math.trunc(limit), 1), 200)
      : 50;

  const rows = db
    .prepare(
      `SELECT
         s.*,
         ou.name AS opened_by_name,
         cu.name AS closed_by_name
       FROM shifts s
       LEFT JOIN users ou ON ou.id = s.opened_by_user_id
       LEFT JOIN users cu ON cu.id = s.closed_by_user_id
       WHERE s.outlet_id = ?
       ORDER BY s.opened_at DESC, s.rowid DESC
       LIMIT ?`,
    )
    .all(outletId, safeLimit) as unknown as ShiftWithUsersRow[];

  return rows.map((row) => buildShiftSummary(db, row));
}
