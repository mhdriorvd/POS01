import { describe, expect, it } from 'vitest';
import {
  canRecordStockIn,
  cleanRupiahInput,
  cleanSkuInput,
  countedToBase,
  hasPurchaseUnit,
  filterIngredientChoices,
  formatQtyInput,
  formatRupiahInput,
  minStockForForm,
  minStockToBase,
  parseQtyInput,
  purchaseFieldsForBaseUnit,
  unusualCostMessage,
  unusualUnitCost,
  stockStatus,
  suggestSku,
  categoryChips,
  categoryLabel,
  groupByCategory,
  matchesCategory,
  sortByCategory,
} from '../../src/client/features/admin/inventoryHelpers';

describe('stockStatus', () => {
  it('reads zero stock as out of stock even with no minimum set', () => {
    expect(stockStatus({ isActive: true, currentStock: 0, minStock: 0 })).toBe('out');
    expect(stockStatus({ isActive: true, currentStock: -5, minStock: 100 })).toBe('out');
  });

  it('reads low only when a minimum above zero is reached', () => {
    expect(stockStatus({ isActive: true, currentStock: 1000, minStock: 1000 })).toBe('low');
    expect(stockStatus({ isActive: true, currentStock: 1, minStock: 0 })).toBe('ok');
    expect(stockStatus({ isActive: true, currentStock: 1001, minStock: 1000 })).toBe('ok');
  });

  it('puts inactive before any stock reading', () => {
    expect(stockStatus({ isActive: false, currentStock: 0, minStock: 0 })).toBe('inactive');
  });
});

describe('canRecordStockIn', () => {
  it('allows active raw ingredients only', () => {
    expect(canRecordStockIn({ isActive: true, ingredientType: 'RAW' })).toBe(true);
    expect(canRecordStockIn({ isActive: true, ingredientType: 'SUB_RECIPE' })).toBe(false);
    expect(canRecordStockIn({ isActive: false, ingredientType: 'RAW' })).toBe(false);
  });
});

describe('suggestSku', () => {
  it('builds a 5-letter SKU from the name', () => {
    expect(suggestSku('Susu Full Crem', [])).toBe('SUSFC');
    expect(suggestSku('Brown sugar syrup', [])).toBe('BROSS');
    expect(suggestSku('Arabica beans', [])).toBe('ARABB');
    expect(suggestSku('  oat milk 1L ', [])).toBe('OATML');
    expect(suggestSku('Café Latte', [])).toBe('CAFEL');
    expect(suggestSku('a b c d e f g', [])).toBe('ABCDE');
  });

  it('pads a short name with X and falls back for a name with no letters', () => {
    expect(suggestSku('Gula', [])).toBe('GULAX');
    expect(suggestSku('Es', [])).toBe('ESXXX');
    expect(suggestSku('123', [])).toBe('INGRD');
  });

  it('changes the last letter when the SKU is taken, staying at 5 letters', () => {
    expect(suggestSku('Gula', ['gulax'])).toBe('GULAA');
    expect(suggestSku('Gula', ['GULAX', 'GULAA'])).toBe('GULAB');
  });
});

describe('cleanSkuInput', () => {
  it('keeps letters only, in upper case, up to 5', () => {
    expect(cleanSkuInput('su-fc 9x')).toBe('SUFCX');
    expect(cleanSkuInput('abcdefg')).toBe('ABCDE');
    expect(cleanSkuInput('12-3')).toBe('');
  });
});

describe('purchaseFieldsForBaseUnit', () => {
  it('moves the preset along with the base unit', () => {
    expect(
      purchaseFieldsForBaseUnit('gram', 'ml', { purchaseUnit: 'kg', purchaseConversion: '1000' }),
    ).toEqual({ purchaseUnit: 'liter', purchaseConversion: '1000' });
    expect(
      purchaseFieldsForBaseUnit('ml', 'pcs', { purchaseUnit: 'liter', purchaseConversion: '1000' }),
    ).toEqual({ purchaseUnit: 'pcs', purchaseConversion: '1' });
  });

  it('keeps purchase fields the owner typed', () => {
    const typed = { purchaseUnit: 'box', purchaseConversion: '12' };
    expect(purchaseFieldsForBaseUnit('pcs', 'gram', typed)).toBe(typed);
  });
});

