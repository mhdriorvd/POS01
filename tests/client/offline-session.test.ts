import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  authApi,
  reportsApi,
  type PublicUserDto,
  type ShiftDto,
} from '../../src/client/lib/api';
import {
  OFFLINE_SESSION_MAX_AGE_MS,
  OFFLINE_SESSION_STORAGE_KEY,
  SESSION_CHECK_TIMEOUT_MS,
  clearOfflineSession,
  isOfflineFailure,
  readOfflineSession,
  saveOfflineSession,
  usableOfflineSession,
} from '../../src/client/lib/offlineSession';
import type { Role } from '../../src/shared/types';

function makeUser(id: string, role: Role = 'CASHIER'): PublicUserDto {
  return {
    id,
    outlet_id: 'outlet-1',
    name: `User ${id}`,
    email: `${id}@example.test`,
    role,
    is_active: true,
    has_pin: true,
    created_at: '2027-01-01T00:00:00.000Z',
    updated_at: '2027-01-01T00:00:00.000Z',
  };
}

function makeShift(status: ShiftDto['status'] = 'OPEN'): ShiftDto {
  return {
    id: 'shift-1',
    outletId: 'outlet-1',
    openedByUserId: 'u1',
    closedByUserId: null,
    openingCashRp: 100000,
    expectedCashRp: null,
    actualCashRp: null,
    varianceRp: null,
    notes: '',
    status,
    openedAt: '2027-01-01T01:00:00.000Z',
    closedAt: null,
  };
}

const T0 = 1_800_000_000_000;
const HOUR_MS = 60 * 60 * 1000;

describe('offline session snapshot', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes the agreed constants', () => {
    expect(OFFLINE_SESSION_STORAGE_KEY).toBe('pos01-offline-session');
    expect(OFFLINE_SESSION_MAX_AGE_MS).toBe(24 * 60 * 60 * 1000);
    expect(SESSION_CHECK_TIMEOUT_MS).toBe(8000);
  });

  it('merges a later patch into the stored snapshot and stamps the shift when it is saved', () => {
    const user = makeUser('u1');
    const shift = makeShift();
    saveOfflineSession({ user, outletName: 'Azhariv' }, T0);
    saveOfflineSession({ activeShift: shift }, T0 + 5000);

    expect(readOfflineSession()).toEqual({
      user,
      outletName: 'Azhariv',
      activeShift: shift,
      shiftSavedAt: T0 + 5000,
    });
  });

  it('starts with no shift, no shift time and an empty outlet name when only the user is given', () => {
    saveOfflineSession({ user: makeUser('u1') }, T0);
    expect(readOfflineSession()).toMatchObject({
      outletName: '',
      activeShift: null,
      shiftSavedAt: null,
    });
  });

  it('replaces the whole snapshot when a different user is saved', () => {
    saveOfflineSession({ user: makeUser('u1'), outletName: 'Azhariv', activeShift: makeShift() }, T0);
    const userB = makeUser('u2');
    saveOfflineSession({ user: userB }, T0 + 1000);

    expect(readOfflineSession()).toEqual({
      user: userB,
      outletName: '',
      activeShift: null,
      shiftSavedAt: null,
    });
  });

  it('keeps the other fields and the shift time when the same user is saved again', () => {
    const shift = makeShift();
    saveOfflineSession({ user: makeUser('u1'), outletName: 'Azhariv', activeShift: shift }, T0);
    const renamed = { ...makeUser('u1'), name: 'Renamed' };
    saveOfflineSession({ user: renamed }, T0 + 1000);

    expect(readOfflineSession()).toEqual({
      user: renamed,
      outletName: 'Azhariv',
      activeShift: shift,
      shiftSavedAt: T0,
    });
  });

  it('keeps the shift time on an outlet-only patch', () => {
    saveOfflineSession({ user: makeUser('u1'), activeShift: makeShift() }, T0);
    saveOfflineSession({ outletName: 'Azhariv' }, T0 + 1000);
    expect(readOfflineSession()).toMatchObject({ outletName: 'Azhariv', shiftSavedAt: T0 });
  });

  it('lets a patch set the shift back to null, stamped as a shift check', () => {
    saveOfflineSession({ user: makeUser('u1'), activeShift: makeShift() }, T0);
    saveOfflineSession({ activeShift: null }, T0 + 1000);
    expect(readOfflineSession()).toMatchObject({ activeShift: null, shiftSavedAt: T0 + 1000 });
  });

  it('carries an explicit shift time over instead of stamping a new one', () => {
    const shift = makeShift();
    saveOfflineSession({ user: makeUser('u1'), activeShift: shift }, T0);
    // What a PIN switch does: a new person, the same open shift, the time it was last confirmed.
    saveOfflineSession({ user: makeUser('u2'), activeShift: shift, shiftSavedAt: T0 }, T0 + 20 * HOUR_MS);

    expect(readOfflineSession()).toMatchObject({
      user: { id: 'u2' },
      activeShift: shift,
      shiftSavedAt: T0,
    });
  });

  it('ignores a patch without a user when nothing is stored', () => {
    saveOfflineSession({ activeShift: makeShift(), outletName: 'Azhariv' }, T0);
    expect(readOfflineSession()).toBeNull();
    expect(localStorage.getItem(OFFLINE_SESSION_STORAGE_KEY)).toBeNull();
  });

  it('clears the snapshot', () => {
    saveOfflineSession({ user: makeUser('u1') }, T0);
    clearOfflineSession();
    expect(readOfflineSession()).toBeNull();
    expect(localStorage.getItem(OFFLINE_SESSION_STORAGE_KEY)).toBeNull();
  });

  it('reads null for garbage or a snapshot with the wrong shape', () => {
    localStorage.setItem(OFFLINE_SESSION_STORAGE_KEY, '{not json');
    expect(readOfflineSession()).toBeNull();

    localStorage.setItem(OFFLINE_SESSION_STORAGE_KEY, JSON.stringify({ savedAt: 'x' }));
    expect(readOfflineSession()).toBeNull();

    localStorage.setItem(OFFLINE_SESSION_STORAGE_KEY, 'null');
    expect(readOfflineSession()).toBeNull();
  });

  it('reads null for a snapshot saved before the shift time existed or with a bad shift time', () => {
    const stored = { user: makeUser('u1'), outletName: 'Azhariv', activeShift: makeShift() };

    localStorage.setItem(OFFLINE_SESSION_STORAGE_KEY, JSON.stringify({ ...stored, savedAt: T0 }));
    expect(readOfflineSession()).toBeNull();

    localStorage.setItem(
      OFFLINE_SESSION_STORAGE_KEY,
      JSON.stringify({ ...stored, shiftSavedAt: 'yesterday' }),
    );
    expect(readOfflineSession()).toBeNull();
  });

  it('does not throw when storage fails', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    expect(() => saveOfflineSession({ user: makeUser('u1') }, T0)).not.toThrow();

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readOfflineSession()).toBeNull();

    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => clearOfflineSession()).not.toThrow();
  });
});

