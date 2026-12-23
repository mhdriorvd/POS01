import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  RATE_LIMIT_MESSAGE,
  createFailedAttemptLimiter,
  ownerPinRateKey,
  type FailedAttemptLimiter,
} from '../lib/rateLimit';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  OrderError,
  checkoutPosOrder,
  deleteHoldDraft,
  getOrderById,
  listHoldDrafts,
  listOrders,
  saveHoldDraft,
  syncOfflineOrders,
  voidAndRefundOrder,
  type OrderRecord,
  type SyncResult,
} from '../services/orderService';
import { formatZodErrorId } from './catalog';

const orderTypeSchema = z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY'], {
  message: 'Tipe pesanan harus DINE_IN, TAKEAWAY, atau DELIVERY.',
});

const deliveryChannelSchema = z.enum(
  ['GOFOOD', 'GRABFOOD', 'SHOPEEFOOD', 'CAFE_COURIER'],
  { message: 'Channel pengiriman tidak valid.' },
);

const stationSchema = z.enum(['BAR', 'KITCHEN', 'NONE'], {
  message: 'Stasiun harus BAR, KITCHEN, atau NONE.',
});

const paymentMethodSchema = z.enum(
  [
    'CASH',
    'QRIS_POS',
    'QRIS_TABLE',
    'CARD',
    'TRANSFER',
    'GOFOOD_SETTLEMENT',
    'GRABFOOD_SETTLEMENT',
    'SHOPEEFOOD_SETTLEMENT',
  ],
  { message: 'Metode pembayaran tidak valid.' },
);

const orderStatusFilterSchema = z.enum([
  'AWAITING_PAYMENT',
  'AWAITING_VERIFICATION',
  'PAID',
  'IN_PROGRESS',
  'READY',
  'COMPLETED',
  'CANCELLED',
  'VOIDED',
  'REFUNDED',
]);

const comboSelectionSchema = z.object({
  componentProductId: z
    .string({ message: 'ID komponen paket tidak valid.' })
    .min(1, 'ID komponen paket wajib diisi.'),
  variantIds: z.array(z.string().min(1)).optional(),
});

const orderItemSchema = z.object({
  productId: z.string().min(1).nullable().optional(),
  isCustom: z.boolean().optional(),
  name: z.string().max(120, 'Nama item kustom maksimal 120 karakter.').optional(),
  unitPriceRp: z
    .number({ message: 'Harga item kustom harus berupa angka.' })
    .int('Harga item kustom harus berupa bilangan bulat Rupiah.')
    .min(0, 'Harga item kustom tidak boleh negatif.')
    .optional(),
  station: stationSchema.optional(),
  qty: z
    .number({ message: 'Jumlah item wajib berupa angka.' })
    .int('Jumlah item harus berupa bilangan bulat.')
    .positive('Jumlah item harus lebih dari 0.'),
  variantIds: z.array(z.string().min(1)).optional(),
  comboSelections: z.array(comboSelectionSchema).optional(),
  notes: z.string().max(300, 'Catatan item maksimal 300 karakter.').optional(),
});

const orderPaymentSchema = z.object({
  method: paymentMethodSchema,
  amountRp: z
    .number({ message: 'Nominal pembayaran wajib berupa angka.' })
    .int('Nominal pembayaran harus berupa bilangan bulat Rupiah.')
    .positive('Nominal pembayaran harus lebih dari 0.'),
  tenderRp: z
    .number({ message: 'Nominal uang diterima harus berupa angka.' })
    .int('Nominal uang diterima harus berupa bilangan bulat Rupiah.')
    .min(0, 'Nominal uang diterima tidak boleh negatif.')
    .optional(),
  cashReceivedRp: z
    .number({ message: 'Nominal uang tunai diterima harus berupa angka.' })
    .int('Nominal uang tunai diterima harus berupa bilangan bulat Rupiah.')
    .min(0, 'Nominal uang tunai diterima tidak boleh negatif.')
    .optional(),
  referenceNo: z
    .string()
    .max(100, 'Nomor referensi maksimal 100 karakter.')
    .nullable()
    .optional(),
});

const saveDraftSchema = z.object({
  draftId: z.string().min(1).optional(),
  orderType: orderTypeSchema,
  deliveryChannel: deliveryChannelSchema.nullable().optional(),
  externalOrderRef: z.string().max(100).nullable().optional(),
  tableId: z.string().min(1).nullable().optional(),
  customerName: z.string().max(120).optional(),
  couponCode: z.string().max(40).nullable().optional(),
  notes: z.string().max(500).optional(),
  items: z
    .array(orderItemSchema, { message: 'Daftar item pesanan wajib diisi.' })
    .min(1, 'Minimal 1 item pesanan wajib dipilih.'),
});

