import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  ShiftError,
  closeShift,
  getActiveShift,
  getShiftSummary,
  listCashMovements,
  listShiftHistory,
  openShift,
  recordCashMovement,
} from '../services/shiftService';
import { formatZodErrorId } from './catalog';

const openShiftSchema = z.object({
  openingCashRp: z
    .number({ message: 'Enter the opening cash as a number.' })
    .int('Opening cash must be a whole Rupiah amount.')
    .min(0, "Opening cash can't be negative."),
});

const cashMovementSchema = z.object({
  type: z.enum(['CASH_IN', 'CASH_OUT'], {
    message: 'The cash type must be cash in (CASH_IN) or cash out (CASH_OUT).',
  }),
  amountRp: z
    .number({ message: 'Enter the cash amount as a number.' })
    .int('The cash amount must be a whole Rupiah amount.')
    .positive('The cash amount must be greater than 0.'),
  note: z
    .string({ message: 'Enter a cash note.' })
    .trim()
    .min(1, 'Enter a cash note.')
    .max(240, 'The cash note can be at most 240 characters.'),
});

const closeShiftSchema = z.object({
  actualCashRp: z
    .number({ message: 'Enter the counted cash as a number.' })
    .int('Counted cash must be a whole Rupiah amount.')
    .min(0, "Counted cash can't be negative."),
  notes: z
    .string({ message: 'Invalid shift closing note.' })
    .max(500, 'The shift closing note can be at most 500 characters.')
    .optional(),
});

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

function handleShiftError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof ShiftError) {
    return c.json({ error: err.userMessage, code: err.code }, err.status);
  }
  throw err;
}

export function createShiftRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/active', requireAuth(['OWNER', 'CASHIER']), (c) => {
    try {
      const db = c.get('db');
      const user = c.get('user');
      const shift = getActiveShift(db, user.outletId);
      if (!shift) {
        return c.json({ shift: null, summary: null, cashMovements: [] }, 200);
      }
      const summary = getShiftSummary(db, user.outletId, shift.id);
      const cashMovements = listCashMovements(db, user.outletId, shift.id);
      return c.json({ shift, summary, cashMovements }, 200);
    } catch (err) {
      return handleShiftError(c, err);
    }
  });

  router.post('/open', requireAuth(['OWNER', 'CASHIER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = openShiftSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Invalid shift opening data.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const db = c.get('db');
      const user = c.get('user');
      const shift = openShift(
        db,
        user.outletId,
        user.id,
        parsed.data.openingCashRp,
      );
      const summary = getShiftSummary(db, user.outletId, shift.id);
      return c.json({ shift, summary }, 201);
    } catch (err) {
      return handleShiftError(c, err);
    }
  });

  router.post(
    '/cash-movement',
    requireAuth(['OWNER', 'CASHIER']),
    async (c) => {
      const raw = await readJsonBody(c);
      if (!raw.ok) return raw.response;
      const parsed = cashMovementSchema.safeParse(raw.data);
      if (!parsed.success) {
        return c.json(
          {
            error: formatZodErrorId(
              parsed.error,
              'Invalid cash movement data.',
            ),
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      try {
        const db = c.get('db');
        const user = c.get('user');
        const movement = recordCashMovement(
          db,
          user.outletId,
          user.id,
          parsed.data,
        );
        const summary = getShiftSummary(db, user.outletId, movement.shiftId);
        return c.json({ movement, summary }, 201);
      } catch (err) {
        return handleShiftError(c, err);
      }
    },
  );

  router.post('/close', requireAuth(['OWNER', 'CASHIER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) return raw.response;
    const parsed = closeShiftSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(
            parsed.error,
            'Invalid shift closing data.',
          ),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }
    try {
      const db = c.get('db');
      const user = c.get('user');
      const shift = closeShift(
        db,
        user.outletId,
        user.id,
        parsed.data.actualCashRp,
        parsed.data.notes,
      );
      return c.json({ shift }, 200);
    } catch (err) {
      return handleShiftError(c, err);
    }
  });

  router.get('/history', requireAuth(['OWNER', 'CASHIER']), (c) => {
    const limitParam = c.req.query('limit');
    let limit = 50;
    if (limitParam !== undefined) {
      const parsed = Number(limitParam);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return c.json(
          {
            error: 'The history limit must be a positive whole number.',
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      limit = parsed;
    }
    try {
      const db = c.get('db');
      const user = c.get('user');
      const shifts = listShiftHistory(db, user.outletId, limit);
      return c.json({ shifts }, 200);
    } catch (err) {
      return handleShiftError(c, err);
    }
  });

  return router;
}