describe('usableOfflineSession', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('accepts a shift confirmed exactly 24 hours ago and rejects one 1 ms older', () => {
    saveOfflineSession({ user: makeUser('u1'), activeShift: makeShift() }, T0);
    expect(usableOfflineSession(T0 + OFFLINE_SESSION_MAX_AGE_MS)).not.toBeNull();
    expect(usableOfflineSession(T0 + OFFLINE_SESSION_MAX_AGE_MS + 1)).toBeNull();
  });

  it('counts the 24 hours from the last shift check, not from the last time the user was saved', () => {
    saveOfflineSession({ user: makeUser('u1'), activeShift: makeShift() }, T0);
    // The owner's phone keeps re-checking the session on another page, with no shift check.
    saveOfflineSession({ user: makeUser('u1') }, T0 + 20 * HOUR_MS);
    saveOfflineSession({ outletName: 'Azhariv' }, T0 + 21 * HOUR_MS);

    expect(usableOfflineSession(T0 + 25 * HOUR_MS)).toBeNull();
  });

  it('renews the 24 hours when the shift is confirmed again', () => {
    saveOfflineSession({ user: makeUser('u1'), activeShift: makeShift() }, T0);
    saveOfflineSession({ activeShift: makeShift() }, T0 + 20 * HOUR_MS);

    expect(usableOfflineSession(T0 + 25 * HOUR_MS)).not.toBeNull();
    expect(usableOfflineSession(T0 + 44 * HOUR_MS)).not.toBeNull();
    expect(usableOfflineSession(T0 + 44 * HOUR_MS + 1)).toBeNull();
  });

  it('keeps counting from the old shift check across a PIN switch', () => {
    const shift = makeShift();
    saveOfflineSession({ user: makeUser('u1'), activeShift: shift }, T0);
    const previous = readOfflineSession()!;
    saveOfflineSession(
      { user: makeUser('u2'), activeShift: previous.activeShift, shiftSavedAt: previous.shiftSavedAt },
      T0 + 20 * HOUR_MS,
    );

    expect(usableOfflineSession(T0 + 23 * HOUR_MS)?.user.id).toBe('u2');
    expect(usableOfflineSession(T0 + 25 * HOUR_MS)).toBeNull();
  });

  it('is not usable without a shift time', () => {
    saveOfflineSession({ user: makeUser('u1') }, T0);
    expect(usableOfflineSession(T0)).toBeNull();
  });

  it('needs an open shift', () => {
    saveOfflineSession({ user: makeUser('u1'), activeShift: makeShift('CLOSED') }, T0);
    expect(usableOfflineSession(T0)).toBeNull();

    saveOfflineSession({ activeShift: null }, T0);
    expect(usableOfflineSession(T0)).toBeNull();
  });

  it('allows the owner and the cashier only', () => {
    saveOfflineSession({ user: makeUser('u1', 'OWNER'), activeShift: makeShift() }, T0);
    expect(usableOfflineSession(T0)).not.toBeNull();

    saveOfflineSession({ user: makeUser('u2', 'CASHIER'), activeShift: makeShift() }, T0);
    expect(usableOfflineSession(T0)).not.toBeNull();

    saveOfflineSession({ user: makeUser('u3', 'KITCHEN'), activeShift: makeShift() }, T0);
    expect(usableOfflineSession(T0)).toBeNull();

    saveOfflineSession({ user: makeUser('u4', 'BARISTA'), activeShift: makeShift() }, T0);
    expect(usableOfflineSession(T0)).toBeNull();
  });

  it('is null when nothing is stored', () => {
    expect(usableOfflineSession(T0)).toBeNull();
  });
});

