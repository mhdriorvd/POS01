import { describe, expect, it } from 'vitest';
import type { NormalizedPosProduct } from '../../src/client/features/pos/CatalogPanel';
import type {
  PosCartItem,
  SelectedCartVariant,
  SelectedComboComponent,
} from '../../src/client/features/pos/CartPanel';
import {
  findMergeableLineIndex,
  hasVariantChoices,
  normalizeCatalog,
  resolveTemperatureTag,
  type PosFixtureProduct,
} from '../../src/client/features/pos/posCatalog';
import type { VariantDto, VariantGroupDto } from '../../src/client/lib/api';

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

describe('resolveTemperatureTag', () => {
  function withTemperatureGroup(
    groupName: string,
    variants: VariantDto[],
  ): NormalizedPosProduct {
    return makeProduct({ variantGroups: [makeGroup('g-temp', groupName, variants)] });
  }

  it('maps Suhu default Dingin to Iced', () => {
    const product = withTemperatureGroup('Suhu', [
      makeVariant('v-hot', 'Panas'),
      makeVariant('v-iced', 'Dingin', { isDefault: true, sortOrder: 2 }),
    ]);
    expect(resolveTemperatureTag(product)).toBe('Iced');
  });

  it('maps Temperature default hot to Hot', () => {
    const product = withTemperatureGroup('Temperature', [
      makeVariant('v-hot', 'hot', { isDefault: true }),
    ]);
    expect(resolveTemperatureTag(product)).toBe('Hot');
  });

  it('maps Suhu default Panas and Temperature default Iced', () => {
    expect(
      resolveTemperatureTag(withTemperatureGroup('Suhu', [makeVariant('v', 'Panas', { isDefault: true })])),
    ).toBe('Hot');
    expect(
      resolveTemperatureTag(
        withTemperatureGroup('Temperature', [makeVariant('v', ' ICED ', { isDefault: true })]),
      ),
    ).toBe('Iced');
  });

  it('returns any other default name as written, matching the group name case-insensitively and trimmed', () => {
    const product = withTemperatureGroup('SUHU ', [
      makeVariant('v-warm', 'Hangat', { isDefault: true }),
    ]);
    expect(resolveTemperatureTag(product)).toBe('Hangat');
  });

  it('takes the first selectable default by sortOrder', () => {
    const product = withTemperatureGroup('Suhu', [
      makeVariant('v-late', 'Panas', { isDefault: true, sortOrder: 3 }),
      makeVariant('v-early', 'Dingin', { isDefault: true, sortOrder: 1 }),
    ]);
    expect(resolveTemperatureTag(product)).toBe('Iced');
  });

  it('skips a default that is sold out and uses the next selectable default', () => {
    const product = makeProduct({
      unavailableVariantIds: ['v-iced'],
      variantGroups: [
        makeGroup('g-temp', 'Suhu', [
          makeVariant('v-iced', 'Dingin', { isDefault: true, sortOrder: 1 }),
          makeVariant('v-hot', 'Panas', { isDefault: true, sortOrder: 2 }),
        ]),
      ],
    });
    expect(resolveTemperatureTag(product)).toBe('Hot');
  });

  it('returns null when there is no temperature group', () => {
    const product = makeProduct({
      variantGroups: [
        makeGroup('g-size', 'Ukuran', [makeVariant('v-l', 'Large', { isDefault: true })]),
      ],
    });
    expect(resolveTemperatureTag(product)).toBeNull();
    expect(resolveTemperatureTag(makeProduct())).toBeNull();
  });

  it('returns null when the temperature group has no selectable default', () => {
    const product = withTemperatureGroup('Suhu', [
      makeVariant('v-hot', 'Panas'),
      makeVariant('v-iced', 'Dingin', { isDefault: true, isAvailable: false, sortOrder: 2 }),
    ]);
    expect(resolveTemperatureTag(product)).toBeNull();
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
