import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { afterCommit, withTransaction } from '../db/client';
import { getRealtimeHub, type RealtimeHub } from '../realtime/hub';

export const QR_PAYMENT_WINDOW_MS = 15 * 60 * 1000;

const DEFAULT_QR_EXPIRY_REASON = 'Waktu pembayaran habis (15 menit).';

const VALID_PAYMENT_STATUSES = new Set<PaymentStatusValue>([
  'PENDING',
  'PAID',
  'FAILED',
  'CANCELLED',
]);

export type PaymentStatusValue = 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';

export interface CreatePaymentContext {
  orderId: string;
  orderNumber: string;
  totalRp: number;
  staticQrisUrl?: string | null;
  paymentId?: string;
  nowMs?: number;
  db?: DatabaseSync;
  outletId?: string;
}

export interface PaymentInstruction {
  providerCode: string;
  paymentId: string;
  orderId: string;
  orderNumber: string;
  totalRp: number;
  staticQrisUrl: string | null;
  expiresAtMs: number;
  expiresAtIso: string;
  isDemo: boolean;
}

export interface ConfirmManualPaymentContext {
  paymentId?: string;
  orderId: string;
  outletId?: string;
  confirmedByUserId: string;
  referenceNo?: string | null;
  db?: DatabaseSync;
  nowIso?: string;
}

export interface PaymentResult {
  ok: boolean;
  providerCode: string;
  paymentId: string;
  orderId: string;
  status: PaymentStatusValue;
  paidAtIso: string | null;
  referenceNo: string | null;
  isDemo: boolean;
}

export interface PaymentStatus {
  providerCode: string;
  paymentId: string;
  orderId: string | null;
  status: PaymentStatusValue | 'NOT_FOUND';
  amountRp: number | null;
  paidAtIso: string | null;
}

export interface PaymentProviderOptions {
  db?: DatabaseSync;
  outletId?: string;
  statusMap?: ReadonlyMap<string, PaymentStatus>;
}

export interface OutletPaymentConfig {
  demoPaymentEnabled?: boolean;
  demo_payment_enabled?: number | boolean;
  db?: DatabaseSync;
  outletId?: string;
}

export interface PaymentProvider {
  readonly code: string;
  createPayment(ctx: CreatePaymentContext): Promise<PaymentInstruction>;
  confirmManual?(ctx: ConfirmManualPaymentContext): Promise<PaymentResult>;
  handleWebhook?(
    payload: unknown,
    headers: Record<string, string | undefined>,
  ): Promise<PaymentResult>;
  getStatus(paymentId: string): Promise<PaymentStatus>;
}

export class PaymentProviderError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409;
  readonly code: string;
  readonly userMessage: string;

  constructor(
    status: 400 | 401 | 403 | 404 | 409,
    code: string,
    userMessage: string,
    technicalMessage?: string,
  ) {
    super(technicalMessage ?? userMessage);
    this.name = 'PaymentProviderError';
    this.status = status;
    this.code = code;
    this.userMessage = userMessage;
  }
}

interface PaymentRow {
  id: string;
  order_id: string;
  provider: string;
  status: PaymentStatusValue;
  amount: number;
  paid_at: string;
}

interface CandidateQrOrderRow {
  id: string;
  order_number: string;
  reject_reason: string | null;
  expires_at: string | null;
}

interface UpdatedOrderMetaRow {
  reject_reason: string | null;
  updated_at: string;
}

/**
 * Parse ISO 8601 UTC or SQLite `datetime('now')` UTC strings into epoch ms.
 * Space-separated timestamps without an offset are normalized as UTC.
 */
