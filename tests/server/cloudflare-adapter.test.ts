import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { DurableSqliteDb, type SqlStorageLike, type TransactionRunner } from '../../src/server/cloudflare/durableSqlite';
import { PHOTO_PART_BYTES, createSqlPhotoStorage } from '../../src/server/cloudflare/sqlPhotoStorage';
import { applyMigrations } from '../../src/server/db/applyMigrations';
import { openDb } from '../../src/server/db/client';
import { MIGRATIONS_DIR, migrationFileNames } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { afterCommit, withTransaction } from '../../src/server/db/transaction';

/**
 * A stand-in for a Durable Object's storage, built on node:sqlite, that keeps the differences the
 * adapter must cover: BEGIN and SAVEPOINT are refused, BLOBs come back as ArrayBuffer and must go in
 * as ArrayBuffer, and transactions run through transactionSync.
 */
function fakeDurableStorage() {
  const raw = openDb(':memory:');
  const statements: string[] = [];
  let depth = 0;
  const sql: SqlStorageLike = {
    exec(query, ...bindings) {
      statements.push(query);
      if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(query)) {
        throw new Error('To execute a transaction, please use the state.storage.transactionSync() API.');
      }
      for (const value of bindings) {
        if (value instanceof Uint8Array) throw new Error('A Durable Object binds BLOBs from ArrayBuffer.');
      }
      const args = bindings.map((value) => (value instanceof ArrayBuffer ? new Uint8Array(value) : value));
      const isQuery = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(query) || /\bRETURNING\b/i.test(query);
      if (args.length === 0 && !isQuery) {
        raw.exec(query);
        return { toArray: () => [] };
      }
      const rows = raw.prepare(query).all(...(args as never[])) as Record<string, unknown>[];
      for (const row of rows) {
        for (const key of Object.keys(row)) {
          const value = row[key];
          if (value instanceof Uint8Array) row[key] = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
        }
      }
      return { toArray: () => rows };
    },
  };
  const storage: TransactionRunner = {
    transactionSync(fn) {
      const name = `fake_${depth}`;
      raw.exec(depth === 0 ? 'BEGIN' : `SAVEPOINT ${name}`);
      depth += 1;
      try {
        const result = fn();
        raw.exec(depth === 1 ? 'COMMIT' : `RELEASE ${name}`);
        return result;
      } catch (err) {
        raw.exec(depth === 1 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
        throw err;
      } finally {
        depth -= 1;
      }
    },
  };
  const db = new DurableSqliteDb(sql, storage).asDatabase();
  return { db, statements };
}

function nodeMigrations() {
  return migrationFileNames().map((filename) => ({
    filename,
    sql: readFileSync(join(MIGRATIONS_DIR, filename), 'utf8'),
  }));
}

function names(db: DatabaseSync): string[] {
  return (db.prepare('SELECT name FROM t ORDER BY name').all() as Array<{ name: string }>).map((r) => r.name);
}

