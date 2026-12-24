import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  createFailedAttemptLimiter,
  getClientKey,
} from '../lib/rateLimit';
import { requireAuth, type AppEnv } from '../middleware/auth';
import { OrderError } from '../services/orderService';
import {
  MAX_PROOF_DATA_URL_LENGTH,
  QrOrderError,
  confirmQrOrderByCashier,
  createQrOrder,
  getPublicQrMenu,
  getPublicQrOrderTracking,
  getQrOrderPaymentProof,
  getQrVerificationQueue,
  markQrOrderSubmitted,
  rejectQrOrderByCashier,
  releaseTable,
  settleQrOrderDemo,
  validateQrCoupon,
} from '../services/qrOrderService';
import { formatZodErrorId } from './catalog';

const DEFAULT_ORDER_MAX_REQUESTS = 10;
const DEFAULT_ORDER_WINDOW_MS = 60_000;
const DEFAULT_COUPON_MAX_REQUESTS = 10;
const DEFAULT_COUPON_WINDOW_MS = 60_000;
const DEFAULT_MARK_PAID_MAX_REQUESTS = 15;
const DEFAULT_MARK_PAID_WINDOW_MS = 60_000;
const DEFAULT_INVALID_TOKEN_MAX_FAILURES = 20;
const DEFAULT_INVALID_TOKEN_WINDOW_MS = 60_000;

const RATE_LIMIT_PUBLIC_MESSAGE =
  'Too many requests. Please try again shortly.';

const DEFAULT_LIMITER_MAX_KEYS = 10_000;

export interface SlidingWindowLimiter {
  consume(key: string): boolean;
  size(): number;
}

export function createSlidingWindowLimiter(
  maxRequests: number,
  windowMs: number,
  maxKeys: number = DEFAULT_LIMITER_MAX_KEYS,
): SlidingWindowLimiter {
  const hits = new Map<string, number[]>();
  let lastSweepAt = Date.now();

  function pruneAll(cutoff: number): void {
    for (const [k, timestamps] of hits) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        hits.delete(k);
      } else {
        hits.set(k, recent);
      }
    }
  }

  return {
    consume(key: string): boolean {
      const now = Date.now();
      const cutoff = now - windowMs;
      if (now - lastSweepAt >= windowMs && hits.size > 0) {
        pruneAll(cutoff);
        lastSweepAt = now;
      }

      const existing = hits.get(key);
      const recent = existing ? existing.filter((ts) => ts > cutoff) : [];
      if (recent.length === 0) {
        hits.delete(key);
      }
      if (recent.length >= maxRequests) {
        hits.set(key, recent);
        return false;
      }

      if (!hits.has(key) && hits.size >= maxKeys) {
        pruneAll(cutoff);
        lastSweepAt = now;
        while (hits.size >= maxKeys) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey === undefined) break;
          hits.delete(oldestKey);
        }
      }

      recent.push(now);
      hits.set(key, recent);
      return true;
    },
    size(): number {
      return hits.size;
    },
  };
}

export interface QrRoutesOptions {
  orderMaxRequests?: number;
  orderWindowMs?: number;
  couponMaxRequests?: number;
  couponWindowMs?: number;
  markPaidMaxRequests?: number;
  markPaidWindowMs?: number;
  invalidTokenMaxFailures?: number;
  invalidTokenWindowMs?: number;
}

const comboSelectionSchema = z.object({
  componentProductId: z
    .string({ message: 'Invalid combo component ID.' })
    .min(1, 'A combo component ID is required.'),
  variantIds: z.array(z.string().min(1)).optional(),
});

const qrOrderItemSchema = z.object({
  productId: z.string().min(1).optional(),
  isCustom: z.boolean().optional(),
  qty: z
    .number({ message: 'The item quantity must be a number.' })
    .int('The item quantity must be a whole number.')
    .positive('The item quantity must be more than 0.'),
  variantIds: z.array(z.string().min(1)).optional(),
  comboSelections: z.array(comboSelectionSchema).optional(),
  notes: z.string().max(300, 'The item note can be at most 300 characters.').optional(),
});

