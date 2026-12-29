import { describe, expect, it } from 'vitest';
import {
  matchIngredient,
  parseReceiptText,
  readPackSize,
  receiptQtyFor,
} from '../../src/client/features/admin/receiptParser';

const SAMPLE = `TOKO SUMBER SUSU
SUSU UHT FULL CREAM 1L
12 x 19.500        234.000
GULA PASIR 1KG  2X   34.000
KANTONG PLASTIK        500
SUBTOTAL           268.500
TUNAI              300.000
KEMBALI             31.500`;

const INGREDIENTS = [
  { id: 'milk', name: 'Susu UHT Full Cream', sku: 'SUUFC' },
  { id: 'sugar', name: 'Gula', sku: 'GULAX' },
  { id: 'coffee', name: 'Arabica beans', sku: 'ARABB' },
];

describe('parseReceiptText', () => {
  it('reads one line per item and skips totals, payment, and change', () => {
    expect(parseReceiptText(SAMPLE)).toEqual([
      {
        key: 'line-1',
        rawText: 'SUSU UHT FULL CREAM 1L 12 x 19.500 234.000',
        name: 'SUSU UHT FULL CREAM 1L',
        qty: 12,
        totalRp: 234000,
      },
      {
        key: 'line-2',
        rawText: 'GULA PASIR 1KG 2X 34.000',
        name: 'GULA PASIR 1KG',
        qty: 2,
        totalRp: 34000,
      },
      {
        key: 'line-3',
        rawText: 'KANTONG PLASTIK 500',
        name: 'KANTONG PLASTIK',
        qty: 1,
        totalRp: 500,
      },
    ]);
  });

  it('returns nothing for empty text or a receipt without prices', () => {
    expect(parseReceiptText('')).toEqual([]);
    expect(parseReceiptText('TERIMA KASIH\nSELAMAT BELANJA KEMBALI')).toEqual([]);
  });

  it('reads comma thousands, plain digits, and an x before the count', () => {
    expect(parseReceiptText('Kopi Arabika x3 1,050,000\nTelur 30 butir 52000')).toEqual([
      expect.objectContaining({ name: 'Kopi Arabika', qty: 3, totalRp: 1050000 }),
      expect.objectContaining({ name: 'Telur 30 butir', qty: 1, totalRp: 52000 }),
    ]);
  });

  it('ignores numbers below Rp100 and lines that only look like totals', () => {
    expect(parseReceiptText('No. 42\nGrand Total 99.000\nPPN 11% 9.900\nDebit BCA 99.000')).toEqual(
      [],
    );
  });
});

describe('matchIngredient', () => {
  it('matches by the words of the ingredient name, ignoring case and pack size', () => {
    expect(matchIngredient('SUSU UHT FULL CREAM 1L', INGREDIENTS)).toBe('milk');
    expect(matchIngredient('GULA PASIR 1KG', INGREDIENTS)).toBe('sugar');
  });

  it('matches an SKU written on the receipt', () => {
    expect(matchIngredient('SUUFC 1L', INGREDIENTS)).toBe('milk');
  });

  it('returns null when fewer than half of the ingredient words are there', () => {
    expect(matchIngredient('KANTONG PLASTIK', INGREDIENTS)).toBeNull();
    expect(matchIngredient('SUSU KEDELAI', INGREDIENTS)).toBeNull();
    expect(matchIngredient('', INGREDIENTS)).toBeNull();
  });

  it('ignores accents', () => {
    expect(matchIngredient('CAFE BEANS ARABICA', [{ id: 'c', name: 'Café beans', sku: 'CAFEB' }])).toBe(
      'c',
    );
  });
});

describe('readPackSize', () => {
  it('reads the pack size printed in the item name, in ml or gram', () => {
    expect(readPackSize('SUSU UHT FULL CREAM 1L')).toEqual({ amount: 1000, unit: 'ml', label: '1 liter' });
    expect(readPackSize('SUSU UHT 200ML')).toEqual({ amount: 200, unit: 'ml', label: '200 ml' });
    expect(readPackSize('GULA PASIR 1KG')).toEqual({ amount: 1000, unit: 'gram', label: '1 kg' });
    expect(readPackSize('KOPI BUBUK 250 GR')).toEqual({ amount: 250, unit: 'gram', label: '250 gram' });
    expect(readPackSize('MINYAK 1,5 LTR')).toEqual({ amount: 1500, unit: 'ml', label: '1,5 liter' });
    expect(readPackSize('AIR MINERAL 1.500ML')).toEqual({ amount: 1500, unit: 'ml', label: '1.500 ml' });
  });

  it('returns null when the name has no pack size', () => {
    expect(readPackSize('KANTONG PLASTIK')).toBeNull();
    expect(readPackSize('TELUR 30 BUTIR')).toBeNull();
    expect(readPackSize('GULA 2X')).toBeNull();
    expect(readPackSize('LGM')).toBeNull();
  });
});

describe('receiptQtyFor', () => {
  const milk = { baseUnit: 'ml', purchaseUnit: 'liter', purchaseConversion: 1000 };
  const sugar = { baseUnit: 'gram', purchaseUnit: 'kg', purchaseConversion: 1000 };
  const ml200 = { amount: 200, unit: 'ml' as const, label: '200 ml' };
  const liter1 = { amount: 1000, unit: 'ml' as const, label: '1 liter' };

  it('keeps whole purchase units when one pack is a whole number of them', () => {
    expect(receiptQtyFor(12, liter1, milk)).toEqual({ qty: 12, mode: 'purchase', pack: 'applied' });
    expect(receiptQtyFor(2, { amount: 5000, unit: 'gram', label: '5 kg' }, sugar)).toEqual({
      qty: 10,
      mode: 'purchase',
      pack: 'applied',
    });
  });

  it('switches to the base unit when the pack is part of a purchase unit', () => {
    expect(receiptQtyFor(24, ml200, milk)).toEqual({ qty: 4800, mode: 'base', pack: 'applied' });
  });

  it('counts in the base unit when both units are the same', () => {
    const syrup = { baseUnit: 'ml', purchaseUnit: 'ml', purchaseConversion: 1 };
    expect(receiptQtyFor(2, liter1, syrup)).toEqual({ qty: 2000, mode: 'purchase', pack: 'applied' });
  });

  it('leaves the count alone and flags the line when the units do not fit', () => {
    expect(receiptQtyFor(2, ml200, sugar)).toEqual({ qty: 2, mode: 'purchase', pack: 'mismatch' });
    const cups = { baseUnit: 'pcs', purchaseUnit: 'pcs', purchaseConversion: 1 };
    expect(receiptQtyFor(3, ml200, cups)).toEqual({ qty: 3, mode: 'purchase', pack: 'mismatch' });
  });

  it('uses the plain count with no pack size or no ingredient', () => {
    expect(receiptQtyFor(3, null, sugar)).toEqual({ qty: 3, mode: 'purchase', pack: 'none' });
    expect(receiptQtyFor(3, ml200, undefined)).toEqual({ qty: 3, mode: 'purchase', pack: 'none' });
  });
});
