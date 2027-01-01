import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from './transaction';
import { assignTableCodes } from './dataSteps/tableCodes';

/** Work a migration needs that SQL cannot do. It runs once, right after the migration's SQL. */
export type DataStep = (db: DatabaseSync) => void;

/** Data steps by the file name of the migration they belong to. */
export type DataSteps = Readonly<Record<string, DataStep>>;

export const DATA_STEPS: DataSteps = {
  '014_table_codes.sql': assignTableCodes,
};

/** One migration file: its name (which sets the order) and its SQL. */
export interface Migration {
  filename: string;
  sql: string;
}

/**
 * Applies every migration that has not run yet, in file name order. A migration is one transaction:
 * its SQL, its data step (if it has one) and the row that records it, so a failure in any of them leaves
 * the database as it was and the migration is tried again at the next start. Reads no files, so the
 * Cloudflare Worker can hand it the SQL bundled into its code.
 */
export function applyMigrations(
  db: DatabaseSync,
  migrations: readonly Migration[],
  dataSteps: DataSteps = DATA_STEPS,
): void {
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

  const ordered = [...migrations].sort((a, b) => a.filename.localeCompare(b.filename));
  for (const { filename, sql } of ordered) {
    if (applied.has(filename)) {
      continue;
    }
    withTransaction(db, () => {
      db.exec(sql);
      dataSteps[filename]?.(db);
      db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
    });
  }
}
