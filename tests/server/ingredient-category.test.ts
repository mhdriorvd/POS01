import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createIngredient, InventoryError } from '../../src/server/services/inventoryService';

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  return { db, outletId, app: createApp(db) };
}

async function ownerRequest(
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  body?: unknown,
) {
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
  });
  const { token } = (await login.json()) as { token: string };
  const res = await app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

describe('ingredient category', () => {
  it('saves the category picked for a new ingredient and lists it', async () => {
    const { app } = setup();
    const created = await ownerRequest(app, 'POST', '/api/inventory/ingredients', {
      name: 'Matcha powder',
      sku: 'MATCH',
      ingredientType: 'RAW',
      category: 'BASE',
      baseUnit: 'gram',
    });
    expect(created.status).toBe(201);
    expect(created.body.ingredient.category).toBe('BASE');

    const list = await ownerRequest(app, 'GET', '/api/inventory/ingredients');
    expect(list.body.ingredients.map((i: { category: string | null }) => i.category)).toEqual(['BASE']);
  });

  it('keeps no category when none is sent, then changes and clears it on edit', async () => {
    const { app } = setup();
    const created = await ownerRequest(app, 'POST', '/api/inventory/ingredients', {
      name: 'Cup 16 oz',
      sku: 'CUP16',
      ingredientType: 'RAW',
      baseUnit: 'pcs',
    });
    expect(created.body.ingredient.category).toBeNull();
    const id = created.body.ingredient.id as string;

    const set = await ownerRequest(app, 'PATCH', `/api/inventory/ingredients/${id}`, {
      category: 'PACKAGING',
    });
    expect(set.status).toBe(200);
    expect(set.body.ingredient.category).toBe('PACKAGING');

    const cleared = await ownerRequest(app, 'PATCH', `/api/inventory/ingredients/${id}`, {
      category: null,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.ingredient.category).toBeNull();
  });

  it('rejects a category that is not in the list', async () => {
    const { app } = setup();
    const res = await ownerRequest(app, 'POST', '/api/inventory/ingredients', {
      name: 'Gula aren',
      sku: 'GULAR',
      ingredientType: 'RAW',
      category: 'SUGAR',
      baseUnit: 'gram',
    });
    expect(res).toEqual({
      status: 400,
      body: { error: 'Choose a category from the list.', code: 'VALIDATION_ERROR' },
    });
  });

  it('refuses an unknown category in the service and in the database', () => {
    const { db, outletId } = setup();
    expect(() =>
      createIngredient(db, outletId, {
        name: 'Soap',
        sku: 'SOAP1',
        ingredientType: 'RAW',
        // @ts-expect-error an unknown category is refused
        category: 'CHEMICAL',
        baseUnit: 'ml',
      }),
    ).toThrow(InventoryError);
    const soap = createIngredient(db, outletId, {
      name: 'Soap',
      sku: 'SOAP1',
      ingredientType: 'RAW',
      category: 'CLEANING',
      baseUnit: 'ml',
    });
    expect(() =>
      db.prepare("UPDATE ingredients SET category = 'CHEMICAL' WHERE id = ?").run(soap.id),
    ).toThrow();
  });
});