export function parseUtcTimestampMs(
  value: string | null | undefined,
): number | null {
  if (!value || typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let normalized = trimmed;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)) {
    normalized = `${trimmed.replace(' ', 'T')}Z`;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)) {
    normalized = `${trimmed}Z`;
  }

  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildPaymentInstruction(
  providerCode: string,
  isDemo: boolean,
  ctx: CreatePaymentContext,
): PaymentInstruction {
  if (!ctx.orderId || ctx.orderId.trim().length === 0) {
    throw new PaymentProviderError(
      400,
      'VALIDATION_ERROR',
      'ID pesanan wajib diisi untuk membuat instruksi pembayaran.',
    );
  }
  if (!ctx.orderNumber || ctx.orderNumber.trim().length === 0) {
    throw new PaymentProviderError(
      400,
      'VALIDATION_ERROR',
      'Nomor pesanan wajib diisi untuk membuat instruksi pembayaran.',
    );
  }
  if (!Number.isSafeInteger(ctx.totalRp) || ctx.totalRp < 0) {
    throw new PaymentProviderError(
      400,
      'VALIDATION_ERROR',
      'Total pembayaran harus berupa bilangan bulat Rupiah yang valid.',
    );
  }

  const nowMs = ctx.nowMs ?? Date.now();
  if (!Number.isFinite(nowMs)) {
    throw new PaymentProviderError(
      400,
      'VALIDATION_ERROR',
      'Timestamp pembayaran tidak valid.',
    );
  }

  const expiresAtMs = nowMs + QR_PAYMENT_WINDOW_MS;
  return {
    providerCode,
    paymentId: ctx.paymentId ?? randomUUID(),
    orderId: ctx.orderId,
    orderNumber: ctx.orderNumber,
    totalRp: ctx.totalRp,
    staticQrisUrl: ctx.staticQrisUrl ?? null,
    expiresAtMs,
    expiresAtIso: new Date(expiresAtMs).toISOString(),
    isDemo,
  };
}

function updatePendingPaymentInDb(
  db: DatabaseSync,
  params: {
    outletId?: string;
    paymentId: string;
    orderId: string;
    status: PaymentStatusValue;
    confirmedByUserId?: string | null;
    referenceNo?: string | null;
    paidAtIso?: string | null;
  },
): void {
  const paidAtValue =
    params.status === 'PAID'
      ? (params.paidAtIso ?? new Date().toISOString())
      : null;
  const outletClause = params.outletId ? 'outlet_id = ? AND ' : '';
  const outletArgs = params.outletId ? [params.outletId] : [];

  const byId = db
    .prepare(
      `UPDATE payments
       SET status = ?,
           confirmed_by_user_id = COALESCE(?, confirmed_by_user_id),
           reference_no = COALESCE(?, reference_no),
           paid_at = COALESCE(?, paid_at)
       WHERE ${outletClause}(id = ? OR provider_ref = ?) AND status = 'PENDING'`,
    )
    .run(
      params.status,
      params.confirmedByUserId ?? null,
      params.referenceNo ?? null,
      paidAtValue,
      ...outletArgs,
      params.paymentId,
      params.paymentId,
    );

  if (byId.changes === 0) {
    db.prepare(
      `UPDATE payments
       SET status = ?,
           confirmed_by_user_id = COALESCE(?, confirmed_by_user_id),
           reference_no = COALESCE(?, reference_no),
           paid_at = COALESCE(?, paid_at)
       WHERE ${outletClause}order_id = ? AND status = 'PENDING'`,
    ).run(
      params.status,
      params.confirmedByUserId ?? null,
      params.referenceNo ?? null,
      paidAtValue,
      ...outletArgs,
      params.orderId,
    );
  }
}

function confirmManualPayment(
  providerCode: string,
  isDemo: boolean,
  options: PaymentProviderOptions,
  ctx: ConfirmManualPaymentContext,
): PaymentResult {
  if (!ctx.orderId || ctx.orderId.trim().length === 0) {
    throw new PaymentProviderError(
      400,
      'VALIDATION_ERROR',
      'ID pesanan wajib diisi untuk konfirmasi pembayaran.',
    );
  }
  if (!ctx.confirmedByUserId || ctx.confirmedByUserId.trim().length === 0) {
    throw new PaymentProviderError(
      400,
      'VALIDATION_ERROR',
      'ID pengguna kasir wajib diisi untuk konfirmasi pembayaran.',
    );
  }

  const paymentId = ctx.paymentId ?? randomUUID();
  const paidAtIso = ctx.nowIso ?? new Date().toISOString();
  const db = ctx.db ?? options.db;
  const outletId = ctx.outletId ?? options.outletId;

  if (db) {
    updatePendingPaymentInDb(db, {
      outletId,
      paymentId,
      orderId: ctx.orderId,
      status: 'PAID',
      confirmedByUserId: ctx.confirmedByUserId,
      referenceNo: ctx.referenceNo ?? null,
      paidAtIso,
    });
  }

  return {
    ok: true,
    providerCode,
    paymentId,
    orderId: ctx.orderId,
    status: 'PAID',
    paidAtIso,
    referenceNo: ctx.referenceNo ?? null,
    isDemo,
  };
}

