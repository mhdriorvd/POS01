import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(20).fill(3)]);
const PDF = new TextEncoder().encode('%PDF-1.7 not an image');
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  seedDefaultOutlet(db, { ownerEmail: 'owner@kafe.local', ownerPassword: 'password123', ownerPin: '1234' });
  const uploadsDir = mkdtempSync(join(tmpdir(), 'pos01-qris-'));
  dirs.push(uploadsDir);
  const app = createApp(db, undefined, { uploadsDir });
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
  });
  const { token } = (await login.json()) as { token: string };
  const upload = (bytes: Uint8Array | null, auth = true) => {
    const form = new FormData();
    if (bytes) form.append('photo', new File([bytes], 'qris.png', { type: 'image/png' }));
    return app.request('/api/settings/qris-photos', {
      method: 'POST',
      headers: auth ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
  };
  return { app, uploadsDir, upload };
}

describe('Cafe QRIS photo', () => {
  it('stores the QRIS photo and serves it to anyone, the guests at a table included', async () => {
    const { app, uploadsDir, upload } = await setup();
    const res = await upload(PNG);
    expect(res.status).toBe(201);
    const { staticQrisUrl } = (await res.json()) as { staticQrisUrl: string };
    expect(staticQrisUrl).toMatch(/^\/api\/settings\/qris-photos\/[0-9a-f-]{36}\.png$/);
    expect(readdirSync(join(uploadsDir, 'qris'))).toEqual([staticQrisUrl.split('/').pop()]);

    const photo = await app.request(staticQrisUrl);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('Content-Type')).toBe('image/png');
    expect(photo.headers.get('Cache-Control')).toContain('immutable');
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(PNG);
  });

  it('refuses a missing photo, a file that is not an image, and a guest upload', async () => {
    const { uploadsDir, upload } = await setup();
    const missing = await upload(null);
    expect([missing.status, ((await missing.json()) as { error: string }).error]).toEqual([400, 'Choose a photo.']);
    const pdf = await upload(PDF);
    expect([pdf.status, ((await pdf.json()) as { code: string }).code]).toEqual([400, 'PHOTO_TYPE']);
    expect((await upload(PNG, false)).status).toBe(401);
    expect(() => readdirSync(join(uploadsDir, 'qris'))).toThrow();
  });

  it('answers 404 for unknown or unsafe QRIS names', async () => {
    const { app } = await setup();
    for (const name of ['00000000-0000-0000-0000-000000000000.png', '..%2F..%2Fpos01.db', 'qris.exe']) {
      expect((await app.request(`/api/settings/qris-photos/${name}`)).status).toBe(404);
    }
  });
});
