import { Hono, type Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import {
  extractTokenFromRequest,
  requireAuth,
  type AppEnv,
} from '../middleware/auth';
import {
  AuthError,
  createStaffUser,
  getUserById,
  listUsers,
  loginWithEmailPassword,
  revokeSession,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  switchUserByPin,
  updateStaffUser,
  verifyOwnerPin,
} from '../services/authService';

const roleSchema = z.enum(['OWNER', 'CASHIER', 'BARISTA', 'KITCHEN']);

const pinSchema = z
  .string()
  .regex(/^\d{4,8}$/, 'PIN harus berupa 4 sampai 8 digit angka.');

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Format email tidak valid.')
    .max(255, 'Email terlalu panjang.'),
  password: z
    .string()
    .min(1, 'Kata sandi wajib diisi.')
    .max(128, 'Kata sandi terlalu panjang.'),
});

const pinActionSchema = z.object({
  pin: pinSchema,
});

const createUserSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nama wajib diisi.')
    .max(120, 'Nama maksimal 120 karakter.'),
  email: z
    .string()
    .trim()
    .email('Format email tidak valid.')
    .max(255, 'Email terlalu panjang.')
    .optional()
    .nullable(),
  password: z
    .string()
    .min(6, 'Kata sandi minimal 6 karakter.')
    .max(128, 'Kata sandi terlalu panjang.')
    .optional()
    .nullable(),
  role: roleSchema,
  pin: pinSchema.optional().nullable(),
  is_active: z.boolean().optional(),
});

const updateUserSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nama wajib diisi.')
    .max(120, 'Nama maksimal 120 karakter.')
    .optional(),
  email: z
    .string()
    .trim()
    .email('Format email tidak valid.')
    .max(255, 'Email terlalu panjang.')
    .optional()
    .nullable(),
  password: z
    .string()
    .min(6, 'Kata sandi minimal 6 karakter.')
    .max(128, 'Kata sandi terlalu panjang.')
    .optional()
    .nullable(),
  role: roleSchema.optional(),
  pin: pinSchema.optional().nullable(),
  is_active: z.boolean().optional(),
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

function isHttpsRequest(c: Context<AppEnv>): boolean {
  return (
    c.req.url.startsWith('https://') ||
    c.req.header('x-forwarded-proto') === 'https'
  );
}

function setSessionCookie(c: Context<AppEnv>, token: string): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: isHttpsRequest(c),
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

const RATE_LIMIT_MAX_FAILURES = 10;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MESSAGE =
  'Terlalu banyak percobaan gagal. Coba lagi beberapa menit lagi.';

interface FailedAttemptLimiter {
  isBlocked(key: string): boolean;
  recordFailure(key: string): void;
  reset(key: string): void;
}

function createFailedAttemptLimiter(
  maxFailures: number = RATE_LIMIT_MAX_FAILURES,
  windowMs: number = RATE_LIMIT_WINDOW_MS,
): FailedAttemptLimiter {
  const attempts = new Map<string, number[]>();

  function prune(key: string, now: number): number[] {
    const cutoff = now - windowMs;
    const recent = (attempts.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      attempts.delete(key);
    } else {
      attempts.set(key, recent);
    }
    return recent;
  }

  return {
    isBlocked(key: string): boolean {
      return prune(key, Date.now()).length >= maxFailures;
    },
    recordFailure(key: string): void {
      const now = Date.now();
      const recent = prune(key, now);
      recent.push(now);
      attempts.set(key, recent);
    },
    reset(key: string): void {
      attempts.delete(key);
    },
  };
}

function getClientKey(c: Context<AppEnv>): string {
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = c.req.header('x-real-ip')?.trim();
  return forwarded || realIp || 'local';
}

function handleAuthError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof AuthError) {
    return c.json({ error: err.message, code: err.code }, err.status);
  }
  throw err;
}

