import type { IngredientType } from '../../../shared/types';
import {
  INGREDIENT_CATEGORIES,
  INGREDIENT_CATEGORY_LABELS,
  type IngredientCategory,
} from '../../../shared/ingredientCategories';
import { formatWacPerUnit } from '../../lib/api';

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

/** Only active raw ingredients take a stock in. */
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

/**
 * Formats a typed quantity the Indonesian way while the owner types: thousand dots, a comma for decimals
 * (up to 3). Anything else, a minus sign included, is dropped: "12500" -> "12.500", "1250,5" -> "1.250,5".
 */
export function formatQtyInput(value: string): string {
  const kept = value.replace(/[^\d,]/g, '');
  const commaAt = kept.indexOf(',');
  const whole = (commaAt === -1 ? kept : kept.slice(0, commaAt)).replace(/^0+(?=\d)/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (commaAt === -1) return grouped;
  const decimals = kept.slice(commaAt + 1).replace(/,/g, '').slice(0, 3);
  return `${grouped || '0'},${decimals}`;
}

/** Reads a quantity typed with formatQtyInput back into a number: "1.250,5" -> 1250.5, "" -> null. */
export function parseQtyInput(value: string): number | null {
  const plain = value.replace(/\./g, '').replace(',', '.').trim();
  if (plain === '' || plain === '.') return null;
  const parsed = Number(plain);
  return Number.isFinite(parsed) ? parsed : null;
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

export type QtyUnitMode = 'purchase' | 'base';

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * A saved minimum stock (always in the base unit) as the form shows it: in the purchase unit
 * (2000 gram reads 2 kg) unless that needs more than 3 decimals, then in the base unit.
 */
export function minStockForForm(
  minStockBase: number,
  purchaseConversion: number,
  unitsDiffer: boolean,
): { value: string; mode: QtyUnitMode } {
  if (!unitsDiffer || !(purchaseConversion > 0)) {
    return { value: String(minStockBase), mode: 'base' };
  }
  const inPurchase = round3(minStockBase / purchaseConversion);
  if (round3(inPurchase * purchaseConversion) === round3(minStockBase)) {
    return { value: String(inPurchase), mode: 'purchase' };
  }
  return { value: String(minStockBase), mode: 'base' };
}

/** The typed minimum in base units, for saving. */
export function minStockToBase(
  value: number,
  mode: QtyUnitMode,
  purchaseConversion: number,
  unitsDiffer: boolean,
): number {
  return unitsDiffer && mode === 'purchase' ? round3(value * purchaseConversion) : value;
}

/** A purchase price this many times above (or below) the usual cost per unit gets a warning. */
/** True when an ingredient is bought in a bigger unit than its base unit (kg vs gram), so a unit choice makes sense. */
export function hasPurchaseUnit(item: {
  baseUnit: string;
  purchaseUnit: string;
  purchaseConversion: number;
}): boolean {
  return (
    item.purchaseUnit.trim() !== '' &&
    item.purchaseUnit !== item.baseUnit &&
    Number.isFinite(item.purchaseConversion) &&
    item.purchaseConversion > 0
  );
}

/** A counted amount typed in the purchase or base unit, turned into the base unit (3 decimals). */
export function countedToBase(value: number, mode: QtyUnitMode, purchaseConversion: number): number {
  const base = mode === 'purchase' ? value * purchaseConversion : value;
  return Math.round(base * 1000) / 1000;
}

export const UNUSUAL_COST_RATIO = 3;

/**
 * 'high' or 'low' when a purchase's cost per unit is far from the ingredient's usual (average)
 * cost: usually a zero too many or too few in the total. Null without a usual cost or when free.
 */
export function unusualUnitCost(unitCostMicros: number, usualWacMicros: number): 'high' | 'low' | null {
  if (!(usualWacMicros > 0) || !(unitCostMicros > 0)) return null;
  if (unitCostMicros >= usualWacMicros * UNUSUAL_COST_RATIO) return 'high';
  if (unitCostMicros * UNUSUAL_COST_RATIO <= usualWacMicros) return 'low';
  return null;
}

export function unusualCostMessage(
  kind: 'high' | 'low',
  unitCostMicros: number,
  usualWacMicros: number,
  baseUnit: string,
): string {
  const price = formatWacPerUnit(unitCostMicros, baseUnit);
  const usual = formatWacPerUnit(usualWacMicros, baseUnit);
  return kind === 'high'
    ? `${price} is more than ${UNUSUAL_COST_RATIO} times the usual ${usual}. Check the total cost.`
    : `${price} is less than a third of the usual ${usual}. Check the total cost.`;
}

/** Category filter on the stock lists: every ingredient, one category, or the ones with no category yet. */
export type CategoryFilter = 'ALL' | IngredientCategory | 'NONE';

export const NO_CATEGORY_LABEL = 'No category';

export function categoryLabel(category: IngredientCategory | null | undefined): string {
  return category ? INGREDIENT_CATEGORY_LABELS[category] : NO_CATEGORY_LABEL;
}

export function matchesCategory(
  item: { category?: IngredientCategory | null },
  filter: CategoryFilter,
): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'NONE') return !item.category;
  return item.category === filter;
}

function categoryRank(category: IngredientCategory | null | undefined): number {
  return category ? INGREDIENT_CATEGORIES.indexOf(category) : INGREDIENT_CATEGORIES.length;
}

/** Items in category order (Base first, no category last); the order inside a category is kept. */
export function sortByCategory<T extends { category?: IngredientCategory | null }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => categoryRank(a.item.category) - categoryRank(b.item.category) || a.index - b.index)
    .map(({ item }) => item);
}

export interface CategoryGroup<T> {
  category: IngredientCategory | null;
  label: string;
  items: T[];
}

/** Items split into category groups in category order. Empty groups are left out. */
export function groupByCategory<T extends { category?: IngredientCategory | null }>(
  items: T[],
): CategoryGroup<T>[] {
  const groups: CategoryGroup<T>[] = [];
  for (const item of sortByCategory(items)) {
    const category = item.category ?? null;
    const last = groups[groups.length - 1];
    if (last && last.category === category) {
      last.items.push(item);
    } else {
      groups.push({ category, label: categoryLabel(category), items: [item] });
    }
  }
  return groups;
}

export interface CategoryChip {
  filter: CategoryFilter;
  label: string;
  count: number;
}

/** Filter chips for a stock list: All, then each category that has items, then No category if any. */
export function categoryChips<T extends { category?: IngredientCategory | null }>(
  items: T[],
): CategoryChip[] {
  return [
    { filter: 'ALL', label: 'All', count: items.length },
    ...groupByCategory(items).map((group) => ({
      filter: (group.category ?? 'NONE') as CategoryFilter,
      label: group.label,
      count: group.items.length,
    })),
  ];
}
