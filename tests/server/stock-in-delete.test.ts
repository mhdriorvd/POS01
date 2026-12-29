import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import {
  createIngredient,
  deleteStockIn,
  InventoryError,
  listIngredients,
  listStockMovements,
  recordStockIn,
  recordWaste,
} from '../../src/server/services/inventoryService';

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  const coffee = createIngredient(db, outletId, {
    name: 'Arabica beans',
    sku: 'ARABB',
    ingredientType: 'RAW',
    baseUnit: 'gram',
    purchaseUnit: 'kg',
    purchaseConversion: 1000,
    minStock: 0,
  }).id;
  return { db, outletId, ownerId, coffee, app: createApp(db) };
}

type Ctx = ReturnType<typeof setup>;

function ingredientOf({ db, outletId, coffee }: Ctx) {
  return listIngredients(db, outletId, { includeInactive: true }).find((i) => i.id === coffee)!;
}

function stockIn(ctx: Ctx, qtyBase: number, totalCostRp: number) {
  return recordStockIn(ctx.db, ctx.outletId, ctx.ownerId, {
    ingredientId: ctx.coffee,
    qtyBase,
    totalCostRp,
  });
}

function errorOf(fn: () => unknown): InventoryError {
  try {
    fn();
  } catch (err) {
    if (err instanceof InventoryError) return err;
    throw err;
  }
  throw new Error('Expected an InventoryError');
}

describe('deleteStockIn', () => {
  it('takes the quantity back out and works the cost per unit out again without the purchase', () => {
    const ctx = setup();
    stockIn(ctx, 1000, 100000); // Rp100 per gram
    const wrong = stockIn(ctx, 1000, 2500000); // typed Rp2.500.000 instead of Rp250.000
    expect(ingredientOf(ctx).wacCostMicros).toBe(1300000);

    const result = deleteStockIn(ctx.db, ctx.outletId, ctx.ownerId, wrong.movementId);

    expect(result).toMatchObject({
      deletedMovementId: wrong.movementId,
      ingredientId: ctx.coffee,
      removedQtyBase: 1000,
      previousStock: 2000,
      newStock: 1000,
      newWacMicros: 100000,
    });
    expect(ingredientOf(ctx)).toMatchObject({ currentStock: 1000, wacCostMicros: 100000 });

    const [reversal, original] = listStockMovements(ctx.db, ctx.outletId, { ingredientId: ctx.coffee });
    expect(reversal).toMatchObject({
      id: result.movementId,
      movementType: 'STOCK_IN',
      qtyDelta: -1000,
      balanceAfter: 1000,
      totalCostRp: -2500000,
      referenceType: 'STOCK_IN_REVERSAL',
      referenceId: wrong.movementId,
      deleted: false,
    });
    expect(original).toMatchObject({ id: wrong.movementId, deleted: true });
  });

  it('refuses a second delete, a reversal row, and movements that are not stock ins', () => {
    const ctx = setup();
    const first = stockIn(ctx, 500, 50000);
    const waste = recordWaste(ctx.db, ctx.outletId, ctx.ownerId, {
      ingredientId: ctx.coffee,
      qtyBase: 10,
      reason: 'Spilled',
    });
    const result = deleteStockIn(ctx.db, ctx.outletId, ctx.ownerId, first.movementId);

    const again = errorOf(() => deleteStockIn(ctx.db, ctx.outletId, ctx.ownerId, first.movementId));
    expect(again).toMatchObject({
      status: 409,
      code: 'STOCK_IN_ALREADY_DELETED',
      userMessage: 'This stock in was already deleted.',
    });

    for (const id of [result.movementId, waste.movementId, 'missing-id']) {
      expect(errorOf(() => deleteStockIn(ctx.db, ctx.outletId, ctx.ownerId, id))).toMatchObject({
        status: 404,
        code: 'STOCK_IN_NOT_FOUND',
        userMessage: 'Stock in not found.',
      });
    }
  });

  it('falls back to the last other purchase price when the stock left would be worth less than nothing', () => {
    const ctx = setup();
    stockIn(ctx, 1000, 100000); // Rp100 per gram
    const wrong = stockIn(ctx, 100, 2500000);
    recordWaste(ctx.db, ctx.outletId, ctx.ownerId, { ingredientId: ctx.coffee, qtyBase: 900, reason: 'Used' });

    const result = deleteStockIn(ctx.db, ctx.outletId, ctx.ownerId, wrong.movementId);
    expect(result).toMatchObject({ newStock: 100, newWacMicros: 100000 });
  });

  it('lets stock go below zero and resets the cost on the next purchase', () => {
    const ctx = setup();
    const wrong = stockIn(ctx, 1000, 2500000);
    recordWaste(ctx.db, ctx.outletId, ctx.ownerId, { ingredientId: ctx.coffee, qtyBase: 200, reason: 'Used' });

    const result = deleteStockIn(ctx.db, ctx.outletId, ctx.ownerId, wrong.movementId);
    expect(result.newStock).toBe(-200);
    // No other purchase to fall back on: the cost stays until the next stock in replaces it
    expect(result.newWacMicros).toBe(2500000);

    const next = stockIn(ctx, 500, 50000);
    expect(next.newWacMicros).toBe(100000);
  });
});

describe('DELETE /api/inventory/stock-in/:movementId', () => {
  async function login(app: Ctx['app']): Promise<string> {
    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
    });
    return ((await res.json()) as { token: string }).token;
  }

  it('deletes a stock in for the owner and answers 404 for an unknown one', async () => {
    const ctx = setup();
    const token = await login(ctx.app);
    const saved = stockIn(ctx, 1000, 100000);

    const res = await ctx.app.request(`/api/inventory/stock-in/${saved.movementId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { deleted: { newStock: number } }).deleted.newStock).toBe(0);

    const missing = await ctx.app.request('/api/inventory/stock-in/missing-id', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: 'STOCK_IN_NOT_FOUND' });
  });
});
