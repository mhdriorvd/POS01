import { describe, expect, it } from 'vitest';
import type { NormalizedPosProduct } from '../../src/client/features/pos/CatalogPanel';
import type {
  PosCartItem,
  SelectedCartVariant,
  SelectedComboComponent,
} from '../../src/client/features/pos/CartPanel';
import {
  buildCategoryColumn,
  categoryGroupOf,
  findMergeableLineIndex,
  HIGHLIGHT_CHIPS,
  hasNoPrice,
  hasVariantChoices,
  markQuietPicks,
  normalizeCatalog,
  orderAllMenus,
  orderRecordToCartItems,
  type PosFixtureProduct,
} from '../../src/client/features/pos/posCatalog';
import type { OrderItemDto, OrderRecordDto, VariantDto, VariantGroupDto } from '../../src/client/lib/api';

function makeProduct(overrides: Partial<NormalizedPosProduct> = {}): NormalizedPosProduct {
  return {
    id: 'p1',
    categoryId: 'c1',
    sku: 'SKU-1',
    barcode: null,
    name: 'Menu',
    description: '',
    imageUrl: null,
    productType: 'REGULAR',
    station: 'BAR',
    priceRp: 20000,
    isAvailable: true,
    manualAvailableOverride: false,
    unavailableVariantIds: [],
    channelPrices: {},
    channelOverrides: {},
    variantGroups: [],
    comboItems: [],
    sortOrder: 1,
    highlight: null,
    ...overrides,
  };
}

function makeVariant(id: string, name: string, overrides: Partial<VariantDto> = {}): VariantDto {
  return {
    id,
    name,
    priceDeltaRp: 0,
    isDefault: false,
    sortOrder: 1,
    isActive: true,
    isAvailable: true,
    rules: [],
    ...overrides,
  };
}

function makeGroup(
  id: string,
  name: string,
  variants: VariantDto[],
  overrides: Partial<VariantGroupDto> = {},
): VariantGroupDto {
  return {
    id,
    name,
    isRequired: false,
    isMultiSelect: false,
    sortOrder: 1,
    variants,
    ...overrides,
  };
}

function makeLine(overrides: Partial<PosCartItem> = {}): PosCartItem {
  return {
    lineId: 'l1',
    productId: 'p1',
    isCustom: false,
    name: 'Menu',
    sku: 'SKU-1',
    station: 'BAR',
    baseUnitPriceRp: 20000,
    unitPriceRp: 20000,
    qty: 1,
    selectedVariants: [],
    comboSelections: [],
    variantsDeltaRp: 0,
    notes: '',
    ...overrides,
  };
}

function pick(variantId: string): SelectedCartVariant {
  return { groupId: 'g', groupName: 'G', variantId, name: variantId, priceDeltaRp: 0 };
}

describe('findMergeableLineIndex', () => {
  const ice = pick('v-ice');
  const less = pick('v-less');

  it('returns the index of a line with the same product and the same variants in another order', () => {
    const lines = [
      makeLine({ lineId: 'a', productId: 'p-other' }),
      makeLine({ lineId: 'b', selectedVariants: [ice, less] }),
    ];
    expect(findMergeableLineIndex(lines, 'p1', [less, ice])).toBe(1);
  });

  it('returns -1 when a variant id differs', () => {
    const lines = [makeLine({ selectedVariants: [ice] })];
    expect(findMergeableLineIndex(lines, 'p1', [less])).toBe(-1);
  });

  it('returns -1 when the line has an extra or missing variant', () => {
    expect(findMergeableLineIndex([makeLine({ selectedVariants: [ice, less] })], 'p1', [ice])).toBe(-1);
    expect(findMergeableLineIndex([makeLine({ selectedVariants: [ice] })], 'p1', [ice, less])).toBe(-1);
  });

  it('returns -1 when the line has a note', () => {
    const lines = [makeLine({ notes: 'no sugar' })];
    expect(findMergeableLineIndex(lines, 'p1', [])).toBe(-1);
  });

  it('treats a whitespace-only note as empty', () => {
    const lines = [makeLine({ notes: '   ' })];
    expect(findMergeableLineIndex(lines, 'p1', [])).toBe(0);
  });

  it('returns -1 for a custom line', () => {
    const lines = [makeLine({ isCustom: true })];
    expect(findMergeableLineIndex(lines, 'p1', [])).toBe(-1);
  });

  it('returns -1 for a combo line with a component variant picked', () => {
    const picked: SelectedComboComponent = {
      componentProductId: 'p-latte',
      componentName: 'Latte',
      variantIds: ['v-oat'],
      variantLabels: ['Oat'],
      priceDeltaRp: 3000,
    };
    const lines = [makeLine({ comboSelections: [picked] })];
    expect(findMergeableLineIndex(lines, 'p1', [])).toBe(-1);
  });

  it('returns the index of a combo line with no component picks', () => {
    const plain: SelectedComboComponent = {
      componentProductId: 'p-latte',
      componentName: 'Latte',
      variantIds: [],
      variantLabels: [],
      priceDeltaRp: 0,
    };
    const lines = [makeLine({ comboSelections: [plain] })];
    expect(findMergeableLineIndex(lines, 'p1', [])).toBe(0);
  });

  it('returns -1 when no line has the product', () => {
    expect(findMergeableLineIndex([makeLine({ productId: 'p-other' })], 'p1', [])).toBe(-1);
    expect(findMergeableLineIndex([], 'p1', [])).toBe(-1);
  });
});