function lookupPaymentStatus(
  providerCode: string,
  paymentId: string,
  options: PaymentProviderOptions,
): PaymentStatus {
  if (!paymentId || paymentId.trim().length === 0) {
    throw new PaymentProviderError(
      400,
      'VALIDATION_ERROR',
      'ID pembayaran wajib diisi.',
    );
  }

  const mapped = options.statusMap?.get(paymentId);
  if (mapped) {
    return mapped;
  }

  if (options.db) {
    const outletClause = options.outletId ? 'outlet_id = ? AND ' : '';
    const outletArgs = options.outletId ? [options.outletId] : [];
    const row = options.db
      .prepare(
        `SELECT id, order_id, provider, status, amount, paid_at
         FROM payments
         WHERE ${outletClause}(id = ? OR provider_ref = ?)
         ORDER BY created_at DESC
         LIMIT 1`,
      )
      .get(...outletArgs, paymentId, paymentId) as PaymentRow | undefined;

    if (row) {
      return {
        providerCode: row.provider || providerCode,
        paymentId: row.id,
        orderId: row.order_id,
        status: row.status,
        amountRp: row.amount,
        paidAtIso: row.paid_at,
      };
    }
  }

  return {
    providerCode,
    paymentId,
    orderId: null,
    status: 'NOT_FOUND',
    amountRp: null,
    paidAtIso: null,
  };
}

/**
 * Phase 1 default QRIS adapter: displays the outlet's static QRIS image and
 * exact total for a 15-minute window, relying on cashier manual confirmation.
 */
export class ManualQrisProvider implements PaymentProvider {
  readonly code = 'MANUAL_QRIS';
  private readonly options: PaymentProviderOptions;

  constructor(options: PaymentProviderOptions = {}) {
    this.options = options;
  }

  async createPayment(ctx: CreatePaymentContext): Promise<PaymentInstruction> {
    return buildPaymentInstruction(this.code, false, ctx);
  }

  async confirmManual(
    ctx: ConfirmManualPaymentContext,
  ): Promise<PaymentResult> {
    return confirmManualPayment(this.code, false, this.options, ctx);
  }

  async getStatus(paymentId: string): Promise<PaymentStatus> {
    return lookupPaymentStatus(this.code, paymentId, this.options);
  }
}

