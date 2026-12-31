import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { createIngredient } from '../../src/server/services/inventoryService';

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@kafe.local',
    ownerPassword: 'password123',
    ownerPin: '1234',
  });
  const ingredient = (name: string, sku: string, baseUnit: string) =>
    createIngredient(db, outletId, { name, sku, ingredientType: 'RAW', baseUnit, minStock: 0 }).id;
  const hazelnut = ingredient('Hazelnut syrup', 'BB-HAZE', 'ml');
  const milk = ingredient('Milk', 'BB-MILK', 'ml');
  db.prepare('UPDATE ingredients SET current_stock = 1000 WHERE outlet_id = ?').run(outletId);
  return { db, outletId, hazelnut, milk };
}

async function client(db: ReturnType<typeof openDb>) {
  const app = createApp(db);
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
  });
  const { token } = (await login.json()) as { token: string };
  return async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api/catalog${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  };
}

describe('Add-on categories', () => {
  it('saves and returns the add-on mark on a category', async () => {
    const { db } = setup();
    const call = await client(db);
    const syrup = await call('POST', '/categories', { name: 'Syrup', isAddon: true });
    expect(syrup.status).toBe(201);
    expect(syrup.body.category.isAddon).toBe(true);
    const coffee = await call('POST', '/categories', { name: 'Coffee', kind: 'DRINK' });
    expect(coffee.body.category.isAddon).toBe(false);
    const off = await call('PATCH', `/categories/${syrup.body.category.id}`, { isAddon: false, kind: 'DRINK' });
    expect(off.status).toBe(200);
    expect(off.body.category.isAddon).toBe(false);
  });
});

type Call = Awaited<ReturnType<typeof client>>;

async function menuWithSyrup() {
  const { db, outletId, hazelnut, milk } = setup();
  const call = await client(db);
  const coffeeId: string = (await call('POST', '/categories', { name: 'Coffee', sortOrder: 1, kind: 'DRINK' })).body
    .category.id;
  const syrupId: string = (await call('POST', '/categories', { name: 'Syrup', sortOrder: 3, isAddon: true })).body
    .category.id;
  const item = async (name: string, priceRp: number, baseRecipe: unknown[] = []) =>
    (
      await call('POST', '/products', {
        categoryId: syrupId,
        name,
        productType: 'REGULAR',
        station: 'NONE',
        priceRp,
        baseRecipe,
      })
    ).body.product.id as string;
  const hazelnutItem = await item('Hazelnut', 5000, [{ ingredientId: hazelnut, qty: 20 }]);
  const vanillaItem = await item('Vanilla', 4000);
  const latte = await call('POST', '/products', {
    categoryId: coffeeId,
    name: 'Latte',
    productType: 'REGULAR',
    station: 'BAR',
    priceRp: 28000,
    baseRecipe: [{ ingredientId: milk, qty: 150 }],
    addonCategoryIds: [syrupId],
  });
  expect(latte.status).toBe(201);
  return { db, outletId, call, hazelnut, coffeeId, syrupId, hazelnutItem, vanillaItem, latteId: latte.body.product.id as string };
}

