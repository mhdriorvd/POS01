import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SALT_BYTES = 16;
const KEY_BYTES = 64;
const SALT_HEX_RE = /^[0-9a-f]{32}$/;
const DERIVED_HEX_RE = /^[0-9a-f]{128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

export function hashSecret(plain: string): string {
  const saltHex = randomBytes(SALT_BYTES).toString('hex');
  const derivedHex = scryptSync(plain, saltHex, KEY_BYTES).toString('hex');
  return `scrypt:${saltHex}:${derivedHex}`;
}

export function verifySecret(plain: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const saltHex = parts[1];
  const derivedHex = parts[2];
  if (!SALT_HEX_RE.test(saltHex) || !DERIVED_HEX_RE.test(derivedHex)) {
    return false;
  }

  const expected = Buffer.from(derivedHex, 'hex');
  const actual = scryptSync(plain, saltHex, KEY_BYTES);
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function verifyOpaqueToken(
  token: string,
  storedHash: string | null | undefined,
): boolean {
  if (!token || !storedHash || !SHA256_HEX_RE.test(storedHash)) {
    return false;
  }
  const actual = Buffer.from(hashOpaqueToken(token), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}
