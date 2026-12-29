import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { getCatalogWithAvailability } from '../../src/server/services/catalogService';
import { createIngredient } from '../../src/server/services/inventoryService';
import { buildStandardGroups } from '../../src/shared/standardGroups';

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
  const milk = ingredient('Milk', 'BB-MILK', 'ml');
  const ice = ingredient('Ice', 'BB-ICE', 'g');
  return { db, outletId, milk, ice };
}

async function ownerToken(app: ReturnType<typeof createApp>) {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
  });
  return ((await res.json()) as { token: string }).token;
}

describe('Standard option groups in the catalog', () => {
  it('saves the standard group and option markers through the menu API and returns them', async () => {
    const { db, outletId, milk, ice } = setup();
    const baseRecipe = [
      { ingredientId: milk, qty: 150, roleTag: 'milk' },
      { ingredientId: ice, qty: 150, roleTag: 'ice' },
    ];
    const variantGroups = buildStandardGroups(
      {
        temperature: true,
        iceLevel: true,
        sugarLevel: false,
        sizes: [{ key: 'LARGE', priceDeltaRp: 6000, amounts: { [milk]: 220, [ice]: 200 } }],
      },
      baseRecipe,
    );
    const app = createApp(db);
    const token = await ownerToken(app);
    const res = await app.request('/api/catalog/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Caffe Latte',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 28_000,
        baseRecipe,
        variantGroups: [
          ...variantGroups,
          {
            name: 'Milk option',
            isRequired: true,
            sortOrder: 3,
            variants: [{ name: 'Fresh milk', isDefault: true }],
          },
        ],
      }),
    });
    expect(res.status).toBe(201);

    const latte = getCatalogWithAvailability(db, outletId).products.find(
      (p) => p.name === 'Caffe Latte',
    )!;
    expect(latte.variantGroups.map((g) => [g.name, g.preset])).toEqual([
      ['Temperature', 'TEMPERATURE'],
      ['Size', 'SIZE'],
      ['Ice level', 'ICE_LEVEL'],
      ['Milk option', null],
    ]);
    expect(
      latte.variantGroups[1].variants.map((v) => [v.name, v.presetKey, v.priceDeltaRp]),
    ).toEqual([
      ['Regular', 'REGULAR', 0],
      ['Large', 'LARGE', 6000],
    ]);
    expect(latte.variantGroups[3].variants[0].presetKey).toBeNull();
  });

  it('rejects an unknown standard group marker', async () => {
    const { db } = setup();
    const app = createApp(db);
    const token = await ownerToken(app);
    const res = await app.request('/api/catalog/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Tea',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 10_000,
        variantGroups: [{ name: 'Mood', preset: 'MOOD', variants: [{ name: 'Happy' }] }],
      }),
    });
    expect(res.status).toBe(400);
  });
});