const createQrOrderSchema = z.object({
  qrToken: z.string().optional(),
  customerName: z.string().max(120, 'The customer name can be at most 120 characters.').optional(),
  couponCode: z.string().max(40, 'The coupon code can be at most 40 characters.').nullable().optional(),
  notes: z.string().max(500, 'The order note can be at most 500 characters.').optional(),
  items: z
    .array(qrOrderItemSchema, { message: 'The order item list is required.' })
    .min(1, 'Choose at least 1 item.')
    .max(50, 'An order can have at most 50 item lines.'),
});

const validateCouponSchema = z.object({
  qrToken: z.string().optional(),
  couponCode: z
    .string({ message: 'Enter a coupon code.' })
    .trim()
    .min(1, 'Enter a coupon code.')
    .max(40, 'The coupon code can be at most 40 characters.'),
  items: z
    .array(qrOrderItemSchema, { message: 'The order item list is required.' })
    .min(1, 'Choose at least 1 item.')
    .max(50, 'An order can have at most 50 item lines.'),
});

const markPaidSchema = z.object({
  trackingToken: z.string().optional(),
  paymentProofUrl: z
    .string()
    .max(MAX_PROOF_DATA_URL_LENGTH, 'Ukuran bukti pembayaran terlalu besar.')
    .nullable()
    .optional(),
  simulateDemoPay: z.boolean().optional(),
});

const confirmQrOrderSchema = z.object({
  allowNegativeStock: z.boolean().optional(),
});

const rejectQrOrderSchema = z.object({
  reason: z
    .string({ message: 'Enter a rejection reason.' })
    .trim()
    .min(1, 'Enter a rejection reason.')
    .max(500, 'The rejection reason can be at most 500 characters.'),
});

function redactOrderForRole<
  T extends {
    totalCogsSnapshot?: number;
    items: Array<{ unitCogsSnapshot?: number }>;
  },
>(order: T, role: string) {
  if (role === 'OWNER') {
    return order;
  }
  const { totalCogsSnapshot: _totalCogs, items, ...rest } = order;
  return {
    ...rest,
    items: items.map(({ unitCogsSnapshot: _unitCogs, ...itemRest }) => itemRest),
  };
}

async function readJsonBody(
  c: Context<AppEnv>,
  allowEmpty = false,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const text = await c.req.text();
    if (!text.trim()) {
      if (allowEmpty) {
        return { ok: true, data: {} };
      }
      return {
        ok: false,
        response: c.json(
          { error: 'A JSON body is required.', code: 'INVALID_JSON' },
          400,
        ),
      };
    }
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return {
      ok: false,
      response: c.json(
        { error: 'Invalid JSON format.', code: 'INVALID_JSON' },
        400,
      ),
    };
  }
}

function handleQrError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof QrOrderError || err instanceof OrderError) {
    return c.json(
      {
        error: err.userMessage,
        code: err.code,
        ...(err.details ? { details: err.details } : {}),
      },
      err.status,
    );
  }
  throw err;
}

