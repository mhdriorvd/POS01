import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { openDb } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret } from '../../src/server/lib/crypto';
import {
  createIngredient,
  recordStockIn,
} from '../../src/server/services/inventoryService';
import { deleteHoldDraft, saveHoldDraft } from '../../src/server/services/orderService';
import {
  buildTableQrUrl,
  createCategory,
  createCoupon,
  createProduct,
  createTable,
  createTableArea,
  deleteCategory,
  deleteTable,
  generateTableQrSvg,
  getCatalogWithAvailability,
  getOutletSettings,
  listCategories,
  listCoupons,
  listTableAreas,
  listTables,
  regenerateTableQrToken,
  setManualOverride,
  updateCategory,
  updateCoupon,
  updateDeliveryChannels,
  updateOutletProfile,
  updateProduct,
  updateTable,
  updateTableArea,
  updateTaxRules,
} from '../../src/server/services/catalogService';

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
  db.prepare(
    `INSERT INTO delivery_channels (id, outlet_id, channel_code, display_name, is_active, default_markup_pct, commission_pct)
     VALUES ('ch-other-gf', ?, 'GOFOOD', 'GoFood', 1, 20, 20)`,
  ).run(outletId);
  return { outletId, ownerId };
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

async function switchToUserByPin(
  app: ReturnType<typeof createApp>,
  currentToken: string,
  pin: string,
): Promise<string> {
  const res = await app.request('/api/auth/switch-pin', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${currentToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ pin }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token: string };
  return body.token;
}