describe('Rupiah cost field', () => {
  it('keeps only digits, drops leading zeros, and stops at 12 digits', () => {
    expect(cleanRupiahInput('Rp 1.250.000')).toBe('1250000');
    expect(cleanRupiahInput('007')).toBe('7');
    expect(cleanRupiahInput('0')).toBe('0');
    expect(cleanRupiahInput('abc')).toBe('');
    expect(cleanRupiahInput('12345678901234')).toBe('123456789012');
  });

  it('groups the digits with Indonesian thousand dots', () => {
    expect(formatRupiahInput('')).toBe('');
    expect(formatRupiahInput('950')).toBe('950');
    expect(formatRupiahInput('1250000')).toBe('1.250.000');
    expect(formatRupiahInput(cleanRupiahInput('1.250.0001'))).toBe('12.500.001');
  });
});

describe('filterIngredientChoices', () => {
  const items = [
    { id: 'a', name: 'Café beans', sku: 'CAFEB' },
    { id: 'b', name: 'Oat milk', sku: 'OATMI' },
    { id: 'c', name: 'Gula', sku: 'GULAX' },
  ];

  it('matches name or SKU without minding case or accents, and keeps the chosen one', () => {
    expect(filterIngredientChoices(items, '', 'a')).toEqual(items);
    expect(filterIngredientChoices(items, 'cafe', '').map((i) => i.id)).toEqual(['a']);
    expect(filterIngredientChoices(items, 'gulax', '').map((i) => i.id)).toEqual(['c']);
    expect(filterIngredientChoices(items, 'oat', 'c').map((i) => i.id)).toEqual(['b', 'c']);
    expect(filterIngredientChoices(items, 'zzz', '')).toEqual([]);
  });
});

describe('minimum stock units', () => {
  it('shows a saved minimum in purchase units when it reads cleanly there', () => {
    expect(minStockForForm(2000, 1000, true)).toEqual({ value: '2', mode: 'purchase' });
    expect(minStockForForm(1500, 1000, true)).toEqual({ value: '1.5', mode: 'purchase' });
    expect(minStockForForm(250, 1000, true)).toEqual({ value: '0.25', mode: 'purchase' });
    expect(minStockForForm(0, 1000, true)).toEqual({ value: '0', mode: 'purchase' });
  });

  it('keeps the base unit when purchase units would need more than 3 decimals', () => {
    expect(minStockForForm(1234.5, 1000, true)).toEqual({ value: '1234.5', mode: 'base' });
  });

  it('uses the base unit when both units are the same', () => {
    expect(minStockForForm(12, 1, false)).toEqual({ value: '12', mode: 'base' });
  });

  it('turns the typed minimum into base units for saving', () => {
    expect(minStockToBase(2, 'purchase', 1000, true)).toBe(2000);
    expect(minStockToBase(0.333, 'purchase', 1000, true)).toBe(333);
    expect(minStockToBase(500, 'base', 1000, true)).toBe(500);
    expect(minStockToBase(2, 'purchase', 1000, false)).toBe(2);
  });
});

describe('unusual purchase price', () => {
  it('flags a price at least 3 times the usual cost per unit, or a third of it', () => {
    expect(unusualUnitCost(2500000, 250000)).toBe('high');
    expect(unusualUnitCost(750000, 250000)).toBe('high');
    expect(unusualUnitCost(83333, 250000)).toBe('low');
    expect(unusualUnitCost(300000, 250000)).toBeNull();
  });

  it('says nothing without a usual cost yet or for a free purchase', () => {
    expect(unusualUnitCost(2500000, 0)).toBeNull();
    expect(unusualUnitCost(0, 250000)).toBeNull();
  });

  it('explains the price next to the usual one', () => {
    expect(unusualCostMessage('high', 2500000, 250000, 'gram')).toBe(
      'Rp2.500/gram is more than 3 times the usual Rp250/gram. Check the total cost.',
    );
    expect(unusualCostMessage('low', 25000, 250000, 'gram')).toBe(
      'Rp25/gram is less than a third of the usual Rp250/gram. Check the total cost.',
    );
  });
});