/**
 * Development/demo payment adapter supporting instant simulated webhook
 * settlement in addition to manual confirmation.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly code = 'MOCK';
  private readonly options: PaymentProviderOptions;

  constructor(options: PaymentProviderOptions = {}) {
    this.options = options;
  }

  async createPayment(ctx: CreatePaymentContext): Promise<PaymentInstruction> {
    return buildPaymentInstruction(this.code, true, ctx);
  }

  async confirmManual(
    ctx: ConfirmManualPaymentContext,
  ): Promise<PaymentResult> {
    return confirmManualPayment(this.code, true, this.options, ctx);
  }

  async handleWebhook(
    payload: unknown,
    headers: Record<string, string | undefined>,
  ): Promise<PaymentResult> {
    const signature =
      headers['x-mock-signature'] ?? headers['X-Mock-Signature'];
    if (signature === 'invalid') {
      throw new PaymentProviderError(
        401,
        'INVALID_WEBHOOK_SIGNATURE',
        'Tanda tangan webhook simulasi tidak valid.',
      );
    }

    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new PaymentProviderError(
        400,
        'INVALID_WEBHOOK_PAYLOAD',
        'Payload webhook simulasi harus berupa objek JSON.',
      );
    }

    const body = payload as Record<string, unknown>;
    const orderId = body.orderId;
    if (typeof orderId !== 'string' || orderId.trim().length === 0) {
      throw new PaymentProviderError(
        400,
        'INVALID_WEBHOOK_PAYLOAD',
        'Payload webhook simulasi wajib menyertakan orderId.',
      );
    }

    const rawStatus = body.status ?? 'PAID';
    if (
      typeof rawStatus !== 'string' ||
      !VALID_PAYMENT_STATUSES.has(rawStatus as PaymentStatusValue)
    ) {
      throw new PaymentProviderError(
        400,
        'INVALID_WEBHOOK_PAYLOAD',
        'Status pembayaran pada webhook simulasi tidak valid.',
      );
    }
    const status = rawStatus as PaymentStatusValue;

    if (
      body.amountRp !== undefined &&
      (!Number.isSafeInteger(body.amountRp) || (body.amountRp as number) <= 0)
    ) {
      throw new PaymentProviderError(
        400,
        'INVALID_WEBHOOK_PAYLOAD',
        'Nominal amountRp pada webhook simulasi harus bilangan bulat positif.',
      );
    }

    if (
      body.paymentId !== undefined &&
      (typeof body.paymentId !== 'string' || body.paymentId.trim().length === 0)
    ) {
      throw new PaymentProviderError(
        400,
        'INVALID_WEBHOOK_PAYLOAD',
        'paymentId pada webhook simulasi harus berupa string non-kosong.',
      );
    }

    if (
      body.referenceNo !== undefined &&
      body.referenceNo !== null &&
      typeof body.referenceNo !== 'string'
    ) {
      throw new PaymentProviderError(
        400,
        'INVALID_WEBHOOK_PAYLOAD',
        'referenceNo pada webhook simulasi harus berupa string atau null.',
      );
    }

    if (
      body.paidAtIso !== undefined &&
      (typeof body.paidAtIso !== 'string' ||
        parseUtcTimestampMs(body.paidAtIso) === null)
    ) {
      throw new PaymentProviderError(
        400,
        'INVALID_WEBHOOK_PAYLOAD',
        'paidAtIso pada webhook simulasi tidak valid.',
      );
    }

    const paymentId = (body.paymentId as string | undefined) ?? randomUUID();
    const referenceNo = (body.referenceNo as string | null | undefined) ?? null;
    const paidAtIso =
      status === 'PAID'
        ? ((body.paidAtIso as string | undefined) ?? new Date().toISOString())
        : null;

    if (this.options.db) {
      updatePendingPaymentInDb(this.options.db, {
        outletId: this.options.outletId,
        paymentId,
        orderId,
        status,
        referenceNo,
        paidAtIso,
      });
    }

    return {
      ok: status === 'PAID',
      providerCode: this.code,
      paymentId,
      orderId,
      status,
      paidAtIso,
      referenceNo,
      isDemo: true,
    };
  }

  async getStatus(paymentId: string): Promise<PaymentStatus> {
    return lookupPaymentStatus(this.code, paymentId, this.options);
  }
}

/**
 * Selects the outlet's configured payment adapter (`MockPaymentProvider` when
 * demo simulation is enabled, otherwise `ManualQrisProvider`).
 */
export function getPaymentProvider(
  outletConfig: OutletPaymentConfig,
  options?: PaymentProviderOptions,
): PaymentProvider {
  const demoFlag =
    outletConfig.demoPaymentEnabled ?? outletConfig.demo_payment_enabled;
  const isDemo = demoFlag === true || demoFlag === 1;
  const resolvedOptions: PaymentProviderOptions = {
    db: options?.db ?? outletConfig.db,
    outletId: options?.outletId ?? outletConfig.outletId,
    statusMap: options?.statusMap,
  };
  return isDemo
    ? new MockPaymentProvider(resolvedOptions)
    : new ManualQrisProvider(resolvedOptions);
}

/**
 * Cancels stale QR orders (`AWAITING_PAYMENT` / `AWAITING_VERIFICATION`) whose
 * `expires_at` is at or before `nowIso` without modifying stock, and publishes
 * `order.updated` to `order:<orderId>` and `pos` after commit.
 */
