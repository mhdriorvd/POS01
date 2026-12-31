import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(20).fill(7)]);
const PDF = new TextEncoder().encode('%PDF-1.7 not an image');
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  seedDefaultOutlet(db, { ownerEmail: 'owner@kafe.local', ownerPassword: 'password123', ownerPin: '1234' });
  const uploadsDir = mkdtempSync(join(tmpdir(), 'pos01-menu-'));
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
    if (bytes) form.append('photo', new File([bytes], 'menu.jpg', { type: 'image/jpeg' }));
    return app.request('/api/catalog/menu-photos', {
      method: 'POST',
      headers: auth ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
  };
  return { app, uploadsDir, upload };
}

describe('Menu photos', () => {
  it('stores an uploaded photo and serves it to anyone, the QR menu included', async () => {
    const { app, uploadsDir, upload } = await setup();
    const res = await upload(JPEG);
    expect(res.status).toBe(201);
    const { imageUrl } = (await res.json()) as { imageUrl: string };
    expect(imageUrl).toMatch(/^\/api\/catalog\/menu-photos\/[0-9a-f-]{36}\.jpg$/);
    expect(readdirSync(join(uploadsDir, 'menu'))).toEqual([imageUrl.split('/').pop()]);

    const photo = await app.request(imageUrl);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('Content-Type')).toBe('image/jpeg');
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(JPEG);
  });

  it('refuses a missing photo, a file that is not an image, and a guest upload', async () => {
    const { uploadsDir, upload } = await setup();
    const missing = await upload(null);
    expect([missing.status, ((await missing.json()) as { error: string }).error]).toEqual([400, 'Choose a photo.']);
    const pdf = await upload(PDF);
    expect([pdf.status, ((await pdf.json()) as { code: string }).code]).toEqual([400, 'PHOTO_TYPE']);
    expect((await upload(JPEG, false)).status).toBe(401);
    expect(() => readdirSync(join(uploadsDir, 'menu'))).toThrow();
  });

  it('answers 404 for unknown or unsafe photo names', async () => {
    const { app } = await setup();
    for (const name of ['00000000-0000-0000-0000-000000000000.jpg', '..%2F..%2Fpos01.db', 'menu.exe']) {
      expect((await app.request(`/api/catalog/menu-photos/${name}`)).status).toBe(404);
    }
  });
});
