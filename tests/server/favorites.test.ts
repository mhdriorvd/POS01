import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret } from '../../src/server/lib/crypto';
import { createProduct } from '../../src/server/services/catalogService';

function setupDb(): { db: DatabaseSync; outletId: string } {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  return { db, outletId };
}

function seedStaffUser(
  db: DatabaseSync,
  outletId: string,
  opts: { id: string; name: string; role: 'CASHIER' | 'BARISTA' | 'KITCHEN'; pin: string },
): void {
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
     VALUES (?, ?, ?, NULL, NULL, ?, ?, 1)`,
  ).run(opts.id, outletId, opts.name, hashSecret(opts.pin), opts.role);
}

function seedSecondOutlet(db: DatabaseSync): { outletId: string } {
  const outletId = 'outlet-other';
  db.prepare(
    `INSERT INTO outlets (id, name, address, phone, language)
     VALUES (?, 'Kafe Lain', '', '', 'id')`,
  ).run(outletId);
  return { outletId };
}

type App = ReturnType<typeof createApp>;

async function loginAsOwner(app: App): Promise<string> {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

async function loginByPin(app: App, pin: string): Promise<string> {
  const source = await loginAsOwner(app);
  const res = await app.request('/api/auth/switch-pin', {
    method: 'POST',
    headers: { Authorization: `Bearer ${source}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

const asJson = (token: string) => ({
  Authorization: `Bearer ${token}`,
  'Content-Type': 'application/json',
});

function put(app: App, token: string | null, productId: string, body: unknown) {
  return app.request(`/api/catalog/products/${encodeURIComponent(productId)}/favorite`, {
    method: 'PUT',
    headers: token ? asJson(token) : { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function catalogFavorites(app: App, token: string): Promise<Record<string, unknown>> {
  const res = await app.request('/api/catalog?includeInactive=false', {
    headers: asJson(token),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { products: Array<{ id: string; name: string; isFavorite: unknown }> };
  return Object.fromEntries(body.products.map((p) => [p.name, p.isFavorite]));
}

function newProduct(db: DatabaseSync, outletId: string, name: string, sku: string) {
  return createProduct(db, outletId, {
    name,
    sku,
    productType: 'REGULAR',
    station: 'BAR',
    priceRp: 20_000,
  });
}

function favoriteRows(db: DatabaseSync, outletId: string): string[] {
  return (
    db
      .prepare('SELECT product_id FROM product_favorites WHERE outlet_id = ? ORDER BY product_id')
      .all(outletId) as Array<{ product_id: string }>
  ).map((r) => r.product_id);
}

describe('Owner-set favorite menus per outlet', () => {
  it('returns isFavorite on every catalog product for the owner and the cashier, false until the owner sets it', async () => {
    const { db, outletId } = setupDb();
    newProduct(db, outletId, 'Es Kopi Susu', 'KP-1');
    newProduct(db, outletId, 'Croissant', 'PS-1');
    seedStaffUser(db, outletId, { id: 'u-cashier', name: 'Sari', role: 'CASHIER', pin: '1122' });
    const app = createApp(db);
    const cashier = await loginByPin(app, '1122');
    const owner = await loginAsOwner(app);

    expect(await catalogFavorites(app, cashier)).toEqual({ 'Es Kopi Susu': false, Croissant: false });
    expect(await catalogFavorites(app, owner)).toEqual({ 'Es Kopi Susu': false, Croissant: false });
  });

  it('sets and unsets a menu favorite, answers 200 { productId, isFavorite } and is idempotent', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-2');
    newProduct(db, outletId, 'Croissant', 'PS-1');
    seedStaffUser(db, outletId, { id: 'u-cashier', name: 'Sari', role: 'CASHIER', pin: '1122' });
    const app = createApp(db);
    const cashier = await loginByPin(app, '1122');
    const owner = await loginAsOwner(app);

    const on = await put(app, owner, latte.id, { favorite: true });
    expect(on.status).toBe(200);
    expect(await on.json()).toEqual({ productId: latte.id, isFavorite: true });
    expect(await catalogFavorites(app, cashier)).toEqual({ Latte: true, Croissant: false });

    // The same request again changes nothing and still answers 200 (no duplicate row, no 409).
    const again = await put(app, owner, latte.id, { favorite: true });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ productId: latte.id, isFavorite: true });
    expect(favoriteRows(db, outletId)).toEqual([latte.id]);

    const off = await put(app, owner, latte.id, { favorite: false });
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ productId: latte.id, isFavorite: false });
    expect(await catalogFavorites(app, cashier)).toEqual({ Latte: false, Croissant: false });
    expect(favoriteRows(db, outletId)).toEqual([]);

    // Removing a menu that is not a favorite is still a success.
    const offAgain = await put(app, owner, latte.id, { favorite: false });
    expect(offAgain.status).toBe(200);
    expect(await offAgain.json()).toEqual({ productId: latte.id, isFavorite: false });
  });

  it('shares the owner\'s list with every account at the outlet', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-2');
    seedStaffUser(db, outletId, { id: 'u-c1', name: 'Sari', role: 'CASHIER', pin: '1122' });
    seedStaffUser(db, outletId, { id: 'u-c2', name: 'Budi', role: 'CASHIER', pin: '3344' });
    const app = createApp(db);
    const sari = await loginByPin(app, '1122');
    const budi = await loginByPin(app, '3344');
    const owner = await loginAsOwner(app);

    expect((await put(app, owner, latte.id, { favorite: true })).status).toBe(200);
    expect(await catalogFavorites(app, sari)).toEqual({ Latte: true });
    expect(await catalogFavorites(app, budi)).toEqual({ Latte: true });
    expect(await catalogFavorites(app, owner)).toEqual({ Latte: true });

    expect((await put(app, owner, latte.id, { favorite: false })).status).toBe(200);
    expect(await catalogFavorites(app, sari)).toEqual({ Latte: false });
  });

  it('lets the owner favorite an inactive menu', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-2');
    db.prepare('UPDATE products SET is_active = 0 WHERE id = ?').run(latte.id);
    const app = createApp(db);
    const owner = await loginAsOwner(app);

    const res = await put(app, owner, latte.id, { favorite: true });
    expect(res.status).toBe(200);
    expect(favoriteRows(db, outletId)).toEqual([latte.id]);
  });

  it('answers 404 for an unknown menu and for a menu of another outlet', async () => {
    const { db, outletId } = setupDb();
    newProduct(db, outletId, 'Latte', 'KP-2');
    const other = seedSecondOutlet(db);
    const foreign = newProduct(db, other.outletId, 'Foreign Latte', 'KP-X');
    const app = createApp(db);
    const owner = await loginAsOwner(app);

    const unknown = await put(app, owner, 'no-such-product', { favorite: true });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: 'Product not found.', code: 'PRODUCT_NOT_FOUND' });

    const crossOutlet = await put(app, owner, foreign.id, { favorite: true });
    expect(crossOutlet.status).toBe(404);
    expect(favoriteRows(db, other.outletId)).toEqual([]);
    expect(favoriteRows(db, outletId)).toEqual([]);
  });

  it('keeps the lists of two outlets apart', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-2');
    const other = seedSecondOutlet(db);
    const foreign = newProduct(db, other.outletId, 'Latte', 'KP-2');
    // A favorite recorded for the other outlet must not leak into this outlet's catalog.
    db.prepare(
      'INSERT INTO product_favorites (outlet_id, product_id, created_at) VALUES (?, ?, datetime(\'now\'))',
    ).run(other.outletId, foreign.id);
    const app = createApp(db);
    const owner = await loginAsOwner(app);

    expect(await catalogFavorites(app, owner)).toEqual({ Latte: false });
    expect((await put(app, owner, latte.id, { favorite: true })).status).toBe(200);
    expect(favoriteRows(db, outletId)).toEqual([latte.id]);
    expect(favoriteRows(db, other.outletId)).toEqual([foreign.id]);
  });

  it('rejects a bad body with 400', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-2');
    const app = createApp(db);
    const owner = await loginAsOwner(app);

    for (const body of [{}, { favorite: 'yes' }, { favorite: 1 }, { favorite: null }, [], 'null']) {
      const res = await put(app, owner, latte.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe('VALIDATION_ERROR');
    }
    const broken = await put(app, owner, latte.id, '{not json');
    expect(broken.status).toBe(400);
    expect(((await broken.json()) as { code: string }).code).toBe('INVALID_JSON');
    const empty = await put(app, owner, latte.id, '');
    expect(empty.status).toBe(400);
    expect(favoriteRows(db, outletId)).toEqual([]);
  });

  it('answers 401 without a session and 403 for every role except the owner', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-2');
    seedStaffUser(db, outletId, { id: 'u-cashier', name: 'Sari', role: 'CASHIER', pin: '1122' });
    seedStaffUser(db, outletId, { id: 'u-bar', name: 'Barista', role: 'BARISTA', pin: '5566' });
    seedStaffUser(db, outletId, { id: 'u-kit', name: 'Dapur', role: 'KITCHEN', pin: '7788' });
    const app = createApp(db);

    expect((await put(app, null, latte.id, { favorite: true })).status).toBe(401);
    const cashier = await loginByPin(app, '1122');
    const barista = await loginByPin(app, '5566');
    const kitchen = await loginByPin(app, '7788');
    expect((await put(app, cashier, latte.id, { favorite: true })).status).toBe(403);
    expect((await put(app, barista, latte.id, { favorite: true })).status).toBe(403);
    expect((await put(app, kitchen, latte.id, { favorite: true })).status).toBe(403);
    expect(favoriteRows(db, outletId)).toEqual([]);
  });

  it('drops favorites together with their menu', () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-2');
    db.prepare("INSERT INTO product_favorites (outlet_id, product_id) VALUES (?, ?)").run(outletId, latte.id);

    db.prepare('DELETE FROM products WHERE id = ?').run(latte.id);

    expect(favoriteRows(db, outletId)).toEqual([]);
  });
});
