import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret, verifyOwnerPin } from '../../src/server/services/authService';

function setupTestEnv(): {
  db: DatabaseSync;
  app: ReturnType<typeof createApp>;
  outletId: string;
  ownerId: string;
} {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  const app = createApp(db);
  return { db, app, outletId, ownerId };
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = /pos01_session=([^;]+)/.exec(setCookie);
  return match ? `pos01_session=${match[1]}` : '';
}

function expectNoHashes(payload: unknown): void {
  const serialized = JSON.stringify(payload);
  expect(serialized).not.toContain('password_hash');
  expect(serialized).not.toContain('pin_hash');
  expect(serialized).not.toContain('scrypt:');
}

describe('Auth, RBAC, and PIN verification', () => {
  it('serves the single outlet name and logo publicly for the login screen, and nothing once a second outlet exists', async () => {
    const { app, db, outletId } = setupTestEnv();
    db.prepare("UPDATE outlets SET name = ?, logo_url = ? WHERE id = ?").run(
      '  Rindang Kopi & Dapur ',
      '/demo/logo-rindang.svg',
      outletId,
    );

    const res = await app.request('/api/auth/branding');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      branding: { name: 'Rindang Kopi & Dapur', logoUrl: '/demo/logo-rindang.svg' },
    });

    db.prepare('UPDATE outlets SET logo_url = ? WHERE id = ?').run('   ', outletId);
    const noLogo = await app.request('/api/auth/branding');
    expect(await noLogo.json()).toEqual({
      branding: { name: 'Rindang Kopi & Dapur', logoUrl: null },
    });

    db.prepare("INSERT INTO outlets (id, name, address, phone, language) VALUES ('outlet-2', 'Cabang Dua', '', '', 'id')").run();
    const multi = await app.request('/api/auth/branding');
    expect(multi.status).toBe(200);
    expect(await multi.json()).toEqual({ branding: null });
  });

  it('logs in Owner, creates Cashier user, switches active session via Cashier PIN, and blocks Cashier from Owner-only user creation', async () => {
    const { app } = setupTestEnv();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'password123',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as {
      token: string;
      expiresAt: string;
      user: { role: string };
    };
    expectNoHashes(loginBody);
    const ownerToken = loginBody.token;
    expect(ownerToken).toMatch(/^[0-9a-f]{64}$/);
    expect(loginBody.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(loginBody.user.role).toBe('OWNER');

    const createStaff = await app.request('/api/auth/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        name: 'Kasir 1',
        email: 'kasir@kafe.local',
        password: 'password123',
        role: 'CASHIER',
        pin: '5678',
      }),
    });
    expect(createStaff.status).toBe(201);
    const createdBody = await createStaff.json();
    expectNoHashes(createdBody);

    const switchRes = await app.request('/api/auth/switch-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ pin: '5678' }),
    });
    expect(switchRes.status).toBe(200);
    const switchBody = (await switchRes.json()) as {
      token: string;
      expiresAt: string;
      user: { role: string; name: string };
    };
    expectNoHashes(switchBody);
    expect(switchBody.user.role).toBe('CASHIER');
    expect(switchBody.user.name).toBe('Kasir 1');
    expect(switchBody.token).not.toBe(ownerToken);
    expect(switchBody.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    // Caller's prior session must be revoked atomically on PIN handoff.
    const oldOwnerMe = await app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(oldOwnerMe.status).toBe(401);

    const forbidden = await app.request('/api/auth/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${switchBody.token}`,
      },
      body: JSON.stringify({
        name: 'X',
        email: 'x@kafe.local',
        password: 'password123',
        role: 'KITCHEN',
        pin: '9999',
      }),
    });
    expect(forbidden.status).toBe(403);

    const forbiddenList = await app.request('/api/auth/users', {
      headers: { Authorization: `Bearer ${switchBody.token}` },
    });
    expect(forbiddenList.status).toBe(403);

    const forbiddenPatch = await app.request('/api/auth/users/any-id', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${switchBody.token}`,
      },
      body: JSON.stringify({ name: 'Edit' }),
    });
    expect(forbiddenPatch.status).toBe(403);
  });

  it('supports HttpOnly session cookie, /me, logout revocation, and rejects malformed Bearer fallback', async () => {
    const { db, app } = setupTestEnv();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'OWNER@KAFE.LOCAL',
        password: 'password123',
      }),
    });
    expect(loginRes.status).toBe(200);
    const setCookieHeader = loginRes.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toContain('pos01_session=');
    expect(setCookieHeader.toLowerCase()).toContain('httponly');
    expect(setCookieHeader.toLowerCase()).toContain('samesite=lax');

    const cookieHeader = extractSessionCookie(loginRes);
    expect(cookieHeader).not.toBe('');

    const meCookieRes = await app.request('/api/auth/me', {
      headers: { Cookie: cookieHeader },
    });
    expect(meCookieRes.status).toBe(200);
    const meBody = (await meCookieRes.json()) as {
      user: { email: string; role: string; has_pin: boolean };
    };
    expectNoHashes(meBody);
    expect(meBody.user.email).toBe('owner@kafe.local');
    expect(meBody.user.has_pin).toBe(true);

    // Raw token must never be stored in SQLite sessions table.
    const rawToken = cookieHeader.replace('pos01_session=', '');
    const storedTokens = db
      .prepare('SELECT token_hash FROM sessions')
      .all() as { token_hash: string }[];
    expect(storedTokens).toHaveLength(1);
    expect(storedTokens[0].token_hash).not.toBe(rawToken);

    // Explicit malformed Authorization header must not fall back to valid cookie.
    const badBearerRes = await app.request('/api/auth/me', {
      headers: {
        Authorization: 'Bearer invalidtoken',
        Cookie: cookieHeader,
      },
    });
    expect(badBearerRes.status).toBe(401);

    const logoutRes = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookieHeader },
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie') ?? '').toContain('Max-Age=0');

    const meAfterLogout = await app.request('/api/auth/me', {
      headers: { Cookie: cookieHeader },
    });
    expect(meAfterLogout.status).toBe(401);
  });

  it('rejects invalid credentials, expired sessions, and invalid JSON', async () => {
    const { db, app } = setupTestEnv();

    const badJsonRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid',
    });
    expect(badJsonRes.status).toBe(400);

    const wrongPw = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'wrong-password',
      }),
    });
    expect(wrongPw.status).toBe(401);
    expectNoHashes(await wrongPw.json());

    const unknownEmail = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'tidakada@kafe.local',
        password: 'password123',
      }),
    });
    expect(unknownEmail.status).toBe(401);

    const unauthMe = await app.request('/api/auth/me');
    expect(unauthMe.status).toBe(401);

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'password123',
      }),
    });
    const { token } = (await loginRes.json()) as { token: string };

    // Expire session using SQLite datetime format.
    db.prepare(
      "UPDATE sessions SET expires_at = datetime('now', '-1 hour')",
    ).run();

    const expiredRes = await app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(expiredRes.status).toBe(401);

    const remainingSessions = db
      .prepare('SELECT COUNT(*) AS cnt FROM sessions')
      .get() as { cnt: number };
    expect(remainingSessions.cnt).toBe(0);
  });

  it('rejects duplicate email or duplicate PIN within same outlet and supports staff listing/updating', async () => {
    const { app, ownerId } = setupTestEnv();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'password123',
      }),
    });
    const { token: ownerToken } = (await loginRes.json()) as { token: string };

    const dupEmail = await app.request('/api/auth/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        name: 'Duplikat Email',
        email: 'OWNER@kafe.local',
        password: 'password123',
        role: 'CASHIER',
        pin: '2222',
      }),
    });
    expect(dupEmail.status).toBe(409);

    const dupPin = await app.request('/api/auth/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        name: 'Duplikat PIN',
        email: 'kasir2@kafe.local',
        password: 'password123',
        role: 'CASHIER',
        pin: '1234',
      }),
    });
    expect(dupPin.status).toBe(409);

    // PIN-only staff account is valid.
    const baristaRes = await app.request('/api/auth/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        name: 'Barista 1',
        role: 'BARISTA',
        pin: '4321',
      }),
    });
    expect(baristaRes.status).toBe(201);
    const barista = ((await baristaRes.json()) as { user: { id: string } })
      .user;

    // Setting password without email on a PIN-only user must be rejected.
    const orphanPassword = await app.request(`/api/auth/users/${barista.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ password: 'password123' }),
    });
    expect(orphanPassword.status).toBe(400);

    // Duplicate PIN on PATCH must be rejected.
    const patchDupPin = await app.request(`/api/auth/users/${barista.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(patchDupPin.status).toBe(409);

    // Cannot deactivate last active owner.
    const deactivateOwner = await app.request(`/api/auth/users/${ownerId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ is_active: false }),
    });
    expect(deactivateOwner.status).toBe(400);

    // List staff returns owner and barista with zero hash leakage.
    const listRes = await app.request('/api/auth/users', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { users: { id: string }[] };
    expectNoHashes(listBody);
    expect(listBody.users).toHaveLength(2);

    // Log in as barista via switch-pin, confirm prior owner token is revoked, then re-login Owner to deactivate barista.
    const switchBarista = await app.request('/api/auth/switch-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ pin: '4321' }),
    });
    expect(switchBarista.status).toBe(200);
    const { token: baristaToken } = (await switchBarista.json()) as {
      token: string;
    };

    const oldOwnerAfterSwitch = await app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(oldOwnerAfterSwitch.status).toBe(401);

    const ownerRelogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'password123',
      }),
    });
    expect(ownerRelogin.status).toBe(200);
    const { token: ownerToken2 } = (await ownerRelogin.json()) as {
      token: string;
    };

    const deactivateBarista = await app.request(
      `/api/auth/users/${barista.id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken2}`,
        },
        body: JSON.stringify({ is_active: false }),
      },
    );
    expect(deactivateBarista.status).toBe(200);

    const baristaMeAfterDeactivate = await app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${baristaToken}` },
    });
    expect(baristaMeAfterDeactivate.status).toBe(401);

    const switchInactive = await app.request('/api/auth/switch-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken2}`,
      },
      body: JSON.stringify({ pin: '4321' }),
    });
    expect(switchInactive.status).toBe(401);
  });

  it('revokes other active sessions when clearing email login on a staff account', async () => {
    const { app } = setupTestEnv();

    const ownerLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'password123',
      }),
    });
    const { token: ownerToken } = (await ownerLogin.json()) as { token: string };

    const createKasir = await app.request('/api/auth/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        name: 'Kasir Dual',
        email: 'dual@kafe.local',
        password: 'password123',
        role: 'CASHIER',
        pin: '6789',
      }),
    });
    expect(createKasir.status).toBe(201);
    const kasir = ((await createKasir.json()) as { user: { id: string } }).user;

    const kasirLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'dual@kafe.local',
        password: 'password123',
      }),
    });
    expect(kasirLogin.status).toBe(200);
    const { token: kasirToken } = (await kasirLogin.json()) as { token: string };

    const clearEmailRes = await app.request(`/api/auth/users/${kasir.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ email: null }),
    });
    expect(clearEmailRes.status).toBe(200);
    const updatedBody = (await clearEmailRes.json()) as {
      user: { email: string | null; has_pin: boolean };
    };
    expect(updatedBody.user.email).toBeNull();
    expect(updatedBody.user.has_pin).toBe(true);

    const kasirMe = await app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${kasirToken}` },
    });
    expect(kasirMe.status).toBe(401);

    const kasirRelogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'dual@kafe.local',
        password: 'password123',
      }),
    });
    expect(kasirRelogin.status).toBe(401);
  });

  it('rate limits repeated failed login, switch-pin, and verify-owner-pin attempts with 429', async () => {
    const { app } = setupTestEnv();

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'password123',
      }),
    });
    const { token: ownerToken } = (await loginRes.json()) as { token: string };

    for (let i = 0; i < 10; i += 1) {
      const fail = await app.request('/api/auth/verify-owner-pin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ pin: '9999' }),
      });
      expect(fail.status).toBe(401);
    }

    const blockedOwnerPin = await app.request('/api/auth/verify-owner-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(blockedOwnerPin.status).toBe(429);
    const blockedBody = (await blockedOwnerPin.json()) as {
      valid: boolean;
      error: string;
    };
    expect(blockedBody.valid).toBe(false);
    expect(blockedBody.error).toBe(
      'Too many failed attempts. Try again in a few minutes.',
    );

    for (let i = 0; i < 10; i += 1) {
      const fail = await app.request('/api/auth/switch-pin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ pin: '9999' }),
      });
      expect(fail.status).toBe(401);
    }

    const blockedSwitch = await app.request('/api/auth/switch-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(blockedSwitch.status).toBe(429);

    for (let i = 0; i < 10; i += 1) {
      const fail = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'owner@kafe.local',
          password: 'wrong-password',
        }),
      });
      expect(fail.status).toBe(401);
    }

    const blockedLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'password123',
      }),
    });
    expect(blockedLogin.status).toBe(429);
  }, 20_000);

  it('verifies Owner PIN for privileged actions and rejects Cashier or inactive Owner PIN', async () => {
    const { db, app, outletId, ownerId } = setupTestEnv();

    const unauthVerify = await app.request('/api/auth/verify-owner-pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(unauthVerify.status).toBe(401);

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'password123',
      }),
    });
    const { token: ownerToken } = (await loginRes.json()) as { token: string };

    const createCashier = await app.request('/api/auth/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        name: 'Kasir A',
        role: 'CASHIER',
        pin: '5678',
      }),
    });
    expect(createCashier.status).toBe(201);

    const switchRes = await app.request('/api/auth/switch-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ pin: '5678' }),
    });
    const { token: cashierToken } = (await switchRes.json()) as {
      token: string;
    };

    const validOwnerPinRes = await app.request('/api/auth/verify-owner-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cashierToken}`,
      },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(validOwnerPinRes.status).toBe(200);
    expect(await validOwnerPinRes.json()).toEqual({
      valid: true,
      ownerId,
    });

    const cashierPinRejected = await app.request('/api/auth/verify-owner-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cashierToken}`,
      },
      body: JSON.stringify({ pin: '5678' }),
    });
    expect(cashierPinRejected.status).toBe(401);
    const rejBody = (await cashierPinRejected.json()) as {
      valid: boolean;
      code?: string;
    };
    expect(rejBody.valid).toBe(false);
    expect(rejBody.code).toBe('INVALID_OWNER_PIN');

    const invalidPinFormat = await app.request('/api/auth/verify-owner-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cashierToken}`,
      },
      body: JSON.stringify({ pin: 'abcd' }),
    });
    expect(invalidPinFormat.status).toBe(400);

    // Inactive owner PIN cannot approve.
    db.prepare(
      `INSERT INTO users (id, outlet_id, name, pin_hash, role, is_active)
       VALUES ('owner-inactive', ?, 'Pemilik Nonaktif', ?, 'OWNER', 0)`,
    ).run(outletId, hashSecret('7777'));
    expect(verifyOwnerPin(db, outletId, '7777')).toEqual({ valid: false });
    expect(verifyOwnerPin(db, outletId, '1234')).toEqual({
      valid: true,
      ownerId,
    });
  });

  it('isolates users, PIN uniqueness, and PIN switching per outlet', async () => {
    const { db, app } = setupTestEnv();

    // Seed second outlet with identical PIN to verify strict outlet scoping.
    db.prepare(
      `INSERT INTO outlets (id, name, address, phone, language)
       VALUES ('outlet-other', 'Cabang Lain', '', '', 'id')`,
    ).run();
    db.prepare(
      `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
       VALUES ('owner-other', 'outlet-other', 'Pemilik Lain', 'other@kafe.local', ?, ?, 'OWNER', 1)`,
    ).run(hashSecret('password123'), hashSecret('8888'));

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@kafe.local',
        password: 'password123',
      }),
    });
    const { token: ownerToken } = (await loginRes.json()) as { token: string };

    // Creating cashier with same PIN as another outlet owner is allowed.
    const createCashier = await app.request('/api/auth/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        name: 'Kasir A',
        role: 'CASHIER',
        pin: '8888',
      }),
    });
    expect(createCashier.status).toBe(201);

    // Outlet A owner cannot modify Outlet B owner.
    const crossPatch = await app.request('/api/auth/users/owner-other', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ name: 'Hacked' }),
    });
    expect(crossPatch.status).toBe(404);

    // Switch PIN returns 401 on unknown PIN and never switches to another outlet.
    const badSwitch = await app.request('/api/auth/switch-pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ pin: '9999' }),
    });
    expect(badSwitch.status).toBe(401);
  });
});
