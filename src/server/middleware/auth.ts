import type { DatabaseSync } from 'node:sqlite';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Role } from '../../shared/types';
import type { RealtimeHub } from '../realtime/hub';
import {
  getSessionUser,
  SESSION_COOKIE_NAME,
  type AuthUser,
} from '../services/authService';

export type AppEnv = {
  Variables: {
    db: DatabaseSync;
    realtimeHub: RealtimeHub;
    user: AuthUser;
    sessionId: string;
    sessionToken: string;
  };
};

export function extractTokenFromRequest(c: Context): {
  token: string | null;
  invalidHeader: boolean;
} {
  const authHeader = c.req.header('authorization');
  if (authHeader !== undefined) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (!match) {
      return { token: null, invalidHeader: true };
    }
    return { token: match[1], invalidHeader: false };
  }

  const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
  return { token: cookieToken ?? null, invalidHeader: false };
}

export function requireAuth(
  allowedRoles?: Role[],
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const db = c.get('db');
    if (!db) {
      return c.json(
        { error: 'Konfigurasi database belum tersedia.', code: 'SERVER_ERROR' },
        500,
      );
    }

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

    if (
      allowedRoles &&
      allowedRoles.length > 0 &&
      !allowedRoles.includes(session.user.role)
    ) {
      return c.json(
        {
          error: 'Anda tidak memiliki akses untuk tindakan ini.',
          code: 'FORBIDDEN',
        },
        403,
      );
    }

    c.set('user', session.user);
    c.set('sessionId', session.sessionId);
    c.set('sessionToken', token);
    await next();
  };
}
