import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Role, User } from '../../shared/types';
import { withTransaction } from '../db/transaction';
import { hashSecret, verifySecret } from '../lib/crypto';

export { hashSecret, verifySecret };

export const SESSION_COOKIE_NAME = 'pos01_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface AuthUser {
  id: string;
  outletId: string;
  name: string;
  role: Role;
}

export interface PublicUser extends User {
  email: string | null;
  has_pin: boolean;
  updated_at: string;
}

export interface CreateStaffInput {
  name: string;
  email?: string | null;
  password?: string | null;
  role: Role;
  pin?: string | null;
  is_active?: boolean;
}

export interface UpdateStaffInput {
  name?: string;
  email?: string | null;
  password?: string | null;
  role?: Role;
  pin?: string | null;
  is_active?: boolean;
}

export interface SessionAuthResult {
  sessionId: string;
  user: AuthUser;
}

export interface AuthTokenResult {
  token: string;
  expiresAt: string;
  user: PublicUser;
}

export class AuthError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409;
  readonly code: string;

  constructor(
    status: 400 | 401 | 403 | 404 | 409,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
    this.code = code;
  }
}

interface PublicUserRow {
  id: string;
  outlet_id: string;
  name: string;
  email: string | null;
  role: Role;
  is_active: number;
  has_pin: number;
  created_at: string;
  updated_at: string;
}