export function createQrRoutes(options?: QrRoutesOptions): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  const orderLimiter = createSlidingWindowLimiter(
    options?.orderMaxRequests ?? DEFAULT_ORDER_MAX_REQUESTS,
    options?.orderWindowMs ?? DEFAULT_ORDER_WINDOW_MS,
  );
  const couponLimiter = createSlidingWindowLimiter(
    options?.couponMaxRequests ?? DEFAULT_COUPON_MAX_REQUESTS,
    options?.couponWindowMs ?? DEFAULT_COUPON_WINDOW_MS,
  );
  const markPaidLimiter = createSlidingWindowLimiter(
    options?.markPaidMaxRequests ?? DEFAULT_MARK_PAID_MAX_REQUESTS,
    options?.markPaidWindowMs ?? DEFAULT_MARK_PAID_WINDOW_MS,
  );
  const invalidTokenLimiter = createFailedAttemptLimiter(
    options?.invalidTokenMaxFailures ?? DEFAULT_INVALID_TOKEN_MAX_FAILURES,
    options?.invalidTokenWindowMs ?? DEFAULT_INVALID_TOKEN_WINDOW_MS,
  );

  // Order tracking (registered before /:tableCode for clarity)
  router.get('/orders/:id/track', (c) => {
    const clientIp = getClientKey(c);
    const orderId = c.req.param('id').trim();
    const probeKey = `qr-track-probe:${clientIp}:${orderId}`;
    if (invalidTokenLimiter.isBlocked(probeKey)) {
      return c.json(
        { error: RATE_LIMIT_PUBLIC_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    const token = c.req.query('token') ?? '';
    try {
      const result = getPublicQrOrderTracking(
        c.get('db'),
        c.get('realtimeHub'),
        orderId,
        token,
      );
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof QrOrderError && err.code === 'INVALID_TRACKING_TOKEN') {
        invalidTokenLimiter.recordFailure(probeKey);
      }
      return handleQrError(c, err);
    }
  });

  router.post('/orders/:id/mark-paid', async (c) => {
    const clientIp = getClientKey(c);
    const orderId = c.req.param('id').trim();
    if (!markPaidLimiter.consume(`mark-paid:${clientIp}:${orderId}`)) {
      return c.json(
        { error: RATE_LIMIT_PUBLIC_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    const probeKey = `qr-track-probe:${clientIp}:${orderId}`;
    if (invalidTokenLimiter.isBlocked(probeKey)) {
      return c.json(
        { error: RATE_LIMIT_PUBLIC_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    const raw = await readJsonBody(c, true);
    if (!raw.ok) return raw.response;
    const parsed = markPaidSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(
            parsed.error,
            'Invalid payment confirmation data.',
          ),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const trackingToken =
      parsed.data.trackingToken ?? c.req.query('token') ?? '';

    try {
      const db = c.get('db');
      const hub = c.get('realtimeHub');
      const result = parsed.data.simulateDemoPay
        ? await settleQrOrderDemo(db, hub, orderId, trackingToken, {
            paymentProofUrl: parsed.data.paymentProofUrl,
          })
        : markQrOrderSubmitted(db, hub, orderId, trackingToken, {
            paymentProofUrl: parsed.data.paymentProofUrl,
          });
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof QrOrderError && err.code === 'INVALID_TRACKING_TOKEN') {
        invalidTokenLimiter.recordFailure(probeKey);
      }
      return handleQrError(c, err);
    }
  });

  router.post('/:tableCode/validate-coupon', async (c) => {
    const clientIp = getClientKey(c);
    const tableCode = c.req.param('tableCode').trim().toLowerCase();
    if (!couponLimiter.consume(`coupon:${clientIp}:${tableCode}`)) {
      return c.json(
        { error: RATE_LIMIT_PUBLIC_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    const probeKey = `qr-table-probe:${clientIp}:${tableCode}`;
    if (invalidTokenLimiter.isBlocked(probeKey)) {
      return c.json(
        { error: RATE_LIMIT_PUBLIC_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = validateCouponSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Invalid coupon validation data.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const qrToken = parsed.data.qrToken ?? c.req.query('t') ?? '';
    try {
      const result = validateQrCoupon(c.get('db'), {
        tableCode,
        qrToken,
        couponCode: parsed.data.couponCode,
        items: parsed.data.items.map((item) => ({
          productId: item.isCustom ? '' : (item.productId ?? ''),
          qty: item.qty,
          variantIds: item.variantIds,
          comboSelections: item.comboSelections,
          notes: item.notes,
          ...(item.isCustom ? { isCustom: true } : {}),
        })),
      });
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof QrOrderError && err.code === 'INVALID_QR_TOKEN') {
        invalidTokenLimiter.recordFailure(probeKey);
      }
      return handleQrError(c, err);
    }
  });

  router.post('/:tableCode/orders', async (c) => {
    const clientIp = getClientKey(c);
    const tableCode = c.req.param('tableCode').trim().toLowerCase();
    if (!orderLimiter.consume(`order:${clientIp}:${tableCode}`)) {
      return c.json(
        { error: RATE_LIMIT_PUBLIC_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    const probeKey = `qr-table-probe:${clientIp}:${tableCode}`;
    if (invalidTokenLimiter.isBlocked(probeKey)) {
      return c.json(
        { error: RATE_LIMIT_PUBLIC_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = createQrOrderSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Invalid QR order data.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const qrToken = parsed.data.qrToken ?? c.req.query('t') ?? '';
    try {
      const result = await createQrOrder(c.get('db'), c.get('realtimeHub'), {
        tableCode,
        qrToken,
        customerName: parsed.data.customerName,
        couponCode: parsed.data.couponCode,
        notes: parsed.data.notes,
        items: parsed.data.items.map((item) => ({
          productId: item.isCustom ? '' : (item.productId ?? ''),
          qty: item.qty,
          variantIds: item.variantIds,
          comboSelections: item.comboSelections,
          notes: item.notes,
          ...(item.isCustom ? { isCustom: true } : {}),
        })),
      });
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof QrOrderError && err.code === 'INVALID_QR_TOKEN') {
        invalidTokenLimiter.recordFailure(probeKey);
      }
      return handleQrError(c, err);
    }
  });

  router.get('/:tableCode', (c) => {
    const clientIp = getClientKey(c);
    const tableCode = c.req.param('tableCode').trim().toLowerCase();
    const probeKey = `qr-table-probe:${clientIp}:${tableCode}`;
    if (invalidTokenLimiter.isBlocked(probeKey)) {
      return c.json(
        { error: RATE_LIMIT_PUBLIC_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    const qrToken = c.req.query('t') ?? '';
    try {
      const result = getPublicQrMenu(c.get('db'), tableCode, qrToken);
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof QrOrderError && err.code === 'INVALID_QR_TOKEN') {
        invalidTokenLimiter.recordFailure(probeKey);
      }
      return handleQrError(c, err);
    }
  });

  return router;
}

export function createPosQrRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/qr-queue', requireAuth(['OWNER', 'CASHIER']), (c) => {
    try {
      const user = c.get('user');
      const queue = getQrVerificationQueue(
        c.get('db'),
        c.get('realtimeHub'),
        user.outletId,
      );
      return c.json(
        {
          pendingOrders: queue.pendingOrders.map((o) =>
            redactOrderForRole(o, user.role),
          ),
          occupiedTables: queue.occupiedTables,
        },
        200,
      );
    } catch (err) {
      return handleQrError(c, err);
    }
  });

  router.get('/qr-queue/:id/proof', requireAuth(['OWNER', 'CASHIER']), (c) => {
    try {
      const user = c.get('user');
      const orderId = c.req.param('id').trim();
      const proof = getQrOrderPaymentProof(c.get('db'), user.outletId, orderId);
      return c.json(proof, 200);
    } catch (err) {
      return handleQrError(c, err);
    }
  });

  router.post(
    '/qr-queue/:id/confirm',
    requireAuth(['OWNER', 'CASHIER']),
    async (c) => {
      const raw = await readJsonBody(c, true);
      if (!raw.ok) return raw.response;
      const parsed = confirmQrOrderSchema.safeParse(raw.data);
      if (!parsed.success) {
        return c.json(
          {
            error: formatZodErrorId(
              parsed.error,
              'Invalid order confirmation data.',
            ),
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      try {
        const user = c.get('user');
        const orderId = c.req.param('id').trim();
        const result = confirmQrOrderByCashier(
          c.get('db'),
          c.get('realtimeHub'),
          user.outletId,
          user.id,
          orderId,
          { allowNegativeStock: parsed.data.allowNegativeStock },
        );
        return c.json(
          {
            ...result,
            order: redactOrderForRole(result.order, user.role),
          },
          200,
        );
      } catch (err) {
        return handleQrError(c, err);
      }
    },
  );

  router.post(
    '/qr-queue/:id/reject',
    requireAuth(['OWNER', 'CASHIER']),
    async (c) => {
      const raw = await readJsonBody(c);
      if (!raw.ok) return raw.response;
      const parsed = rejectQrOrderSchema.safeParse(raw.data);
      if (!parsed.success) {
        return c.json(
          {
            error: formatZodErrorId(
              parsed.error,
              'Enter a rejection reason.',
            ),
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      try {
        const user = c.get('user');
        const orderId = c.req.param('id').trim();
        const order = rejectQrOrderByCashier(
          c.get('db'),
          c.get('realtimeHub'),
          user.outletId,
          user.id,
          orderId,
          parsed.data.reason,
        );
        return c.json({ order: redactOrderForRole(order, user.role) }, 200);
      } catch (err) {
        return handleQrError(c, err);
      }
    },
  );

  router.post('/tables/:id/release', requireAuth(['OWNER', 'CASHIER']), (c) => {
    try {
      const user = c.get('user');
      const tableId = c.req.param('id').trim();
      const table = releaseTable(
        c.get('db'),
        c.get('realtimeHub'),
        user.outletId,
        tableId,
      );
      return c.json({ table }, 200);
    } catch (err) {
      return handleQrError(c, err);
    }
  });

  return router;
}