describe('Catalog, Combo, Ojol Prices, and QR Tables', () => {
  it('computes HPP, applies GoFood override/default markup, links Combo availability, and rotates table QR token', async () => {
    const { db, outletId, ownerId } = setupDb();

    const coffee = createIngredient(db, outletId, {
      name: 'Kopi',
      sku: 'K1',
      ingredientType: 'RAW',
      baseUnit: 'g',
      minStock: 100,
    });
    const pastry = createIngredient(db, outletId, {
      name: 'Croissant',
      sku: 'P1',
      ingredientType: 'RAW',
      baseUnit: 'pcs',
      minStock: 5,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: coffee.id,
      qtyBase: 500,
      totalCostRp: 100_000,
    });
    // pastry stock intentionally 0

    const cat = createCategory(db, outletId, {
      name: 'Paket Hemat',
      sortOrder: 1,
      kind: 'DRINK',
    });
    const kopiMenu = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Americano',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 22000,
      channelPrices: [{ channelCode: 'GOFOOD', overridePriceRp: 28000 }],
      baseRecipe: [{ ingredientId: coffee.id, qty: 18, roleTag: 'COFFEE' }],
    });
    const rotiMenu = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Butter Croissant',
      productType: 'REGULAR',
      station: 'KITCHEN',
      priceRp: 25000,
      baseRecipe: [{ ingredientId: pastry.id, qty: 1 }],
    });
    const combo = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Paket Pagi',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 40000,
      comboItems: [
        { productId: kopiMenu.id, qty: 1 },
        { productId: rotiMenu.id, qty: 1 },
      ],
    });

    // Coffee WAC = 100_000 / 500 = 200 Rp/g (200_000 micros/g), 18g => COGS 3600 Rp
    expect(kopiMenu.estimatedCogsRp).toBe(3600);
    // Normal margin: (22000 - 3600) / 22000 * 100 = 83.64%
    expect(kopiMenu.normalMarginPct).toBe(83.64);
    // GoFood override 28000, commission 20% = 5600, net = 22400 -> (22400 - 3600) / 22400 = 83.93%
    expect(kopiMenu.channelPrices.GOFOOD).toBe(28000);
    expect(kopiMenu.ojolNetMarginPct.GOFOOD).toBe(83.93);
    // GrabFood default markup +20%: Math.round(22000 * 1.2) = 26400
    expect(kopiMenu.channelPrices.GRABFOOD).toBe(26400);
    expect(kopiMenu.channelPrices.SHOPEEFOOD).toBe(26400);

    expect(combo.estimatedCogsRp).toBe(3600);
    expect(combo.normalMarginPct).toBe(91);

    const catalog = getCatalogWithAvailability(db, outletId);
    expect(catalog.products.find((p) => p.id === kopiMenu.id)?.isAvailable).toBe(
      true,
    );
    expect(
      catalog.products.find((p) => p.id === kopiMenu.id)?.channelPrices.GOFOOD,
    ).toBe(28000);
    expect(catalog.products.find((p) => p.id === combo.id)?.isAvailable).toBe(
      false,
    );

    // Restocking croissant immediately makes both croissant and combo available
    recordStockIn(db, outletId, ownerId, {
      ingredientId: pastry.id,
      qtyBase: 5,
      totalCostRp: 50_000,
    });
    const refreshed = getCatalogWithAvailability(db, outletId);
    expect(refreshed.products.find((p) => p.id === combo.id)?.isAvailable).toBe(
      true,
    );
    expect(
      refreshed.products.find((p) => p.id === combo.id)?.estimatedCogsRp,
    ).toBe(13600);

    createTableArea(db, outletId, { name: 'Indoor' });
    const table = createTable(db, outletId, {
      area: 'Indoor',
      label: 'Meja 04',
    });
    expect(table.code).toBe('IND-01');
    const svg = await generateTableQrSvg(table);
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');

    const rotated = regenerateTableQrToken(db, outletId, table.id);
    expect(rotated.qrToken).not.toBe(table.qrToken);
  });

  it('handles variant recipe rules (ADD, REPLACE, REMOVE, SCALE) and alternative-variant Auto-Habis', () => {
    const { db, outletId, ownerId } = setupDb();
    const kopi = createIngredient(db, outletId, {
      name: 'Biji Kopi',
      sku: 'K-01',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });
    const susuBiasa = createIngredient(db, outletId, {
      name: 'Susu Full Cream',
      sku: 'M-FC',
      ingredientType: 'RAW',
      baseUnit: 'ml',
    });
    const susuOat = createIngredient(db, outletId, {
      name: 'Susu Oat',
      sku: 'M-OAT',
      ingredientType: 'RAW',
      baseUnit: 'ml',
    });
    const es = createIngredient(db, outletId, {
      name: 'Es Batu',
      sku: 'ICE-1',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });

    recordStockIn(db, outletId, ownerId, {
      ingredientId: kopi.id,
      qtyBase: 500,
      totalCostRp: 100_000,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: susuOat.id,
      qtyBase: 1000,
      totalCostRp: 40_000,
    });
    recordStockIn(db, outletId, ownerId, {
      ingredientId: es.id,
      qtyBase: 1000,
      totalCostRp: 2_000,
    });
    // susuBiasa stock intentionally 0

    const latte = createProduct(db, outletId, {
      name: 'Kopi Susu',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 25000,
      baseRecipe: [
        { ingredientId: kopi.id, qty: 18, roleTag: 'COFFEE' },
        { ingredientId: susuBiasa.id, qty: 150, roleTag: 'MILK' },
        { ingredientId: es.id, qty: 100, roleTag: 'ICE' },
      ],
      variantGroups: [
        {
          name: 'Pilihan Susu',
          isRequired: true,
          variants: [
            { name: 'Full Cream', priceDeltaRp: 0, isDefault: true, rules: [] },
            {
              name: 'Oat Milk',
              priceDeltaRp: 8000,
              rules: [
                {
                  ruleType: 'REPLACE',
                  targetRoleTag: 'MILK',
                  replacementIngredientId: susuOat.id,
                },
              ],
            },
          ],
        },
        {
          name: 'Ukuran & Suhu',
          isRequired: false,
          variants: [
            {
              name: 'Large',
              priceDeltaRp: 5000,
              rules: [
                {
                  ruleType: 'SCALE',
                  targetRoleTag: 'MILK',
                  scaleFactor: 1.35,
                },
                {
                  ruleType: 'ADD',
                  targetIngredientId: kopi.id,
                  qty: 6,
                },
              ],
            },
            {
              name: 'Hot',
              priceDeltaRp: 0,
              rules: [{ ruleType: 'REMOVE', targetRoleTag: 'ICE' }],
            },
          ],
        },
      ],
    });

    const milkGroup = latte.variantGroups.find(
      (g) => g.name === 'Pilihan Susu',
    );
    const fullCreamVar = milkGroup?.variants.find(
      (v) => v.name === 'Full Cream',
    );
    const oatVar = milkGroup?.variants.find((v) => v.name === 'Oat Milk');
    expect(fullCreamVar).toBeDefined();
    expect(oatVar).toBeDefined();

    // Product stays available because Oat Milk is in stock while Full Cream is unavailable
    expect(latte.isAvailable).toBe(true);
    expect(latte.unavailableVariantIds).toContain(fullCreamVar!.id);
    expect(latte.unavailableVariantIds).not.toContain(oatVar!.id);
    expect(fullCreamVar!.isAvailable).toBe(false);
    expect(oatVar!.isAvailable).toBe(true);

    // Updating product preserves provided variant IDs and updates rules cleanly
    const updated = updateProduct(db, outletId, latte.id, {
      priceRp: 27000,
      variantGroups: [
        {
          id: milkGroup!.id,
          name: 'Pilihan Susu',
          isRequired: true,
          variants: [
            {
              id: fullCreamVar!.id,
              name: 'Full Cream',
              priceDeltaRp: 0,
              isDefault: true,
              rules: [],
            },
            {
              id: oatVar!.id,
              name: 'Oat Milk Premium',
              priceDeltaRp: 10000,
              rules: [
                {
                  ruleType: 'REPLACE',
                  targetRoleTag: 'MILK',
                  replacementIngredientId: susuOat.id,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(updated.priceRp).toBe(27000);
    expect(updated.variantGroups).toHaveLength(1);
    expect(updated.variantGroups[0].variants[1].id).toBe(oatVar!.id);
    expect(updated.variantGroups[0].variants[1].name).toBe('Oat Milk Premium');
    expect(updated.variantGroups[0].variants[1].rules).toHaveLength(1);
    expect(updated.variantGroups[0].variants[1].rules[0].ruleType).toBe(
      'REPLACE',
    );
  });

  it('rejects self-referencing and cyclic combos as well as mismatched recipe/combo payloads', () => {
    const { db, outletId } = setupDb();
    const ing = createIngredient(db, outletId, {
      name: 'Teh',
      sku: 'T1',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });

    const regular = createProduct(db, outletId, {
      name: 'Es Teh',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 12000,
      baseRecipe: [{ ingredientId: ing.id, qty: 5 }],
    });

    expect(() =>
      createProduct(db, outletId, {
        name: 'Regular Salah',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 15000,
        comboItems: [{ productId: regular.id, qty: 1 }],
      }),
    ).toThrow(/regular product/);

    expect(() =>
      createProduct(db, outletId, {
        name: 'Combo Salah',
        productType: 'COMBO',
        station: 'NONE',
        priceRp: 15000,
        baseRecipe: [{ ingredientId: ing.id, qty: 5 }],
      }),
    ).toThrow(/combo uses product components/);

    const comboA = createProduct(db, outletId, {
      name: 'Paket A',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 20000,
      comboItems: [{ productId: regular.id, qty: 1 }],
    });
    const comboB = createProduct(db, outletId, {
      name: 'Paket B',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 25000,
      comboItems: [{ productId: comboA.id, qty: 1 }],
    });
    const comboC = createProduct(db, outletId, {
      name: 'Paket C',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 30000,
      comboItems: [{ productId: comboB.id, qty: 1 }],
    });

    // Self cycle
    expect(() =>
      updateProduct(db, outletId, comboA.id, {
        comboItems: [{ productId: comboA.id, qty: 1 }],
      }),
    ).toThrow(/contain itself/);

    // 2-node cycle A -> B -> A
    expect(() =>
      updateProduct(db, outletId, comboA.id, {
        comboItems: [{ productId: comboB.id, qty: 1 }],
      }),
    ).toThrow(/cycle/);

    // 3-node cycle A -> C -> B -> A
    expect(() =>
      updateProduct(db, outletId, comboA.id, {
        comboItems: [{ productId: comboC.id, qty: 1 }],
      }),
    ).toThrow(/cycle/);
  });

  it('supports manual available override, category delete protection, coupon normalization, and outlet isolation', () => {
    const { db, outletId } = setupDb();
    const other = seedSecondOutlet(db);

    const cat = createCategory(db, outletId, { name: 'Kopi', sortOrder: 1, kind: 'DRINK' });
    const otherCat = createCategory(db, other.outletId, {
      name: 'Kopi',
      sortOrder: 1,
      kind: 'DRINK',
    });
    expect(otherCat.outletId).toBe(other.outletId);
    expect(() =>
      createCategory(db, outletId, { name: 'Kopi', sortOrder: 2, kind: 'DRINK' }),
    ).toThrow(/already used/);

    const updatedCat = updateCategory(db, outletId, cat.id, {
      name: 'Kopi Nusantara',
      sortOrder: 2,
    });
    expect(updatedCat.name).toBe('Kopi Nusantara');

    const emptyCat = createCategory(db, outletId, {
      name: 'Free',
      sortOrder: 9,
      kind: 'DRINK',
    });
    deleteCategory(db, outletId, emptyCat.id);
    expect(listCategories(db, outletId)).toHaveLength(1);

    const scarceIng = createIngredient(db, outletId, {
      name: 'Matcha',
      sku: 'MCH-1',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });
    const otherIng = createIngredient(db, other.outletId, {
      name: 'Matcha Lain',
      sku: 'MCH-1',
      ingredientType: 'RAW',
      baseUnit: 'g',
    });

    // Cannot reference another outlet's ingredient
    expect(() =>
      createProduct(db, outletId, {
        categoryId: cat.id,
        name: 'Cross Outlet',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 30000,
        baseRecipe: [{ ingredientId: otherIng.id, qty: 5 }],
      }),
    ).toThrow(/Ingredient not found/);

    const matcha = createProduct(db, outletId, {
      categoryId: cat.id,
      name: 'Matcha Latte',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 32000,
      baseRecipe: [{ ingredientId: scarceIng.id, qty: 10 }],
    });
    expect(matcha.isAvailable).toBe(false);

    // Category referenced by product cannot be deleted
    expect(() => deleteCategory(db, outletId, cat.id)).toThrow(
      /still used/,
    );

    const overridden = setManualOverride(db, outletId, matcha.id, true);
    expect(overridden.manualAvailableOverride).toBe(true);
    expect(overridden.isAvailable).toBe(true);

    const cleared = setManualOverride(db, outletId, matcha.id, false);
    expect(cleared.manualAvailableOverride).toBe(false);
    expect(cleared.isAvailable).toBe(false);

    // Cross-outlet table isolation
    createTableArea(db, outletId, { name: 'Indoor' });
    const t1 = createTable(db, outletId, { area: 'Indoor', label: 'Meja 01' });
    expect(() => updateTable(db, other.outletId, t1.id, { label: 'X' })).toThrow(
      /Table not found/,
    );
    expect(listTables(db, other.outletId)).toHaveLength(0);

    // Coupon case-insensitive uniqueness and cross-field validation
    const coupon = createCoupon(db, outletId, {
      code: '  hemat10 ',
      name: 'Diskon 10%',
      discountType: 'PERCENT',
      discountValue: 10,
      maxDiscountAmount: 15000,
      minOrderAmount: 50000,
      channelScope: 'BOTH',
      quota: 100,
      validFrom: '2026-12-01',
      validUntil: '2026-12-31',
    });
    expect(coupon.code).toBe('HEMAT10');

    expect(() =>
      createCoupon(db, outletId, {
        code: 'HEMAT10',
        name: 'Duplikat',
        discountType: 'FIXED',
        discountValue: 5000,
      }),
    ).toThrow(/already used/);

    expect(() =>
      createCoupon(db, outletId, {
        code: 'PERSENLEBIH',
        name: 'Salah',
        discountType: 'PERCENT',
        discountValue: 120,
      }),
    ).toThrow(/100/);

    expect(() =>
      createCoupon(db, outletId, {
        code: 'TGLSALAH',
        name: 'Tanggal Salah',
        discountType: 'FIXED',
        discountValue: 5000,
        validFrom: '2026-12-20',
        validUntil: '2026-12-10',
      }),
    ).toThrow(/can't be before the start date/);

    const fixedCoupon = createCoupon(db, outletId, {
      code: 'potong5rb',
      name: 'Potongan 5000',
      discountType: 'FIXED',
      discountValue: 5000,
    });
    expect(() =>
      updateCoupon(db, outletId, fixedCoupon.id, { discountType: 'PERCENT' }),
    ).toThrow(/100/);

    const updatedCoupon = updateCoupon(db, outletId, coupon.id, {
      name: 'Promo Akhir Tahun',
      isActive: false,
    });
    expect(updatedCoupon.name).toBe('Promo Akhir Tahun');
    expect(updatedCoupon.isActive).toBe(false);
    expect(listCoupons(db, outletId, { includeInactive: false })).toHaveLength(1);
    expect(listCoupons(db, outletId)).toHaveLength(2);
  });

  it('updates outlet profile, tax rules, and delivery channels with validation', () => {
    const { db, outletId } = setupDb();
    const initial = getOutletSettings(db, outletId);
    expect(initial.outlet.language).toBe('id');
    expect(initial.taxRules).toHaveLength(3);
    expect(initial.deliveryChannels).toHaveLength(3);

    const updatedOutlet = updateOutletProfile(db, outletId, {
      name: 'Kopi Senja',
      address: 'Jl. Melati No. 12',
      phone: '08123456789',
      staticQrisUrl: 'data:image/png;base64,iVBORw0KGgo=',
      demoPaymentEnabled: true,
      kdsSlaWarnMin: 8,
      kdsSlaCriticalMin: 12,
      printerConfig: { receiptMac: 'AA:BB:CC:DD:EE:01', kitchenEnabled: true },
      language: 'id',
    });
    expect(updatedOutlet.name).toBe('Kopi Senja');
    expect(updatedOutlet.demoPaymentEnabled).toBe(true);
    expect(updatedOutlet.kdsSlaWarnMin).toBe(8);
    expect(updatedOutlet.kdsSlaCriticalMin).toBe(12);
    expect(updatedOutlet.printerConfig).toEqual({
      receiptMac: 'AA:BB:CC:DD:EE:01',
      kitchenEnabled: true,
    });

    expect(() =>
      updateOutletProfile(db, outletId, { kdsSlaCriticalMin: 8 }),
    ).toThrow(/critical/i);
    expect(() =>
      updateOutletProfile(db, outletId, {
        staticQrisUrl: 'javascript:alert(1)',
      }),
    ).toThrow(/invalid/i);

    const rules = updateTaxRules(db, outletId, [
      {
        orderType: 'DINE_IN',
        serviceChargePct: 7.5,
        taxPct: 11,
        taxIncludesService: true,
      },
      {
        orderType: 'TAKEAWAY',
        serviceChargePct: 0,
        taxPct: 10,
        taxIncludesService: false,
      },
    ]);
    expect(rules.find((r) => r.orderType === 'DINE_IN')?.serviceChargePct).toBe(
      7.5,
    );
    expect(
      rules.find((r) => r.orderType === 'TAKEAWAY')?.taxIncludesService,
    ).toBe(false);

    const channels = updateDeliveryChannels(db, outletId, [
      {
        channelCode: 'GOFOOD',
        displayName: 'GoFood',
        isActive: true,
        defaultMarkupPct: 25,
        commissionPct: 20,
      },
      {
        channelCode: 'SHOPEEFOOD',
        isActive: false,
        defaultMarkupPct: 20,
        commissionPct: 22,
      },
    ]);
    expect(channels.find((c) => c.channelCode === 'GOFOOD')?.defaultMarkupPct).toBe(
      25,
    );
    expect(channels.find((c) => c.channelCode === 'SHOPEEFOOD')?.isActive).toBe(
      false,
    );

    // Channel pricing dynamically reflects updated markup and active status
    const prod = createProduct(db, outletId, {
      name: 'Espresso',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20000,
    });
    expect(prod.channelPrices.GOFOOD).toBe(25000);
    expect(prod.channelPrices.SHOPEEFOOD).toBeUndefined();
  });

  it('enforces RBAC and exposes catalog, QR SVG, and settings HTTP endpoints', async () => {
    const { db, outletId } = setupDb();
    seedStaffUser(db, outletId, {
      id: 'user-cashier-1',
      name: 'Kasir Satu',
      role: 'CASHIER',
      pin: '1122',
    });
    seedStaffUser(db, outletId, {
      id: 'user-barista-1',
      name: 'Barista Satu',
      role: 'BARISTA',
      pin: '3344',
    });
    const app = createApp(db);

    const ownerToken = await loginAsOwner(app);
    const cashierSourceToken = await loginAsOwner(app);
    const cashierToken = await switchToUserByPin(app, cashierSourceToken, '1122');
    const baristaSourceToken = await loginAsOwner(app);
    const baristaToken = await switchToUserByPin(app, baristaSourceToken, '3344');

    const ownerHeaders = {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
    };
    const cashierHeaders = {
      Authorization: `Bearer ${cashierToken}`,
      'Content-Type': 'application/json',
    };
    const baristaHeaders = {
      Authorization: `Bearer ${baristaToken}`,
      'Content-Type': 'application/json',
    };

    // Unauthenticated
    expect((await app.request('/api/catalog')).status).toBe(401);
    expect((await app.request('/api/settings')).status).toBe(401);

    // Owner creates category, product, table, coupon
    const catRes = await app.request('/api/catalog/categories', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'Minuman Dingin', sortOrder: 1, kind: 'DRINK' }),
    });
    expect(catRes.status).toBe(201);
    const { category } = (await catRes.json()) as { category: { id: string } };

    const ingRes = await app.request('/api/inventory/ingredients', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Sirup',
        sku: 'SYR-1',
        ingredientType: 'RAW',
        baseUnit: 'ml',
      }),
    });
    expect(ingRes.status).toBe(201);
    const { ingredient } = (await ingRes.json()) as {
      ingredient: { id: string };
    };

    const prodRes = await app.request('/api/catalog/products', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        categoryId: category.id,
        name: 'Es Sirup',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 18000,
        baseRecipe: [{ ingredientId: ingredient.id, qty: 30 }],
        variantGroups: [
          {
            name: 'Amount',
            isRequired: false,
            variants: [
              {
                name: 'Ekstra Sirup',
                priceDeltaRp: 3000,
                rules: [
                  {
                    ruleType: 'ADD',
                    ingredientId: ingredient.id,
                    qty: 10,
                  },
                ],
              },
            ],
          },
        ],
      }),
    });
    expect(prodRes.status).toBe(201);
    const { product } = (await prodRes.json()) as {
      product: { id: string; isAvailable: boolean };
    };
    expect(product.isAvailable).toBe(false);

    createTableArea(db, outletId, { name: 'Outdoor' });
    const tableRes = await app.request('/api/catalog/tables', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ area: 'Outdoor', label: 'Meja 08' }),
    });
    expect(tableRes.status).toBe(201);
    const { table } = (await tableRes.json()) as {
      table: { id: string; code: string; qrToken: string };
    };

    const couponRes = await app.request('/api/catalog/coupons', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        code: 'diskon5',
        name: 'Diskon 5%',
        discountType: 'PERCENT',
        discountValue: 5,
      }),
    });
    expect(couponRes.status).toBe(201);

    // Barista cannot access catalog, can read settings
    expect(
      (await app.request('/api/catalog', { headers: baristaHeaders })).status,
    ).toBe(403);
    expect(
      (await app.request('/api/settings', { headers: baristaHeaders })).status,
    ).toBe(200);

    // Cashier forbidden on Owner write endpoints
    expect(
      (
        await app.request('/api/catalog/categories', {
          method: 'POST',
          headers: cashierHeaders,
          body: JSON.stringify({ name: 'Ditolak' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/catalog/products', {
          method: 'POST',
          headers: cashierHeaders,
          body: JSON.stringify({
            name: 'Ditolak',
            productType: 'REGULAR',
            station: 'BAR',
            priceRp: 10000,
          }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/catalog/tables', {
          method: 'POST',
          headers: cashierHeaders,
          body: JSON.stringify({ area: 'Outdoor', label: 'M9' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/catalog/tables/${table.id}/regenerate-qr`, {
          method: 'POST',
          headers: cashierHeaders,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/catalog/coupons', {
          method: 'POST',
          headers: cashierHeaders,
          body: JSON.stringify({
            code: 'X',
            name: 'X',
            discountType: 'FIXED',
            discountValue: 1000,
          }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/settings/outlet', {
          method: 'PATCH',
          headers: cashierHeaders,
          body: JSON.stringify({ name: 'Edit' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/settings/tax-rules', {
          method: 'PUT',
          headers: cashierHeaders,
          body: JSON.stringify({
            rules: [
              {
                orderType: 'DINE_IN',
                serviceChargePct: 0,
                taxPct: 0,
                taxIncludesService: true,
              },
            ],
          }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/settings/delivery-channels', {
          method: 'PUT',
          headers: cashierHeaders,
          body: JSON.stringify({
            channels: [
              {
                channelCode: 'GOFOOD',
                isActive: true,
                defaultMarkupPct: 10,
                commissionPct: 10,
              },
            ],
          }),
        })
      ).status,
    ).toBe(403);

    // Cashier allowed on catalog read (redacted), override (redacted), table read, QR SVG, coupon read, settings read
    const catalogGet = await app.request('/api/catalog', {
      headers: cashierHeaders,
    });
    expect(catalogGet.status).toBe(200);
    const catalogBody = (await catalogGet.json()) as {
      products: Array<Record<string, unknown> & {
        id: string;
        isAvailable: boolean;
        variantGroups: Array<{ variants: Array<Record<string, unknown>> }>;
      }>;
      categories: Array<{ id: string }>;
    };
    expect(catalogBody.categories).toHaveLength(1);
    expect(catalogBody.products).toHaveLength(1);
    const cashierProd = catalogBody.products[0];
    expect('estimatedCogsRp' in cashierProd).toBe(false);
    expect('normalMarginPct' in cashierProd).toBe(false);
    expect('ojolNetMarginPct' in cashierProd).toBe(false);
    expect('baseRecipe' in cashierProd).toBe(false);
    expect(cashierProd.variantGroups[0].variants).toHaveLength(1);
    expect('rules' in cashierProd.variantGroups[0].variants[0]).toBe(false);

    // Owner GET /api/catalog retains HPP, margins, baseRecipe, and variant rules
    const ownerCatalogGet = await app.request('/api/catalog', {
      headers: ownerHeaders,
    });
    expect(ownerCatalogGet.status).toBe(200);
    const ownerCatalogBody = (await ownerCatalogGet.json()) as {
      products: Array<Record<string, unknown> & {
        variantGroups: Array<{ variants: Array<Record<string, unknown>> }>;
      }>;
    };
    const ownerProd = ownerCatalogBody.products[0];
    expect('estimatedCogsRp' in ownerProd).toBe(true);
    expect('normalMarginPct' in ownerProd).toBe(true);
    expect('ojolNetMarginPct' in ownerProd).toBe(true);
    expect('baseRecipe' in ownerProd).toBe(true);
    expect('rules' in ownerProd.variantGroups[0].variants[0]).toBe(true);

    const overrideRes = await app.request(
      `/api/catalog/products/${product.id}/override`,
      {
        method: 'PATCH',
        headers: cashierHeaders,
        body: JSON.stringify({ manualOverride: true }),
      },
    );
    expect(overrideRes.status).toBe(200);
    const overrideBody = (await overrideRes.json()) as {
      product: Record<string, unknown> & {
        isAvailable: boolean;
        manualAvailableOverride: boolean;
        variantGroups: Array<{ variants: Array<Record<string, unknown>> }>;
      };
    };
    expect(overrideBody.product.manualAvailableOverride).toBe(true);
    expect(overrideBody.product.isAvailable).toBe(true);
    expect('estimatedCogsRp' in overrideBody.product).toBe(false);
    expect('normalMarginPct' in overrideBody.product).toBe(false);
    expect('ojolNetMarginPct' in overrideBody.product).toBe(false);
    expect('baseRecipe' in overrideBody.product).toBe(false);
    expect('rules' in overrideBody.product.variantGroups[0].variants[0]).toBe(false);

    const ownerOverrideRes = await app.request(
      `/api/catalog/products/${product.id}/override`,
      {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({ manualOverride: true }),
      },
    );
    expect(ownerOverrideRes.status).toBe(200);
    const ownerOverrideBody = (await ownerOverrideRes.json()) as {
      product: Record<string, unknown> & {
        variantGroups: Array<{ variants: Array<Record<string, unknown>> }>;
      };
    };
    expect('estimatedCogsRp' in ownerOverrideBody.product).toBe(true);
    expect('normalMarginPct' in ownerOverrideBody.product).toBe(true);
    expect('ojolNetMarginPct' in ownerOverrideBody.product).toBe(true);
    expect('baseRecipe' in ownerOverrideBody.product).toBe(true);
    expect('rules' in ownerOverrideBody.product.variantGroups[0].variants[0]).toBe(true);

    // Reject SVG data URL and backslash protocol-relative URL bypass
    const svgDataRes = await app.request('/api/catalog/products', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        categoryId: category.id,
        name: 'Produk SVG',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 15000,
        imageUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
      }),
    });
    expect(svgDataRes.status).toBe(400);
    expect(((await svgDataRes.json()) as { code: string }).code).toBe('INVALID_URL');

    const backslashUrlRes = await app.request('/api/catalog/products', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        categoryId: category.id,
        name: 'Produk Backslash',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 15000,
        imageUrl: '/\\evil.com/x.png',
      }),
    });
    expect(backslashUrlRes.status).toBe(400);
    expect(((await backslashUrlRes.json()) as { code: string }).code).toBe('INVALID_URL');

    const qrRes = await app.request(
      `/api/catalog/tables/${table.id}/qr-svg`,
      { headers: cashierHeaders },
    );
    expect(qrRes.status).toBe(200);
    expect(qrRes.headers.get('content-type')).toContain('image/svg+xml');
    expect(qrRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(qrRes.headers.get('content-security-policy')).toBe("default-src 'none'");
    const qrSvg = await qrRes.text();
    expect(qrSvg).toContain('<svg');

    // Invalid QR origin rejected, valid https origin accepted
    expect(
      (
        await app.request(
          `/api/catalog/tables/${table.id}/qr-svg?origin=javascript:alert(1)`,
          { headers: cashierHeaders },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await app.request(
          `/api/catalog/tables/${table.id}/qr-svg?origin=https://kafe.example`,
          { headers: cashierHeaders },
        )
      ).status,
    ).toBe(200);

    // Owner regenerates QR and updates settings over HTTP
    const regenRes = await app.request(
      `/api/catalog/tables/${table.id}/regenerate-qr`,
      { method: 'POST', headers: ownerHeaders },
    );
    expect(regenRes.status).toBe(200);
    const regenBody = (await regenRes.json()) as {
      table: { qrToken: string };
    };
    expect(regenBody.table.qrToken).not.toBe(table.qrToken);

    const settingsPatch = await app.request('/api/settings/outlet', {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'Kafe Baru', demoPaymentEnabled: true }),
    });
    expect(settingsPatch.status).toBe(200);

    const taxPut = await app.request('/api/settings/tax-rules', {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({
        rules: [
          {
            orderType: 'DINE_IN',
            serviceChargePct: 5,
            taxPct: 11,
            taxIncludesService: true,
          },
        ],
      }),
    });
    expect(taxPut.status).toBe(200);

    const chPut = await app.request('/api/settings/delivery-channels', {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({
        channels: [
          {
            channelCode: 'GOFOOD',
            isActive: true,
            defaultMarkupPct: 30,
            commissionPct: 20,
          },
        ],
      }),
    });
    expect(chPut.status).toBe(200);

    // Owner deletes unused category and gets 409 on used category
    const unusedCatRes = await app.request('/api/catalog/categories', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'Sementara', kind: 'DRINK' }),
    });
    const unusedCat = (await unusedCatRes.json()) as {
      category: { id: string };
    };
    expect(
      (
        await app.request(`/api/catalog/categories/${unusedCat.category.id}`, {
          method: 'DELETE',
          headers: ownerHeaders,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(`/api/catalog/categories/${category.id}`, {
          method: 'DELETE',
          headers: ownerHeaders,
        })
      ).status,
    ).toBe(409);

    // Verify coupon list read by cashier
    const couponsGet = await app.request('/api/catalog/coupons', {
      headers: cashierHeaders,
    });
    expect(couponsGet.status).toBe(200);
    const couponsBody = (await couponsGet.json()) as {
      coupons: Array<{ code: string }>;
    };
    expect(couponsBody.coupons[0].code).toBe('DISKON5');
  });

  it('rejects variantGroups on COMBO products during create and update', () => {
    const { db, outletId } = setupDb();
    const kopi = createProduct(db, outletId, {
      name: 'Kopi Tubruk',
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 15000,
    });

    expect(() =>
      createProduct(db, outletId, {
        name: 'Paket Dengan Varian',
        productType: 'COMBO',
        station: 'NONE',
        priceRp: 25000,
        comboItems: [{ productId: kopi.id, qty: 1 }],
        variantGroups: [
          {
            name: 'Ukuran',
            variants: [{ name: 'Large', priceDeltaRp: 5000 }],
          },
        ],
      }),
    ).toThrow(/A combo can't have its own variant groups/);

    const validCombo = createProduct(db, outletId, {
      name: 'Paket Valid',
      productType: 'COMBO',
      station: 'NONE',
      priceRp: 25000,
      comboItems: [{ productId: kopi.id, qty: 1 }],
    });

    expect(() =>
      updateProduct(db, outletId, validCombo.id, {
        variantGroups: [
          {
            name: 'Ukuran',
            variants: [{ name: 'Large', priceDeltaRp: 5000 }],
          },
        ],
      }),
    ).toThrow(/A combo can't have its own variant groups/);
  });

  it('validates coupon ISO dates strictly and compares timezone-aware timestamps', () => {
    const { db, outletId } = setupDb();

    expect(() =>
      createCoupon(db, outletId, {
        code: 'TGLBESOK',
        name: 'Format Salah',
        discountType: 'FIXED',
        discountValue: 5000,
        validFrom: 'besok',
      }),
    ).toThrow(/Coupon start date is invalid/);

    expect(() =>
      createCoupon(db, outletId, {
        code: 'FEBTIGA0',
        name: 'Kalender Salah',
        discountType: 'FIXED',
        discountValue: 5000,
        validUntil: '2026-02-30',
      }),
    ).toThrow(/Coupon end date is invalid/);

    expect(() =>
      createCoupon(db, outletId, {
        code: 'FEBTIGA0DT',
        name: 'Datetime Salah',
        discountType: 'FIXED',
        discountValue: 5000,
        validFrom: '2026-02-30T10:00:00Z',
      }),
    ).toThrow(/Coupon start date is invalid/);

    // 2026-12-01T10:00:00+07:00 is 03:00Z, which is earlier than 09:00Z
    const tzCoupon = createCoupon(db, outletId, {
      code: 'TZVALID',
      name: 'Promo Beda Zona',
      discountType: 'PERCENT',
      discountValue: 10,
      validFrom: '2026-12-01T10:00:00+07:00',
      validUntil: '2026-12-01T09:00:00Z',
    });
    expect(tzCoupon.code).toBe('TZVALID');

    // 2026-12-01T10:00:00Z is later than 2026-12-01T16:00:00+07:00 (09:00Z)
    expect(() =>
      createCoupon(db, outletId, {
        code: 'TZINVERTED',
        name: 'Promo Terbalik',
        discountType: 'PERCENT',
        discountValue: 10,
        validFrom: '2026-12-01T10:00:00Z',
        validUntil: '2026-12-01T16:00:00+07:00',
      }),
    ).toThrow(/can't be before the start date/);
  });

  it('returns Indonesian validation messages without leaking English Zod defaults', async () => {
    const { db } = setupDb();
    const app = createApp(db);
    const ownerToken = await loginAsOwner(app);
    const ownerHeaders = {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
    };

    const badTypeRes = await app.request('/api/catalog/products', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Kopi Salah Harga',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 'abc',
      }),
    });
    expect(badTypeRes.status).toBe(400);
    const badTypeBody = (await badTypeRes.json()) as { error: string; code: string };
    expect(badTypeBody.code).toBe('VALIDATION_ERROR');
    expect(badTypeBody.error).toMatch(/product price/i);
    expect(badTypeBody.error).not.toMatch(/Invalid input|expected \w+, received|Too small|Too big/i);

    const badEnumRes = await app.request('/api/catalog/products', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Kopi Salah Stasiun',
        productType: 'REGULAR',
        station: 'INVALID',
        priceRp: 18000,
      }),
    });
    expect(badEnumRes.status).toBe(400);
    const badEnumBody = (await badEnumRes.json()) as { error: string; code: string };
    expect(badEnumBody.code).toBe('VALIDATION_ERROR');
    expect(badEnumBody.error).toMatch(/Invalid station/i);
    expect(badEnumBody.error).not.toMatch(/Invalid input|expected \w+, received|Too small|Too big/i);

    const badTaxRes = await app.request('/api/settings/tax-rules', {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({
        rules: [
          {
            orderType: 'INVALID',
            serviceChargePct: 5,
            taxPct: 10,
            taxIncludesService: true,
          },
        ],
      }),
    });
    expect(badTaxRes.status).toBe(400);
    const badTaxBody = (await badTaxRes.json()) as { error: string };
    expect(badTaxBody.error).toMatch(/order type/i);
    expect(badTaxBody.error).not.toMatch(/Invalid input|expected \w+, received|Too small|Too big/i);

    const badChannelRes = await app.request('/api/settings/delivery-channels', {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({
        channels: [
          {
            channelCode: 'GOFOOD',
            displayName: 'A'.repeat(65),
            isActive: true,
            defaultMarkupPct: 20,
            commissionPct: 20,
          },
        ],
      }),
    });
    expect(badChannelRes.status).toBe(400);
    const badChannelBody = (await badChannelRes.json()) as { error: string };
    expect(badChannelBody.error).toMatch(/at most 60 characters/i);
    expect(badChannelBody.error).not.toMatch(/Invalid input|expected \w+, received|Too small|Too big/i);
  });

  it('ignores the capacity and status an older admin page still sends with a table', async () => {
    const { db, outletId } = setupDb();
    const app = createApp(db);
    const ownerToken = await loginAsOwner(app);
    const ownerHeaders = {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
    };
    createTableArea(db, outletId, { name: 'Indoor' });

    // zod drops the unknown keys, so the table is made and the response does not carry them.
    const createRes = await app.request('/api/catalog/tables', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ area: 'Indoor', label: 'Meja 01', capacity: 4, status: 'OCCUPIED', isActive: true }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { table: Record<string, unknown> };
    expect(created.table).toMatchObject({ area: 'Indoor', code: 'IND-01', label: 'Meja 01', isActive: true });
    expect(created.table).not.toHaveProperty('capacity');
    expect(created.table).not.toHaveProperty('status');

    // Even a capacity the old rules rejected (0) is dropped, not rejected.
    const oddRes = await app.request('/api/catalog/tables', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ area: 'Indoor', label: 'Meja 02', capacity: 0 }),
    });
    expect(oddRes.status).toBe(201);

    const tableId = (created.table as { id: string }).id;
    const patchRes = await app.request(`/api/catalog/tables/${tableId}`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({ label: 'Meja 1', capacity: 6, status: 'OCCUPIED', isActive: false }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { table: Record<string, unknown> };
    expect(patched.table).toMatchObject({ label: 'Meja 1', isActive: false });
    expect(patched.table).not.toHaveProperty('capacity');
    expect(patched.table).not.toHaveProperty('status');

    // A change made only of those leftovers changes nothing, so it is the usual empty update.
    const emptyRes = await app.request(`/api/catalog/tables/${tableId}`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({ capacity: 6 }),
    });
    expect(emptyRes.status).toBe(400);
    expect(((await emptyRes.json()) as { code: string }).code).toBe('EMPTY_UPDATE');

    const listRes = await app.request('/api/catalog/tables', { headers: ownerHeaders });
    const list = (await listRes.json()) as { tables: Array<Record<string, unknown>> };
    expect(list.tables).toHaveLength(2);
    for (const row of list.tables) {
      expect(row).not.toHaveProperty('capacity');
      expect(row).not.toHaveProperty('status');
    }

    // The columns are gone from the database too.
    const columns = (db.prepare('PRAGMA table_info(tables)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(columns).not.toContain('capacity');
    expect(columns).not.toContain('status');
  });

  it('keeps the number stand count in the outlet settings (default 30, whole number 1 to 99)', async () => {
    const { db, outletId } = setupDb();
    const app = createApp(db);
    const ownerToken = await loginAsOwner(app);
    const ownerHeaders = {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
    };
    const standMessage = 'Number stands must be a whole number from 1 to 99.';

    const initialRes = await app.request('/api/settings', { headers: ownerHeaders });
    expect(initialRes.status).toBe(200);
    const initialBody = (await initialRes.json()) as { outlet: { standCount: number } };
    expect(initialBody.outlet.standCount).toBe(30);

    const patch = (body: unknown) =>
      app.request('/api/settings/outlet', {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify(body),
      });

    const okRes = await patch({ standCount: 20 });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { outlet: { standCount: number } };
    expect(okBody.outlet.standCount).toBe(20);
    expect(getOutletSettings(db, outletId).outlet.standCount).toBe(20);

    for (const bad of [100, 0, -3, 12.5]) {
      const res = await patch({ standCount: bad });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; code: string };
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.error).toBe(standMessage);
    }
    expect(getOutletSettings(db, outletId).outlet.standCount).toBe(20);

    // Other settings leave the count alone.
    const nameRes = await patch({ name: 'Kafe Stand' });
    expect(nameRes.status).toBe(200);
    expect(((await nameRes.json()) as { outlet: { standCount: number } }).outlet.standCount).toBe(20);

    // The service rejects a bad count too, for callers that skip the route.
    expect(() => updateOutletProfile(db, outletId, { standCount: 100 })).toThrow(standMessage);
    expect(updateOutletProfile(db, outletId, { standCount: 99 }).standCount).toBe(99);
  });
});

