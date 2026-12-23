import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { Role } from '../../shared/types';
import { verifyOpaqueToken } from '../lib/crypto';
import {
  createFailedAttemptLimiter,
  getClientKey,
  type FailedAttemptLimiter,
} from '../lib/rateLimit';
import { extractTokenFromRequest, type AppEnv } from '../middleware/auth';
import { getSessionUser } from '../services/authService';

const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;
const DEFAULT_INVALID_TOKEN_MAX_FAILURES = 20;
const DEFAULT_INVALID_TOKEN_WINDOW_MS = 60_000;
const DEFAULT_MAX_PUBLIC_ORDER_STREAMS = 10;
const RATE_LIMIT_MESSAGE_ID =
  'Terlalu banyak permintaan. Silakan coba lagi sebentar lagi.';
const TOO_MANY_CONNECTIONS_MESSAGE_ID =
  'Terlalu banyak koneksi pemantauan aktif untuk pesanan ini. Coba lagi sebentar lagi.';
const STAFF_CHANNELS = new Set(['pos', 'kds', 'catalog']);
const PUBLIC_ORDER_CHANNEL_RE = /^order:([A-Za-z0-9_-]{1,128})$/;

const CHANNEL_ALLOWED_ROLES: Record<string, ReadonlyArray<Role>> = {
  pos: ['OWNER', 'CASHIER'],
  kds: ['OWNER', 'CASHIER', 'BARISTA', 'KITCHEN'],
  catalog: ['OWNER', 'CASHIER', 'BARISTA', 'KITCHEN'],
};

export interface EventRoutesOptions {
  heartbeatIntervalMs?: number;
  invalidTokenMaxFailures?: number;
  invalidTokenWindowMs?: number;
  invalidTokenLimiter?: FailedAttemptLimiter;
  maxPublicOrderStreams?: number;
}

function parseChannels(
  c: Context<AppEnv>,
): { ok: true; channels: string[] } | { ok: false; error: string; code: string } {
  const singleParams = c.req.queries('channel') ?? [];
  const multiParams = c.req.queries('channels') ?? [];

  if (singleParams.length === 0 && multiParams.length === 0) {
    return {
      ok: false,
      error: 'Parameter channel atau channels wajib diisi.',
      code: 'VALIDATION_ERROR',
    };
  }

  const rawEntries: string[] = [];
  for (const value of singleParams) {
    rawEntries.push(value);
  }
  for (const value of multiParams) {
    for (const part of value.split(',')) {
      rawEntries.push(part);
    }
  }

  const seen = new Set<string>();
  const channels: string[] = [];
  for (const entry of rawEntries) {
    const trimmed = entry.trim();
    if (!trimmed) {
      return {
        ok: false,
        error: 'Daftar channel tidak boleh mengandung nilai kosong.',
        code: 'INVALID_CHANNEL',
      };
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      channels.push(trimmed);
    }
  }

  if (channels.length === 0) {
    return {
      ok: false,
      error: 'Parameter channel atau channels wajib diisi.',
      code: 'VALIDATION_ERROR',
    };
  }

  return { ok: true, channels };
}