const checkoutSchema = z.object({
  draftId: z.string().min(1).optional(),
  orderType: orderTypeSchema,
  deliveryChannel: deliveryChannelSchema.nullable().optional(),
  externalOrderRef: z.string().max(100).nullable().optional(),
  tableId: z.string().min(1).nullable().optional(),
  customerName: z.string().max(120).optional(),
  couponCode: z.string().max(40).nullable().optional(),
  notes: z.string().max(500).optional(),
  items: z
    .array(orderItemSchema, { message: 'Daftar item pesanan wajib diisi.' })
    .min(1, 'Minimal 1 item pesanan wajib dipilih.'),
  payments: z
    .array(orderPaymentSchema, { message: 'Daftar pembayaran tidak valid.' })
    .max(2, 'Maksimal 2 metode pembayaran dalam satu pesanan.'),
});

const offlineOrderSchema = z.object({
  offlineClientId: z
    .string({ message: 'ID unik transaksi offline wajib diisi.' })
    .min(1, 'ID unik transaksi offline wajib diisi.')
    .max(128, 'ID unik transaksi offline maksimal 128 karakter.'),
  localOrderNumber: z
    .string({ message: 'Nomor pesanan lokal wajib diisi.' })
    .min(1, 'Nomor pesanan lokal wajib diisi.')
    .max(60, 'Nomor pesanan lokal maksimal 60 karakter.'),
  createdAt: z.string({ message: 'Waktu pembuatan pesanan wajib diisi.' }),
  orderType: orderTypeSchema,
  deliveryChannel: deliveryChannelSchema.nullable().optional(),
  externalOrderRef: z.string().max(100).nullable().optional(),
  tableId: z.string().min(1).nullable().optional(),
  customerName: z.string().max(120).optional(),
  couponCode: z.string().max(40).nullable().optional(),
  notes: z.string().max(500).optional(),
  items: z
    .array(orderItemSchema, { message: 'Daftar item pesanan wajib diisi.' })
    .min(1, 'Minimal 1 item pesanan wajib dipilih.'),
  payments: z
    .array(orderPaymentSchema, { message: 'Daftar pembayaran tidak valid.' })
    .max(2, 'Maksimal 2 metode pembayaran dalam satu pesanan.'),
});

const syncOfflineSchema = z.object({
  orders: z
    .array(offlineOrderSchema, {
      message: 'Daftar pesanan offline wajib berupa array.',
    })
    .max(100, 'Maksimal 100 pesanan offline per batch sinkronisasi.'),
});

const voidRefundSchema = z.object({
  ownerPin: z
    .string({ message: 'PIN Pemilik wajib diisi.' })
    .regex(/^\d{4,8}$/, 'PIN harus berupa 4 sampai 8 digit angka.'),
  reason: z
    .string({ message: 'Alasan void/refund wajib diisi.' })
    .trim()
    .min(1, 'Alasan void/refund wajib diisi.')
    .max(500, 'Alasan void/refund maksimal 500 karakter.'),
  restockDecision: z.enum(['RESTOCK', 'WASTE'], {
    message: 'Keputusan stok harus RESTOCK atau WASTE.',
  }),
  refundMethod: paymentMethodSchema,
});

function redactOrderForRole(order: OrderRecord, role: string) {
  if (role === 'OWNER') {
    return order;
  }
  const { totalCogsSnapshot: _totalCogs, items, ...rest } = order;
  return {
    ...rest,
    items: items.map(({ unitCogsSnapshot: _unitCogs, ...itemRest }) => itemRest),
  };
}

function redactSyncResultForRole(result: SyncResult, role: string) {
  if (role === 'OWNER' || !result.order) {
    return result;
  }
  return {
    ...result,
    order: redactOrderForRole(result.order, role),
  };
}

async function readJsonBody(
  c: Context<AppEnv>,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data = await c.req.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: c.json(
        { error: 'Format JSON tidak valid.', code: 'INVALID_JSON' },
        400,
      ),
    };
  }
}

