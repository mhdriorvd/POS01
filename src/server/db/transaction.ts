import type { DatabaseSync } from 'node:sqlite';

/**
 * A database that runs its own transactions. The SQLite inside a Cloudflare Durable Object refuses
 * BEGIN and SAVEPOINT and offers a callback instead, which nests like a savepoint.
 */
export interface ManagedTransactions {
  runInTransaction<T>(fn: () => T): T;
}

function managedTransactions(db: DatabaseSync): ManagedTransactions | null {
  const candidate = db as unknown as Partial<ManagedTransactions>;
  return typeof candidate.runInTransaction === 'function' ? (candidate as ManagedTransactions) : null;
}

const txDepth = new WeakMap<DatabaseSync, number>();
const pendingAfterCommit = new WeakMap<DatabaseSync, Array<() => void>>();

export function afterCommit(db: DatabaseSync, fn: () => void): void {
  if ((txDepth.get(db) ?? 0) === 0) {
    fn();
    return;
  }
  let queue = pendingAfterCommit.get(db);
  if (!queue) {
    queue = [];
    pendingAfterCommit.set(db, queue);
  }
  queue.push(fn);
}

function nativeTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback failure so original error propagates.
    }
    throw err;
  }
}

function nativeSavepoint<T>(db: DatabaseSync, savepoint: string, fn: () => T): T {
  db.exec(`SAVEPOINT ${savepoint};`);
  try {
    const result = fn();
    db.exec(`RELEASE SAVEPOINT ${savepoint};`);
    return result;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO SAVEPOINT ${savepoint};`);
      db.exec(`RELEASE SAVEPOINT ${savepoint};`);
    } catch {
      // Ignore savepoint rollback failure so original error propagates.
    }
    throw err;
  }
}

/**
 * Runs `fn` in one transaction. A nested call becomes a savepoint, so its failure undoes only its
 * own work. `afterCommit` callbacks run once the outermost transaction has committed.
 */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const managed = managedTransactions(db);
  const depth = txDepth.get(db) ?? 0;
  if (depth === 0) {
    txDepth.set(db, 1);
    pendingAfterCommit.delete(db);
    let callbacks: Array<() => void> = [];
    let result!: T;
    try {
      result = managed ? managed.runInTransaction(fn) : nativeTransaction(db, fn);
      callbacks = pendingAfterCommit.get(db) ?? [];
    } finally {
      pendingAfterCommit.delete(db);
      txDepth.set(db, 0);
    }

    for (const cb of callbacks) {
      try {
        cb();
      } catch {
        // Post-commit side effects must not fail an already-committed transaction.
      }
    }
    return result;
  }

  const startLen = pendingAfterCommit.get(db)?.length ?? 0;
  txDepth.set(db, depth + 1);
  try {
    return managed ? managed.runInTransaction(fn) : nativeSavepoint(db, `sp_${depth}`, fn);
  } catch (err) {
    const currentQueue = pendingAfterCommit.get(db);
    if (currentQueue) {
      currentQueue.length = startLen;
    }
    throw err;
  } finally {
    txDepth.set(db, depth);
  }
}