async function latteOf(call: Call, latteId: string) {
  const { body } = await call('GET', '');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return body.products.find((p: any) => p.id === latteId);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const addonGroupOf = (product: any) => product.variantGroups.find((g: any) => g.addonCategoryId);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const optionNames = (group: any) => group.variants.map((v: any) => v.name);

describe('Add-on option groups on menus', () => {
  it('gives a menu that ticks an add-on category an optional multi-pick group of its items', async () => {
    const { call, latteId, syrupId, hazelnut } = await menuWithSyrup();
    const group = addonGroupOf(await latteOf(call, latteId));
    expect(group).toMatchObject({
      addonCategoryId: syrupId,
      name: 'Syrup',
      isRequired: false,
      isMultiSelect: true,
      preset: null,
      sortOrder: 1003,
    });
    expect(optionNames(group)).toEqual(['Hazelnut', 'Vanilla']);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(group.variants.map((v: any) => [v.priceDeltaRp, v.isDefault])).toEqual([
      [5000, false],
      [4000, false],
    ]);
    expect(group.variants[0].rules).toMatchObject([{ ruleType: 'ADD', targetIngredientId: hazelnut, qty: 20 }]);
    expect(group.variants[1].rules).toEqual([]);
  });

  it('follows price, recipe, name and new items of the add-on category', async () => {
    const { call, latteId, syrupId, hazelnutItem } = await menuWithSyrup();
    expect((await call('PATCH', `/products/${hazelnutItem}`, { priceRp: 6000, name: 'Hazelnut syrup' })).status).toBe(200);
    await call('POST', '/products', { categoryId: syrupId, name: 'Caramel', productType: 'REGULAR', station: 'NONE', priceRp: 4000 });
    const group = addonGroupOf(await latteOf(call, latteId));
    expect(optionNames(group)).toEqual(['Caramel', 'Hazelnut syrup', 'Vanilla']);
    expect(group.variants[1].priceDeltaRp).toBe(6000);
  });

  it('drops an option when its add-on item is turned off', async () => {
    const { call, latteId, vanillaItem } = await menuWithSyrup();
    await call('PATCH', `/products/${vanillaItem}`, { isActive: false });
    expect(optionNames(addonGroupOf(await latteOf(call, latteId)))).toEqual(['Hazelnut']);
  });

  it('drops an option when its add-on item is deleted, and brings it back on restore', async () => {
    const { call, latteId, vanillaItem } = await menuWithSyrup();
    expect((await call('DELETE', `/products/${vanillaItem}`)).status).toBe(200);
    expect(optionNames(addonGroupOf(await latteOf(call, latteId)))).toEqual(['Hazelnut']);
    expect((await call('POST', `/products/${vanillaItem}/restore`)).status).toBe(200);
    expect(optionNames(addonGroupOf(await latteOf(call, latteId)))).toEqual(['Hazelnut', 'Vanilla']);
  });

  it('marks the option sold out when the add-on ingredient runs out', async () => {
    const { db, call, latteId, hazelnut } = await menuWithSyrup();
    db.prepare('UPDATE ingredients SET current_stock = 0 WHERE id = ?').run(hazelnut);
    const latte = await latteOf(call, latteId);
    expect(latte.isAvailable).toBe(true);
    expect(latte.unavailableVariantIds).toEqual([addonGroupOf(latte).variants[0].id]);
  });

  it('keeps add-on group and option ids when the menu is saved again', async () => {
    const { call, latteId, syrupId } = await menuWithSyrup();
    const before = addonGroupOf(await latteOf(call, latteId));
    const ids = (group: typeof before) => [group.id, ...group.variants.map((v: { id: string }) => v.id)];
    expect((await call('PATCH', `/products/${latteId}`, { variantGroups: [], addonCategoryIds: [syrupId] })).status).toBe(200);
    expect(ids(addonGroupOf(await latteOf(call, latteId)))).toEqual(ids(before));
    expect((await call('PATCH', `/products/${latteId}`, { name: 'Caffe Latte' })).status).toBe(200);
    expect(ids(addonGroupOf(await latteOf(call, latteId)))).toEqual(ids(before));
  });

  it('renames the group with the category and removes it when the add-on mark is taken off', async () => {
    const { db, call, latteId, syrupId } = await menuWithSyrup();
    const groupId = addonGroupOf(await latteOf(call, latteId)).id;
    await call('PATCH', `/categories/${syrupId}`, { name: 'Syrups' });
    expect(addonGroupOf(await latteOf(call, latteId)).name).toBe('Syrups');
    await call('PATCH', `/categories/${syrupId}`, { isActive: false });
    expect(addonGroupOf(await latteOf(call, latteId))).toBeUndefined();
    await call('PATCH', `/categories/${syrupId}`, { isActive: true });
    expect(addonGroupOf(await latteOf(call, latteId)).id).toBe(groupId);
    await call('PATCH', `/categories/${syrupId}`, { isAddon: false, kind: 'DRINK' });
    expect(addonGroupOf(await latteOf(call, latteId))).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) AS c FROM variant_groups WHERE addon_category_id IS NOT NULL').get()).toEqual({ c: 0 });
  });

  it('removes the group when the menu unticks the category', async () => {
    const { call, latteId } = await menuWithSyrup();
    await call('PATCH', `/products/${latteId}`, { addonCategoryIds: [] });
    expect(addonGroupOf(await latteOf(call, latteId))).toBeUndefined();
  });

  it('rejects add-on items that are combos or have their own options, and ticks of a normal category', async () => {
    const { call, latteId, syrupId, coffeeId } = await menuWithSyrup();
    const addon = (extra: object) =>
      call('POST', '/products', { categoryId: syrupId, name: 'Odd', productType: 'REGULAR', station: 'NONE', priceRp: 1000, ...extra });
    const combo = await addon({ productType: 'COMBO' });
    expect([combo.status, combo.body.error]).toEqual([400, "Add-ons can't be combos."]);
    const withGroup = await addon({ variantGroups: [{ name: 'Size', variants: [{ name: 'Big' }] }] });
    expect([withGroup.status, withGroup.body.error]).toEqual([400, "Add-ons can't have their own options."]);
    const withTick = await addon({ addonCategoryIds: [syrupId] });
    expect([withTick.status, withTick.body.error]).toEqual([400, "Add-ons can't have their own options."]);
    const normal = await call('PATCH', `/products/${latteId}`, { addonCategoryIds: [coffeeId] });
    expect([normal.status, normal.body.error]).toEqual([400, 'Pick an add-on category.']);
    const unknown = await call('PATCH', `/products/${latteId}`, { addonCategoryIds: ['nope'] });
    expect([unknown.status, unknown.body.code]).toEqual([404, 'CATEGORY_NOT_FOUND']);
  });
});

