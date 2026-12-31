import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { MAX_STAND_COUNT, MIN_STAND_COUNT } from '../../shared/stands';
import {
  RATE_LIMIT_MESSAGE,
  createFailedAttemptLimiter,
  ownerPinRateKey,
  type FailedAttemptLimiter,
} from '../lib/rateLimit';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  completeReadyOrder,
  listActiveOrders,
} from '../services/activeOrdersService';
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
  message: 'The order type must be DINE_IN, TAKEAWAY, or DELIVERY.',
});

const deliveryChannelSchema = z.enum(
  ['GOFOOD', 'GRABFOOD', 'SHOPEEFOOD', 'CAFE_COURIER'],
  { message: 'Invalid delivery channel.' },
);

const stationSchema = z.enum(['BAR', 'KITCHEN', 'NONE'], {
  message: 'The station must be BAR, KITCHEN, or NONE.',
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
  { message: 'Invalid payment method.' },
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
    .string({ message: 'Invalid combo component ID.' })
    .min(1, 'A combo component ID is required.'),
  variantIds: z.array(z.string().min(1)).optional(),
});

const orderItemSchema = z.object({
  productId: z.string().min(1).nullable().optional(),
  isCustom: z.boolean().optional(),
  name: z.string().max(120, 'The custom item name can be at most 120 characters.').optional(),
  unitPriceRp: z
    .number({ message: 'The custom item price must be a number.' })
    .int('The custom item price must be a whole Rupiah amount.')
    .min(0, "The custom item price can't be negative.")
    .optional(),
  station: stationSchema.optional(),
  qty: z
    .number({ message: 'The item quantity must be a number.' })
    .int('The item quantity must be a whole number.')
    .positive('The item quantity must be more than 0.'),
  variantIds: z.array(z.string().min(1)).optional(),
  comboSelections: z.array(comboSelectionSchema).optional(),
  notes: z.string().max(300, 'The item note can be at most 300 characters.').optional(),
});

const orderPaymentSchema = z.object({
  method: paymentMethodSchema,
  amountRp: z
    .number({ message: 'The payment amount must be a number.' })
    .int('The payment amount must be a whole Rupiah amount.')
    .positive('The payment amount must be more than 0.'),
  tenderRp: z
    .number({ message: 'The amount received must be a number.' })
    .int('The amount received must be a whole Rupiah amount.')
    .min(0, "The amount received can't be negative.")
    .optional(),
  cashReceivedRp: z
    .number({ message: 'The cash received must be a number.' })
    .int('The cash received must be a whole Rupiah amount.')
    .min(0, "The cash received can't be negative.")
    .optional(),
  referenceNo: z
    .string()
    .max(100, 'The reference number can be at most 100 characters.')
    .nullable()
    .optional(),
});

const standNumberSchema = z
  .number({ message: 'The stand number must be a number.' })
  .int('The stand number must be a whole number.')
  .min(
    MIN_STAND_COUNT,
    `The stand number must be between ${MIN_STAND_COUNT} and ${MAX_STAND_COUNT}.`,
  )
  .max(
    MAX_STAND_COUNT,
    `The stand number must be between ${MIN_STAND_COUNT} and ${MAX_STAND_COUNT}.`,
  )
  .nullable()
  .optional();

const saveDraftSchema = z.object({
  draftId: z.string().min(1).optional(),
  orderType: orderTypeSchema,
  deliveryChannel: deliveryChannelSchema.nullable().optional(),
  externalOrderRef: z.string().max(100).nullable().optional(),
  tableId: z.string().min(1).nullable().optional(),
  standNumber: standNumberSchema,
  customerName: z.string().max(120).optional(),
  couponCode: z.string().max(40).nullable().optional(),
  notes: z.string().max(500).optional(),
  items: z
    .array(orderItemSchema, { message: 'The order item list is required.' })
    .min(1, 'Choose at least 1 item.'),
});