describe('Table areas', () => {
  async function setupOwnerApp() {
    const { db, outletId } = setupDb();
    const app = createApp(db);
    const ownerToken = await loginAsOwner(app);
    const headers = {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
    };
    const send = (method: string, path: string, body?: unknown) =>
      app.request(path, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    return { db, outletId, app, send };
  }

  // The prefix and next code are checked for their shape here; the tests of table codes check their values.
  const areaShape = (
    name: string,
    isActive: boolean,
    tableCount: number,
    codes: { codePrefix: unknown; nextCode: unknown } = {
      codePrefix: expect.stringMatching(/^[A-Z]{3}$/),
      nextCode: expect.stringMatching(/^[A-Z]{3}-\d{2,}$/),
    },
  ) => ({
    id: expect.any(String),
    name,
    isActive,
    tableCount,
    ...codes,
  });

  it('lists areas A to Z, letter case ignored, with how many tables each one holds', () => {
    const { db, outletId } = setupDb();
    const other = seedSecondOutlet(db);
    createTableArea(db, outletId, { name: 'Teras' });
    createTableArea(db, outletId, { name: 'Indoor' });
    // A lowercase name sorts among the others by its letter, not after every capital.
    createTableArea(db, outletId, { name: 'balkon', isActive: false });
    createTableArea(db, outletId, { name: 'Atrium' });
    createTable(db, outletId, { area: 'Indoor', label: 'Indoor 1' });
    createTable(db, outletId, { area: 'Indoor', label: 'Indoor 2', isActive: false });
    createTable(db, outletId, { area: 'Teras', label: 'Teras 1' });
    // The count ignores letter case, so a table saved as TERAS still counts.
    db.prepare("UPDATE tables SET area = 'TERAS' WHERE code = 'TER-01'").run();
    // Another outlet's area of the same name is its own area.
    createTableArea(db, other.outletId, { name: 'Indoor' });
    createTable(db, other.outletId, { area: 'Indoor', label: 'Other 1' });

    expect(listTableAreas(db, outletId)).toEqual([
      areaShape('Atrium', true, 0, { codePrefix: 'ATR', nextCode: 'ATR-01' }),
      areaShape('balkon', false, 0, { codePrefix: 'BAL', nextCode: 'BAL-01' }),
      areaShape('Indoor', true, 2, { codePrefix: 'IND', nextCode: 'IND-03' }),
      areaShape('Teras', true, 1, { codePrefix: 'TER', nextCode: 'TER-02' }),
    ]);
    expect(listTableAreas(db, other.outletId)).toEqual([
      areaShape('Indoor', true, 1, { codePrefix: 'IND', nextCode: 'IND-02' }),
    ]);
  });

  it('lists a new area in its alphabetical place, whatever order the areas were added in', async () => {
    const { send } = await setupOwnerApp();
    for (const name of ['Teras', 'Indoor', 'lantai 2']) {
      expect((await send('POST', '/api/catalog/table-areas', { name })).status).toBe(201);
    }
    const names = async () =>
      ((await (await send('GET', '/api/catalog/table-areas')).json()) as { areas: Array<{ name: string }> }).areas.map(
        (a) => a.name,
      );
    expect(await names()).toEqual(['Indoor', 'lantai 2', 'Teras']);

    expect((await send('POST', '/api/catalog/table-areas', { name: 'Balkon' })).status).toBe(201);
    expect((await send('POST', '/api/catalog/table-areas', { name: 'Zona VIP' })).status).toBe(201);
    expect(await names()).toEqual(['Balkon', 'Indoor', 'lantai 2', 'Teras', 'Zona VIP']);
  });

  it('keeps an area in place when it is renamed, hidden or shown', async () => {
    const { db, outletId } = setupDb();
    const teras = createTableArea(db, outletId, { name: 'Teras' });
    createTableArea(db, outletId, { name: 'Indoor' });
    updateTableArea(db, outletId, teras.id, { isActive: false });
    expect(listTableAreas(db, outletId).map((a) => a.name)).toEqual(['Indoor', 'Teras']);
    updateTableArea(db, outletId, teras.id, { name: 'Atas' });
    expect(listTableAreas(db, outletId).map((a) => a.name)).toEqual(['Atas', 'Indoor']);
  });

  it('creates, edits, lists and deletes areas over HTTP, for the owner only', async () => {
    const { db, outletId, app, send } = await setupOwnerApp();
    seedStaffUser(db, outletId, { id: 'user-cashier-1', name: 'Kasir Satu', role: 'CASHIER', pin: '1122' });
    const cashierToken = await switchToUserByPin(app, await loginAsOwner(app), '1122');
    const cashierHeaders = { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' };

    expect((await app.request('/api/catalog/table-areas')).status).toBe(401);
    expect((await app.request('/api/catalog/table-areas', { headers: cashierHeaders })).status).toBe(403);
    expect(
      (
        await app.request('/api/catalog/table-areas', {
          method: 'POST',
          headers: cashierHeaders,
          body: JSON.stringify({ name: 'Lantai 2' }),
        })
      ).status,
    ).toBe(403);

    const created = await send('POST', '/api/catalog/table-areas', { name: '  Teras  ' });
    expect(created.status).toBe(201);
    const { area } = (await created.json()) as { area: { id: string } };
    expect(area).toEqual(areaShape('Teras', true, 0));
    // An older client may still send sortOrder: it is dropped, not stored and not returned.
    const second = await send('POST', '/api/catalog/table-areas', { name: 'Indoor', sortOrder: 5, isActive: false });
    expect(second.status).toBe(201);
    expect(((await second.json()) as { area: unknown }).area).toEqual(areaShape('Indoor', false, 0));

    const listed = await send('GET', '/api/catalog/table-areas');
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as { areas: unknown[] }).areas).toEqual([
      areaShape('Indoor', false, 0),
      areaShape('Teras', true, 0),
    ]);

    const patched = await send('PATCH', `/api/catalog/table-areas/${area.id}`, {
      sortOrder: 9,
      isActive: false,
    });
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { area: unknown }).area).toEqual(areaShape('Teras', false, 0));

    const empty = await send('PATCH', `/api/catalog/table-areas/${area.id}`, {});
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { code: string }).code).toBe('EMPTY_UPDATE');
    // An older client sending only sortOrder changes nothing, so it is the same empty update.
    const onlyOrder = await send('PATCH', `/api/catalog/table-areas/${area.id}`, { sortOrder: 3 });
    expect(onlyOrder.status).toBe(400);
    expect(((await onlyOrder.json()) as { code: string }).code).toBe('EMPTY_UPDATE');
    const missing = await send('PATCH', '/api/catalog/table-areas/nope', { name: 'X' });
    expect(missing.status).toBe(404);

    const deleted = await send('DELETE', `/api/catalog/table-areas/${area.id}`);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deletedId: area.id });
    expect(listTableAreas(db, outletId).map((a) => a.name)).toEqual(['Indoor']);
    expect((await send('DELETE', `/api/catalog/table-areas/${area.id}`)).status).toBe(404);
  });

  it('asks for a name of 1 to 40 characters', async () => {
    const { db, outletId, send } = await setupOwnerApp();
    for (const bad of ['', '   ']) {
      const res = await send('POST', '/api/catalog/table-areas', { name: bad });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Enter an area name.', code: 'VALIDATION_ERROR' });
    }
    const tooLong = await send('POST', '/api/catalog/table-areas', { name: 'x'.repeat(41) });
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toEqual({
      error: 'The area name can be at most 40 characters.',
      code: 'VALIDATION_ERROR',
    });
    expect((await send('POST', '/api/catalog/table-areas', { name: 'y'.repeat(40) })).status).toBe(201);

    const { area } = (await (await send('POST', '/api/catalog/table-areas', { name: 'Ok' })).json()) as {
      area: { id: string };
    };
    const blankRename = await send('PATCH', `/api/catalog/table-areas/${area.id}`, { name: ' ' });
    expect(blankRename.status).toBe(400);
    expect(((await blankRename.json()) as { error: string }).error).toBe('Enter an area name.');
    expect(listTableAreas(db, outletId)).toHaveLength(2);

    // The service says the same to callers that skip the route.
    expect(() => createTableArea(db, outletId, { name: '  ' })).toThrow('Enter an area name.');
    expect(() => createTableArea(db, outletId, { name: 'z'.repeat(41) })).toThrow(
      'The area name can be at most 40 characters.',
    );
  });

  it('refuses a second area with the same name in an outlet, whatever the letter case', async () => {
    const { db, send } = await setupOwnerApp();
    const other = seedSecondOutlet(db);
    const first = await send('POST', '/api/catalog/table-areas', { name: 'Teras' });
    const { area: teras } = (await first.json()) as { area: { id: string } };
    const { area: indoor } = (await (await send('POST', '/api/catalog/table-areas', { name: 'Indoor' })).json()) as {
      area: { id: string };
    };

    const dup = await send('POST', '/api/catalog/table-areas', { name: ' teras ' });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({
      error: 'There is already an area called Teras.',
      code: 'AREA_NAME_TAKEN',
    });

    const renameOnto = await send('PATCH', `/api/catalog/table-areas/${indoor.id}`, { name: 'TERAS' });
    expect(renameOnto.status).toBe(409);
    expect(await renameOnto.json()).toEqual({
      error: 'There is already an area called Teras.',
      code: 'AREA_NAME_TAKEN',
    });

    // Changing only the letter case of its own name is fine.
    const recase = await send('PATCH', `/api/catalog/table-areas/${teras.id}`, { name: 'TERAS' });
    expect(recase.status).toBe(200);
    expect(((await recase.json()) as { area: { name: string } }).area.name).toBe('TERAS');

    // Another outlet is a separate list.
    expect(createTableArea(db, other.outletId, { name: 'Teras' }).name).toBe('Teras');
  });

  it('moves the tables of an area along when it is renamed', () => {
    const { db, outletId } = setupDb();
    const other = seedSecondOutlet(db);
    const teras = createTableArea(db, outletId, { name: 'Teras' });
    createTableArea(db, outletId, { name: 'Indoor' });
    createTableArea(db, other.outletId, { name: 'Teras' });
    createTable(db, outletId, { area: 'Teras', label: 'Teras 1' });
    createTable(db, outletId, { area: 'Teras', label: 'Teras 2', isActive: false });
    createTable(db, outletId, { area: 'Indoor', label: 'Indoor 1' });
    createTable(db, other.outletId, { area: 'Teras', label: 'Other 1' });

    const renamed = updateTableArea(db, outletId, teras.id, { name: '  Outdoor ' });
    expect(renamed).toEqual(areaShape('Outdoor', true, 2));
    const areaOf = (outlet: string) =>
      listTables(db, outlet).map((t) => `${t.code}:${t.area}`).sort();
    // The tables follow the new name and keep their codes: the prefix belongs to the area for good.
    expect(areaOf(outletId)).toEqual(['IND-01:Indoor', 'TER-01:Outdoor', 'TER-02:Outdoor']);
    expect(areaOf(other.outletId)).toEqual(['TER-01:Teras']);

    // Visibility changes leave the tables alone.
    updateTableArea(db, outletId, teras.id, { isActive: false });
    expect(areaOf(outletId)).toEqual(['IND-01:Indoor', 'TER-01:Outdoor', 'TER-02:Outdoor']);
  });

  it('blocks deleting an area that tables still use, says how many, and lets go once they are deleted', async () => {
    const { db, outletId, send } = await setupOwnerApp();
    const { area } = (await (await send('POST', '/api/catalog/table-areas', { name: 'Teras' })).json()) as {
      area: { id: string };
    };
    await send('POST', '/api/catalog/table-areas', { name: 'Indoor' });
    const addTable = async (label: string, extra: Record<string, unknown> = {}) =>
      ((await (await send('POST', '/api/catalog/tables', { area: 'Teras', label, ...extra })).json()) as {
        table: { id: string };
      }).table;
    const first = await addTable('T1');

    const one = await send('DELETE', `/api/catalog/table-areas/${area.id}`);
    expect(one.status).toBe(409);
    expect(await one.json()).toEqual({
      error: 'The area still has 1 table. Delete it first.',
      code: 'AREA_IN_USE',
    });

    // Inactive tables count too: the table is still there, only hidden from the cashier.
    const second = await addTable('T2', { isActive: false });
    const third = await addTable('T3');
    const three = await send('DELETE', `/api/catalog/table-areas/${area.id}`);
    expect(three.status).toBe(409);
    expect(await three.json()).toEqual({
      error: 'The area still has 3 tables. Delete them first.',
      code: 'AREA_IN_USE',
    });
    expect(listTableAreas(db, outletId).map((a) => a.name)).toEqual(['Indoor', 'Teras']);

    // A deleted table no longer counts, so the number shrinks and the area goes once the last one is gone.
    expect((await send('DELETE', `/api/catalog/tables/${first.id}`)).status).toBe(200);
    const two = await send('DELETE', `/api/catalog/table-areas/${area.id}`);
    expect(await two.json()).toEqual({
      error: 'The area still has 2 tables. Delete them first.',
      code: 'AREA_IN_USE',
    });
    for (const table of [second, third]) {
      expect((await send('DELETE', `/api/catalog/tables/${table.id}`)).status).toBe(200);
    }
    expect(listTableAreas(db, outletId).find((a) => a.name === 'Teras')?.tableCount).toBe(0);
    expect((await send('DELETE', `/api/catalog/table-areas/${area.id}`)).status).toBe(200);
    expect(listTableAreas(db, outletId).map((a) => a.name)).toEqual(['Indoor']);
  });

  it('makes a table pick an area from the list and stores the name as the list spells it', async () => {
    const { db, outletId, send } = await setupOwnerApp();
    const other = seedSecondOutlet(db);
    createTableArea(db, outletId, { name: 'Teras' });
    createTableArea(db, outletId, { name: 'Indoor' });
    createTableArea(db, outletId, { name: 'Lama', isActive: false });
    createTableArea(db, other.outletId, { name: 'Patio' });
    const choose = { error: 'Choose an area from the list.', code: 'AREA_NOT_FOUND' };
    const locked = {
      error: "A table can't change area. Delete it and add a new one in the other area.",
      code: 'TABLE_AREA_LOCKED',
    };

    // No area, an unknown one, a blank one, a hidden one and another outlet's all fail.
    for (const body of [
      { label: 'T1' },
      { area: 'Nowhere', label: 'T1' },
      { area: '   ', label: 'T1' },
      { area: 'Lama', label: 'T1' },
      { area: 'Patio', label: 'T1' },
    ]) {
      const res = await send('POST', '/api/catalog/tables', body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(choose);
    }
    expect(listTables(db, outletId)).toHaveLength(0);

    const created = await send('POST', '/api/catalog/tables', { area: 'teras', label: 'T1' });
    expect(created.status).toBe(201);
    const { table } = (await created.json()) as { table: { id: string; area: string } };
    expect(table.area).toBe('Teras');
    expect(
      (db.prepare('SELECT area FROM tables WHERE id = ?').get(table.id) as { area: string }).area,
    ).toBe('Teras');

    // Once a table is made its area is fixed: any other area, listed or not, is refused.
    for (const area of [' INDOOR ', 'Nowhere', '', 'Lama', 'Patio']) {
      const res = await send('PATCH', `/api/catalog/tables/${table.id}`, { area });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(locked);
    }
    expect(getTableAreaOf(db, table.id)).toBe('Teras');
  });

  it('lets a table keep its area after the area is hidden, but nothing new is put in a hidden one', async () => {
    const { db, outletId, send } = await setupOwnerApp();
    const teras = createTableArea(db, outletId, { name: 'Teras' });
    createTableArea(db, outletId, { name: 'Indoor' });
    const inTeras = createTable(db, outletId, { area: 'Teras', label: 'T1' });
    const inIndoor = createTable(db, outletId, { area: 'Indoor', label: 'I1' });
    updateTableArea(db, outletId, teras.id, { isActive: false });

    // The table in the hidden area can still be edited, with or without sending its area.
    const rename = await send('PATCH', `/api/catalog/tables/${inTeras.id}`, { label: 'Teras one' });
    expect(rename.status).toBe(200);
    const same = await send('PATCH', `/api/catalog/tables/${inTeras.id}`, { area: 'teras', label: 'Teras two' });
    expect(same.status).toBe(200);
    expect(((await same.json()) as { table: { area: string } }).table.area).toBe('Teras');

    // No table is made in it, and no table moves into it or out of it.
    const newInHidden = await send('POST', '/api/catalog/tables', { area: 'Teras', label: 'T2' });
    expect(newInHidden.status).toBe(400);
    expect(((await newInHidden.json()) as { code: string }).code).toBe('AREA_NOT_FOUND');
    const intoHidden = await send('PATCH', `/api/catalog/tables/${inIndoor.id}`, { area: 'Teras' });
    expect(intoHidden.status).toBe(400);
    expect(((await intoHidden.json()) as { code: string }).code).toBe('TABLE_AREA_LOCKED');
    const outOfHidden = await send('PATCH', `/api/catalog/tables/${inTeras.id}`, { area: 'Indoor' });
    expect(outOfHidden.status).toBe(400);
    expect(((await outOfHidden.json()) as { code: string }).code).toBe('TABLE_AREA_LOCKED');
    expect(getTableAreaOf(db, inIndoor.id)).toBe('Indoor');
    expect(getTableAreaOf(db, inTeras.id)).toBe('Teras');
  });
});

