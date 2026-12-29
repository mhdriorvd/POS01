import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret } from '../../src/server/lib/crypto';
import {
  createIngredient,
  listIngredients,
  recordStockIn,
} from '../../src/server/services/inventoryService';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(20).fill(0)]);
const PDF = new TextEncoder().encode('%PDF-1.7 not an image');

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  const uploadsDir = mkdtempSync(join(tmpdir(), 'pos01-up-'));
  const milk = createIngredient(db, outletId, {
    name: 'Susu UHT Full Cream',
    sku: 'SUUFC',
    ingredientType: 'RAW',
    baseUnit: 'ml',
    purchaseUnit: 'liter',
    purchaseConversion: 1000,
    minStock: 0,
  }).id;
  const sugar = createIngredient(db, outletId, {
    name: 'Gula',
    sku: 'GULAX',
    ingredientType: 'RAW',
    baseUnit: 'gram',
    purchaseUnit: 'kg',
    purchaseConversion: 1000,
    minStock: 0,
  }).id;
  return {
    db,
    outletId,
    ownerId,
    uploadsDir,
    milk,
    sugar,
    app: createApp(db, undefined, { uploadsDir }),
  };
}

async function login(app: ReturnType<typeof createApp>): Promise<string> {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
  });
  return ((await res.json()) as { token: string }).token;
}

