/**
 * Table codes are made from the area, like an ingredient SKU (owner 2026-12-31): the area's three
 * letter prefix, a hyphen and the table's number, as in `IND-01` for the first table of Indoor.
 * The prefix is fixed when the area is made and never follows a rename; the number only goes up, so a
 * deleted table's code is never given to another table. The code is part of the QR address, so a code
 * that has been printed must stay the same for as long as the table lives.
 */

/** How many letters a prefix has. */
export const TABLE_CODE_PREFIX_LENGTH = 3;
/** The prefix of an area whose name has no letters at all. */
export const FALLBACK_TABLE_CODE_PREFIX = 'TBL';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * The prefix the area name suggests, always 3 letters A-Z. The first word gets as many letters as it
 * can while leaving one for each later word ("Indoor" -> IND, "Teras Atas" -> TEA, "Area VIP Lantai" ->
 * AVL); a short name is padded with X ("Lt" -> LTX). Digits and marks are dropped and accents are
 * stripped ("Lantai 2" -> LAN); a name with no letters gives TBL.
 *
 * `takenPrefixes` are the prefixes the outlet's other areas already hold. A taken prefix changes its
 * last letter A to Z, then the one before it (IND -> INA, INB, ... then IAD, IBD, ...), the way
 * suggestSku does for ingredients. If even that is used up, the first free prefix in A to Z order is
 * taken, so a free prefix is always found.
 */
export function suggestTableCodePrefix(name: string, takenPrefixes: Iterable<string>): string {
  const words = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter(Boolean);
  let base = '';
  words.forEach((word, index) => {
    const room = TABLE_CODE_PREFIX_LENGTH - base.length;
    if (room <= 0) return;
    const keepForLater = Math.min(words.length - index - 1, room - 1);
    base += word.slice(0, Math.min(word.length, room - keepForLater));
  });
  if (words.length === 0) base = FALLBACK_TABLE_CODE_PREFIX;
  base = base.padEnd(TABLE_CODE_PREFIX_LENGTH, 'X');

  const taken = new Set(Array.from(takenPrefixes, (prefix) => prefix.trim().toUpperCase()));
  if (!taken.has(base)) return base;
  for (let position = TABLE_CODE_PREFIX_LENGTH - 1; position >= 1; position -= 1) {
    for (const letter of ALPHABET) {
      const candidate = base.slice(0, position) + letter + base.slice(position + 1);
      if (!taken.has(candidate)) return candidate;
    }
  }
  for (const first of ALPHABET) {
    for (const second of ALPHABET) {
      for (const third of ALPHABET) {
        const candidate = first + second + third;
        if (!taken.has(candidate)) return candidate;
      }
    }
  }
  return base;
}

/** `IND-01`: the prefix, a hyphen and the number with at least two digits (`IND-99`, then `IND-100`). */
export function formatTableCode(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(2, '0')}`;
}

/** The number in a code of this prefix (`IND-07` -> 7), or null when the code is not one of its codes. */
export function tableCodeNumber(code: string, prefix: string): number | null {
  const head = `${prefix.toUpperCase()}-`;
  const upper = code.trim().toUpperCase();
  if (!upper.startsWith(head)) return null;
  const digits = upper.slice(head.length);
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

/** The number a new table of this prefix gets: one more than the highest number ever used, deleted tables included. */
export function nextTableCodeNumber(prefix: string, usedCodes: Iterable<string>): number {
  let highest = 0;
  for (const code of usedCodes) {
    const n = tableCodeNumber(code, prefix);
    if (n !== null && n > highest) highest = n;
  }
  return highest + 1;
}
