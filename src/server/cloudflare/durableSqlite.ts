import type { DatabaseSync } from 'node:sqlite';

/** The parts of a Durable Object's `ctx.storage.sql` the adapter uses. */
export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

/** The part of a Durable Object's `ctx.storage` that runs a transaction. */
export interface TransactionRunner {
  transactionSync<T>(fn: () => T): T;
}

/** node:sqlite hands BLOBs back as Uint8Array; the Durable Object hands back ArrayBuffer. */
function normalizeRow(row: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!row) return row;
  for (const key of Object.keys(row)) {
    const value = row[key];
    if (value instanceof ArrayBuffer) row[key] = new Uint8Array(value);
  }
  return row;
}

/** The Durable Object stores BLOBs from ArrayBuffer; the services pass Uint8Array, as node:sqlite takes. */
function toBinding(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }
  return value;
}

class DurableStatement {
  constructor(
    private readonly sql: SqlStorageLike,
    private readonly query: string,
  ) {}

  private run_(params: unknown[]): Record<string, unknown>[] {
    return this.sql.exec(this.query, ...params.map(toBinding)).toArray();
  }

  get(...params: unknown[]): Record<string, unknown> | undefined {
    return normalizeRow(this.run_(params)[0]);
  }

  all(...params: unknown[]): Record<string, unknown>[] {
    return this.run_(params).map((row) => normalizeRow(row) as Record<string, unknown>);
  }

  /**
   * `rowsWritten` also counts index rows, so the real row count comes from SQLite's own changes(),
   * which the services check (for example "exactly one coupon use was recorded").
   */
  run(...params: unknown[]): { changes: number; lastInsertRowid: number } {
    this.run_(params);
    const counts = this.sql.exec('SELECT changes() AS changes, last_insert_rowid() AS id').toArray()[0];
    return { changes: Number(counts?.changes ?? 0), lastInsertRowid: Number(counts?.id ?? 0) };
  }
}

/**
 * The Durable Object's SQLite dressed as the slice of node:sqlite's DatabaseSync the server uses
 * (prepare → get/all/run, exec, close), so every service runs unchanged. Transactions go through
 * `runInTransaction`, because the Durable Object refuses BEGIN and SAVEPOINT (see db/transaction.ts).
 */
export class DurableSqliteDb {
  constructor(
    private readonly sql: SqlStorageLike,
    private readonly storage: TransactionRunner,
  ) {}

  prepare(query: string): DurableStatement {
    return new DurableStatement(this.sql, query);
  }

  exec(query: string): void {
    this.sql.exec(query).toArray();
  }

  /** The Durable Object owns the database's lifetime. */
  close(): void {}

  runInTransaction<T>(fn: () => T): T {
    return this.storage.transactionSync(fn);
  }

  /** The services are typed against node:sqlite; this object covers every call they make. */
  asDatabase(): DatabaseSync {
    return this as unknown as DatabaseSync;
  }
}