async function postReceipt(
  app: ReturnType<typeof createApp>,
  token: string,
  payload: unknown,
  photos: Uint8Array[] = [],
) {
  const form = new FormData();
  form.append('payload', JSON.stringify(payload));
  photos.forEach((bytes, i) => {
    form.append('photos', new File([bytes], `photo-${i + 1}.jpg`, { type: 'image/jpeg' }));
  });
  const res = await app.request('/api/inventory/stock-in/receipt', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

function stockOf(db: ReturnType<typeof setup>['db'], outletId: string, id: string) {
  return listIngredients(db, outletId, { includeInactive: true }).find((i) => i.id === id)!
    .currentStock;
}

function photoFiles(uploadsDir: string): string[] {
  const dir = join(uploadsDir, 'stock-in');
  return existsSync(dir) ? readdirSync(dir) : [];
}

describe('POST /api/inventory/stock-in/receipt', () => {
  it('saves every line under one receipt with its photo', async () => {
    const { db, outletId, uploadsDir, milk, sugar, app } = setup();
    const token = await login(app);

    const res = await postReceipt(
      app,
      token,
      {
        lines: [
          { ingredientId: milk, purchaseQty: 2, totalCostRp: 39000 },
          { ingredientId: sugar, qtyBase: 500, totalCostRp: 8500 },
        ],
        note: 'Toko Sumber Susu',
      },
      [JPEG],
    );

    expect(res.status).toBe(201);
    const { receiptId, photoIds, stockIns } = res.body.receipt;
    expect(stockIns).toHaveLength(2);
    expect(photoIds).toHaveLength(1);
    expect(stockOf(db, outletId, milk)).toBe(2000);
    expect(stockOf(db, outletId, sugar)).toBe(500);
    const refs = db
      .prepare(`SELECT reference_id, notes FROM stock_movements WHERE movement_type = 'STOCK_IN'`)
      .all() as { reference_id: string; notes: string }[];
    expect(refs.map((r) => r.reference_id)).toEqual([receiptId, receiptId]);
    expect(refs.every((r) => r.notes === 'Toko Sumber Susu')).toBe(true);
    const photo = db.prepare('SELECT * FROM stock_in_photos').get() as Record<string, unknown>;
    expect(photo).toMatchObject({ id: photoIds[0], receipt_id: receiptId, mime_type: 'image/jpeg' });
    expect(photoFiles(uploadsDir)).toEqual([`${photoIds[0]}.jpg`]);
  });

  it('keeps nothing when one line fails', async () => {
    const { db, outletId, uploadsDir, milk, app } = setup();
    const token = await login(app);

    const res = await postReceipt(
      app,
      token,
      {
        lines: [
          { ingredientId: milk, purchaseQty: 2, totalCostRp: 39000 },
          { ingredientId: 'missing', qtyBase: 10, totalCostRp: 0 },
        ],
      },
      [JPEG],
    );

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/^Line 2: /);
    expect(stockOf(db, outletId, milk)).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM stock_in_receipts').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM stock_in_photos').get()).toEqual({ n: 0 });
    expect(photoFiles(uploadsDir)).toEqual([]);
  });

  it('rejects a fourth photo', async () => {
    const { milk, app, uploadsDir } = setup();
    const res = await postReceipt(
      app,
      await login(app),
      { lines: [{ ingredientId: milk, qtyBase: 10, totalCostRp: 0 }] },
      [JPEG, JPEG, JPEG, JPEG],
    );
    expect(res).toEqual({ status: 400, body: { error: 'Add up to 3 photos.', code: 'TOO_MANY_PHOTOS' } });
    expect(photoFiles(uploadsDir)).toEqual([]);
  });

  it('rejects a file that is not an image', async () => {
    const { milk, app } = setup();
    const res = await postReceipt(
      app,
      await login(app),
      { lines: [{ ingredientId: milk, qtyBase: 10, totalCostRp: 0 }] },
      [PDF],
    );
    expect(res).toEqual({
      status: 400,
      body: { error: 'Photos must be JPG, PNG, or WebP.', code: 'PHOTO_TYPE' },
    });
  });

  it('rejects a photo over 5 MB', async () => {
    const { milk, app } = setup();
    const big = new Uint8Array(5_242_881);
    big.set([0xff, 0xd8, 0xff]);
    const res = await postReceipt(
      app,
      await login(app),
      { lines: [{ ingredientId: milk, qtyBase: 10, totalCostRp: 0 }] },
      [big],
    );
    expect(res).toEqual({
      status: 400,
      body: { error: 'Each photo must be 5 MB or less.', code: 'PHOTO_TOO_LARGE' },
    });
  });

  it('rejects an empty item list and more than 30 items', async () => {
    const { milk, app } = setup();
    const token = await login(app);
    expect(await postReceipt(app, token, { lines: [] })).toEqual({
      status: 400,
      body: { error: 'Add at least one item.', code: 'NO_LINES' },
    });
    const many = Array.from({ length: 31 }, () => ({ ingredientId: milk, qtyBase: 1, totalCostRp: 0 }));
    const res = await postReceipt(app, token, { lines: many });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('names the line that is wrong', async () => {
    const { milk, sugar, app } = setup();
    const res = await postReceipt(app, await login(app), {
      lines: [
        { ingredientId: milk, qtyBase: 10, totalCostRp: 0 },
        { ingredientId: sugar, purchaseQty: 0, totalCostRp: 0 },
      ],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Line 2: The purchase quantity must be greater than 0.');
  });

  it('allows a save without photos', async () => {
    const { milk, app } = setup();
    const res = await postReceipt(app, await login(app), {
      lines: [{ ingredientId: milk, qtyBase: 10, totalCostRp: 1000 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.receipt.photoIds).toEqual([]);
  });

  it('is for the owner only', async () => {
    const { db, outletId, milk, app } = setup();
    db.prepare(
      `INSERT INTO users (id, outlet_id, name, email, password_hash, pin_hash, role, is_active)
       VALUES ('cashier-1', ?, 'Kasir', NULL, NULL, ?, 'CASHIER', 1)`,
    ).run(outletId, hashSecret('5678'));
    const ownerTok = await login(app);
    const switched = await app.request('/api/auth/switch-pin', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '5678' }),
    });
    const cashierTok = ((await switched.json()) as { token: string }).token;

    const res = await postReceipt(app, cashierTok, {
      lines: [{ ingredientId: milk, qtyBase: 10, totalCostRp: 0 }],
    });
    expect(res.status).toBe(403);
  });
});

describe('stock-in proof photos', () => {
  it('serves a saved photo to the owner', async () => {
    const { milk, app } = setup();
    const token = await login(app);
    const saved = await postReceipt(
      app,
      token,
      { lines: [{ ingredientId: milk, qtyBase: 10, totalCostRp: 0 }] },
      [JPEG],
    );
    const photoId = saved.body.receipt.photoIds[0];

    const res = await app.request(`/api/inventory/stock-in/photos/${photoId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
  });

  it('answers 404 for an unknown photo, one from another outlet, or a missing file', async () => {
    const { db, uploadsDir, milk, app } = setup();
    const token = await login(app);
    const get = async (id: string) => {
      const res = await app.request(`/api/inventory/stock-in/photos/${id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      return { status: res.status, body: await res.json() };
    };
    const notFound = { status: 404, body: { error: 'Photo not found.', code: 'PHOTO_NOT_FOUND' } };

    expect(await get('nope')).toEqual(notFound);

    const saved = await postReceipt(
      app,
      token,
      { lines: [{ ingredientId: milk, qtyBase: 10, totalCostRp: 0 }] },
      [JPEG, JPEG],
    );
    const [first, second] = saved.body.receipt.photoIds as string[];
    db.prepare("INSERT INTO outlets (id, name) VALUES ('outlet-2', 'Other cafe')").run();
    db.prepare("UPDATE stock_in_photos SET outlet_id = 'outlet-2' WHERE id = ?").run(first);
    expect(await get(first)).toEqual(notFound);

    rmSync(join(uploadsDir, 'stock-in', `${second}.jpg`));
    expect(await get(second)).toEqual(notFound);
  });

  it('lists photo ids on the stock card, and none for older stock ins', async () => {
    const { db, outletId, ownerId, milk, app } = setup();
    const token = await login(app);
    recordStockIn(db, outletId, ownerId, { ingredientId: milk, qtyBase: 5, totalCostRp: 0 });
    const saved = await postReceipt(
      app,
      token,
      { lines: [{ ingredientId: milk, qtyBase: 10, totalCostRp: 0 }] },
      [JPEG, JPEG],
    );

    const res = await app.request('/api/inventory/ledger?movementType=STOCK_IN', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { movements } = (await res.json()) as {
      movements: { qtyDelta: number; photoIds: string[] }[];
    };

    expect(movements.map((m) => [m.qtyDelta, m.photoIds])).toEqual([
      [10, saved.body.receipt.photoIds],
      [5, []],
    ]);
  });
});