describe('Durable Object SQLite adapter', () => {
  it('runs transactions through transactionSync, undoing only a failed nested part', () => {
    const { db, statements } = fakeDurableStorage();
    db.exec('CREATE TABLE t (name TEXT PRIMARY KEY)');
    const committed: string[] = [];

    withTransaction(db, () => {
      db.prepare('INSERT INTO t (name) VALUES (?)').run('outer');
      afterCommit(db, () => committed.push('outer'));
      expect(() =>
        withTransaction(db, () => {
          db.prepare('INSERT INTO t (name) VALUES (?)').run('inner');
          afterCommit(db, () => committed.push('inner'));
          throw new Error('inner failed');
        }),
      ).toThrow('inner failed');
      expect(committed).toEqual([]);
    });
    expect(names(db)).toEqual(['outer']);
    expect(committed).toEqual(['outer']);

    expect(() =>
      withTransaction(db, () => {
        db.prepare('INSERT INTO t (name) VALUES (?)').run('lost');
        throw new Error('outer failed');
      }),
    ).toThrow('outer failed');
    expect(names(db)).toEqual(['outer']);
    expect(statements.some((s) => /^\s*(BEGIN|SAVEPOINT)/i.test(s))).toBe(false);
  });

  it('reports changed rows, not index writes, and reads missing rows as undefined', () => {
    const { db } = fakeDurableStorage();
    db.exec('CREATE TABLE t (name TEXT PRIMARY KEY, n INTEGER); CREATE INDEX t_n ON t (n);');
    const insert = db.prepare('INSERT INTO t (name, n) VALUES (?, ?)');
    insert.run('a', 1);
    insert.run('b', 1);
    expect(db.prepare('UPDATE t SET n = n + 1 WHERE n = ?').run(1).changes).toBe(2);
    expect(db.prepare('UPDATE t SET n = 0 WHERE name = ?').run('zz').changes).toBe(0);
    expect(db.prepare('SELECT * FROM t WHERE name = ?').get('zz')).toBeUndefined();
    expect(db.prepare('SELECT name, n FROM t ORDER BY name').all()).toEqual([
      { name: 'a', n: 2 },
      { name: 'b', n: 2 },
    ]);
  });

  it('stores and returns BLOBs as Uint8Array', () => {
    const { db } = fakeDurableStorage();
    db.exec('CREATE TABLE b (id TEXT PRIMARY KEY, bytes BLOB)');
    db.prepare('INSERT INTO b (id, bytes) VALUES (?, ?)').run('x', new Uint8Array([1, 2, 3]).subarray(1));
    const row = db.prepare('SELECT bytes FROM b WHERE id = ?').get('x') as { bytes: Uint8Array };
    expect(row.bytes).toBeInstanceOf(Uint8Array);
    expect([...row.bytes]).toEqual([2, 3]);
  });

  it('serves the POS01 API: migrations, first owner, login and a photo larger than one stored part', async () => {
    const { db } = fakeDurableStorage();
    applyMigrations(db, nodeMigrations());
    applyMigrations(db, nodeMigrations());
    seedDefaultOutlet(db, { ownerEmail: 'owner@kafe.local', ownerPassword: 'password123', ownerPin: '1234' });
    const app = createApp(db, undefined, { photos: createSqlPhotoStorage(db) });

    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@kafe.local', password: 'password123' }),
    });
    expect(login.status).toBe(200);
    const { token } = (await login.json()) as { token: string };
    const auth = { Authorization: `Bearer ${token}` };
    expect((await app.request('/api/catalog', { headers: auth })).status).toBe(200);

    const jpeg = new Uint8Array(PHOTO_PART_BYTES * 2 + 123);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    for (let i = 4; i < jpeg.length; i += 1) jpeg[i] = i % 251;
    const form = new FormData();
    form.append('photo', new File([jpeg], 'menu.jpg', { type: 'image/jpeg' }));
    const upload = await app.request('/api/catalog/menu-photos', { method: 'POST', headers: auth, body: form });
    expect(upload.status).toBe(201);
    const { imageUrl } = (await upload.json()) as { imageUrl: string };
    expect(db.prepare('SELECT COUNT(*) AS n FROM photo_file_parts').get()).toEqual({ n: 3 });

    const photo = await app.request(imageUrl);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('Content-Type')).toBe('image/jpeg');
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(jpeg);
  });
});

describe('SQL photo storage', () => {
  it('replaces, reads and removes photos, and reads a missing one as null', () => {
    const { db } = fakeDurableStorage();
    const photos = createSqlPhotoStorage(db);
    photos.write('menu', 'a.jpg', new Uint8Array([1, 2]));
    photos.write('menu', 'a.jpg', new Uint8Array([3]));
    photos.write('qris', 'a.jpg', new Uint8Array([]));
    expect([...(photos.read('menu', 'a.jpg') ?? [])]).toEqual([3]);
    expect(photos.read('qris', 'a.jpg')).toEqual(new Uint8Array([]));
    expect(photos.read('menu', 'b.jpg')).toBeNull();
    photos.remove('menu', ['a.jpg', 'gone.jpg']);
    expect(photos.read('menu', 'a.jpg')).toBeNull();
  });
});

describe('Worker migrations', () => {
  it('bundles every migration file, in order', () => {
    const source = readFileSync(join(process.cwd(), 'src/server/cloudflare/migrations.ts'), 'utf8');
    const imported = [...source.matchAll(/from '\.\.\/db\/migrations\/([^']+\.sql)'/g)].map((m) => m[1]);
    const listed = [...source.matchAll(/filename: '([^']+\.sql)'/g)].map((m) => m[1]);
    expect(imported).toEqual(migrationFileNames());
    expect(listed).toEqual(migrationFileNames());
  });
});
