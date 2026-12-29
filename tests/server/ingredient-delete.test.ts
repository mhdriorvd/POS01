import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import {
  createIngredient,
  listIngredients,
  recordStockIn,
  saveSubRecipeFormula,
} from '../../src/server/services/inventoryService';

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  const raw = (name: string, sku: string) =>
    createIngredient(db, outletId, {
      name,
      sku,
      ingredientType: 'RAW',
      baseUnit: 'ml',
      minStock: 0,
    }).id;
  return { db, outletId, ownerId, app: createApp(db), raw };
}

async function ownerToken(app: ReturnType<typeof createApp>) {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
  });
  return ((await res.json()) as { token: string }).token;
}

async function deleteIngredientRequest(app: ReturnType<typeof createApp>, id: string) {
  const token = await ownerToken(app);
  const res = await app.request(`/api/inventory/ingredients/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('DELETE /api/inventory/ingredients/:id', () => {
  it('deletes an ingredient that was never used', async () => {
    const { db, outletId, app, raw } = setup();
    const milk = raw('Susu Full Crem', 'SUFC');

    const res = await deleteIngredientRequest(app, milk);

    expect(res).toEqual({ status: 200, body: { deletedId: milk } });
    expect(listIngredients(db, outletId, { includeInactive: true }).map((i) => i.id)).not.toContain(
      milk,
    );
  });

  it('keeps an ingredient with stock history and says to deactivate it', async () => {
    const { db, outletId, ownerId, app, raw } = setup();
    const milk = raw('Susu Full Crem', 'SUFC');
    recordStockIn(db, outletId, ownerId, { ingredientId: milk, qtyBase: 1000, totalCostRp: 20000 });

    const res = await deleteIngredientRequest(app, milk);

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'INGREDIENT_IN_USE',
      error:
        '"Susu Full Crem" can\'t be deleted because it has stock history. Deactivate it instead.',
    });
    expect(listIngredients(db, outletId, { includeInactive: true }).map((i) => i.id)).toContain(
      milk,
    );
  });

  it('names every place a used ingredient appears', async () => {
    const { db, outletId, app, raw } = setup();
    const milk = raw('Milk', 'MILK');
    const token = await ownerToken(app);
    const created = await app.request('/api/catalog/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Caffe Latte',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 28_000,
        baseRecipe: [{ ingredientId: milk, qty: 150 }],
      }),
    });
    expect(created.status).toBe(201);
    const syrup = createIngredient(db, outletId, {
      name: 'Milk syrup',
      sku: 'MISY',
      ingredientType: 'SUB_RECIPE',
      baseUnit: 'ml',
      minStock: 0,
      subRecipeYieldQty: 1000,
    }).id;
    saveSubRecipeFormula(db, outletId, syrup, {
      yieldQty: 1000,
      lines: [{ ingredientId: milk, qty: 500 }],
    });

    const res = await deleteIngredientRequest(app, milk);

    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      '"Milk" can\'t be deleted because it is used in 1 menu recipe and 1 sub-recipe formula. Deactivate it instead.',
    );
  });

  it('deletes an unused sub-recipe together with its own formula lines', async () => {
    const { db, outletId, app, raw } = setup();
    const milk = raw('Milk', 'MILK');
    const syrup = createIngredient(db, outletId, {
      name: 'Milk syrup',
      sku: 'MISY',
      ingredientType: 'SUB_RECIPE',
      baseUnit: 'ml',
      minStock: 0,
      subRecipeYieldQty: 1000,
    }).id;
    saveSubRecipeFormula(db, outletId, syrup, {
      yieldQty: 1000,
      lines: [{ ingredientId: milk, qty: 500 }],
    });

    expect((await deleteIngredientRequest(app, syrup)).status).toBe(200);
    const left = db
      .prepare('SELECT COUNT(*) AS n FROM sub_recipe_formulas WHERE sub_recipe_ingredient_id = ?')
      .get(syrup) as { n: number };
    expect(left.n).toBe(0);
    // Milk was only used by that formula, so it can go now too
    expect((await deleteIngredientRequest(app, milk)).status).toBe(200);
  });

  it('returns 404 for an unknown ingredient', async () => {
    const { app } = setup();
    expect((await deleteIngredientRequest(app, 'ing-missing')).status).toBe(404);
  });
});
