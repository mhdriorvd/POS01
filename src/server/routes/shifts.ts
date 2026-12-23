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
    .number({ message: 'Kas awal wajib diisi dengan angka.' })
    .int('Kas awal harus berupa bilangan bulat Rupiah.')
    .min(0, 'Kas awal tidak boleh negatif.'),
});

const cashMovementSchema = z.object({
  type: z.enum(['CASH_IN', 'CASH_OUT'], {
    message: 'Tipe kas harus Kas Masuk (CASH_IN) atau Kas Keluar (CASH_OUT).',
  }),
  amountRp: z
    .number({ message: 'Nominal kas wajib diisi dengan angka.' })
    .int('Nominal kas harus berupa bilangan bulat Rupiah.')
    .positive('Nominal kas harus lebih besar dari 0.'),
  note: z
    .string({ message: 'Catatan kas wajib diisi.' })
    .trim()
    .min(1, 'Catatan kas wajib diisi.')
    .max(240, 'Catatan kas maksimal 240 karakter.'),
});

const closeShiftSchema = z.object({
  actualCashRp: z
    .number({ message: 'Kas fisik wajib diisi dengan angka.' })
    .int('Kas fisik harus berupa bilangan bulat Rupiah.')
    .min(0, 'Kas fisik tidak boleh negatif.'),
  notes: z
    .string({ message: 'Catatan tutup shift tidak valid.' })
    .max(500, 'Catatan tutup shift maksimal 500 karakter.')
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
        { error: 'Format JSON tidak valid.', code: 'INVALID_JSON' },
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
          error: formatZodErrorId(parsed.error, 'Data buka shift tidak valid.'),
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
              'Data mutasi kas tidak valid.',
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
            'Data tutup shift tidak valid.',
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
            error: 'Parameter batas riwayat harus berupa bilangan bulat positif.',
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