export function createEventRoutes(
  options?: EventRoutesOptions,
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const heartbeatIntervalMs =
    options?.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const invalidTokenLimiter =
    options?.invalidTokenLimiter ??
    createFailedAttemptLimiter(
      options?.invalidTokenMaxFailures ?? DEFAULT_INVALID_TOKEN_MAX_FAILURES,
      options?.invalidTokenWindowMs ?? DEFAULT_INVALID_TOKEN_WINDOW_MS,
    );
  const maxPublicOrderStreams =
    options?.maxPublicOrderStreams ?? DEFAULT_MAX_PUBLIC_ORDER_STREAMS;

  router.get('/', (c) => {
    const db = c.get('db');
    const hub = c.get('realtimeHub');
    if (!db || !hub) {
      return c.json(
        {
          error: 'Layanan real-time belum tersedia.',
          code: 'SERVER_ERROR',
        },
        500,
      );
    }

    const parsed = parseChannels(c);
    if (!parsed.ok) {
      return c.json({ error: parsed.error, code: parsed.code }, 400);
    }

    const staffChannels: string[] = [];
    const orderChannels: Array<{ channel: string; orderId: string }> = [];

    for (const ch of parsed.channels) {
      if (STAFF_CHANNELS.has(ch)) {
        staffChannels.push(ch);
        continue;
      }
      const orderMatch = PUBLIC_ORDER_CHANNEL_RE.exec(ch);
      if (orderMatch) {
        orderChannels.push({ channel: ch, orderId: orderMatch[1] });
        continue;
      }
      return c.json(
        {
          error: `Channel '${ch}' tidak valid.`,
          code: 'INVALID_CHANNEL',
        },
        400,
      );
    }

    if (staffChannels.length > 0 && orderChannels.length > 0) {
      return c.json(
        {
          error:
            'Tidak dapat menggabungkan channel staf dan channel pesanan dalam satu koneksi.',
          code: 'MIXED_CHANNELS',
        },
        400,
      );
    }

    let outletId: string;
    let subscribeChannels: string[];

    if (orderChannels.length > 0) {
      if (orderChannels.length > 1) {
        return c.json(
          {
            error: 'Channel pesanan hanya mendukung satu pesanan per koneksi.',
            code: 'INVALID_CHANNEL',
          },
          400,
        );
      }

      const target = orderChannels[0];
      const clientIp = getClientKey(c);
      const probeKey = `events-order-probe:${clientIp}:${target.orderId}`;
      if (invalidTokenLimiter.isBlocked(probeKey)) {
        return c.json(
          {
            error: RATE_LIMIT_MESSAGE_ID,
            code: 'RATE_LIMITED',
          },
          429,
        );
      }

      const trackingToken = c.req.query('token')?.trim() ?? '';
      if (!trackingToken) {
        invalidTokenLimiter.recordFailure(probeKey);
        return c.json(
          {
            error: 'Token pelacakan pesanan wajib disertakan.',
            code: 'UNAUTHORIZED',
          },
          401,
        );
      }

      const orderRow = db
        .prepare(
          `SELECT id, outlet_id, tracking_token_hash
           FROM orders
           WHERE id = ?`,
        )
        .get(target.orderId) as
        | { id: string; outlet_id: string; tracking_token_hash: string | null }
        | undefined;

      if (
        !orderRow ||
        !verifyOpaqueToken(trackingToken, orderRow.tracking_token_hash)
      ) {
        invalidTokenLimiter.recordFailure(probeKey);
        return c.json(
          {
            error: 'Token pelacakan pesanan tidak valid.',
            code: 'FORBIDDEN',
          },
          403,
        );
      }

      if (
        hub.listenerCount(orderRow.outlet_id, target.channel) >=
        maxPublicOrderStreams
      ) {
        return c.json(
          {
            error: TOO_MANY_CONNECTIONS_MESSAGE_ID,
            code: 'TOO_MANY_CONNECTIONS',
          },
          429,
        );
      }

      outletId = orderRow.outlet_id;
      subscribeChannels = [target.channel];
    } else {
      const { token, invalidHeader } = extractTokenFromRequest(c);
      if (invalidHeader || !token) {
        return c.json(
          {
            error: 'Sesi tidak ditemukan. Silakan masuk terlebih dahulu.',
            code: 'UNAUTHORIZED',
          },
          401,
        );
      }

      const session = getSessionUser(db, token);
      if (!session) {
        return c.json(
          {
            error: 'Sesi tidak valid atau sudah kedaluwarsa.',
            code: 'SESSION_EXPIRED',
          },
          401,
        );
      }

      for (const ch of staffChannels) {
        const allowed = CHANNEL_ALLOWED_ROLES[ch];
        if (!allowed || !allowed.includes(session.user.role)) {
          return c.json(
            {
              error: 'Anda tidak memiliki akses untuk channel ini.',
              code: 'FORBIDDEN',
            },
            403,
          );
        }
      }

      outletId = session.user.outletId;
      subscribeChannels = staffChannels;
    }

    const res = streamSSE(c, async (stream) => {
      const signal = c.req.raw.signal;
      if (signal.aborted) {
        return;
      }

      let closed = false;
      let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
      const unsubscribers: Array<() => void> = [];
      let resolveDone: (() => void) | undefined;
      const done = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });

      const onRawAbort = () => {
        cleanup();
        if (!stream.closed && !stream.aborted) {
          stream.abort();
        }
      };

      const cleanup = () => {
        if (closed) {
          return;
        }
        closed = true;
        if (heartbeatTimer !== undefined) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = undefined;
        }
        signal.removeEventListener('abort', onRawAbort);
        while (unsubscribers.length > 0) {
          const unsubscribe = unsubscribers.pop();
          unsubscribe?.();
        }
        resolveDone?.();
      };

      signal.addEventListener('abort', onRawAbort, { once: true });
      stream.onAbort(cleanup);

      try {
        if (
          orderChannels.length > 0 &&
          hub.listenerCount(outletId, subscribeChannels[0]) >=
            maxPublicOrderStreams
        ) {
          cleanup();
          return;
        }
        for (const ch of subscribeChannels) {
          const unsubscribe = hub.subscribe(outletId, ch, (message) => {
            if (closed) {
              return;
            }
            void stream
              .writeSSE({
                event: message.event,
                data:
                  message.data === undefined
                    ? 'null'
                    : JSON.stringify(message.data),
              })
              .catch(() => {
                cleanup();
              });
          });
          unsubscribers.push(unsubscribe);
        }

        // Flush stream headers immediately with an SSE comment frame.
        try {
          await stream.write(':connected\n\n');
        } catch {
          cleanup();
          return;
        }

        if (closed) {
          return;
        }

        heartbeatTimer = setInterval(() => {
          if (closed) {
            cleanup();
            return;
          }
          void stream.write(':heartbeat\n\n').catch(() => {
            cleanup();
          });
        }, heartbeatIntervalMs);

        await done;
      } finally {
        cleanup();
      }
    });

    res.headers.set(
      'Cache-Control',
      orderChannels.length > 0
        ? 'no-store, no-transform'
        : 'no-cache, no-transform',
    );
    res.headers.set('X-Accel-Buffering', 'no');
    return res;
  });

  return router;
}