function handleOrderError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof OrderError) {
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

export function createOrderRoutes(
  sharedLimiter?: FailedAttemptLimiter,
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const limiter = sharedLimiter ?? createFailedAttemptLimiter();

  router.get('/drafts', requireAuth(['OWNER', 'CASHIER']), (c) => {
    try {
      const user = c.get('user');
      const drafts = listHoldDrafts(c.get('db'), user.outletId);
      return c.json(
        { drafts: drafts.map((d) => redactOrderForRole(d, user.role)) },
        200,
      );
    } catch (err) {
      return handleOrderError(c, err);
    }
  });

  router.post('/drafts', requireAuth(['OWNER', 'CASHIER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = saveDraftSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data draf pesanan tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const isUpdate = Boolean(parsed.data.draftId);
      const draft = saveHoldDraft(
        c.get('db'),
        user.outletId,
        user.id,
        parsed.data,
      );
      return c.json(
        { draft: redactOrderForRole(draft, user.role) },
        isUpdate ? 200 : 201,
      );
    } catch (err) {
      return handleOrderError(c, err);
    }
  });

  router.delete('/drafts/:id', requireAuth(['OWNER', 'CASHIER']), (c) => {
    try {
      const user = c.get('user');
      const draftId = c.req.param('id').trim();
      deleteHoldDraft(c.get('db'), user.outletId, draftId);
      return c.json({ ok: true, id: draftId }, 200);
    } catch (err) {
      return handleOrderError(c, err);
    }
  });

  router.post('/checkout', requireAuth(['OWNER', 'CASHIER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = checkoutSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Data checkout tidak valid.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const result = checkoutPosOrder(
        c.get('db'),
        user.outletId,
        user.id,
        parsed.data,
      );
      return c.json(
        {
          ...result,
          order: redactOrderForRole(result.order, user.role),
        },
        201,
      );
    } catch (err) {
      return handleOrderError(c, err);
    }
  });

  router.post('/sync-offline', requireAuth(['OWNER', 'CASHIER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = syncOfflineSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(
            parsed.error,
            'Data sinkronisasi pesanan offline tidak valid.',
          ),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const user = c.get('user');
      const results = syncOfflineOrders(
        c.get('db'),
        user.outletId,
        user.id,
        parsed.data.orders,
      );
      return c.json(
        { results: results.map((r) => redactSyncResultForRole(r, user.role)) },
        200,
      );
    } catch (err) {
      return handleOrderError(c, err);
    }
  });

  router.get('/', requireAuth(['OWNER', 'CASHIER']), (c) => {
    const statusParam = c.req.query('status');
    let status: z.infer<typeof orderStatusFilterSchema> | undefined;
    if (statusParam !== undefined && statusParam !== '') {
      if (statusParam === 'DRAFT') {
        return c.json(
          {
            error: 'Gunakan /api/orders/drafts untuk melihat draf pesanan.',
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      const parsedStatus = orderStatusFilterSchema.safeParse(statusParam);
      if (!parsedStatus.success) {
        return c.json(
          {
            error: 'Filter status pesanan tidak valid.',
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      status = parsedStatus.data;
    }

    const limitParam = c.req.query('limit');
    let limit = 50;
    if (limitParam !== undefined && limitParam !== '') {
      const parsedLimit = Number(limitParam);
      if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
        return c.json(
          {
            error: 'Parameter batas pesanan harus berupa bilangan bulat positif.',
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      limit = parsedLimit;
    }

    const shiftId = c.req.query('shiftId')?.trim() || undefined;

    try {
      const user = c.get('user');
      const orders = listOrders(c.get('db'), user.outletId, {
        status,
        shiftId,
        limit,
      });
      return c.json(
        { orders: orders.map((o) => redactOrderForRole(o, user.role)) },
        200,
      );
    } catch (err) {
      return handleOrderError(c, err);
    }
  });

  router.post(
    '/:id/void-refund',
    requireAuth(['OWNER', 'CASHIER']),
    async (c) => {
      const raw = await readJsonBody(c);
      if (!raw.ok) return raw.response;
      const parsed = voidRefundSchema.safeParse(raw.data);
      if (!parsed.success) {
        return c.json(
          {
            error: formatZodErrorId(
              parsed.error,
              'Data void/refund tidak valid.',
            ),
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      const db = c.get('db');
      const user = c.get('user');
      const rateKey = ownerPinRateKey(c, user.outletId, user.id);
      if (limiter.isBlocked(rateKey)) {
        return c.json(
          { error: RATE_LIMIT_MESSAGE, code: 'RATE_LIMITED' },
          429,
        );
      }
      try {
        const orderId = c.req.param('id').trim();
        const refund = voidAndRefundOrder(
          db,
          user.outletId,
          user.id,
          orderId,
          parsed.data,
        );
        limiter.reset(rateKey);
        const order = getOrderById(db, user.outletId, orderId);
        return c.json(
          { refund, order: redactOrderForRole(order, user.role) },
          200,
        );
      } catch (err) {
        if (err instanceof OrderError && err.code === 'INVALID_OWNER_PIN') {
          limiter.recordFailure(rateKey);
        }
        return handleOrderError(c, err);
      }
    },
  );

  return router;
}
