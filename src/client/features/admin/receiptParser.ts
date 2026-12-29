/**
 * Turns the text read from a shop receipt into purchase lines, and guesses which ingredient each
 * line is. Pure functions: the receipt reader (Tesseract) lives in receiptOcr.ts. Reading is never
 * perfect, so the stock-in screen always lets the owner check and fix every line before saving.
 */

export interface ReceiptLineDraft {
  key: string;
  rawText: string;
  name: string;
  qty: number;
  totalRp: number;
}

/** Totals, tax, payment, and change lines: never items. */
const SKIP_LINE =
  /^(sub\s*total|grand\s*total|total|ppn|pajak|tax|diskon|discount|tunai|cash|kembali|kembalian|change|debit|kredit|credit|qris|bayar|jumlah\s+item|terima\s+kasih|thank)\b/i;

/** The last amount on the line: 234.000, 1,050,000, or 52000. */
const PRICE_AT_END = /(\d{1,3}(?:[.,]\d{3})+|\d{4,}|\d{3})\s*$/;

/** A line holding only "count x unit price  total", printed under the item name. */
const QTY_PRICE_LINE = /^(\d+(?:[.,]\d+)?)\s*[xX@]\s*[\d.,]+\s+(\d{1,3}(?:[.,]\d{3})+|\d{3,})$/;

/** "2X" / "2 x" or "x3" inside an item line. Pack sizes such as 1KG or 500ML are left alone. */
const QTY_BEFORE_X = /(?:^|\s)(\d+)\s*[xX](?=\s|$)/;
const QTY_AFTER_X = /(?:^|\s)[xX]\s*(\d+)(?=\s|$)/;

const MIN_PRICE_RP = 100;

function toRupiah(amount: string): number {
  return Number(amount.replace(/[.,]/g, ''));
}

function toQty(value: string): number {
  return Number(value.replace(',', '.'));
}

export function parseReceiptText(text: string): ReceiptLineDraft[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const drafts: Omit<ReceiptLineDraft, 'key'>[] = [];
  let pendingName = '';

  for (const line of lines) {
    if (SKIP_LINE.test(line)) {
      pendingName = '';
      continue;
    }

    const qtyLine = QTY_PRICE_LINE.exec(line);
    if (qtyLine) {
      const totalRp = toRupiah(qtyLine[2]);
      if (pendingName && totalRp >= MIN_PRICE_RP) {
        drafts.push({
          rawText: `${pendingName} ${line}`,
          name: pendingName,
          qty: toQty(qtyLine[1]),
          totalRp,
        });
      }
      pendingName = '';
      continue;
    }

    const price = PRICE_AT_END.exec(line);
    const totalRp = price ? toRupiah(price[1]) : 0;
    if (!price || totalRp < MIN_PRICE_RP) {
      // A name on its own line; its count and price may follow on the next line
      pendingName = line;
      continue;
    }

    let rest = line.slice(0, price.index).trim();
    let qty = 1;
    const qtyMatch = QTY_BEFORE_X.exec(rest) ?? QTY_AFTER_X.exec(rest);
    if (qtyMatch) {
      qty = toQty(qtyMatch[1]);
      rest = `${rest.slice(0, qtyMatch.index)} ${rest.slice(qtyMatch.index + qtyMatch[0].length)}`;
    }
    const name = rest.replace(/[@\-:]+$/, '').replace(/\s+/g, ' ').trim();
    pendingName = '';
    if (!name) continue;
    drafts.push({ rawText: line, name, qty, totalRp });
  }

  return drafts.map((draft, index) => ({ key: `line-${index + 1}`, ...draft }));
}

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function words(value: string): string[] {
  return (fold(value).match(/[a-z]+/g) ?? []).filter((word) => word.length >= 3);
}

/**
 * The ingredient a receipt line most likely is: an SKU written on the receipt wins; otherwise
 * the ingredient with the largest share of its name's words on the line, if at least half.
 */
export function matchIngredient(
  name: string,
  ingredients: { id: string; name: string; sku: string }[],
): string | null {
  const lineWords = new Set(words(name));
  if (lineWords.size === 0) return null;

  const bySku = ingredients.find((item) => lineWords.has(fold(item.sku)));
  if (bySku) return bySku.id;

  let best: { id: string; score: number } | null = null;
  for (const item of ingredients) {
    const itemWords = words(item.name);
    if (itemWords.length === 0) continue;
    const found = itemWords.filter((word) => lineWords.has(word)).length;
    const score = found / itemWords.length;
    if (score >= 0.5 && (!best || score > best.score)) {
      best = { id: item.id, score };
    }
  }
  return best?.id ?? null;
}

