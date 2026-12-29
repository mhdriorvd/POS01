import type { IngredientType } from '../../../shared/types';

export type StockStatus = 'inactive' | 'out' | 'low' | 'ok';

/**
 * Stock status for the ingredients table. Zero or less is "out" whatever the minimum is;
 * "low" needs a minimum above zero, so a new ingredient with no alert set never reads as low.
 */
export function stockStatus(item: {
  isActive: boolean;
  currentStock: number;
  minStock: number;
}): StockStatus {
  if (!item.isActive) return 'inactive';
  if (item.currentStock <= 0) return 'out';
  if (item.minStock > 0 && item.currentStock <= item.minStock) return 'low';
  return 'ok';
}

/** Raw ingredients are bought; sub-recipes get their stock from batch production. */
export function canRecordStockIn(item: { isActive: boolean; ingredientType: IngredientType }) {
  return item.isActive && item.ingredientType === 'RAW';
}

export const BASE_UNIT_CHOICES = ['gram', 'ml', 'pcs'] as const;

/** The purchase unit each base unit usually comes in, used to prefill a new ingredient. */
export const PURCHASE_PRESETS: Record<
  string,
  { purchaseUnit: string; purchaseConversion: string }
> = {
  gram: { purchaseUnit: 'kg', purchaseConversion: '1000' },
  ml: { purchaseUnit: 'liter', purchaseConversion: '1000' },
  pcs: { purchaseUnit: 'pcs', purchaseConversion: '1' },
};

/**
 * When the base unit changes, move the purchase fields along only if they still hold the
 * preset of the old unit, so a purchase unit the owner typed is never overwritten.
 */
export function purchaseFieldsForBaseUnit(
  previousBaseUnit: string,
  nextBaseUnit: string,
  current: { purchaseUnit: string; purchaseConversion: string },
): { purchaseUnit: string; purchaseConversion: string } {
  const previousPreset = PURCHASE_PRESETS[previousBaseUnit];
  const nextPreset = PURCHASE_PRESETS[nextBaseUnit];
  const untouched =
    previousPreset !== undefined &&
    current.purchaseUnit.trim() === previousPreset.purchaseUnit &&
    current.purchaseConversion.trim() === previousPreset.purchaseConversion;
  return untouched && nextPreset ? { ...nextPreset } : current;
}

export const SKU_LENGTH = 5;
export const SKU_PATTERN = /^[A-Z]{5}$/;

/** What the SKU field keeps from typing: letters A-Z only, upper case, at most 5. */
export function cleanSkuInput(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, SKU_LENGTH);
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * SKU suggestion from the name, always 5 letters A-Z. The first word gets as many letters
 * as it can while leaving one for each later word ("Susu Full Crem" -> SUSFC, "Brown sugar
 * syrup" -> BROSS); a short name is padded with X ("Gula" -> GULAX). Digits and marks are
 * dropped. A taken SKU changes its last letter, then the one before it (GULAA, GULAB...).
 */
export function suggestSku(name: string, takenSkus: Iterable<string>): string {
  const words = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter(Boolean);
  let base = '';
  words.forEach((word, index) => {
    const room = SKU_LENGTH - base.length;
    if (room <= 0) return;
    const keepForLater = Math.min(words.length - index - 1, room - 1);
    base += word.slice(0, Math.min(word.length, room - keepForLater));
  });
  if (words.length === 0) base = 'INGRD';
  base = base.padEnd(SKU_LENGTH, 'X');

  const taken = new Set(Array.from(takenSkus, (sku) => sku.trim().toUpperCase()));
  if (!taken.has(base)) return base;
  for (let position = SKU_LENGTH - 1; position >= 1; position -= 1) {
    for (const letter of ALPHABET) {
      const candidate = base.slice(0, position) + letter + base.slice(position + 1);
      if (!taken.has(candidate)) return candidate;
    }
  }
  return base;
}

/** Longest Rupiah amount the cost field takes (just under a trillion). */
export const RUPIAH_INPUT_MAX_DIGITS = 12;

/** Keeps only the digits of a typed Rupiah amount, without leading zeros: "Rp 1.250.000" -> "1250000". */
export function cleanRupiahInput(value: string): string {
  const digits = value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  return digits.slice(0, RUPIAH_INPUT_MAX_DIGITS);
}

/** Shows the digits with Indonesian thousand dots while the owner types: "1250000" -> "1.250.000". */
export function formatRupiahInput(digits: string): string {
  if (!digits) return '';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** From this many ingredients up, the stock-in form offers a search box above the list. */
export const STOCK_IN_SEARCH_FROM = 8;

/**
 * Ingredients that match a search by name or SKU, ignoring case and accents.
 * The selected ingredient always stays in the list, so the choice never jumps on its own.
 */
export function filterIngredientChoices<T extends { id: string; name: string; sku: string }>(
  items: T[],
  query: string,
  selectedId: string,
): T[] {
  const fold = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const needle = fold(query.trim());
  if (!needle) return items;
  return items.filter(
    (item) =>
      item.id === selectedId || fold(item.name).includes(needle) || fold(item.sku).includes(needle),
  );
}
