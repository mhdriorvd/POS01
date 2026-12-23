import type { Context } from 'hono';

export const RATE_LIMIT_MAX_FAILURES = 10;
export const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
export const RATE_LIMIT_MESSAGE =
  'Terlalu banyak percobaan gagal. Coba lagi beberapa menit lagi.';

export interface FailedAttemptLimiter {
  isBlocked(key: string): boolean;
  recordFailure(key: string): void;
  reset(key: string): void;
}

export function createFailedAttemptLimiter(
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

export function getClientKey(c: Context): string {
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = c.req.header('x-real-ip')?.trim();
  return forwarded || realIp || 'local';
}

export function ownerPinRateKey(
  c: Context,
  outletId: string,
  userId: string,
): string {
  return `verify-owner-pin:${getClientKey(c)}:${outletId}:${userId}`;
}
