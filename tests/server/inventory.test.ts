import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import {
  createIngredient,
  listIngredients,
  listStockMovements,
  produceBatch,
  recomputeProductAvailabilityForOutlet,
  recordStockIn,
  recordStockOpname,
  recordWaste,
  saveSubRecipeFormula,
  updateIngredient,
} from '../../src/server/services/inventoryService';

function setupDb(): {
  db: DatabaseSync;
  outletId: string;
  ownerId: string;
} {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  return { db, outletId, ownerId };
}

function seedSecondOutlet(db: DatabaseSync): {
  outletId: string;
  ownerId: string;
} {
  const outletId = 'outlet-other';
  const ownerId = 'user-owner-other';
  db.prepare(
    `INSERT INTO outlets (id, name, address, phone, language)
     VALUES (?, 'Kafe Lain', '', '', 'id')`,
  ).run(outletId);
  db.prepare(
    `INSERT INTO users (id, outlet_id, name, email, role, is_active)
     VALUES (?, ?, 'Pemilik Lain', 'other@kafe.local', 'OWNER', 1)`,
  ).run(ownerId, outletId);
  return { outletId, ownerId };
}

async function loginAsOwner(app: ReturnType<typeof createApp>): Promise<string> {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'owner@kafe.local',
      password: 'password123',
    }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token: string };
  return body.token;
}