export function createAuthRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const limiter = createFailedAttemptLimiter();

  router.post('/login', async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }

    const parsed = loginSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message ?? 'Data login tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const rateKey = `login:${getClientKey(c)}`;
    if (limiter.isBlocked(rateKey)) {
      return c.json(
        { error: RATE_LIMIT_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    try {
      const result = loginWithEmailPassword(
        c.get('db'),
        parsed.data.email,
        parsed.data.password,
      );
      limiter.reset(rateKey);
      setSessionCookie(c, result.token);
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof AuthError && err.status === 401) {
        limiter.recordFailure(rateKey);
      }
      return handleAuthError(c, err);
    }
  });

  router.post('/logout', (c) => {
    const { token } = extractTokenFromRequest(c);
    if (token) {
      revokeSession(c.get('db'), token);
    }
    deleteCookie(c, SESSION_COOKIE_NAME, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(c),
    });
    return c.json({ ok: true }, 200);
  });

  router.get('/me', requireAuth(), (c) => {
    const currentUser = c.get('user');
    const user = getUserById(c.get('db'), currentUser.outletId, currentUser.id);
    if (!user) {
      return c.json(
        { error: 'Akun tidak ditemukan.', code: 'UNAUTHORIZED' },
        401,
      );
    }
    return c.json({ user }, 200);
  });

  router.post('/switch-pin', requireAuth(), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }

    const parsed = pinActionSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message ?? 'Format PIN tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const currentUser = c.get('user');
    const rateKey = `switch-pin:${getClientKey(c)}:${currentUser.outletId}`;
    if (limiter.isBlocked(rateKey)) {
      return c.json(
        { error: RATE_LIMIT_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    try {
      const result = switchUserByPin(
        c.get('db'),
        currentUser.outletId,
        parsed.data.pin,
        c.get('sessionToken'),
      );
      limiter.reset(rateKey);
      setSessionCookie(c, result.token);
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof AuthError && err.status === 401) {
        limiter.recordFailure(rateKey);
      }
      return handleAuthError(c, err);
    }
  });

  router.post('/verify-owner-pin', requireAuth(), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }

    const parsed = pinActionSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          valid: false,
          error: parsed.error.issues[0]?.message ?? 'Format PIN tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const currentUser = c.get('user');
    const rateKey = `verify-owner-pin:${getClientKey(c)}:${currentUser.outletId}:${currentUser.id}`;
    if (limiter.isBlocked(rateKey)) {
      return c.json(
        { valid: false, error: RATE_LIMIT_MESSAGE, code: 'RATE_LIMITED' },
        429,
      );
    }

    const result = verifyOwnerPin(
      c.get('db'),
      currentUser.outletId,
      parsed.data.pin,
    );
    if (!result.valid) {
      limiter.recordFailure(rateKey);
      return c.json(
        {
          valid: false,
          code: 'INVALID_OWNER_PIN',
          error: 'PIN Pemilik tidak valid.',
        },
        401,
      );
    }
    limiter.reset(rateKey);
    return c.json({ valid: true, ownerId: result.ownerId }, 200);
  });

  router.get('/users', requireAuth(['OWNER']), (c) => {
    const currentUser = c.get('user');
    const users = listUsers(c.get('db'), currentUser.outletId);
    return c.json({ users }, 200);
  });

  router.post('/users', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }

    const parsed = createUserSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message ?? 'Data staf tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const currentUser = c.get('user');
      const user = createStaffUser(
        c.get('db'),
        currentUser.outletId,
        parsed.data,
      );
      return c.json({ user }, 201);
    } catch (err) {
      return handleAuthError(c, err);
    }
  });

  router.patch('/users/:id', requireAuth(['OWNER']), async (c) => {
    const raw = await readJsonBody(c);
    if (!raw.ok) {
      return raw.response;
    }

    const parsed = updateUserSchema.safeParse(raw.data);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message ?? 'Data staf tidak valid.',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    if (
      parsed.data.name === undefined &&
      parsed.data.email === undefined &&
      parsed.data.password === undefined &&
      parsed.data.role === undefined &&
      parsed.data.pin === undefined &&
      parsed.data.is_active === undefined
    ) {
      return c.json(
        { error: 'Tidak ada data yang diubah.', code: 'EMPTY_UPDATE' },
        400,
      );
    }

    try {
      const currentUser = c.get('user');
      const userId = c.req.param('id');
      const user = updateStaffUser(
        c.get('db'),
        currentUser.outletId,
        userId,
        parsed.data,
        { excludeSessionId: c.get('sessionId') },
      );
      return c.json({ user }, 200);
    } catch (err) {
      return handleAuthError(c, err);
    }
  });

  return router;
}
