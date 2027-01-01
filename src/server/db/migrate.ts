import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { DATA_STEPS, applyMigrations, type DataSteps } from './applyMigrations';

export { DATA_STEPS, type DataStep, type DataSteps } from './applyMigrations';

export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations', import.meta.url));

/** The migration file names in the migrations folder, in the order they apply. */
export function migrationFileNames(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
}

/** Applies the migration files from the migrations folder that have not run yet (Node server). */
export function runMigrations(db: DatabaseSync, dataSteps: DataSteps = DATA_STEPS): void {
  const migrations = migrationFileNames().map((filename) => ({
    filename,
    sql: readFileSync(join(MIGRATIONS_DIR, filename), 'utf8'),
  }));
  applyMigrations(db, migrations, dataSteps);
}
