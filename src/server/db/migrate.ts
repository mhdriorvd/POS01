import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { withTransaction } from './client';
import { assignTableCodes } from './dataSteps/tableCodes';

const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations', import.meta.url));

/** Work a migration needs that SQL cannot do. It runs once, right after the migration's SQL. */
export type DataStep = (db: DatabaseSync) => void;

/** Data steps by the file name of the migration they belong to. */
export type DataSteps = Readonly<Record<string, DataStep>>;

export const DATA_STEPS: DataSteps = {
  '014_table_codes.sql': assignTableCodes,
};

/**
 * Applies every migration file that has not run yet, in file name order. A migration is one transaction:
 * its SQL, its data step (if it has one) and the row that records it, so a failure in any of them leaves
 * the database as it was and the migration is tried again at the next start.
 */
export function runMigrations(db: DatabaseSync, dataSteps: DataSteps = DATA_STEPS): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      filename TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied = new Set(
    (
      db.prepare('SELECT filename FROM _migrations').all() as {
        filename: string;
      }[]
    ).map((row) => row.filename),
  );

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  for (const filename of files) {
    if (applied.has(filename)) {
      continue;
    }
    const sql = readFileSync(join(MIGRATIONS_DIR, filename), 'utf8');
    withTransaction(db, () => {
      db.exec(sql);
      dataSteps[filename]?.(db);
      db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
    });
  }
}