describe('Inventory & Sub-Recipe Batch Production', () => {
  it('supports ingredient CRUD, defaults, duplicate SKU check, and outlet isolation', () => {
    const { db, outletId } = setupDb();
    const other = seedSecondOutlet(db);

    const gula = createIngredient(db, outletId, {
      name: 'Gula Aren',
      sku: 'RAW-01',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 500,
    });
    expect(gula.purchaseUnit).toBe('g');
    expect(gula.purchaseConversion).toBe(1);
    expect(gula.currentStock).toBe(0);
    expect(gula.wacCostMicros).toBe(0);
    expect(gula.isActive).toBe(true);

    expect(() =>
      createIngredient(db, outletId, {
        name: 'Duplikat',
        sku: 'RAW-01',
        ingredientType: 'RAW',
        baseUnit: 'g',
      }),
    ).toThrow(/That ingredient SKU is already used/);

    // Same SKU allowed in a different outlet
    const otherGula = createIngredient(db, other.outletId, {
      name: 'Gula Outlet Lain',
      sku: 'RAW-01',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });
    expect(otherGula.outletId).toBe(other.outletId);

    const updated = updateIngredient(db, outletId, gula.id, {
      purchaseUnit: 'kg',
      purchaseConversion: 1000,
      minStock: 750,
    });
    expect(updated.purchaseUnit).toBe('kg');
    expect(updated.purchaseConversion).toBe(1000);
    expect(updated.minStock).toBe(750);

    const outletList = listIngredients(db, outletId);
    expect(outletList).toHaveLength(1);
    expect(outletList[0].id).toBe(gula.id);

    expect(() =>
      updateIngredient(db, outletId, otherGula.id, { name: 'Hack' }),
    ).toThrow(/not found/);
  });

  it('computes Stock In WAC with purchase conversion and resets cleanly from negative prior stock (RF-1.1)', () => {
    const { db, outletId, ownerId } = setupDb();

    const susu = createIngredient(db, outletId, {
      name: 'Susu Full Cream',
      sku: 'RAW-MILK',
      ingredientType: 'RAW',
      baseUnit: 'ml',
      purchaseUnit: 'karton',
      purchaseConversion: 1000,
      minStock: 500,
    });

    // Purchase 2 karton = 2000 ml @ Rp40.000 -> 20_000 micros/ml
    const in1 = recordStockIn(db, outletId, ownerId, {
      ingredientId: susu.id,
      purchaseQty: 2,
      totalCostRp: 40_000,
      note: 'Restok pagi',
    });
    expect(in1.addedQtyBase).toBe(2000);
    expect(in1.newStock).toBe(2000);
    expect(in1.newWacMicros).toBe(20_000);

    // Blend: 1000 ml @ Rp26.000 -> (2000*20_000 + 26_000_000) / 3000 = 22_000 micros/ml
    const in2 = recordStockIn(db, outletId, ownerId, {
      ingredientId: susu.id,
      qtyBase: 1000,
      totalCostRp: 26_000,
    });
    expect(in2.newStock).toBe(3000);
    expect(in2.newWacMicros).toBe(22_000);

    // Simulate negative prior stock after override, then Stock In (RF-1.1)
    db.prepare(
      'UPDATE ingredients SET current_stock = -200 WHERE id = ? AND outlet_id = ?',
    ).run(susu.id, outletId);

    const in3 = recordStockIn(db, outletId, ownerId, {
      ingredientId: susu.id,
      qtyBase: 1000,
      totalCostRp: 25_000,
    });
    expect(in3.previousStock).toBe(-200);
    expect(in3.newStock).toBe(800);
    expect(in3.newWacMicros).toBe(25_000);

    const ledger = listStockMovements(db, outletId, { ingredientId: susu.id });
    expect(ledger).toHaveLength(3);
    expect(ledger[0].movementType).toBe('STOCK_IN');
    expect(ledger[0].balanceAfter).toBe(800);
    expect(ledger[0].qtyDelta).toBe(1000);
    expect(ledger[0].ingredientName).toBe('Susu Full Cream');
    expect(ledger[2].notes).toBe('Restok pagi');
  });

  it('computes sub-recipe WAC from actual evaporated batch yield (RF-1.4) and rejects self-cycle (RF-1.5)', () => {
    const { db, outletId, ownerId } = setupDb();

    const gula = createIngredient(db, outletId, {
      name: 'Gula Aren',
      sku: 'RAW-01',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 500,
    });
    const sirup = createIngredient(db, outletId, {
      name: 'Sirup Gula Aren',
      sku: 'SUB-01',
      ingredientType: 'SUB_RECIPE',
      baseUnit: 'ml',
      minStock: 300,
    });

    // Stock In 1000g @ Rp40.000 -> 40_000 micros/g (Rp40/g)
    recordStockIn(db, outletId, ownerId, {
      ingredientId: gula.id,
      qtyBase: 1000,
      totalCostRp: 40_000,
      note: 'Supplier A',
    });

    // Reject setting formula on RAW ingredient
    expect(() =>
      saveSubRecipeFormula(db, outletId, gula.id, {
        yieldQty: 500,
        lines: [{ ingredientId: sirup.id, qty: 100 }],
      }),
    ).toThrow(/sub-recipe/);

    // RF-1.5: self-referencing sub-recipe must throw INVALID_RECIPE_CYCLE
    expect(() =>
      saveSubRecipeFormula(db, outletId, sirup.id, {
        yieldQty: 1000,
        lines: [{ ingredientId: sirup.id, qty: 100 }],
      }),
    ).toThrow('INVALID_RECIPE_CYCLE');

    saveSubRecipeFormula(db, outletId, sirup.id, {
      yieldQty: 1000,
      lines: [{ ingredientId: gula.id, qty: 500 }],
    });

    // RF-1.4: 1 batch uses 500g gula (Rp20.000), yields 920ml actual -> WAC = round(20_000 * 1000 / 920) = 21_739 micros/ml
    const batch = produceBatch(db, outletId, ownerId, {
      subRecipeId: sirup.id,
      batchMultiplier: 1,
      actualYieldQty: 920,
      note: 'Batch pagi menguap 80ml',
    });
    expect(batch.theoreticalYieldQty).toBe(1000);
    expect(batch.actualYieldQty).toBe(920);
    expect(batch.totalCostRp).toBe(20_000);
    expect(batch.unitCostMicros).toBe(21739);
    expect(batch.newWacMicros).toBe(21739);
    expect(batch.newStock).toBe(920);

    const gulaLedger = listStockMovements(db, outletId, { ingredientId: gula.id });
    expect(gulaLedger[0].balanceAfter).toBe(500);
    expect(gulaLedger[0].movementType).toBe('BATCH_CONSUME');
    expect(gulaLedger[0].qtyDelta).toBe(-500);

    const sirupLedger = listStockMovements(db, outletId, {
      ingredientId: sirup.id,
    });
    expect(sirupLedger[0].balanceAfter).toBe(920);
    expect(sirupLedger[0].movementType).toBe('BATCH_PRODUCE');
    expect(sirupLedger[0].qtyDelta).toBe(920);

    const batchRow = db
      .prepare('SELECT * FROM batch_productions WHERE id = ? AND outlet_id = ?')
      .get(batch.id, outletId) as {
      theoretical_yield: number;
      actual_yield: number;
      total_cost: number;
      unit_cost_micros: number;
    };
    expect(batchRow.theoretical_yield).toBe(1000);
    expect(batchRow.actual_yield).toBe(920);
    expect(batchRow.total_cost).toBe(20_000);
    expect(batchRow.unit_cost_micros).toBe(21739);

    // Opname finds 480g physically -> -20g adjustment logged
    recordStockOpname(db, outletId, ownerId, {
      items: [
        { ingredientId: gula.id, physicalStock: 480, note: 'Susut harian' },
      ],
    });
    const afterOpname = listStockMovements(db, outletId, {
      ingredientId: gula.id,
    });
    expect(afterOpname[0].balanceAfter).toBe(480);
    expect(afterOpname[0].movementType).toBe('OPNAME');
    expect(afterOpname[0].qtyDelta).toBe(-20);
    expect(afterOpname[0].totalCostRp).toBe(800);

    // Opname with zero diff keeps non-negative 0 (never -0)
    recordStockOpname(db, outletId, ownerId, {
      items: [{ ingredientId: gula.id, physicalStock: 480, note: 'Sesuai' }],
    });
    const afterZeroOpname = listStockMovements(db, outletId, {
      ingredientId: gula.id,
    });
    expect(Object.is(afterZeroOpname[0].qtyDelta, 0)).toBe(true);
    expect(Object.is(afterZeroOpname[0].totalCostRp, 0)).toBe(true);

    // Waste deducts 30g @ 40_000 micros/g -> Rp1.200
    const waste = recordWaste(db, outletId, ownerId, {
      ingredientId: gula.id,
      qtyBase: 30,
      reason: 'Tumpah',
      note: 'Dekat meja bar',
    });
    expect(waste.newStock).toBe(450);
    expect(waste.totalCostRp).toBe(1200);

    const afterWaste = listStockMovements(db, outletId, {
      ingredientId: gula.id,
      movementType: 'WASTE',
    });
    expect(afterWaste).toHaveLength(1);
    expect(afterWaste[0].balanceAfter).toBe(450);
    expect(afterWaste[0].qtyDelta).toBe(-30);
    expect(afterWaste[0].totalCostRp).toBe(1200);
    expect(afterWaste[0].notes).toBe('Tumpah - Dekat meja bar');
  });

  it('rejects indirect multi-hop sub-recipe cycles (RF-1.5) while permitting valid nested DAGs', () => {
    const { db, outletId, ownerId } = setupDb();

    const raw = createIngredient(db, outletId, {
      name: 'Teh Hitam',
      sku: 'RAW-TEA',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });
    const subA = createIngredient(db, outletId, {
      name: 'Biang Teh',
      sku: 'SUB-A',
      ingredientType: 'SUB_RECIPE',
      baseUnit: 'ml',
    });
    const subB = createIngredient(db, outletId, {
      name: 'Sirup Teh',
      sku: 'SUB-B',
      ingredientType: 'SUB_RECIPE',
      baseUnit: 'ml',
    });
    const subC = createIngredient(db, outletId, {
      name: 'Base Teh Susu',
      sku: 'SUB-C',
      ingredientType: 'SUB_RECIPE',
      baseUnit: 'ml',
    });

    recordStockIn(db, outletId, ownerId, {
      ingredientId: raw.id,
      qtyBase: 500,
      totalCostRp: 50_000,
    });

    saveSubRecipeFormula(db, outletId, subA.id, {
      yieldQty: 1000,
      lines: [{ ingredientId: raw.id, qty: 100 }],
    });
    saveSubRecipeFormula(db, outletId, subB.id, {
      yieldQty: 500,
      lines: [{ ingredientId: subA.id, qty: 250 }],
    });
    saveSubRecipeFormula(db, outletId, subC.id, {
      yieldQty: 500,
      lines: [{ ingredientId: subB.id, qty: 250 }],
    });

    // 2-hop cycle: A -> B -> A
    expect(() =>
      saveSubRecipeFormula(db, outletId, subA.id, {
        yieldQty: 1000,
        lines: [{ ingredientId: subB.id, qty: 100 }],
      }),
    ).toThrow('INVALID_RECIPE_CYCLE');

    // 3-hop cycle: A -> C -> B -> A
    expect(() =>
      saveSubRecipeFormula(db, outletId, subA.id, {
        yieldQty: 1000,
        lines: [{ ingredientId: subC.id, qty: 100 }],
      }),
    ).toThrow('INVALID_RECIPE_CYCLE');

    // Default actualYieldQty uses yieldQty * batchMultiplier
    const batchA = produceBatch(db, outletId, ownerId, {
      subRecipeId: subA.id,
      batchMultiplier: 2,
    });
    expect(batchA.actualYieldQty).toBe(2000);
    expect(batchA.totalCostRp).toBe(20_000);
    expect(batchA.newWacMicros).toBe(10_000);
  });

  it('recomputes REGULAR variant availability and COMBO Auto-Habis atomically (RF-1.3)', () => {
    const { db, outletId, ownerId } = setupDb();

    const fullCream = createIngredient(db, outletId, {
      name: 'Susu Full Cream',
      sku: 'MILK-FC',
      ingredientType: 'RAW',
      baseUnit: 'ml',
    });
    const oatMilk = createIngredient(db, outletId, {
      name: 'Susu Oat',
      sku: 'MILK-OAT',
      ingredientType: 'RAW',
      baseUnit: 'ml',
    });
    const roti = createIngredient(db, outletId, {
      name: 'Croissant',
      sku: 'BAK-01',
      ingredientType: 'RAW',
      baseUnit: 'pcs',
    });

    // Regular product: Latte (base milk = Full Cream 200ml, required group: Full Cream | Oat Milk)
    db.prepare(
      `INSERT INTO products (id, outlet_id, sku, name, product_type, station, base_price, is_active, manual_available_override)
       VALUES ('prod-latte', ?, 'PRD-LATTE', 'Latte', 'REGULAR', 'BAR', 28000, 1, 0)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO product_recipes (id, outlet_id, product_id, ingredient_id, qty, role_tag)
       VALUES ('rec-latte-milk', ?, 'prod-latte', ?, 200, 'MILK')`,
    ).run(outletId, fullCream.id);
    db.prepare(
      `INSERT INTO variant_groups (id, outlet_id, product_id, name, is_required, is_multi_select)
       VALUES ('vg-milk', ?, 'prod-latte', 'Jenis Susu', 1, 0)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO variants (id, outlet_id, variant_group_id, name, price_delta, is_default, is_active)
       VALUES ('var-fc', ?, 'vg-milk', 'Full Cream', 0, 1, 1)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO variants (id, outlet_id, variant_group_id, name, price_delta, is_default, is_active)
       VALUES ('var-oat', ?, 'vg-milk', 'Oat Milk', 8000, 0, 1)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO variant_recipe_rules (id, outlet_id, variant_id, rule_type, target_role_tag, replacement_ingredient_id)
       VALUES ('rule-oat', ?, 'var-oat', 'REPLACE', 'MILK', ?)`,
    ).run(outletId, oatMilk.id);

    // Regular product: Croissant
    db.prepare(
      `INSERT INTO products (id, outlet_id, sku, name, product_type, station, base_price, is_active, manual_available_override)
       VALUES ('prod-croissant', ?, 'PRD-CROI', 'Croissant', 'REGULAR', 'KITCHEN', 22000, 1, 0)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO product_recipes (id, outlet_id, product_id, ingredient_id, qty)
       VALUES ('rec-croi', ?, 'prod-croissant', ?, 1)`,
    ).run(outletId, roti.id);

    // Combo product: Paket Pagi = Latte + Croissant
    db.prepare(
      `INSERT INTO products (id, outlet_id, sku, name, product_type, station, base_price, is_active, manual_available_override)
       VALUES ('prod-combo', ?, 'PRD-COMBO', 'Paket Pagi', 'COMBO', 'BAR', 45000, 1, 0)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO combo_items (id, outlet_id, combo_product_id, component_product_id, quantity)
       VALUES ('ci-1', ?, 'prod-combo', 'prod-latte', 1)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO combo_items (id, outlet_id, combo_product_id, component_product_id, quantity)
       VALUES ('ci-2', ?, 'prod-combo', 'prod-croissant', 1)`,
    ).run(outletId);

    // Stock Oat Milk = 200ml, Full Cream = 0ml, Croissant = 0pcs
    recordStockIn(db, outletId, ownerId, {
      ingredientId: oatMilk.id,
      qtyBase: 200,
      totalCostRp: 10_000,
    });

    const res1 = recomputeProductAvailabilityForOutlet(db, outletId);
    expect(res1.products['prod-latte'].isAvailable).toBe(true);
    expect(res1.products['prod-latte'].unavailableVariantIds).toEqual([
      'var-fc',
    ]);
    expect(res1.products['prod-croissant'].isAvailable).toBe(false);
    expect(res1.products['prod-combo'].isAvailable).toBe(false);

    // Restock Croissant -> Combo becomes available too
    recordStockIn(db, outletId, ownerId, {
      ingredientId: roti.id,
      qtyBase: 5,
      totalCostRp: 50_000,
    });
    const res2 = recomputeProductAvailabilityForOutlet(db, outletId);
    expect(res2.products['prod-croissant'].isAvailable).toBe(true);
    expect(res2.products['prod-combo'].isAvailable).toBe(true);

    // Multi-unit combo: Paket Berdua needs quantity = 2 Croissant while stock is 1
    db.prepare(
      `INSERT INTO products (id, outlet_id, sku, name, product_type, station, base_price, is_active, manual_available_override)
       VALUES ('prod-combo-duo', ?, 'PRD-COMBO-DUO', 'Paket Berdua', 'COMBO', 'KITCHEN', 40000, 1, 0)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO combo_items (id, outlet_id, combo_product_id, component_product_id, quantity)
       VALUES ('ci-duo-1', ?, 'prod-combo-duo', 'prod-croissant', 2)`,
    ).run(outletId);

    // Multi-unit combo with variant alternatives: Paket Duo Latte needs quantity = 2 Latte (400ml milk)
    db.prepare(
      `INSERT INTO products (id, outlet_id, sku, name, product_type, station, base_price, is_active, manual_available_override)
       VALUES ('prod-combo-latte', ?, 'PRD-COMBO-LATTE', 'Paket Duo Latte', 'COMBO', 'BAR', 52000, 1, 0)`,
    ).run(outletId);
    db.prepare(
      `INSERT INTO combo_items (id, outlet_id, combo_product_id, component_product_id, quantity)
       VALUES ('ci-latte-duo', ?, 'prod-combo-latte', 'prod-latte', 2)`,
    ).run(outletId);

    // Bring croissant stock to 1 (enough for 1 unit, NOT enough for quantity = 2)
    recordStockOpname(db, outletId, ownerId, {
      items: [{ ingredientId: roti.id, physicalStock: 1 }],
    });
    const res3 = recomputeProductAvailabilityForOutlet(db, outletId);
    expect(res3.products['prod-croissant'].isAvailable).toBe(true);
    expect(res3.products['prod-combo'].isAvailable).toBe(true);
    expect(res3.products['prod-combo-duo'].isAvailable).toBe(false);
    expect(res3.products['prod-combo-latte'].isAvailable).toBe(false);

    // Restock croissant to 2 and Oat Milk to 400ml -> both multi-unit combos become available
    recordStockIn(db, outletId, ownerId, {
      ingredientId: roti.id,
      qtyBase: 1,
      totalCostRp: 10_000,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: oatMilk.id,
      qtyBase: 200,
      totalCostRp: 10_000,
    });
    const res4 = recomputeProductAvailabilityForOutlet(db, outletId);
    expect(res4.products['prod-combo-duo'].isAvailable).toBe(true);
    expect(res4.products['prod-combo-latte'].isAvailable).toBe(true);
  });

  it('enforces RBAC, Zod validation, and INVALID_RECIPE_CYCLE HTTP 400 on /api/inventory routes', async () => {
    const { db } = setupDb();
    const app = createApp(db);

    // Unauthenticated rejected with 401
    const unauth = await app.request('/api/inventory/ingredients');
    expect(unauth.status).toBe(401);

    const ownerToken = await loginAsOwner(app);

    // Create cashier user
    const createCashierRes = await app.request('/api/auth/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        name: 'Kasir 1',
        email: 'kasir@kafe.local',
        password: 'password123',
        role: 'CASHIER',
        pin: '5678',
      }),
    });
    expect(createCashierRes.status).toBe(201);

    const cashierLoginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'kasir@kafe.local',
        password: 'password123',
      }),
    });
    const { token: cashierToken } = (await cashierLoginRes.json()) as {
      token: string;
    };

    const ownerHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownerToken}`,
    };
    const cashierHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cashierToken}`,
    };

    // Owner creates RAW and SUB_RECIPE ingredients
    const createRawRes = await app.request('/api/inventory/ingredients', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Gula Pasir',
        sku: 'RAW-SUG',
        ingredientType: 'RAW',
        baseUnit: 'g',
        minStock: 200,
      }),
    });
    expect(createRawRes.status).toBe(201);
    const { ingredient: raw } = (await createRawRes.json()) as {
      ingredient: { id: string };
    };

    const createSubRes = await app.request('/api/inventory/ingredients', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Simple Syrup',
        sku: 'SUB-SS',
        ingredientType: 'SUB_RECIPE',
        baseUnit: 'ml',
      }),
    });
    expect(createSubRes.status).toBe(201);
    const { ingredient: sub } = (await createSubRes.json()) as {
      ingredient: { id: string };
    };

    // Cashier can GET /ingredients, without sensitive wacCostMicros
    const cashierGet = await app.request('/api/inventory/ingredients', {
      headers: { Authorization: `Bearer ${cashierToken}` },
    });
    expect(cashierGet.status).toBe(200);
    const cashierGetBody = (await cashierGet.json()) as {
      ingredients: Array<Record<string, unknown>>;
    };
    expect(cashierGetBody.ingredients).toHaveLength(2);
    for (const ing of cashierGetBody.ingredients) {
      expect('wacCostMicros' in ing).toBe(false);
      expect(ing.wacCostMicros).toBeUndefined();
    }

    // Owner GET /ingredients keeps wacCostMicros
    const ownerGet = await app.request('/api/inventory/ingredients', {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(ownerGet.status).toBe(200);
    const ownerGetBody = (await ownerGet.json()) as {
      ingredients: Array<Record<string, unknown>>;
    };
    expect(ownerGetBody.ingredients).toHaveLength(2);
    for (const ing of ownerGetBody.ingredients) {
      expect('wacCostMicros' in ing).toBe(true);
      expect(typeof ing.wacCostMicros).toBe('number');
    }

    // Cashier blocked with 403 on all write routes and /ledger
    const forbiddenChecks = [
      app.request('/api/inventory/ingredients', {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({
          name: 'X',
          sku: 'X-1',
          ingredientType: 'RAW',
          baseUnit: 'g',
        }),
      }),
      app.request(`/api/inventory/ingredients/${raw.id}`, {
        method: 'PATCH',
        headers: cashierHeaders,
        body: JSON.stringify({ name: 'Y' }),
      }),
      app.request('/api/inventory/stock-in', {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({
          ingredientId: raw.id,
          qtyBase: 100,
          totalCostRp: 5000,
        }),
      }),
      app.request(`/api/inventory/sub-recipes/${sub.id}`, {
        headers: { Authorization: `Bearer ${cashierToken}` },
      }),
      app.request(`/api/inventory/sub-recipes/${sub.id}`, {
        method: 'PUT',
        headers: cashierHeaders,
        body: JSON.stringify({
          yieldQty: 500,
          lines: [{ ingredientId: raw.id, qty: 200 }],
        }),
      }),
      app.request('/api/inventory/batches', {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({ subRecipeId: sub.id, batchMultiplier: 1 }),
      }),
      app.request('/api/inventory/opname', {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({
          items: [{ ingredientId: raw.id, physicalStock: 50 }],
        }),
      }),
      app.request('/api/inventory/waste', {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({
          ingredientId: raw.id,
          qtyBase: 10,
          reason: 'Basi',
        }),
      }),
      app.request('/api/inventory/ledger', {
        headers: { Authorization: `Bearer ${cashierToken}` },
      }),
    ];
    for (const reqPromise of forbiddenChecks) {
      expect((await reqPromise).status).toBe(403);
    }

    // Owner workflow via HTTP
    const cycleRes = await app.request(`/api/inventory/sub-recipes/${sub.id}`, {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({
        yieldQty: 500,
        lines: [{ ingredientId: sub.id, qty: 100 }],
      }),
    });
    expect(cycleRes.status).toBe(400);
    const cycleBody = (await cycleRes.json()) as {
      code: string;
      error: string;
    };
    expect(cycleBody.code).toBe('INVALID_RECIPE_CYCLE');
    expect(cycleBody.error).not.toContain('—');

    const badStockIn = await app.request('/api/inventory/stock-in', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        ingredientId: raw.id,
        totalCostRp: 5000,
      }),
    });
    expect(badStockIn.status).toBe(400);

    // Reject sub-epsilon quantities (1e-9 rounds to 0 at 6 decimal places) cleanly with HTTP 400
    const tinyStockIn = await app.request('/api/inventory/stock-in', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        ingredientId: raw.id,
        qtyBase: 1e-9,
        totalCostRp: 1000,
      }),
    });
    expect(tinyStockIn.status).toBe(400);

    const tinyFormulaYield = await app.request(
      `/api/inventory/sub-recipes/${sub.id}`,
      {
        method: 'PUT',
        headers: ownerHeaders,
        body: JSON.stringify({
          yieldQty: 1e-9,
          lines: [{ ingredientId: raw.id, qty: 10 }],
        }),
      },
    );
    expect(tinyFormulaYield.status).toBe(400);

    const tinyFormulaLine = await app.request(
      `/api/inventory/sub-recipes/${sub.id}`,
      {
        method: 'PUT',
        headers: ownerHeaders,
        body: JSON.stringify({
          yieldQty: 100,
          lines: [{ ingredientId: raw.id, qty: 1e-9 }],
        }),
      },
    );
    expect(tinyFormulaLine.status).toBe(400);

    const tinyWaste = await app.request('/api/inventory/waste', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        ingredientId: raw.id,
        qtyBase: 1e-9,
        reason: 'Uji pembulatan',
      }),
    });
    expect(tinyWaste.status).toBe(400);

    // Owner reads empty sub-recipe formula before saving
    const emptyFormulaGet = await app.request(
      `/api/inventory/sub-recipes/${sub.id}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    expect(emptyFormulaGet.status).toBe(200);
    expect(await emptyFormulaGet.json()).toEqual({
      ingredientId: sub.id,
      yieldQty: null,
      lines: [],
    });

    const stockInRes = await app.request('/api/inventory/stock-in', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        ingredientId: raw.id,
        qtyBase: 1000,
        totalCostRp: 20_000,
      }),
    });
    expect(stockInRes.status).toBe(201);

    const saveFormulaRes = await app.request(
      `/api/inventory/sub-recipes/${sub.id}`,
      {
        method: 'PUT',
        headers: ownerHeaders,
        body: JSON.stringify({
          yieldQty: 1000,
          lines: [{ ingredientId: raw.id, qty: 500 }],
        }),
      },
    );
    expect(saveFormulaRes.status).toBe(200);

    const populatedFormulaGet = await app.request(
      `/api/inventory/sub-recipes/${sub.id}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    expect(populatedFormulaGet.status).toBe(200);
    expect(await populatedFormulaGet.json()).toEqual({
      ingredientId: sub.id,
      yieldQty: 1000,
      lines: [
        {
          ingredientId: raw.id,
          ingredientName: 'Gula Pasir',
          ingredientSku: 'RAW-SUG',
          baseUnit: 'g',
          qty: 500,
        },
      ],
    });

    const tinyBatchYield = await app.request('/api/inventory/batches', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        subRecipeId: sub.id,
        batchMultiplier: 1,
        actualYieldQty: 1e-9,
      }),
    });
    expect(tinyBatchYield.status).toBe(400);

    const batchRes = await app.request('/api/inventory/batches', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        subRecipeId: sub.id,
        batchMultiplier: 1,
        actualYieldQty: 950,
      }),
    });
    expect(batchRes.status).toBe(201);

    // Duplicate ingredientId in one opname is rejected before mutating DB
    const dupOpnameRes = await app.request('/api/inventory/opname', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        items: [
          { ingredientId: raw.id, physicalStock: 100 },
          { ingredientId: raw.id, physicalStock: 200 },
        ],
      }),
    });
    expect(dupOpnameRes.status).toBe(400);
    const dupOpnameBody = (await dupOpnameRes.json()) as {
      code: string;
      error: string;
    };
    expect(dupOpnameBody.code).toBe('DUPLICATE_OPNAME_INGREDIENT');
    expect(dupOpnameBody.error).toContain('more than once');

    const opnameRes = await app.request('/api/inventory/opname', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        items: [{ ingredientId: raw.id, physicalStock: 490, note: 'Cek sore' }],
      }),
    });
    expect(opnameRes.status).toBe(201);

    const wasteRes = await app.request('/api/inventory/waste', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        ingredientId: raw.id,
        qtyBase: 10,
        reason: 'Tumpah',
      }),
    });
    expect(wasteRes.status).toBe(201);

    const patchRes = await app.request(`/api/inventory/ingredients/${raw.id}`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({ minStock: 300 }),
    });
    expect(patchRes.status).toBe(200);

    const ledgerRes = await app.request(
      `/api/inventory/ledger?ingredientId=${raw.id}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    expect(ledgerRes.status).toBe(200);
    const { movements } = (await ledgerRes.json()) as {
      movements: Array<{ movementType: string; balanceAfter: number }>;
    };
    expect(movements.map((m) => m.movementType)).toEqual([
      'WASTE',
      'OPNAME',
      'BATCH_CONSUME',
      'STOCK_IN',
    ]);
    expect(movements[0].balanceAfter).toBe(480);
  });
});