/** One pack as printed in the item name (1L, 200ML, 1KG, 250 GR), in ml or gram. */
export interface PackSize {
  amount: number;
  unit: 'ml' | 'gram';
  /** For the hint under the quantity: "200 ml", "1 liter", "1 kg". */
  label: string;
}

const PACK_UNITS: Record<string, { unit: PackSize['unit']; factor: number; label: string }> = {
  ml: { unit: 'ml', factor: 1, label: 'ml' },
  mlt: { unit: 'ml', factor: 1, label: 'ml' },
  l: { unit: 'ml', factor: 1000, label: 'liter' },
  lt: { unit: 'ml', factor: 1000, label: 'liter' },
  ltr: { unit: 'ml', factor: 1000, label: 'liter' },
  liter: { unit: 'ml', factor: 1000, label: 'liter' },
  litre: { unit: 'ml', factor: 1000, label: 'liter' },
  g: { unit: 'gram', factor: 1, label: 'gram' },
  gr: { unit: 'gram', factor: 1, label: 'gram' },
  grm: { unit: 'gram', factor: 1, label: 'gram' },
  gram: { unit: 'gram', factor: 1, label: 'gram' },
  kg: { unit: 'gram', factor: 1000, label: 'kg' },
  kgs: { unit: 'gram', factor: 1000, label: 'kg' },
};

/** A number right before a unit, not glued to letters or other digits on its left. */
const PACK_SIZE =
  /(?:^|[^\d.,a-z])(\d+(?:[.,]\d+)?)\s?(litre|liter|ltr|mlt|ml|lt|l|kgs|kg|gram|grm|gr|g)(?![a-z])/gi;

const packNumber = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 });

/** The pack size in an item name, or null. The last one wins ("2 X 1L" reads 1 liter). */
export function readPackSize(name: string): PackSize | null {
  let found: PackSize | null = null;
  for (const match of name.matchAll(PACK_SIZE)) {
    const written = match[1];
    // "1.500" is a thousand separator; "1,5" and "1.5" are decimals
    const value = /[.,]\d{3}$/.test(written)
      ? Number(written.replace(/[.,]/g, ''))
      : Number(written.replace(',', '.'));
    const unit = PACK_UNITS[match[2].toLowerCase()];
    if (!unit || !Number.isFinite(value) || value <= 0) continue;
    found = {
      amount: Math.round(value * unit.factor * 1000) / 1000,
      unit: unit.unit,
      label: `${packNumber.format(value)} ${unit.label}`,
    };
  }
  return found;
}

function packUnitOf(baseUnit: string): PackSize['unit'] | null {
  const unit = baseUnit.trim().toLowerCase();
  if (unit === 'ml' || unit === 'mililiter' || unit === 'milliliter') return 'ml';
  if (unit === 'g' || unit === 'gr' || unit === 'gram' || unit === 'grams') return 'gram';
  return null;
}

export interface ReceiptQty {
  qty: number;
  mode: 'purchase' | 'base';
  /** applied: count x pack was used; mismatch: the pack unit does not fit the ingredient. */
  pack: 'none' | 'applied' | 'mismatch';
}

/**
 * How much a receipt line adds to an ingredient. "24 x 200ML" of an ingredient kept in ml is
 * 4.800 ml; "12 x 1L" stays 12 liter so the owner sees the unit they buy in. When the pack unit
 * does not fit the ingredient, the plain count is kept and the line is flagged for a check.
 */
export function receiptQtyFor(
  count: number,
  pack: PackSize | null,
  ingredient: { baseUnit: string; purchaseUnit: string; purchaseConversion: number } | undefined,
): ReceiptQty {
  if (!pack || !ingredient) return { qty: count, mode: 'purchase', pack: 'none' };
  if (packUnitOf(ingredient.baseUnit) !== pack.unit) {
    return { qty: count, mode: 'purchase', pack: 'mismatch' };
  }
  const totalBase = Math.round(count * pack.amount * 1000) / 1000;
  const conversion = ingredient.purchaseConversion > 0 ? ingredient.purchaseConversion : 1;
  if (pack.amount % conversion === 0) {
    return { qty: Math.round((totalBase / conversion) * 1000) / 1000, mode: 'purchase', pack: 'applied' };
  }
  return { qty: totalBase, mode: 'base', pack: 'applied' };
}