async function menuWithMilkSwap() {
  const { db, outletId, milk } = setup();
  const call = await client(db);
  const oat = createIngredient(db, outletId, { name: 'Oatside', sku: 'BB-OATS', ingredientType: 'RAW', baseUnit: 'ml', minStock: 0 }).id;
  db.prepare('UPDATE ingredients SET current_stock = 1000 WHERE id = ?').run(oat);
  const coffeeId: string = (await call('POST', '/categories', { name: 'Coffee', sortOrder: 1, kind: 'DRINK' })).body
    .category.id;
  const milkType = await call('POST', '/categories', { name: 'Milk type', sortOrder: 5, isAddon: true, addonKind: 'SWAP' });
  expect(milkType.body.category).toMatchObject({ isAddon: true, addonKind: 'SWAP' });
  const milkTypeId: string = milkType.body.category.id;
  const item = async (name: string, priceRp: number, ingredientId: string) =>
    (
      await call('POST', '/products', {
        categoryId: milkTypeId,
        name,
        productType: 'REGULAR',
        station: 'NONE',
        priceRp,
        baseRecipe: [{ ingredientId, qty: 1 }],
      })
    ).body.product.id as string;
  await item('Milk', 0, milk);
  await item('Oatside', 5000, oat);
  const latte = await call('POST', '/products', {
    categoryId: coffeeId,
    name: 'Latte',
    productType: 'REGULAR',
    station: 'BAR',
    priceRp: 28000,
    baseRecipe: [{ ingredientId: milk, qty: 150 }],
    addonCategoryIds: [milkTypeId],
    addonTargets: { [milkTypeId]: milk },
  });
  expect(latte.status).toBe(201);
  return { db, call, milk, oat, coffeeId, milkTypeId, latteId: latte.body.product.id as string };
}

describe('Swap add-on categories (milk type, beans)', () => {
  it('gives the menu a required single pick: the recipe milk is the free default, others replace it', async () => {
    const { call, latteId, milkTypeId, milk, oat } = await menuWithMilkSwap();
    const group = addonGroupOf(await latteOf(call, latteId));
    expect(group).toMatchObject({
      addonCategoryId: milkTypeId,
      addonTargetIngredientId: milk,
      name: 'Milk type',
      isRequired: true,
      isMultiSelect: false,
      sortOrder: 905,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(group.variants.map((v: any) => [v.name, v.priceDeltaRp, v.isDefault])).toEqual([
      ['Milk', 0, true],
      ['Oatside', 5000, false],
    ]);
    expect(group.variants[0].rules).toEqual([]);
    expect(group.variants[1].rules).toMatchObject([
      { ruleType: 'REPLACE', targetIngredientId: milk, replacementIngredientId: oat },
    ]);
  });

  it('marks Oatside sold out when it runs out, and keeps the menu on sale', async () => {
    const { db, call, latteId, oat } = await menuWithMilkSwap();
    db.prepare('UPDATE ingredients SET current_stock = 0 WHERE id = ?').run(oat);
    const latte = await latteOf(call, latteId);
    expect(latte.isAvailable).toBe(true);
    expect(latte.unavailableVariantIds).toEqual([addonGroupOf(latte).variants[1].id]);
  });

  it('needs the swapped line to be in the menu recipe', async () => {
    const { call, latteId, milkTypeId, oat } = await menuWithMilkSwap();
    const none = await call('PATCH', `/products/${latteId}`, { addonCategoryIds: [milkTypeId], addonTargets: {} });
    expect([none.status, none.body.error]).toEqual([400, 'Pick the recipe line that Milk type swaps.']);
    const notInRecipe = await call('PATCH', `/products/${latteId}`, {
      addonCategoryIds: [milkTypeId],
      addonTargets: { [milkTypeId]: oat },
    });
    expect(notInRecipe.status).toBe(400);
  });

  it('turns the group back into an optional add-on when the category kind goes back to ADD', async () => {
    const { call, latteId, milkTypeId } = await menuWithMilkSwap();
    expect((await call('PATCH', `/categories/${milkTypeId}`, { addonKind: 'ADD' })).status).toBe(200);
    const group = addonGroupOf(await latteOf(call, latteId));
    expect(group).toMatchObject({ isRequired: false, isMultiSelect: true, sortOrder: 1005 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(group.variants.map((v: any) => [v.priceDeltaRp, v.isDefault])).toEqual([
      [0, false],
      [5000, false],
    ]);
  });
});