describe('isOfflineFailure', () => {
  it('is true for a network failure, a timeout and a server error', () => {
    expect(isOfflineFailure(new ApiError(0, 'NETWORK_ERROR', 'offline'))).toBe(true);
    expect(isOfflineFailure(new ApiError(0, 'TIMEOUT', 'slow'))).toBe(true);
    expect(isOfflineFailure(new ApiError(503, 'REQUEST_FAILED', 'down'))).toBe(true);
    expect(isOfflineFailure(new ApiError(500, 'REQUEST_FAILED', 'boom'))).toBe(true);
  });

  it('is false for a client error or anything that is not an ApiError', () => {
    expect(isOfflineFailure(new ApiError(401, 'UNAUTHORIZED', 'expired'))).toBe(false);
    expect(isOfflineFailure(new ApiError(404, 'REQUEST_FAILED', 'missing'))).toBe(false);
    expect(isOfflineFailure(new Error('plain'))).toBe(false);
    expect(isOfflineFailure(null)).toBe(false);
    expect(isOfflineFailure('nope')).toBe(false);
  });
});

describe('authApi.me timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function stubHangingFetch() {
    const fetchMock = vi.fn((_input: unknown, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('rejects with a TIMEOUT ApiError when the server never answers', async () => {
    stubHangingFetch();
    const outcome = authApi.me({ timeoutMs: 50 }).then(
      () => null,
      (err: unknown) => err,
    );

    await vi.advanceTimersByTimeAsync(50);
    const err = await outcome;

    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 0,
      code: 'TIMEOUT',
      message: 'The server took too long to answer. Check your connection and try again.',
    });
  });

  it('does not time out when the server answers in time', async () => {
    const user = makeUser('u1');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ user }), { status: 200 })),
    );

    const result = await authApi.me({ timeoutMs: 50 });
    expect(result).toEqual({ user });

    await vi.advanceTimersByTimeAsync(1000);
  });

  it('waits without a limit when no timeout is given', async () => {
    const fetchMock = stubHangingFetch();
    let settled = false;
    void authApi.me().then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );

    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still reports a caller abort as a network error, not a timeout', async () => {
    const fetchMock = stubHangingFetch();
    const controller = new AbortController();
    const outcome = reportsApi.getSummary(undefined, controller.signal).then(
      () => null,
      (err: unknown) => err,
    );

    controller.abort();
    const err = await outcome;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(err).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });
});