interface CredentialUserRow {
  id: string;
  outlet_id: string;
  name: string;
  email: string | null;
  password_hash: string | null;
  pin_hash: string | null;
  role: Role;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface SessionLookupRow {
  session_id: string;
  session_outlet_id: string;
  expires_at: string;
  user_id: string;
  user_outlet_id: string;
  name: string;
  role: Role;
  is_active: number;
}

const PUBLIC_USER_SELECT = `
  id,
  outlet_id,
  name,
  email,
  role,
  is_active,
  CASE WHEN pin_hash IS NOT NULL THEN 1 ELSE 0 END AS has_pin,
  created_at,
  updated_at
`;

function toPublicUser(row: PublicUserRow | CredentialUserRow): PublicUser {
  const hasPin =
    'has_pin' in row ? row.has_pin === 1 : row.pin_hash !== null;
  return {
    id: row.id,
    outlet_id: row.outlet_id,
    name: row.name,
    email: row.email,
    role: row.role,
    is_active: row.is_active === 1,
    has_pin: hasPin,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toSqliteUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function parseUtcTimestamp(value: string): number {
  const normalized = value.includes('T')
    ? value
    : `${value.replace(' ', 'T')}Z`;
  return Date.parse(normalized);
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  return err.message.includes('UNIQUE constraint failed');
}

function assertPinAvailable(
  db: DatabaseSync,
  outletId: string,
  pin: string,
  excludeUserId?: string,
): void {
  const rows = (
    excludeUserId
      ? db
          .prepare(
            `SELECT id, pin_hash FROM users
             WHERE outlet_id = ? AND pin_hash IS NOT NULL AND id <> ?`,
          )
          .all(outletId, excludeUserId)
      : db
          .prepare(
            `SELECT id, pin_hash FROM users
             WHERE outlet_id = ? AND pin_hash IS NOT NULL`,
          )
          .all(outletId)
  ) as { id: string; pin_hash: string }[];

  for (const row of rows) {
    if (verifySecret(pin, row.pin_hash)) {
      throw new AuthError(
        409,
        'DUPLICATE_PIN',
        'Another staff member at this outlet already uses this PIN.',
      );
    }
  }
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(
  db: DatabaseSync,
  userId: string,
  outletId: string,
  ttlMs: number = SESSION_TTL_MS,
): { token: string; sessionId: string; expiresAt: string } {
  const token = randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const sessionId = randomUUID();
  const expiresDate = new Date(Date.now() + ttlMs);
  const expiresAtDb = toSqliteUtc(expiresDate);
  const expiresAt = expiresDate.toISOString();

  db.prepare(
    `INSERT INTO sessions (id, outlet_id, user_id, token_hash, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(sessionId, outletId, userId, tokenHash, expiresAtDb);

  return { token, sessionId, expiresAt };
}

export function getSessionUser(
  db: DatabaseSync,
  token: string,
): SessionAuthResult | null {
  if (!token) {
    return null;
  }
  const tokenHash = hashSessionToken(token);
  const row = db
    .prepare(
      `SELECT
         s.id AS session_id,
         s.outlet_id AS session_outlet_id,
         s.expires_at AS expires_at,
         u.id AS user_id,
         u.outlet_id AS user_outlet_id,
         u.name AS name,
         u.role AS role,
         u.is_active AS is_active
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as SessionLookupRow | undefined;

  if (!row) {
    return null;
  }

  const expiresMs = parseUtcTimestamp(row.expires_at);
  if (
    !Number.isFinite(expiresMs) ||
    expiresMs <= Date.now() ||
    row.is_active !== 1 ||
    row.session_outlet_id !== row.user_outlet_id
  ) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  db.prepare(
    "UPDATE sessions SET last_seen_at = datetime('now') WHERE id = ?",
  ).run(row.session_id);

  return {
    sessionId: row.session_id,
    user: {
      id: row.user_id,
      outletId: row.user_outlet_id,
      name: row.name,
      role: row.role,
    },
  };
}

export function revokeSession(db: DatabaseSync, token: string): void {
  if (!token) {
    return;
  }
  const tokenHash = hashSessionToken(token);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function revokeUserSessions(
  db: DatabaseSync,
  userId: string,
  excludeSessionId?: string,
): void {
  if (excludeSessionId) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(
      userId,
      excludeSessionId,
    );
    return;
  }
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function loginWithEmailPassword(
  db: DatabaseSync,
  email: string,
  password: string,
  outletId?: string,
): AuthTokenResult {
  const normalizedEmail = email.trim().toLowerCase();
  const rows = (
    outletId
      ? db
          .prepare(
            `SELECT id, outlet_id, name, email, password_hash, pin_hash, role, is_active, created_at, updated_at
             FROM users
             WHERE outlet_id = ? AND email IS NOT NULL AND lower(email) = ?`,
          )
          .all(outletId, normalizedEmail)
      : db
          .prepare(
            `SELECT id, outlet_id, name, email, password_hash, pin_hash, role, is_active, created_at, updated_at
             FROM users
             WHERE email IS NOT NULL AND lower(email) = ?`,
          )
          .all(normalizedEmail)
  ) as unknown as CredentialUserRow[];

  const matches: CredentialUserRow[] = [];
  for (const row of rows) {
    if (row.is_active === 1 && row.password_hash !== null) {
      if (verifySecret(password, row.password_hash)) {
        matches.push(row);
      }
    }
  }

  if (matches.length !== 1) {
    throw new AuthError(
      401,
      'INVALID_CREDENTIALS',
      'Invalid email or password.',
    );
  }

  const matched = matches[0];
  const session = createSession(db, matched.id, matched.outlet_id);
  return {
    token: session.token,
    expiresAt: session.expiresAt,
    user: toPublicUser(matched),
  };
}

export interface LoginBranding {
  name: string;
  logoUrl: string | null;
}

/**
 * Outlet name and logo for the login screen, readable before sign-in.
 * Answered only for a single-outlet install so a shared server never lists its outlets.
 * Both values are already public on the QR table menu.
 */
export function getLoginBranding(db: DatabaseSync): LoginBranding | null {
  const rows = db
    .prepare('SELECT name, logo_url FROM outlets ORDER BY created_at ASC LIMIT 2')
    .all() as { name: string; logo_url: string | null }[];
  if (rows.length !== 1) {
    return null;
  }
  const name = rows[0].name.trim();
  if (name.length === 0) {
    return null;
  }
  const logoUrl = rows[0].logo_url?.trim() ?? '';
  return { name, logoUrl: logoUrl.length > 0 ? logoUrl : null };
}

export function getUserById(
  db: DatabaseSync,
  outletId: string,
  userId: string,
): PublicUser | null {
  const row = db
    .prepare(
      `SELECT ${PUBLIC_USER_SELECT}
       FROM users
       WHERE outlet_id = ? AND id = ?`,
    )
    .get(outletId, userId) as PublicUserRow | undefined;
  return row ? toPublicUser(row) : null;
}

export function listUsers(db: DatabaseSync, outletId: string): PublicUser[] {
  const rows = db
    .prepare(
      `SELECT ${PUBLIC_USER_SELECT}
       FROM users
       WHERE outlet_id = ?
       ORDER BY
         CASE role
           WHEN 'OWNER' THEN 0
           WHEN 'CASHIER' THEN 1
           WHEN 'BARISTA' THEN 2
           ELSE 3
         END ASC,
         name ASC,
         created_at ASC`,
    )
    .all(outletId) as unknown as PublicUserRow[];
  return rows.map(toPublicUser);
}

export function createStaffUser(
  db: DatabaseSync,
  outletId: string,
  input: CreateStaffInput,
): PublicUser {
  return withTransaction(db, () => {
    const normalizedEmail = input.email
      ? input.email.trim().toLowerCase()
      : null;
    const password = input.password ?? null;
    const pin = input.pin ?? null;

    if ((normalizedEmail && !password) || (!normalizedEmail && password)) {
      throw new AuthError(
        400,
        'CREDENTIALS_INCOMPLETE',
        'Enter the email and password together.',
      );
    }

    if (!normalizedEmail && !pin) {
      throw new AuthError(
        400,
        'LOGIN_METHOD_REQUIRED',
        'Enter at least an email with a password, or a PIN.',
      );
    }

    if (normalizedEmail) {
      const existingEmail = db
        .prepare(
          `SELECT id FROM users
           WHERE outlet_id = ? AND email IS NOT NULL AND lower(email) = ?`,
        )
        .get(outletId, normalizedEmail) as { id: string } | undefined;
      if (existingEmail) {
        throw new AuthError(
          409,
          'DUPLICATE_EMAIL',
          'Another staff member already uses this email.',
        );
      }
    }

    if (pin !== null) {
      assertPinAvailable(db, outletId, pin);
    }

    const id = randomUUID();
    const passwordHash = password !== null ? hashSecret(password) : null;
    const pinHash = pin !== null ? hashSecret(pin) : null;
    const isActive = input.is_active === false ? 0 : 1;

    try {
      db.prepare(
        `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        outletId,
        input.name.trim(),
        normalizedEmail,
        passwordHash,
        pinHash,
        input.role,
        isActive,
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AuthError(
          409,
          'DUPLICATE_EMAIL',
          'Another staff member already uses this email.',
        );
      }
      throw err;
    }

    const created = getUserById(db, outletId, id);
    if (!created) {
      throw new Error('Failed to load created user.');
    }
    return created;
  });
}

export function updateStaffUser(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  input: UpdateStaffInput,
  options?: { excludeSessionId?: string },
): PublicUser {
  return withTransaction(db, () => {
    const existing = db
      .prepare(
        `SELECT id, outlet_id, name, email, password_hash, pin_hash, role, is_active, created_at, updated_at
         FROM users
         WHERE outlet_id = ? AND id = ?`,
      )
      .get(outletId, userId) as CredentialUserRow | undefined;

    if (!existing) {
      throw new AuthError(
        404,
        'USER_NOT_FOUND',
        'Staff account not found.',
      );
    }

    const nextRole = input.role ?? existing.role;
    const nextIsActive =
      input.is_active !== undefined ? (input.is_active ? 1 : 0) : existing.is_active;

    if (
      existing.role === 'OWNER' &&
      existing.is_active === 1 &&
      (nextRole !== 'OWNER' || nextIsActive === 0)
    ) {
      const activeOwners = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM users
           WHERE outlet_id = ? AND role = 'OWNER' AND is_active = 1`,
        )
        .get(outletId) as { cnt: number };
      if (activeOwners.cnt <= 1) {
        throw new AuthError(
          400,
          'LAST_OWNER',
          'There must be at least one active Owner account.',
        );
      }
    }

    const nextEmail =
      input.email !== undefined
        ? input.email
          ? input.email.trim().toLowerCase()
          : null
        : existing.email;

    if (
      nextEmail === null &&
      input.password !== undefined &&
      input.password !== null
    ) {
      throw new AuthError(
        400,
        'CREDENTIALS_INCOMPLETE',
        'Enter the email and password together.',
      );
    }

    let nextPasswordHash = existing.password_hash;
    if (nextEmail === null) {
      nextPasswordHash = null;
    } else if (input.password !== undefined) {
      if (input.password === null) {
        throw new AuthError(
          400,
          'PASSWORD_REQUIRED',
          "The password can't be empty while email login is on.",
        );
      }
      nextPasswordHash = hashSecret(input.password);
    } else if (!existing.password_hash) {
      throw new AuthError(
        400,
        'PASSWORD_REQUIRED',
        'A password is required when adding a login email.',
      );
    }

    if (input.email !== undefined && nextEmail !== null) {
      const duplicateEmail = db
        .prepare(
          `SELECT id FROM users
           WHERE outlet_id = ? AND email IS NOT NULL AND lower(email) = ? AND id <> ?`,
        )
        .get(outletId, nextEmail, userId) as { id: string } | undefined;
      if (duplicateEmail) {
        throw new AuthError(
          409,
          'DUPLICATE_EMAIL',
          'Another staff member already uses this email.',
        );
      }
    }

    let nextPinHash = existing.pin_hash;
    if (input.pin !== undefined) {
      if (input.pin === null) {
        nextPinHash = null;
      } else {
        assertPinAvailable(db, outletId, input.pin, userId);
        nextPinHash = hashSecret(input.pin);
      }
    }

    if (!nextEmail && !nextPinHash) {
      throw new AuthError(
        400,
        'LOGIN_METHOD_REQUIRED',
        'Enter at least an email with a password, or a PIN.',
      );
    }

    const nextName = input.name !== undefined ? input.name.trim() : existing.name;

    try {
      db.prepare(
        `UPDATE users
         SET name = ?, email = ?, password_hash = ?, pin_hash = ?, role = ?, is_active = ?, updated_at = datetime('now')
         WHERE outlet_id = ? AND id = ?`,
      ).run(
        nextName,
        nextEmail,
        nextPasswordHash,
        nextPinHash,
        nextRole,
        nextIsActive,
        outletId,
        userId,
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AuthError(
          409,
          'DUPLICATE_EMAIL',
          'Another staff member already uses this email.',
        );
      }
      throw err;
    }

    if (nextIsActive === 0) {
      revokeUserSessions(db, userId);
    } else if (
      nextRole !== existing.role ||
      nextEmail !== existing.email ||
      nextPasswordHash !== existing.password_hash ||
      nextPinHash !== existing.pin_hash
    ) {
      revokeUserSessions(db, userId, options?.excludeSessionId);
    }

    const updated = getUserById(db, outletId, userId);
    if (!updated) {
      throw new Error('Failed to load updated user.');
    }
    return updated;
  });
}

export function switchUserByPin(
  db: DatabaseSync,
  outletId: string,
  pin: string,
  previousSessionToken?: string,
): AuthTokenResult {
  return withTransaction(db, () => {
    const rows = db
      .prepare(
        `SELECT id, outlet_id, name, email, password_hash, pin_hash, role, is_active, created_at, updated_at
         FROM users
         WHERE outlet_id = ? AND is_active = 1 AND pin_hash IS NOT NULL`,
      )
      .all(outletId) as unknown as CredentialUserRow[];

    const matches: CredentialUserRow[] = [];
    for (const row of rows) {
      if (row.pin_hash !== null && verifySecret(pin, row.pin_hash)) {
        matches.push(row);
      }
    }

    if (matches.length !== 1) {
      throw new AuthError(401, 'INVALID_PIN', 'Invalid PIN.');
    }

    if (previousSessionToken) {
      revokeSession(db, previousSessionToken);
    }

    const matched = matches[0];
    const session = createSession(db, matched.id, matched.outlet_id);
    return {
      token: session.token,
      expiresAt: session.expiresAt,
      user: toPublicUser(matched),
    };
  });
}

export function verifyOwnerPin(
  db: DatabaseSync,
  outletId: string,
  pin: string,
): { valid: boolean; ownerId?: string } {
  if (!pin) {
    return { valid: false };
  }
  const rows = db
    .prepare(
      `SELECT id, pin_hash
       FROM users
       WHERE outlet_id = ? AND role = 'OWNER' AND is_active = 1 AND pin_hash IS NOT NULL`,
    )
    .all(outletId) as { id: string; pin_hash: string }[];

  const matches: string[] = [];
  for (const row of rows) {
    if (verifySecret(pin, row.pin_hash)) {
      matches.push(row.id);
    }
  }

  if (matches.length !== 1) {
    return { valid: false };
  }
  return { valid: true, ownerId: matches[0] };
}