describe('count units', () => {
  it('offers a unit choice only when the purchase unit differs from the base unit', () => {
    expect(hasPurchaseUnit({ baseUnit: 'gram', purchaseUnit: 'kg', purchaseConversion: 1000 })).toBe(true);
    expect(hasPurchaseUnit({ baseUnit: 'ml', purchaseUnit: 'ml', purchaseConversion: 1 })).toBe(false);
    expect(hasPurchaseUnit({ baseUnit: 'pcs', purchaseUnit: '', purchaseConversion: 1 })).toBe(false);
    expect(hasPurchaseUnit({ baseUnit: 'gram', purchaseUnit: 'kg', purchaseConversion: 0 })).toBe(false);
  });

  it('turns a count in the purchase unit into the base unit without float noise', () => {
    expect(countedToBase(0.45, 'purchase', 1000)).toBe(450);
    expect(countedToBase(0.1, 'purchase', 1000)).toBe(100);
    expect(countedToBase(1.2345, 'purchase', 1)).toBe(1.235);
    expect(countedToBase(480, 'base', 1000)).toBe(480);
  });
});

describe('quantity input with thousand dots', () => {
  it('adds thousand dots, keeps one comma for up to 3 decimals, and drops anything else', () => {
    expect(formatQtyInput('12500')).toBe('12.500');
    expect(formatQtyInput('1250000')).toBe('1.250.000');
    expect(formatQtyInput('-450')).toBe('450');
    expect(formatQtyInput('1250,5')).toBe('1.250,5');
    expect(formatQtyInput('0,12345')).toBe('0,123');
    expect(formatQtyInput(',5')).toBe('0,5');
    expect(formatQtyInput('1,2,3')).toBe('1,23');
    expect(formatQtyInput('007')).toBe('7');
    expect(formatQtyInput('12.500')).toBe('12.500');
    expect(formatQtyInput('abc')).toBe('');
  });

  it('reads the formatted text back as a number', () => {
    expect(parseQtyInput('12.500')).toBe(12500);
    expect(parseQtyInput('1.250,5')).toBe(1250.5);
    expect(parseQtyInput('0')).toBe(0);
    expect(parseQtyInput('3,')).toBe(3);
    expect(parseQtyInput('')).toBeNull();
  });
});

describe('ingredient categories', () => {
  const items = [
    { id: 'cup', category: 'PACKAGING' as const },
    { id: 'salt', category: null },
    { id: 'beans', category: 'BASE' as const },
    { id: 'milk', category: 'DAILY' as const },
    { id: 'matcha', category: 'BASE' as const },
  ];

  it('labels a missing category as No category', () => {
    expect(categoryLabel('BASE')).toBe('Base');
    expect(categoryLabel('OFFICE')).toBe('Office supplies');
    expect(categoryLabel(null)).toBe('No category');
  });

  it('sorts by category order, keeps the order inside a category, and puts no category last', () => {
    expect(sortByCategory(items).map((i) => i.id)).toEqual(['beans', 'matcha', 'milk', 'cup', 'salt']);
  });

  it('groups items and leaves empty categories out', () => {
    expect(groupByCategory(items).map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ['Base', ['beans', 'matcha']],
      ['Daily fresh', ['milk']],
      ['Packaging', ['cup']],
      ['No category', ['salt']],
    ]);
  });

  it('matches All, one category, or no category', () => {
    expect(items.filter((i) => matchesCategory(i, 'ALL'))).toHaveLength(5);
    expect(items.filter((i) => matchesCategory(i, 'BASE')).map((i) => i.id)).toEqual(['beans', 'matcha']);
    expect(items.filter((i) => matchesCategory(i, 'NONE')).map((i) => i.id)).toEqual(['salt']);
  });

  it('makes a chip for All and for each category in use, with counts', () => {
    expect(categoryChips(items)).toEqual([
      { filter: 'ALL', label: 'All', count: 5 },
      { filter: 'BASE', label: 'Base', count: 2 },
      { filter: 'DAILY', label: 'Daily fresh', count: 1 },
      { filter: 'PACKAGING', label: 'Packaging', count: 1 },
      { filter: 'NONE', label: 'No category', count: 1 },
    ]);
  });
});