const checkoutSchema = z.object({
  draftId: z.string().min(1).optional(),
  orderType: orderTypeSchema,
  deliveryChannel: deliveryChannelSchema.nullable().optional(),
  externalOrderRef: z.string().max(100).nullable().optional(),
  tableId: z.string().min(1).nullable().optional(),
  standNumber: standNumberSchema,
  customerName: z.string().max(120).optional(),
  couponCode: z.string().max(40).nullable().optional(),
  notes: z.string().max(500).optional(),
  items: z
    .array(orderItemSchema, { message: 'The order item list is required.' })
    .min(1, 'Choose at least 1 item.'),
  payments: z
    .array(orderPaymentSchema, { message: 'Invalid payment list.' })
    .max(2, 'An order can use at most 2 payment methods.'),
});

const offlineOrderSchema = z.object({
  offlineClientId: z
    .string({ message: 'An offline transaction ID is required.' })
    .min(1, 'An offline transaction ID is required.')
    .max(128, 'The offline transaction ID can be at most 128 characters.'),
  localOrderNumber: z
    .string({ message: 'A local order number is required.' })
    .min(1, 'A local order number is required.')
    .max(60, 'The local order number can be at most 60 characters.'),
  createdAt: z.string({ message: 'The order creation time is required.' }),
  orderType: orderTypeSchema,
  deliveryChannel: deliveryChannelSchema.nullable().optional(),
  externalOrderRef: z.string().max(100).nullable().optional(),
  tableId: z.string().min(1).nullable().optional(),
  standNumber: standNumberSchema,
  customerName: z.string().max(120).optional(),
  couponCode: z.string().max(40).nullable().optional(),
  notes: z.string().max(500).optional(),
  items: z
    .array(orderItemSchema, { message: 'The order item list is required.' })
    .min(1, 'Choose at least 1 item.'),
  payments: z
    .array(orderPaymentSchema, { message: 'Invalid payment list.' })
    .max(2, 'An order can use at most 2 payment methods.'),
});

const syncOfflineSchema = z.object({
  orders: z
    .array(offlineOrderSchema, {
      message: 'The offline order list must be an array.',
    })
    .max(100, 'A sync batch can have at most 100 offline orders.'),
});

const voidRefundSchema = z.object({
  ownerPin: z
    .string({ message: 'The owner PIN is required.' })
    .regex(/^\d{4,8}$/, 'The PIN must be 4 to 8 digits.'),
  reason: z
    .string({ message: 'Enter a void/refund reason.' })
    .trim()
    .min(1, 'Enter a void/refund reason.')
    .max(500, 'The void/refund reason can be at most 500 characters.'),
  restockDecision: z.enum(['RESTOCK', 'WASTE'], {
    message: 'The stock decision must be RESTOCK or WASTE.',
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
        { error: 'Invalid JSON format.', code: 'INVALID_JSON' },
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
          error: formatZodErrorId(parsed.error, 'Invalid draft order data.'),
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
          error: formatZodErrorId(parsed.error, 'Invalid checkout data.'),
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
            'Invalid offline order sync data.',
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

  router.get('/active', requireAuth(['OWNER', 'CASHIER']), (c) => {
    const user = c.get('user');
    return c.json(listActiveOrders(c.get('db'), user.outletId), 200);
  });

  router.post(
    '/:id/complete',
    requireAuth(['OWNER', 'CASHIER', 'BARISTA', 'KITCHEN']),
    (c) => {
      try {
        const user = c.get('user');
        const order = completeReadyOrder(
          c.get('db'),
          c.get('realtimeHub'),
          user.outletId,
          c.req.param('id').trim(),
        );
        return c.json({ order }, 200);
      } catch (err) {
        return handleOrderError(c, err);
      }
    },
  );

  router.get('/', requireAuth(['OWNER', 'CASHIER']), (c) => {
    const statusParam = c.req.query('status');
    let status: z.infer<typeof orderStatusFilterSchema> | undefined;
    if (statusParam !== undefined && statusParam !== '') {
      if (statusParam === 'DRAFT') {
        return c.json(
          {
            error: 'Use /api/orders/drafts to see draft orders.',
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      const parsedStatus = orderStatusFilterSchema.safeParse(statusParam);
      if (!parsedStatus.success) {
        return c.json(
          {
            error: 'Invalid order status filter.',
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
            error: 'The order limit must be a positive whole number.',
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
              'Invalid void/refund data.',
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