describe('hasVariantChoices', () => {
  it('is true for a product with variant groups', () => {
    const product = makeProduct({
      variantGroups: [makeGroup('g', 'Suhu', [makeVariant('v', 'Dingin')])],
    });
    expect(hasVariantChoices(product)).toBe(true);
  });

  it('is true for a combo without variant groups', () => {
    expect(hasVariantChoices(makeProduct({ productType: 'COMBO' }))).toBe(true);
  });

  it('is false for a plain product', () => {
    expect(hasVariantChoices(makeProduct())).toBe(false);
  });
});

describe('normalizeCatalog menu labels', () => {
  const fixtureProduct = (id: string, extra: { highlight?: unknown } = {}) => ({
    id,
    categoryId: null,
    sku: id,
    name: id,
    productType: 'REGULAR' as const,
    station: 'BAR' as const,
    priceRp: 20000,
    isAvailable: true,
    ...extra,
  });

  it('keeps the label the server sent and reads a missing or unknown one (an older cached catalog) as null', () => {
    const { products } = normalizeCatalog({
      categories: [],
      deliveryChannels: [],
      products: [
        fixtureProduct('best', { highlight: 'BEST_SELLER' }),
        fixtureProduct('new', { highlight: 'NEW_MENU' }),
        fixtureProduct('plain', { highlight: null }),
        fixtureProduct('legacy'),
        fixtureProduct('legacy-favorite', { isFavorite: true } as { highlight?: unknown }),
        fixtureProduct('odd', { highlight: 'FAVORITE' }),
      ] as PosFixtureProduct[],
    });

    expect(Object.fromEntries(products.map((p) => [p.id, p.highlight]))).toEqual({
      best: 'BEST_SELLER',
      new: 'NEW_MENU',
      plain: null,
      legacy: null,
      'legacy-favorite': null,
      odd: null,
    });
  });
});

describe('normalizeCatalog add-on categories', () => {
  it('leaves add-on categories and their items out of the cashier catalog', () => {
    const product = (id: string, categoryId: string, extra: Partial<PosFixtureProduct> = {}) => ({
      id,
      categoryId,
      sku: id,
      name: id,
      productType: 'REGULAR' as const,
      station: 'BAR' as const,
      priceRp: 20000,
      isAvailable: true,
      ...extra,
    });
    const syrupGroup = {
      id: 'g-syrup',
      name: 'Syrup',
      preset: null,
      addonCategoryId: 'cat-syrup',
      isRequired: false,
      isMultiSelect: true,
      sortOrder: 1003,
      variants: [],
    };
    const { categories, products } = normalizeCatalog({
      categories: [
        { id: 'cat-coffee', name: 'Coffee', sortOrder: 1 },
        { id: 'cat-syrup', name: 'Syrup', sortOrder: 3, isAddon: true },
      ],
      deliveryChannels: [],
      products: [
        product('Latte', 'cat-coffee', { variantGroups: [syrupGroup] }),
        product('Hazelnut', 'cat-syrup', { station: 'NONE' }),
      ] as PosFixtureProduct[],
    });
    expect(categories.map((c) => c.name)).toEqual(['Coffee']);
    expect(products.map((p) => p.name)).toEqual(['Latte']);
    expect(products[0].variantGroups.map((g) => g.name)).toEqual(['Syrup']);
  });
});

