import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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

export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (path !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  return db;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = txDepth.get(db) ?? 0;
  if (depth === 0) {
    db.exec('BEGIN IMMEDIATE;');
    txDepth.set(db, 1);
    pendingAfterCommit.delete(db);
    let committed = false;
    let callbacks: Array<() => void> = [];
    let result!: T;
    try {
      result = fn();
      db.exec('COMMIT;');
      committed = true;
      callbacks = pendingAfterCommit.get(db) ?? [];
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure so original error propagates.
      }
      throw err;
    } finally {
      pendingAfterCommit.delete(db);
      txDepth.set(db, 0);
    }

    if (committed && callbacks.length > 0) {
      for (const cb of callbacks) {
        try {
          cb();
        } catch {
          // Post-commit side effects must not fail an already-committed transaction.
        }
      }
    }
    return result;
  }

  const savepoint = `sp_${depth}`;
  const startLen = pendingAfterCommit.get(db)?.length ?? 0;
  db.exec(`SAVEPOINT ${savepoint};`);
  txDepth.set(db, depth + 1);
  try {
    const result = fn();
    db.exec(`RELEASE SAVEPOINT ${savepoint};`);
    return result;
  } catch (err) {
    const currentQueue = pendingAfterCommit.get(db);
    if (currentQueue) {
      currentQueue.length = startLen;
    }
    try {
      db.exec(`ROLLBACK TO SAVEPOINT ${savepoint};`);
      db.exec(`RELEASE SAVEPOINT ${savepoint};`);
    } catch {
      // Ignore savepoint rollback failure so original error propagates.
    }
    throw err;
  } finally {
    txDepth.set(db, depth);
  }
}
