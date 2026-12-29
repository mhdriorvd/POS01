import { describe, expect, it } from 'vitest';
import {
  canRecordStockIn,
  cleanRupiahInput,
  cleanSkuInput,
  filterIngredientChoices,
  formatRupiahInput,
  purchaseFieldsForBaseUnit,
  stockStatus,
  suggestSku,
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