describe('categoryGroupOf', () => {
  const bar = (id: string) => makeProduct({ id, station: 'BAR' });
  const kitchen = (id: string) => makeProduct({ id, station: 'KITCHEN' });
  const none = (id: string) => makeProduct({ id, station: 'NONE' });
  const combo = (id: string, station: 'BAR' | 'KITCHEN' | 'NONE' = 'NONE') =>
    makeProduct({ id, productType: 'COMBO', station });

  it('puts a category whose menus are all combos under Bundles', () => {
    expect(categoryGroupOf([combo('k1'), combo('k2', 'BAR')])).toBe('Bundles');
  });

  it('puts a bar majority under Drinks', () => {
    expect(categoryGroupOf([bar('b1'), bar('b2'), kitchen('k1')])).toBe('Drinks');
  });

  it('puts a kitchen majority under Food', () => {
    expect(categoryGroupOf([kitchen('k1'), kitchen('k2'), bar('b1')])).toBe('Food');
  });

  it('breaks a tie towards Drinks', () => {
    expect(categoryGroupOf([bar('b1'), kitchen('k1')])).toBe('Drinks');
  });

  it('puts a category with no menus under Food', () => {
    expect(categoryGroupOf([])).toBe('Food');
  });

  it('ignores combos when the category also holds regular menus', () => {
    expect(categoryGroupOf([combo('c1'), combo('c2'), combo('c3'), bar('b1')])).toBe('Drinks');
    expect(categoryGroupOf([combo('c1', 'BAR'), combo('c2', 'BAR'), kitchen('k1')])).toBe('Food');
  });

  it('counts a menu without a KDS station (pastry from the display) toward Food', () => {
    expect(categoryGroupOf([none('n1'), none('n2')])).toBe('Food');
    expect(categoryGroupOf([none('n1'), none('n2'), bar('b1')])).toBe('Food');
    expect(categoryGroupOf([none('n1'), bar('b1')])).toBe('Drinks');
  });
});

