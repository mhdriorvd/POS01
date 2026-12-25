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

function createMenu(app: App, token: string, body: unknown) {
  return app.request('/api/catalog/products', {
    method: 'POST',
    headers: asJson(token),
    body: JSON.stringify(body),
  });
}

function updateMenu(app: App, token: string, productId: string, body: unknown) {
  return app.request(`/api/catalog/products/${encodeURIComponent(productId)}`, {
    method: 'PATCH',
    headers: asJson(token),
    body: JSON.stringify(body),
  });
}

async function catalogHighlights(app: App, token: string): Promise<Record<string, unknown>> {
  const res = await app.request('/api/catalog?includeInactive=false', {
    headers: asJson(token),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { products: Array<{ name: string; highlight: unknown }> };
  return Object.fromEntries(body.products.map((p) => [p.name, p.highlight]));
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

function storedHighlight(db: DatabaseSync, productId: string): string | null {
  return (db.prepare('SELECT highlight FROM products WHERE id = ?').get(productId) as { highlight: string | null })
    .highlight;
}

const menuBody = (extra: Record<string, unknown> = {}) => ({
  name: 'Es Kopi Pandan',
  productType: 'REGULAR',
  station: 'BAR',
  priceRp: 24_000,
  ...extra,
});

describe('Menu labels Best Seller and New Menu', () => {
  it('returns highlight on every catalog menu to the owner and the cashier, null until the owner sets one', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-1');
    newProduct(db, outletId, 'Croissant', 'PS-1');
    seedStaffUser(db, outletId, { id: 'u-cashier', name: 'Sari', role: 'CASHIER', pin: '1122' });
    const app = createApp(db);
    const cashier = await loginByPin(app, '1122');
    const owner = await loginAsOwner(app);

    expect(await catalogHighlights(app, cashier)).toEqual({ Latte: null, Croissant: null });
    expect(await catalogHighlights(app, owner)).toEqual({ Latte: null, Croissant: null });

    expect((await updateMenu(app, owner, latte.id, { highlight: 'BEST_SELLER' })).status).toBe(200);
    expect(await catalogHighlights(app, cashier)).toEqual({ Latte: 'BEST_SELLER', Croissant: null });
    expect(await catalogHighlights(app, owner)).toEqual({ Latte: 'BEST_SELLER', Croissant: null });
  });

  it('creates a menu with a label, or without one as null', async () => {
    const { db } = setupDb();
    const app = createApp(db);
    const owner = await loginAsOwner(app);

    const labelled = await createMenu(app, owner, menuBody({ highlight: 'NEW_MENU' }));
    expect(labelled.status).toBe(201);
    const created = ((await labelled.json()) as { product: { id: string; highlight: unknown } }).product;
    expect(created.highlight).toBe('NEW_MENU');
    expect(storedHighlight(db, created.id)).toBe('NEW_MENU');

    const plain = await createMenu(app, owner, menuBody({ name: 'Croissant', highlight: null }));
    expect(plain.status).toBe(201);
    expect(((await plain.json()) as { product: { highlight: unknown } }).product.highlight).toBeNull();

    const omitted = await createMenu(app, owner, menuBody({ name: 'Bagel' }));
    expect(omitted.status).toBe(201);
    expect(((await omitted.json()) as { product: { highlight: unknown } }).product.highlight).toBeNull();
  });

  it('updates the label, keeps it when the update leaves it out, and clears it with null', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-1');
    const app = createApp(db);
    const owner = await loginAsOwner(app);

    const set = await updateMenu(app, owner, latte.id, { highlight: 'BEST_SELLER' });
    expect(set.status).toBe(200);
    expect(((await set.json()) as { product: { highlight: unknown } }).product.highlight).toBe('BEST_SELLER');

    const renamed = await updateMenu(app, owner, latte.id, { name: 'Caffe Latte' });
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { product: { highlight: unknown } }).product.highlight).toBe('BEST_SELLER');
    expect(storedHighlight(db, latte.id)).toBe('BEST_SELLER');

    expect((await updateMenu(app, owner, latte.id, { highlight: 'NEW_MENU' })).status).toBe(200);
    expect(storedHighlight(db, latte.id)).toBe('NEW_MENU');

    const cleared = await updateMenu(app, owner, latte.id, { highlight: null });
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as { product: { highlight: unknown } }).product.highlight).toBeNull();
    expect(storedHighlight(db, latte.id)).toBeNull();
  });

  it('rejects an unknown label with 400 VALIDATION_ERROR on create and update', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-1');
    const app = createApp(db);
    const owner = await loginAsOwner(app);

    for (const highlight of ['FAVORITE', 'best_seller', '', 1, true]) {
      const created = await createMenu(app, owner, menuBody({ highlight }));
      expect(created.status, JSON.stringify(highlight)).toBe(400);
      expect(((await created.json()) as { code: string }).code).toBe('VALIDATION_ERROR');

      const updated = await updateMenu(app, owner, latte.id, { highlight });
      expect(updated.status, JSON.stringify(highlight)).toBe(400);
      expect(((await updated.json()) as { code: string }).code).toBe('VALIDATION_ERROR');
    }
    expect(storedHighlight(db, latte.id)).toBeNull();
    expect((db.prepare("SELECT COUNT(*) AS c FROM products WHERE name = 'Es Kopi Pandan'").get() as { c: number }).c).toBe(0);
  });

  it('lets only the owner change a label', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-1');
    seedStaffUser(db, outletId, { id: 'u-cashier', name: 'Sari', role: 'CASHIER', pin: '1122' });
    const app = createApp(db);
    const cashier = await loginByPin(app, '1122');

    expect((await updateMenu(app, cashier, latte.id, { highlight: 'BEST_SELLER' })).status).toBe(403);
    expect((await createMenu(app, cashier, menuBody({ highlight: 'NEW_MENU' }))).status).toBe(403);
    expect(storedHighlight(db, latte.id)).toBeNull();
  });

  it('no longer serves the old favorite endpoint', async () => {
    const { db, outletId } = setupDb();
    const latte = newProduct(db, outletId, 'Latte', 'KP-1');
    const app = createApp(db);
    const owner = await loginAsOwner(app);

    const res = await app.request(`/api/catalog/products/${latte.id}/favorite`, {
      method: 'PUT',
      headers: asJson(owner),
      body: JSON.stringify({ favorite: true }),
    });
    expect(res.status).toBe(404);
    expect(storedHighlight(db, latte.id)).toBeNull();
  });
});
