import { ApiError, type PublicUserDto, type ShiftDto } from './api';

export const OFFLINE_SESSION_STORAGE_KEY = 'pos01-offline-session';
export const OFFLINE_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SESSION_CHECK_TIMEOUT_MS = 8000;

export interface OfflineSessionSnapshot {
  user: PublicUserDto;
  outletName: string;
  activeShift: ShiftDto | null;
  /** When the server last confirmed `activeShift`; null until it has. The 24 hours count from here. */
  shiftSavedAt: number | null;
}

type OfflineSessionPatch = Partial<
  Pick<OfflineSessionSnapshot, 'user' | 'outletName' | 'activeShift' | 'shiftSavedAt'>
>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSnapshot(value: unknown): value is OfflineSessionSnapshot {
  if (!isRecord(value)) return false;
  return (
    isRecord(value.user) &&
    typeof value.user.id === 'string' &&
    typeof value.user.role === 'string' &&
    typeof value.outletName === 'string' &&
    (value.activeShift === null || isRecord(value.activeShift)) &&
    (value.shiftSavedAt === null ||
      (typeof value.shiftSavedAt === 'number' && Number.isFinite(value.shiftSavedAt)))
  );
}

/** The stored snapshot, or null when it is missing, unreadable or storage is blocked. */
export function readOfflineSession(): OfflineSessionSnapshot | null {
  try {
    const raw = localStorage.getItem(OFFLINE_SESSION_STORAGE_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return isSnapshot(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Merges `patch` into the stored snapshot. A patch with an `activeShift` is the server's answer
 * about the shift, so it stamps `shiftSavedAt` with `now`; a patch that only names the user or the
 * outlet leaves the shift time alone, and a patch that carries its own `shiftSavedAt` (a PIN
 * switch keeping the saved shift) keeps that one. A patch with a different user replaces the
 * whole snapshot, so a second person on the same tablet never inherits the previous person's
 * outlet or shift. A patch without a user is ignored when nothing is stored.
 */
export function saveOfflineSession(patch: OfflineSessionPatch, now: number = Date.now()): void {
  try {
    const current = readOfflineSession();
    const user = patch.user ?? current?.user;
    if (!user) return;

    const sameUser = current !== null && current.user.id === user.id;
    const base = sameUser ? current : null;
    const shiftConfirmed = patch.activeShift !== undefined;
    const next: OfflineSessionSnapshot = {
      user,
      outletName: patch.outletName ?? base?.outletName ?? '',
      activeShift: patch.activeShift !== undefined ? patch.activeShift : (base?.activeShift ?? null),
      shiftSavedAt:
        patch.shiftSavedAt !== undefined
          ? patch.shiftSavedAt
          : shiftConfirmed
            ? now
            : (base?.shiftSavedAt ?? null),
    };
    localStorage.setItem(OFFLINE_SESSION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage is full or blocked: the offline fallback is simply unavailable.
  }
}

export function clearOfflineSession(): void {
  try {
    localStorage.removeItem(OFFLINE_SESSION_STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

/**
 * The snapshot when it is safe to open the cashier screen without the server: a shift the server
 * confirmed open within the last 24 hours, and a role that may use the cashier screen.
 */
export function usableOfflineSession(now: number = Date.now()): OfflineSessionSnapshot | null {
  const snapshot = readOfflineSession();
  if (!snapshot) return null;
  if (snapshot.shiftSavedAt === null) return null;
  if (now - snapshot.shiftSavedAt > OFFLINE_SESSION_MAX_AGE_MS) return null;
  if (snapshot.activeShift?.status !== 'OPEN') return null;
  if (snapshot.user.role !== 'OWNER' && snapshot.user.role !== 'CASHIER') return null;
  return snapshot;
}

/** True when a failed request means the server is unreachable or broken, not that we are signed out. */
export function isOfflineFailure(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 0 || err.status >= 500);
}