describe('buildCategoryColumn', () => {
  const categories = [
    { id: 'c-food', name: 'Makanan', sortOrder: 1 },
    { id: 'c-pastry', name: 'Pastry', sortOrder: 2 },
    { id: 'c-coffee', name: 'Kopi', sortOrder: 3 },
    { id: 'c-bundle', name: 'Paket Hemat', sortOrder: 4 },
    { id: 'c-tea', name: 'Teh', sortOrder: 5 },
    { id: 'c-empty', name: 'Musiman', sortOrder: 6 },
  ];
  const products = [
    makeProduct({ id: 'nasi', categoryId: 'c-food', station: 'KITCHEN', sortOrder: 2, name: 'Nasi Goreng', imageUrl: '/nasi.webp' }),
    makeProduct({ id: 'mie', categoryId: 'c-food', station: 'KITCHEN', sortOrder: 1, name: 'Mie Goreng', imageUrl: '/mie.webp' }),
    makeProduct({ id: 'croissant', categoryId: 'c-pastry', station: 'NONE', imageUrl: null }),
    // Same sortOrder: the name decides, so Americano (with a photo) comes before Latte.
    makeProduct({ id: 'latte', categoryId: 'c-coffee', sortOrder: 1, name: 'Latte', imageUrl: '/latte.webp', highlight: 'BEST_SELLER' }),
    makeProduct({ id: 'americano', categoryId: 'c-coffee', sortOrder: 1, name: 'Americano', imageUrl: '/americano.webp' }),
    // The first menu by sort order has no photo, so the next one with a photo is used.
    makeProduct({ id: 'espresso', categoryId: 'c-coffee', sortOrder: 0, name: 'Espresso', imageUrl: null, highlight: 'BEST_SELLER' }),
    makeProduct({ id: 'paket', categoryId: 'c-bundle', productType: 'COMBO', station: 'NONE', imageUrl: '/paket.webp', highlight: 'NEW_MENU' }),
    makeProduct({ id: 'teh', categoryId: 'c-tea', station: 'BAR', imageUrl: '' }),
    makeProduct({ id: 'loose', categoryId: null, station: 'BAR', imageUrl: '/loose.webp' }),
  ];

  it('groups the categories as Drinks, Food, Bundles, keeping the category order inside each group', () => {
    const column = buildCategoryColumn(categories, products, []);

    expect(column.labelTiles).toEqual([]);
    expect(column.groups.map((group) => [group.name, group.tiles.map((tile) => tile.name)])).toEqual([
      ['Drinks', ['Kopi', 'Teh']],
      ['Food', ['Makanan', 'Pastry', 'Musiman']],
      ['Bundles', ['Paket Hemat']],
    ]);
  });

  it('takes the photo of the first menu with a photo, by menu sort order then name', () => {
    const tiles = buildCategoryColumn(categories, products, []).groups.flatMap((group) => group.tiles);
    const photo = Object.fromEntries(tiles.map((tile) => [tile.id, tile.imageUrl]));

    expect(photo).toEqual({
      'c-coffee': '/americano.webp',
      'c-tea': null,
      'c-food': '/mie.webp',
      'c-pastry': null,
      'c-empty': null,
      'c-bundle': '/paket.webp',
    });
  });

  it('leaves out a group heading that has no tiles', () => {
    const drinksOnly = buildCategoryColumn(
      [categories[2]],
      products.filter((product) => product.categoryId === 'c-coffee'),
      [],
    );
    expect(drinksOnly.groups.map((group) => group.name)).toEqual(['Drinks']);
    expect(buildCategoryColumn([], [], []).groups).toEqual([]);
  });

  it('builds the label tiles in chip order with the photo of their first labelled menu', () => {
    const column = buildCategoryColumn(categories, products, HIGHLIGHT_CHIPS);

    expect(column.labelTiles).toEqual([
      { id: 'best-seller', name: 'Best Seller', imageUrl: '/latte.webp', group: 'Drinks' },
      { id: 'new-menu', name: 'New Menu', imageUrl: '/paket.webp', group: 'Bundles' },
    ]);
  });

  it('lists All as Best Seller, New Menu, Drinks, Food, Bundles, then menus with no category', () => {
    // The incoming order is the catalog order (sort order, then name), as normalizeCatalog leaves it.
    const sorted = [...products].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID'),
    );
    const ids = orderAllMenus(sorted, categories, products, HIGHLIGHT_CHIPS).map((p) => p.id);
    expect(ids).toEqual([
      'espresso', 'latte', // Best Seller
      'paket', // New Menu
      'americano', 'teh', // Drinks: Kopi, Teh
      'mie', 'nasi', 'croissant', // Food: Makanan, Pastry
      'loose', // no category
    ]);
    // Without labels in use, the blocks start at Drinks.
    expect(orderAllMenus(sorted, categories, products, []).map((p) => p.id).slice(0, 3)).toEqual([
      'espresso',
      'americano',
      'latte',
    ]);
  });

  it('puts an All tile on top with the photo of the first menu in the All order that has one', () => {
    expect(buildCategoryColumn(categories, products, HIGHLIGHT_CHIPS).allTile).toEqual({
      id: 'all-menus',
      name: 'All',
      imageUrl: '/latte.webp',
      group: 'Drinks',
    });
    expect(buildCategoryColumn([], [], []).allTile).toBeNull();
  });

  it('gives a tile its group, which picks the placeholder icon when there is no photo', () => {
    const tiles = buildCategoryColumn(categories, products, []).groups.flatMap((group) => group.tiles);
    expect(tiles.find((tile) => tile.id === 'c-pastry')).toEqual({
      id: 'c-pastry',
      name: 'Pastry',
      imageUrl: null,
      group: 'Food',
    });
  });
});