describe('Table codes and Delete table', () => {
  async function setupOwnerApp() {
    const { db, outletId, ownerId } = setupDb();
    const app = createApp(db);
    const ownerToken = await loginAsOwner(app);
    const ownerHeaders = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' };
    const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = ownerHeaders) =>
      app.request(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const post = async (area: string, label: string, extra: Record<string, unknown> = {}) =>
      (await (await send('POST', '/api/catalog/tables', { area, label, ...extra })).json()) as {
        table: { id: string; code: string; qrToken: string; area: string };
      };
    return { db, outletId, ownerId, app, send, post, ownerHeaders };
  }

  /** An order row for a table, in the given status; enough for the open-order check. */
  function addOrder(
    db: DatabaseSync,
    outletId: string,
    tableId: string,
    status: string,
    source: 'POS' | 'QR' = 'POS',
    expiresAt: string | null = null,
    createdAt: string | null = null,
    orderNumber: string | null = null,
  ): string {
    const id = `ord-${Math.random().toString(36).slice(2, 10)}`;
    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, source, order_type, status, table_id, expires_at, created_at)
       VALUES (?, ?, ?, ?, 'DINE_IN', ?, ?, ?, COALESCE(?, datetime('now')))`,
    ).run(id, outletId, orderNumber ?? `N-${id}`, source, status, tableId, expiresAt, createdAt);
    return id;
  }

  const prefixOf = (db: DatabaseSync, outletId: string, name: string) =>
    (
      db.prepare('SELECT code_prefix FROM table_areas WHERE outlet_id = ? AND name = ?').get(outletId, name) as {
        code_prefix: string | null;
      }
    ).code_prefix;

  it('gives each new table the next code of its area, three letters then a two digit number', async () => {
    const { db, outletId, post } = await setupOwnerApp();
    createTableArea(db, outletId, { name: 'Indoor' });
    createTableArea(db, outletId, { name: 'Teras Atas' });
    createTableArea(db, outletId, { name: 'Lt' });

    expect((await post('Indoor', 'Meja 1')).table.code).toBe('IND-01');
    expect((await post('Indoor', 'Meja 2')).table.code).toBe('IND-02');
    expect((await post('Teras Atas', 'Teras 1')).table.code).toBe('TEA-01');
    expect((await post('indoor', 'Meja 3', { isActive: false })).table.code).toBe('IND-03');
    expect((await post('Lt', 'Lantai')).table.code).toBe('LTX-01');
    expect((await post('Teras Atas', 'Teras 2')).table.code).toBe('TEA-02');

    expect(prefixOf(db, outletId, 'Indoor')).toBe('IND');
    expect(prefixOf(db, outletId, 'Teras Atas')).toBe('TEA');
    // Codes are stored upper case, the way they are printed.
    expect(listTables(db, outletId).map((t) => t.code).sort()).toEqual([
      'IND-01',
      'IND-02',
      'IND-03',
      'LTX-01',
      'TEA-01',
      'TEA-02',
    ]);
  });

  it('counts each outlet on its own', () => {
    const { db, outletId } = setupDb();
    const other = seedSecondOutlet(db);
    createTableArea(db, outletId, { name: 'Indoor' });
    createTableArea(db, other.outletId, { name: 'Indoor' });
    expect(createTable(db, outletId, { area: 'Indoor', label: 'A' }).code).toBe('IND-01');
    expect(createTable(db, outletId, { area: 'Indoor', label: 'B' }).code).toBe('IND-02');
    expect(createTable(db, other.outletId, { area: 'Indoor', label: 'A' }).code).toBe('IND-01');
    expect(prefixOf(db, other.outletId, 'Indoor')).toBe('IND');
  });

  it('counts past 99 without a second prefix', () => {
    const { db, outletId } = setupDb();
    createTableArea(db, outletId, { name: 'Indoor' });
    let last = '';
    for (let n = 1; n <= 101; n += 1) {
      last = createTable(db, outletId, { area: 'Indoor', label: `Meja ${n}` }).code;
      if (n === 9) expect(last).toBe('IND-09');
      if (n === 99) expect(last).toBe('IND-99');
      if (n === 100) expect(last).toBe('IND-100');
    }
    expect(last).toBe('IND-101');
  });

  it('ignores a code sent when a table is made or changed', async () => {
    const { db, outletId, send, post } = await setupOwnerApp();
    createTableArea(db, outletId, { name: 'Indoor' });
    const { table } = await post('Indoor', 'Meja 1', { code: 'my-own-code' });
    expect(table.code).toBe('IND-01');

    const patched = await send('PATCH', `/api/catalog/tables/${table.id}`, { code: 'other-code', label: 'Meja Satu' });
    expect(patched.status).toBe(200);
    const body = (await patched.json()) as { table: { code: string; label: string } };
    expect(body.table).toMatchObject({ code: 'IND-01', label: 'Meja Satu' });

    // A body with only a code changes nothing.
    const onlyCode = await send('PATCH', `/api/catalog/tables/${table.id}`, { code: 'other-code' });
    expect(onlyCode.status).toBe(400);
    expect(((await onlyCode.json()) as { code: string }).code).toBe('EMPTY_UPDATE');

    // The service ignores it too, for callers that skip the route.
    const viaService = updateTable(db, outletId, table.id, { label: 'Meja 1 again', code: 'x' } as never);
    expect(viaService.code).toBe('IND-01');
    expect(createTable(db, outletId, { area: 'Indoor', label: 'B', code: 'y' } as never).code).toBe('IND-02');
  });

  it('keeps the prefix and every code when an area is renamed, and carries on counting in it', async () => {
    const { db, outletId, post } = await setupOwnerApp();
    const teras = createTableArea(db, outletId, { name: 'Teras' });
    await post('Teras', 'T1');
    await post('Teras', 'T2');

    updateTableArea(db, outletId, teras.id, { name: 'Outdoor' });
    expect(prefixOf(db, outletId, 'Outdoor')).toBe('TER');
    expect(listTables(db, outletId).map((t) => t.code)).toEqual(['TER-01', 'TER-02']);
    expect((await post('Outdoor', 'T3')).table.code).toBe('TER-03');

    // A new area that would also be TER gets another prefix instead of taking it over.
    createTableArea(db, outletId, { name: 'Teras' });
    expect(prefixOf(db, outletId, 'Teras')).toBe('TEA');
    expect((await post('Teras', 'New')).table.code).toBe('TEA-01');
  });

  it('gives an area whose prefix is taken the same prefix with another last letter', async () => {
    const { db, outletId, post } = await setupOwnerApp();
    const other = seedSecondOutlet(db);
    createTableArea(db, outletId, { name: 'Teras' });
    createTableArea(db, outletId, { name: 'Terang' });
    createTableArea(db, outletId, { name: 'Terap' });
    createTableArea(db, other.outletId, { name: 'Terang' });
    expect(prefixOf(db, outletId, 'Teras')).toBe('TER');
    expect(prefixOf(db, outletId, 'Terang')).toBe('TEA');
    expect(prefixOf(db, outletId, 'Terap')).toBe('TEB');
    // The other outlet has no TER yet, so its area takes it.
    expect(prefixOf(db, other.outletId, 'Terang')).toBe('TER');
    expect((await post('Terang', 'A')).table.code).toBe('TEA-01');
    expect((await post('Terap', 'B')).table.code).toBe('TEB-01');
  });

  it('never gives a deleted number to another table', async () => {
    const { db, outletId, send, post } = await setupOwnerApp();
    createTableArea(db, outletId, { name: 'Indoor' });
    const t1 = (await post('Indoor', 'Meja 1')).table;
    const t2 = (await post('Indoor', 'Meja 2')).table;
    const t3 = (await post('Indoor', 'Meja 3')).table;
    expect([t1.code, t2.code, t3.code]).toEqual(['IND-01', 'IND-02', 'IND-03']);

    // The highest number goes: the next table still takes a new one, and the area already says so.
    expect((await send('DELETE', `/api/catalog/tables/${t3.id}`)).status).toBe(200);
    expect(listTableAreas(db, outletId).find((a) => a.name === 'Indoor')).toMatchObject({
      tableCount: 2,
      nextCode: 'IND-04',
    });
    expect((await post('Indoor', 'Meja 4')).table.code).toBe('IND-04');
    // A gap in the middle stays a gap.
    expect((await send('DELETE', `/api/catalog/tables/${t2.id}`)).status).toBe(200);
    expect((await post('Indoor', 'Meja 5')).table.code).toBe('IND-05');

    // Even when every table of the area is gone and the area is made again.
    for (const table of listTables(db, outletId)) {
      expect((await send('DELETE', `/api/catalog/tables/${table.id}`)).status).toBe(200);
    }
    const area = listTableAreas(db, outletId).find((a) => a.name === 'Indoor');
    expect((await send('DELETE', `/api/catalog/table-areas/${area?.id}`)).status).toBe(200);
    createTableArea(db, outletId, { name: 'Indoor' });
    expect(prefixOf(db, outletId, 'Indoor')).toBe('IND');
    expect((await post('Indoor', 'Fresh')).table.code).toBe('IND-06');
  });

  it('refuses to move a table to another area, and allows its own area in any letter case', async () => {
    const { db, outletId, send, post } = await setupOwnerApp();
    createTableArea(db, outletId, { name: 'Indoor' });
    createTableArea(db, outletId, { name: 'Teras' });
    const { table } = await post('Indoor', 'Meja 1');

    const moved = await send('PATCH', `/api/catalog/tables/${table.id}`, { area: 'Teras', label: 'Moved' });
    expect(moved.status).toBe(400);
    expect(await moved.json()).toEqual({
      error: "A table can't change area. Delete it and add a new one in the other area.",
      code: 'TABLE_AREA_LOCKED',
    });
    // Nothing of the failed request was saved.
    expect(listTables(db, outletId)[0]).toMatchObject({ area: 'Indoor', label: 'Meja 1', code: 'IND-01' });

    const same = await send('PATCH', `/api/catalog/tables/${table.id}`, { area: ' INDOOR ', label: 'Meja 1a' });
    expect(same.status).toBe(200);
    expect(((await same.json()) as { table: { area: string; label: string } }).table).toMatchObject({
      area: 'Indoor',
      label: 'Meja 1a',
    });
    expect(() => updateTable(db, outletId, table.id, { area: 'Teras' })).toThrow(
      "A table can't change area. Delete it and add a new one in the other area.",
    );
  });

  it('deletes a table for good from every list, and keeps its row for the order history', async () => {
    const { db, outletId, send, post } = await setupOwnerApp();
    createTableArea(db, outletId, { name: 'Indoor' });
    const keep = (await post('Indoor', 'Meja 1')).table;
    const gone = (await post('Indoor', 'Meja 2')).table;
    const orderId = addOrder(db, outletId, gone.id, 'COMPLETED');

    const res = await send('DELETE', `/api/catalog/tables/${gone.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deletedId: gone.id });

    // Soft delete: the row stays, switched off and stamped.
    const row = db.prepare('SELECT * FROM tables WHERE id = ?').get(gone.id) as Record<string, unknown>;
    expect(row.deleted_at).toBeTruthy();
    expect(row.is_active).toBe(0);
    expect(row.code).toBe('IND-02');
    expect(row.qr_token).toBe(gone.qrToken);
    expect(row.label).toBe('Meja 2');

    // Gone from the admin list, the cashier list and the area count.
    for (const path of ['/api/catalog/tables', '/api/catalog/tables?includeInactive=true', '/api/catalog/tables?includeInactive=false']) {
      const list = (await (await send('GET', path)).json()) as { tables: Array<{ id: string }> };
      expect(list.tables.map((t) => t.id)).toEqual([keep.id]);
    }
    expect(listTables(db, outletId).map((t) => t.id)).toEqual([keep.id]);
    expect(listTables(db, outletId, { includeInactive: false }).map((t) => t.id)).toEqual([keep.id]);
    expect(listTableAreas(db, outletId).find((a) => a.name === 'Indoor')?.tableCount).toBe(1);

    // And it can no longer be changed, shown as a QR or deleted again.
    expect((await send('PATCH', `/api/catalog/tables/${gone.id}`, { label: 'X' })).status).toBe(404);
    expect((await send('POST', `/api/catalog/tables/${gone.id}/regenerate-qr`)).status).toBe(404);
    expect((await send('GET', `/api/catalog/tables/${gone.id}/qr-svg`)).status).toBe(404);
    const again = await send('DELETE', `/api/catalog/tables/${gone.id}`);
    expect(again.status).toBe(404);
    expect(((await again.json()) as { code: string }).code).toBe('TABLE_NOT_FOUND');

    // The order that was on it still points at it.
    expect(
      (db.prepare('SELECT table_id FROM orders WHERE id = ?').get(orderId) as { table_id: string }).table_id,
    ).toBe(gone.id);
  });

  it('answers 404 for a table that does not exist, and for another outlet\'s table', async () => {
    const { db, outletId, send, post } = await setupOwnerApp();
    const other = seedSecondOutlet(db);
    createTableArea(db, outletId, { name: 'Indoor' });
    createTableArea(db, other.outletId, { name: 'Indoor' });
    const mine = (await post('Indoor', 'Meja 1')).table;
    const theirs = createTable(db, other.outletId, { area: 'Indoor', label: 'Meja 1' });

    expect((await send('DELETE', '/api/catalog/tables/nope')).status).toBe(404);
    const foreign = await send('DELETE', `/api/catalog/tables/${theirs.id}`);
    expect(foreign.status).toBe(404);
    expect(((await foreign.json()) as { code: string }).code).toBe('TABLE_NOT_FOUND');
    expect(listTables(db, other.outletId)).toHaveLength(1);
    expect(listTables(db, outletId).map((t) => t.id)).toEqual([mine.id]);
  });

  it('lets only the owner delete a table', async () => {
    const { db, outletId, app, send, post } = await setupOwnerApp();
    createTableArea(db, outletId, { name: 'Indoor' });
    const { table } = await post('Indoor', 'Meja 1');
    seedStaffUser(db, outletId, { id: 'user-cashier-1', name: 'Kasir Satu', role: 'CASHIER', pin: '1122' });
    const cashierToken = await switchToUserByPin(app, await loginAsOwner(app), '1122');
    const cashierHeaders = { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' };

    expect((await app.request(`/api/catalog/tables/${table.id}`, { method: 'DELETE' })).status).toBe(401);
    expect((await send('DELETE', `/api/catalog/tables/${table.id}`, undefined, cashierHeaders)).status).toBe(403);
    expect(listTables(db, outletId)).toHaveLength(1);
    expect((await send('DELETE', `/api/catalog/tables/${table.id}`)).status).toBe(200);
  });

  describe('a table with an order that is not finished', () => {
    const FINISHED = ['COMPLETED', 'CANCELLED', 'VOIDED', 'REFUNDED'];
    const openMessage = (orderNumber: string) =>
      `Order ${orderNumber} on this table is still open. Finish or cancel it first.`;

    async function setupTable() {
      const app = await setupOwnerApp();
      createTableArea(app.db, app.outletId, { name: 'Indoor' });
      const { table } = await app.post('Indoor', 'Meja 1');
      return { ...app, table };
    }

    const deletedAt = (db: DatabaseSync, tableId: string) =>
      (db.prepare('SELECT deleted_at FROM tables WHERE id = ?').get(tableId) as { deleted_at: string | null })
        .deleted_at;

    it.each([
      ['a held draft', 'DRAFT', 'POS'],
      ['a QR order waiting for payment', 'AWAITING_PAYMENT', 'QR'],
      ['a QR order waiting for the cashier', 'AWAITING_VERIFICATION', 'QR'],
    ] as const)('cannot be deleted while it has %s, and the message names the order', async (_name, status, source) => {
      const { db, outletId, send, table } = await setupTable();
      addOrder(db, outletId, table.id, status, source, '2999-01-01 00:00:00', null, '#QR-0007');

      const res = await send('DELETE', `/api/catalog/tables/${table.id}`);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: openMessage('#QR-0007'), code: 'TABLE_HAS_OPEN_ORDER' });
      expect(listTables(db, outletId)).toHaveLength(1);
      expect(deletedAt(db, table.id)).toBeNull();
    });

    it('still blocks on a held draft or a QR order from an earlier day, since staff can still act on both', async () => {
      const { db, outletId, send, table } = await setupTable();
      const old = '2020-01-01 03:00:00';
      const draft = addOrder(db, outletId, table.id, 'DRAFT', 'POS', null, old, 'POS-0001');
      expect((await send('DELETE', `/api/catalog/tables/${table.id}`)).status).toBe(409);
      db.prepare("UPDATE orders SET status = 'CANCELLED' WHERE id = ?").run(draft);

      addOrder(db, outletId, table.id, 'AWAITING_VERIFICATION', 'QR', '2999-01-01 00:00:00', old, '#QR-0002');
      const res = await send('DELETE', `/api/catalog/tables/${table.id}`);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toBe(openMessage('#QR-0002'));
    });

    it('names the oldest open order when there are several', async () => {
      const { db, outletId, send, table } = await setupTable();
      addOrder(db, outletId, table.id, 'DRAFT', 'POS', null, '2026-01-02 03:00:00', 'POS-0002');
      addOrder(db, outletId, table.id, 'DRAFT', 'POS', null, '2026-01-01 03:00:00', 'POS-0001');
      const res = await send('DELETE', `/api/catalog/tables/${table.id}`);
      expect(((await res.json()) as { error: string }).error).toBe(openMessage('POS-0001'));
    });

    it.each(['PAID', 'IN_PROGRESS', 'READY'])('is not blocked by a %s order, which nothing on the table can finish', async (status) => {
      const { db, outletId, send, table } = await setupTable();
      addOrder(db, outletId, table.id, status);
      expect((await send('DELETE', `/api/catalog/tables/${table.id}`)).status).toBe(200);
      expect(deletedAt(db, table.id)).not.toBeNull();
    });

    it('is not blocked by a PAID order with no kitchen ticket, yesterday\'s READY order or today\'s IN_PROGRESS order', async () => {
      const { db, outletId, send, table } = await setupTable();
      const paid = addOrder(db, outletId, table.id, 'PAID', 'POS', null, '2026-01-01 03:00:00', 'POS-0001');
      addOrder(db, outletId, table.id, 'READY', 'POS', null, '2026-01-02 03:00:00', 'POS-0002');
      addOrder(db, outletId, table.id, 'IN_PROGRESS', 'POS', null, null, 'POS-0003');
      // The paid order really has nothing in the kitchen: no ticket will ever move it to COMPLETED.
      expect(
        (db.prepare('SELECT COUNT(*) AS n FROM kds_tickets WHERE order_id = ?').get(paid) as { n: number }).n,
      ).toBe(0);

      expect((await send('DELETE', `/api/catalog/tables/${table.id}`)).status).toBe(200);
      // The orders stay, joined to the deleted table, so its label still shows on them.
      expect(
        (db.prepare('SELECT COUNT(*) AS n FROM orders WHERE table_id = ?').get(table.id) as { n: number }).n,
      ).toBe(3);
    });

    it.each(FINISHED)('can be deleted when its only order is %s', async (status) => {
      const { db, outletId, send, table } = await setupTable();
      addOrder(db, outletId, table.id, status);
      expect((await send('DELETE', `/api/catalog/tables/${table.id}`)).status).toBe(200);
    });

    it('is not blocked by another table\'s order, but one open order among finished ones blocks it', async () => {
      const { db, outletId, send, post } = await setupOwnerApp();
      createTableArea(db, outletId, { name: 'Indoor' });
      const a = (await post('Indoor', 'Meja 1')).table;
      const b = (await post('Indoor', 'Meja 2')).table;
      addOrder(db, outletId, a.id, 'DRAFT');
      addOrder(db, outletId, a.id, 'COMPLETED');
      addOrder(db, outletId, b.id, 'COMPLETED');
      addOrder(db, outletId, b.id, 'CANCELLED');
      expect((await send('DELETE', `/api/catalog/tables/${b.id}`)).status).toBe(200);
      expect((await send('DELETE', `/api/catalog/tables/${a.id}`)).status).toBe(409);

      // Once the order is finished the same request goes through.
      db.prepare("UPDATE orders SET status = 'COMPLETED' WHERE table_id = ?").run(a.id);
      expect((await send('DELETE', `/api/catalog/tables/${a.id}`)).status).toBe(200);
    });

    it('does not count a QR order whose payment time already ran out', async () => {
      const { db, outletId, send, post } = await setupOwnerApp();
      createTableArea(db, outletId, { name: 'Indoor' });
      const { table } = await post('Indoor', 'Meja 1');
      const stale = addOrder(db, outletId, table.id, 'AWAITING_PAYMENT', 'QR', '2000-01-01 00:00:00');
      expect((await send('DELETE', `/api/catalog/tables/${table.id}`)).status).toBe(200);
      expect((db.prepare('SELECT status FROM orders WHERE id = ?').get(stale) as { status: string }).status).toBe(
        'CANCELLED',
      );

      // A QR order that still has time on the clock does count.
      const second = (await post('Indoor', 'Meja 2')).table;
      addOrder(db, outletId, second.id, 'AWAITING_PAYMENT', 'QR', '2999-01-01 00:00:00');
      expect((await send('DELETE', `/api/catalog/tables/${second.id}`)).status).toBe(409);
    });

    it('judges a QR order\'s payment time by the clock it is given, not the real one', async () => {
      const { db, outletId, table } = await setupTable();
      const statusOf = (id: string) =>
        (db.prepare('SELECT status FROM orders WHERE id = ?').get(id) as { status: string }).status;

      // Past its time by the real clock, but not yet on the clock deleteTable is given: it still holds the table.
      const early = addOrder(db, outletId, table.id, 'AWAITING_PAYMENT', 'QR', '2000-01-01 00:00:00', null, 'QR-0001');
      expect(() => deleteTable(db, outletId, table.id, Date.parse('1999-06-01T00:00:00Z'))).toThrow(
        openMessage('QR-0001'),
      );
      expect(statusOf(early)).toBe('AWAITING_PAYMENT');
      expect(deletedAt(db, table.id)).toBeNull();

      // Far from its time by the real clock, but past it on the given clock: it is cancelled and lets the table go.
      db.prepare('DELETE FROM orders WHERE id = ?').run(early);
      const late = addOrder(db, outletId, table.id, 'AWAITING_PAYMENT', 'QR', '2999-01-01 00:00:00', null, 'QR-0002');
      expect(deleteTable(db, outletId, table.id, Date.parse('3000-01-01T00:00:00Z'))).toEqual({
        deletedId: table.id,
      });
      expect(statusOf(late)).toBe('CANCELLED');
      expect(deletedAt(db, table.id)).not.toBeNull();
    });

    // The app never leaves a POS order in AWAITING_PAYMENT / AWAITING_VERIFICATION (it goes DRAFT, then PAID in
    // one step) and no screen can finish or cancel one, so only a row from today's WIB day blocks.
    describe('a POS order awaiting payment', () => {
      // 12:00 on 31 Dec 2026 in WIB (05:00 UTC); the WIB day runs from 30 Dec 17:00 UTC to 31 Dec 16:59 UTC.
      const nowMs = Date.parse('2026-12-31T05:00:00Z');

      it.each(['AWAITING_PAYMENT', 'AWAITING_VERIFICATION'])('blocks when it was made today (%s)', async (status) => {
        const { db, outletId, table } = await setupTable();
        addOrder(db, outletId, table.id, status, 'POS', null, '2026-12-31 03:00:00', 'POS-0101');
        expect(() => deleteTable(db, outletId, table.id, nowMs)).toThrow(openMessage('POS-0101'));
        expect(deletedAt(db, table.id)).toBeNull();
      });

      it('blocks from the first minute of the WIB day', async () => {
        const { db, outletId, table } = await setupTable();
        addOrder(db, outletId, table.id, 'AWAITING_PAYMENT', 'POS', null, '2026-12-30 17:00:00', 'POS-0102');
        expect(() => deleteTable(db, outletId, table.id, nowMs)).toThrow(openMessage('POS-0102'));
      });

      it.each(['AWAITING_PAYMENT', 'AWAITING_VERIFICATION'])('does not block when it is from an earlier WIB day (%s)', async (status) => {
        const { db, outletId, table } = await setupTable();
        // 23:59 WIB on 30 Dec: one minute before today starts.
        addOrder(db, outletId, table.id, status, 'POS', null, '2026-12-30 16:59:00', 'POS-0100');
        expect(deleteTable(db, outletId, table.id, nowMs)).toEqual({ deletedId: table.id });
        expect(deletedAt(db, table.id)).not.toBeNull();
      });
    });

    it('blocks on a real held draft saved for the table, and names its order number', async () => {
      const { db, outletId, ownerId, send, post } = await setupOwnerApp();
      createTableArea(db, outletId, { name: 'Indoor' });
      const { table } = await post('Indoor', 'Meja 1');
      const product = createProduct(db, outletId, {
        name: 'Es Teh',
        productType: 'REGULAR',
        station: 'BAR',
        priceRp: 8000,
      });
      const draft = saveHoldDraft(db, outletId, ownerId, {
        orderType: 'DINE_IN',
        tableId: table.id,
        customerName: 'Budi',
        items: [{ productId: product.id, qty: 1 }],
      });
      expect(draft.status).toBe('DRAFT');

      const blocked = await send('DELETE', `/api/catalog/tables/${table.id}`);
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toEqual({
        error: openMessage(draft.orderNumber),
        code: 'TABLE_HAS_OPEN_ORDER',
      });

      deleteHoldDraft(db, outletId, draft.id);
      expect((await send('DELETE', `/api/catalog/tables/${table.id}`)).status).toBe(200);
    });
  });

  it('builds the sticker address from the new code, on the given origin or on none', () => {
    const { db, outletId } = setupDb();
    createTableArea(db, outletId, { name: 'Indoor' });
    const table = createTable(db, outletId, { area: 'Indoor', label: 'Meja 1' });
    expect(buildTableQrUrl(table)).toBe(`/m/IND-01?t=${table.qrToken}`);
    expect(buildTableQrUrl(table, 'https://kafe.example/ignored/path')).toBe(
      `https://kafe.example/m/IND-01?t=${table.qrToken}`,
    );
  });
});

function getTableAreaOf(db: DatabaseSync, tableId: string): string {
  return (db.prepare('SELECT area FROM tables WHERE id = ?').get(tableId) as { area: string }).area;
}
