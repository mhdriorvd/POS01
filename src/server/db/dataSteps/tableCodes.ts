import type { DatabaseSync } from 'node:sqlite';
import { formatTableCode, suggestTableCodePrefix } from '../../../shared/tableCodes';

interface AreaRow {
  id: string;
  outlet_id: string;
  name: string;
  code_prefix: string | null;
}

interface AreaTableRow {
  id: string;
  outlet_id: string;
  area_id: string;
  label: string;
  created_at: string;
}

/** "Meja 2" comes before "Meja 10": the numbers in a label are compared as numbers. */
const labelOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function compareTables(a: AreaTableRow, b: AreaTableRow): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  const byLabel = labelOrder.compare(a.label, b.label);
  if (byLabel !== 0) return byLabel;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * The one-time step of migration 014 (it runs inside the migration's transaction, so a failure leaves
 * the database as it was): gives every area a code prefix, then recodes every table of an area as
 * `<PREFIX>-01`, `-02`, ... in the order the tables were made (then by label with numbers read as
 * numbers, then by id).
 *
 * Areas are taken A to Z within an outlet, so the prefix that collides is settled the same way each
 * time. A table that matches no area (a blank one from long ago) keeps its code; a new code that equals
 * the code of such a table is skipped, so the unique (outlet, code) key cannot trip. The recode is
 * written in two passes, first to throwaway codes and then to the final ones, because the codes are
 * swapped around (an old `IND-02` may become `IND-01`) and a unique key is checked row by row.
 *
 * The QR tokens are not touched: only the address on the sticker changes, not the secret in it.
 */
export function assignTableCodes(db: DatabaseSync): void {
  const areas = db
    .prepare(
      `SELECT id, outlet_id, name, code_prefix FROM table_areas
       ORDER BY outlet_id, name COLLATE NOCASE, name, id`,
    )
    .all() as unknown as AreaRow[];

  const takenPrefixes = new Map<string, Set<string>>();
  const takenOf = (outletId: string): Set<string> => {
    let taken = takenPrefixes.get(outletId);
    if (!taken) {
      taken = new Set();
      takenPrefixes.set(outletId, taken);
    }
    return taken;
  };
  for (const area of areas) {
    if (area.code_prefix) takenOf(area.outlet_id).add(area.code_prefix);
  }

  const savePrefix = db.prepare('UPDATE table_areas SET code_prefix = ? WHERE id = ?');
  const prefixOfArea = new Map<string, string>();
  for (const area of areas) {
    let prefix = area.code_prefix;
    if (!prefix) {
      const taken = takenOf(area.outlet_id);
      prefix = suggestTableCodePrefix(area.name, taken);
      taken.add(prefix);
      savePrefix.run(prefix, area.id);
    }
    prefixOfArea.set(area.id, prefix);
  }

  // The tables of each area, matched the way the area's table count is: by name, letter case ignored.
  const areaTables = db
    .prepare(
      `SELECT t.id, t.outlet_id, a.id AS area_id, t.label, t.created_at
       FROM tables t
       JOIN table_areas a ON a.outlet_id = t.outlet_id AND a.name = t.area COLLATE NOCASE`,
    )
    .all() as unknown as AreaTableRow[];

  const reserved = new Map<string, Set<string>>();
  const untouched = db
    .prepare(
      `SELECT t.outlet_id, t.code FROM tables t
       WHERE NOT EXISTS (
         SELECT 1 FROM table_areas a WHERE a.outlet_id = t.outlet_id AND a.name = t.area COLLATE NOCASE
       )`,
    )
    .all() as unknown as Array<{ outlet_id: string; code: string }>;
  for (const row of untouched) {
    let codes = reserved.get(row.outlet_id);
    if (!codes) {
      codes = new Set();
      reserved.set(row.outlet_id, codes);
    }
    codes.add(row.code.toUpperCase());
  }

  const byArea = new Map<string, AreaTableRow[]>();
  for (const table of areaTables) {
    const group = byArea.get(table.area_id);
    if (group) group.push(table);
    else byArea.set(table.area_id, [table]);
  }

  const finalCodes: Array<{ id: string; code: string }> = [];
  for (const [areaId, group] of byArea) {
    const prefix = prefixOfArea.get(areaId);
    if (!prefix) continue;
    group.sort(compareTables);
    let n = 0;
    for (const table of group) {
      let code: string;
      do {
        n += 1;
        code = formatTableCode(prefix, n);
      } while (reserved.get(table.outlet_id)?.has(code));
      finalCodes.push({ id: table.id, code });
    }
  }

  const setCode = db.prepare('UPDATE tables SET code = ? WHERE id = ?');
  for (const { id } of finalCodes) setCode.run(`~recode~${id}`, id);
  for (const { id, code } of finalCodes) setCode.run(code, id);
}