describe('orderRecordToCartItems', () => {
  const orderItem = (overrides: Partial<OrderItemDto>): OrderItemDto => ({
    id: 'oi',
    orderId: 'draft-1',
    productId: null,
    comboParentItemId: null,
    isCustom: false,
    productName: '',
    station: 'NONE',
    qty: 1,
    unitPriceRp: 0,
    variantTotalDeltaRp: 0,
    lineTotalRp: 0,
    notes: '',
    variants: [],
    ...overrides,
  });

  it('keeps how many of each combo component one combo holds on the restored line', () => {
    // Two combos of a pack with 2 Latte and 1 Roti: the stored children carry the totals (4 and 2).
    const draft = {
      items: [
        orderItem({ id: 'parent', productId: 'p-combo', productName: 'Paket Pagi', qty: 2 }),
        orderItem({
          id: 'child-1',
          comboParentItemId: 'parent',
          productId: 'p-latte',
          productName: 'Caffe Latte',
          qty: 4,
        }),
        orderItem({
          id: 'child-2',
          comboParentItemId: 'parent',
          productId: 'p-roti',
          productName: 'Roti Bakar',
          qty: 2,
        }),
      ],
    } as unknown as OrderRecordDto;

    const [line] = orderRecordToCartItems(draft, new Map());

    expect(line.comboSelections.map((comp) => [comp.componentName, comp.qty])).toEqual([
      ['Caffe Latte', 2],
      ['Roti Bakar', 1],
    ]);
  });
});

describe('hasNoPrice', () => {
  it('flags a menu still at Rp0 and passes a priced one', () => {
    expect(hasNoPrice(makeProduct({ priceRp: 0 }))).toBe(true);
    expect(hasNoPrice(makeProduct({ priceRp: 18000 }))).toBe(false);
  });
});

describe('markQuietPicks', () => {
  const temperature = makeGroup(
    'g-temp',
    'Temperature',
    [
      makeVariant('v-iced', 'Iced', { presetKey: 'ICED', isDefault: true }),
      makeVariant('v-hot', 'Hot', { presetKey: 'HOT' }),
    ],
    { preset: 'TEMPERATURE', isRequired: true },
  );
  const size = makeGroup(
    'g-size',
    'Size',
    [makeVariant('v-reg', 'Regular', { isDefault: true }), makeVariant('v-large', 'Large')],
    { preset: 'SIZE', isRequired: true },
  );
  const ice = makeGroup(
    'g-ice',
    'Ice level',
    [
      makeVariant('v-ice-100', 'Ice 100%', { presetKey: 'NORMAL', isDefault: true }),
      makeVariant('v-ice-0', 'Ice 0%', { presetKey: 'NONE' }),
    ],
    { preset: 'ICE_LEVEL', isRequired: true },
  );
  const milk = makeGroup('g-milk', 'Milk', [
    makeVariant('v-fresh', 'Fresh Milk', { isDefault: true }),
    makeVariant('v-oat', 'Oatside'),
  ]);
  const groups = [temperature, size, ice, milk];
  const pick = (group: VariantGroupDto, variantId: string): SelectedCartVariant => ({
    groupId: group.id,
    groupName: group.name,
    variantId,
    name: group.variants.find((v) => v.id === variantId)!.name,
    priceDeltaRp: 0,
  });
  const shown = (picks: SelectedCartVariant[]) =>
    markQuietPicks(groups, picks)
      .filter((p) => !p.isQuiet)
      .map((p) => p.name);

  it('leaves out default picks but always keeps Temperature', () => {
    expect(
      shown([pick(temperature, 'v-iced'), pick(size, 'v-reg'), pick(ice, 'v-ice-100'), pick(milk, 'v-fresh')]),
    ).toEqual(['Iced']);
  });

  it('keeps every pick that differs from the default', () => {
    expect(
      shown([pick(temperature, 'v-iced'), pick(size, 'v-large'), pick(ice, 'v-ice-0'), pick(milk, 'v-oat')]),
    ).toEqual(['Iced', 'Large', 'Ice 0%', 'Oatside']);
  });

  it('leaves out the No ice that Hot forces', () => {
    expect(
      shown([pick(temperature, 'v-hot'), pick(size, 'v-reg'), pick(ice, 'v-ice-0'), pick(milk, 'v-fresh')]),
    ).toEqual(['Hot']);
  });

  it('keeps a pick whose group is not in the catalog', () => {
    const stray: SelectedCartVariant = { groupId: '', groupName: 'Old', variantId: 'v-x', name: 'Old pick', priceDeltaRp: 0 };
    expect(shown([stray])).toEqual(['Old pick']);
  });
});