export function expireStaleQrOrders(
  db: DatabaseSync,
  outletId: string,
  hub?: RealtimeHub | null,
  nowIso?: string,
): string[] {
  const nowMs = nowIso !== undefined ? parseUtcTimestampMs(nowIso) : Date.now();
  if (nowMs === null) {
    throw new PaymentProviderError(
      400,
      'VALIDATION_ERROR',
      'Timestamp nowIso tidak valid.',
    );
  }

  return withTransaction(db, () => {
    const candidates = db
      .prepare(
        `SELECT id, order_number, reject_reason, expires_at
         FROM orders
         WHERE outlet_id = ?
           AND source = 'QR'
           AND status IN ('AWAITING_PAYMENT', 'AWAITING_VERIFICATION')
           AND expires_at IS NOT NULL`,
      )
      .all(outletId) as unknown as CandidateQrOrderRow[];

    const stale = candidates.filter((row) => {
      const expiresAtMs = parseUtcTimestampMs(row.expires_at);
      return expiresAtMs !== null && expiresAtMs <= nowMs;
    });

    if (stale.length === 0) {
      return [];
    }

    const cancelOrder = db.prepare(
      `UPDATE orders
       SET status = 'CANCELLED',
           reject_reason = COALESCE(NULLIF(reject_reason, ''), ?),
           updated_at = datetime('now')
       WHERE id = ?
         AND outlet_id = ?
         AND source = 'QR'
         AND status IN ('AWAITING_PAYMENT', 'AWAITING_VERIFICATION')`,
    );
    const readOrderMeta = db.prepare(
      `SELECT reject_reason, updated_at
       FROM orders
       WHERE id = ? AND outlet_id = ?`,
    );
    const cancelPendingPayments = db.prepare(
      `UPDATE payments
       SET status = 'CANCELLED'
       WHERE outlet_id = ? AND order_id = ? AND status = 'PENDING'`,
    );

    const expiredEvents: Array<{
      orderId: string;
      orderNumber: string;
      reason: string;
      updatedAt: string;
    }> = [];

    for (const row of stale) {
      const res = cancelOrder.run(DEFAULT_QR_EXPIRY_REASON, row.id, outletId);
      if (res.changes !== 1) {
        continue;
      }
      cancelPendingPayments.run(outletId, row.id);
      const meta = readOrderMeta.get(row.id, outletId) as
        | UpdatedOrderMetaRow
        | undefined;
      expiredEvents.push({
        orderId: row.id,
        orderNumber: row.order_number,
        reason: meta?.reject_reason || DEFAULT_QR_EXPIRY_REASON,
        updatedAt: meta?.updated_at ?? new Date(nowMs).toISOString(),
      });
    }

    if (expiredEvents.length > 0) {
      afterCommit(db, () => {
        const targetHub = hub === undefined ? getRealtimeHub(db) : hub;
        if (!targetHub) {
          return;
        }
        for (const item of expiredEvents) {
          const payload = {
            orderId: item.orderId,
            orderNumber: item.orderNumber,
            status: 'CANCELLED',
            reason: item.reason,
            expired: true,
            updatedAt: item.updatedAt,
          };
          targetHub.publish(
            outletId,
            `order:${item.orderId}`,
            'order.updated',
            payload,
          );
          targetHub.publish(outletId, 'pos', 'order.updated', payload);
        }
      });
    }

    return expiredEvents.map((e) => e.orderId);
  });
}

/**
 * Sweeps stale QR orders across all outlets that currently have pending QR orders.
 */
export function expireStaleQrOrdersAllOutlets(
  db: DatabaseSync,
  hub?: RealtimeHub | null,
  nowIso?: string,
): string[] {
  const outletRows = db
    .prepare(
      `SELECT DISTINCT outlet_id
       FROM orders
       WHERE source = 'QR'
         AND status IN ('AWAITING_PAYMENT', 'AWAITING_VERIFICATION')
         AND expires_at IS NOT NULL`,
    )
    .all() as Array<{ outlet_id: string }>;

  const expiredIds: string[] = [];
  for (const row of outletRows) {
    const expired = expireStaleQrOrders(db, row.outlet_id, hub, nowIso);
    expiredIds.push(...expired);
  }
  return expiredIds;
}
