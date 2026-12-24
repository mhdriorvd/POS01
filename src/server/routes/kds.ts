import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Role } from '../../shared/types';
import { requireAuth, type AppEnv } from '../middleware/auth';
import {
  KdsError,
  advanceKdsTicket,
  getKdsSlaConfig,
  listKdsTickets,
  undoKdsTicket,
} from '../services/kdsService';
import { formatZodErrorId } from './catalog';

const KDS_ROLES: Role[] = ['OWNER', 'CASHIER', 'BARISTA', 'KITCHEN'];

const listTicketsQuerySchema = z.object({
  station: z
    .enum(['ALL', 'BAR', 'KITCHEN'], {
      message: 'The station filter must be ALL, BAR, or KITCHEN.',
    })
    .optional(),
  status: z
    .enum(['ACTIVE', 'READY'], {
      message: 'The status filter must be ACTIVE or READY.',
    })
    .optional(),
});

const updateStatusBodySchema = z.object({
  status: z.enum(['PREPARING', 'READY'], {
    message: 'The target status must be PREPARING or READY.',
  }),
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

function handleKdsError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof KdsError) {
    return c.json({ error: err.userMessage, code: err.code }, err.status);
  }
  throw err;
}

export function createKdsRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/tickets', requireAuth(KDS_ROLES), (c) => {
    const parsed = listTicketsQuerySchema.safeParse({
      station: c.req.query('station'),
      status: c.req.query('status'),
    });
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Invalid KDS queue parameters.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const db = c.get('db');
    const user = c.get('user');
    const tickets = listKdsTickets(db, user.outletId, {
      station: parsed.data.station,
      status: parsed.data.status,
    });
    const sla = getKdsSlaConfig(db, user.outletId);

    return c.json({
      tickets,
      slaWarnMinutes: sla.slaWarnMinutes,
      slaCriticalMinutes: sla.slaCriticalMinutes,
    });
  });

  router.post('/tickets/:id/status', requireAuth(KDS_ROLES), async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok) return body.response;

    const parsed = updateStatusBodySchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        {
          error: formatZodErrorId(parsed.error, 'Invalid KDS ticket status.'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const db = c.get('db');
    const hub = c.get('realtimeHub');
    const user = c.get('user');
    const ticketId = c.req.param('id');

    try {
      const ticket = advanceKdsTicket(
        db,
        hub,
        user.outletId,
        ticketId,
        parsed.data.status,
      );
      return c.json({ ticket });
    } catch (err) {
      return handleKdsError(c, err);
    }
  });

  router.post('/tickets/:id/undo', requireAuth(KDS_ROLES), (c) => {
    const db = c.get('db');
    const hub = c.get('realtimeHub');
    const user = c.get('user');
    const ticketId = c.req.param('id');

    try {
      const ticket = undoKdsTicket(db, hub, user.outletId, ticketId);
      return c.json({ ticket });
    } catch (err) {
      return handleKdsError(c, err);
    }
  });

  return router;
}
