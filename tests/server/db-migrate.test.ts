import { describe, it, expect } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, withTransaction } from '../../src/server/db/client';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { hashSecret, verifySecret } from '../../src/server/lib/crypto';
import { createApp } from '../../src/server/app';

const REQUIRED_TABLES = [
  'outlets',
  'users',
  'sessions',
  'shifts',
  'cash_movements',
  'tables',
  'categories',
  'products',
  'product_channel_prices',
  'combo_items',
  'variant_groups',
  'variants',
  'delivery_channels',
  'ingredients',
  'sub_recipe_formulas',
  'batch_productions',
  'product_recipes',
  'variant_recipe_rules',
  'stock_movements',
  'stock_opnames',
  'coupons',
  'coupon_usages',
  'order_type_tax_rules',
  'orders',
  'order_items',
  'order_item_variants',
  'payments',
  'refunds',
  'kds_tickets',
  'print_jobs',
  'stock_in_receipts',
  'stock_in_photos',
  'table_areas',
] as const;

describe('Database migrations and seed', () => {
  it('applies 001_initial.sql idempotently with all PRD tables containing outlet_id', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    runMigrations(db); // idempotent second run

    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all() as { name: string }[]
    ).map((r) => r.name);

    for (const required of REQUIRED_TABLES) {
      expect(tables).toContain(required);
      if (required !== 'outlets') {
        const cols = (
          db.prepare(`PRAGMA table_info(${required})`).all() as {
            name: string;
          }[]
        ).map((c) => c.name);
        expect(cols).toContain('outlet_id');
      }
    }

    const outletCols = (
      db.prepare('PRAGMA table_info(outlets)').all() as { name: string }[]
    ).map((c) => c.name);
    for (const col of [
      'static_qris_url',
      'demo_payment_enabled',
      'kds_sla_warn_min',
      'kds_sla_critical_min',
      'printer_config_json',
      'language',
    ]) {
      expect(outletCols).toContain(col);
    }

    const ingredientCols = (
      db.prepare('PRAGMA table_info(ingredients)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(ingredientCols).toContain('wac_cost_micros');
    expect(ingredientCols).toContain('sub_recipe_yield_qty');

    const formulaCols = (
      db.prepare('PRAGMA table_info(sub_recipe_formulas)').all() as {
        name: string;
      }[]
    ).map((c) => c.name);
    expect(formulaCols).not.toContain('batch_yield_qty');

    const orderCols = (
      db.prepare('PRAGMA table_info(orders)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(orderCols).toContain('tracking_token_hash');

    const productCols = (
      db.prepare('PRAGMA table_info(products)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(productCols).toContain('highlight');
    const colsOf = (table: string) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    expect(colsOf('categories')).toContain('is_addon');
    expect(colsOf('variant_groups')).toContain('addon_category_id');
    expect(colsOf('variants')).toContain('addon_product_id');
    expect(colsOf('categories')).toContain('addon_kind');
    expect(colsOf('variant_groups')).toContain('addon_target_ingredient_id');
    expect(tables).not.toContain('product_favorites');

    const migrationCount = (
      db.prepare('SELECT COUNT(*) as c FROM _migrations').get() as { c: number }
    ).c;
    expect(migrationCount).toBe(16);

    expect(orderCols).toContain('stand_number');
    const standCountCol = (
      db.prepare('PRAGMA table_info(outlets)').all() as {
        name: string;
        dflt_value: string | null;
        notnull: number;
      }[]
    ).find((c) => c.name === 'stand_count');
    expect(standCountCol).toBeDefined();
    expect(standCountCol?.dflt_value).toBe('30');
    expect(standCountCol?.notnull).toBe(1);

    db.close();
  });

  it('backfills one area per distinct table area of a database at 012, ordered by name', () => {
    const migrationsDir = fileURLToPath(new URL('../../src/server/db/migrations', import.meta.url));
    const db = openDb(':memory:');
    db.exec(`CREATE TABLE _migrations (filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));`);
    const before = readdirSync(migrationsDir)
      .filter((filename) => filename.endsWith('.sql') && filename < '013')
      .sort();
    expect(before).toHaveLength(12);
    for (const filename of before) {
      db.exec(readFileSync(join(migrationsDir, filename), 'utf8'));
      db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
    }
    db.prepare("INSERT INTO outlets (id, name) VALUES ('o1', 'Azhariv Coffee')").run();
    db.prepare("INSERT INTO outlets (id, name) VALUES ('o2', 'Azhariv Dua')").run();
    db.prepare("INSERT INTO outlets (id, name) VALUES ('o3', 'Azhariv Tiga')").run();
    const insertTable = db.prepare(
      'INSERT INTO tables (id, outlet_id, area, code, label, qr_token) VALUES (?, ?, ?, ?, ?, ?)',
    );
    let n = 0;
    const addTable = (outlet: string, area: string) => {
      n += 1;
      insertTable.run(`t${n}`, outlet, area, `c${n}`, `Table ${n}`, `tok${n}`);
    };
    // o1: Teras twice, Indoor in two spellings, Outdoor with stray spaces.
    for (const area of ['Teras', 'Teras', 'Indoor', 'indoor', '  Outdoor  ']) addTable('o1', area);
    addTable('o2', 'Teras');
    // o3 has no tables, so it gets no areas.

    // sort_order is read with 013 as the last migration applied: 015 drops the column.
    const file013 = '013_table_areas.sql';
    db.exec(readFileSync(join(migrationsDir, file013), 'utf8'));
    db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(file013);

    const areas = (outlet: string) =>
      db
        .prepare(
          'SELECT name, sort_order AS sortOrder, is_active AS isActive FROM table_areas WHERE outlet_id = ? ORDER BY sort_order',
        )
        .all(outlet) as Array<{ name: string; sortOrder: number; isActive: number }>;
    expect(areas('o1').map((a) => ({ ...a }))).toEqual([
      { name: 'Indoor', sortOrder: 10, isActive: 1 },
      { name: 'Outdoor', sortOrder: 20, isActive: 1 },
      { name: 'Teras', sortOrder: 30, isActive: 1 },
    ]);
    expect(areas('o2').map((a) => ({ ...a }))).toEqual([{ name: 'Teras', sortOrder: 10, isActive: 1 }]);
    expect(areas('o3')).toEqual([]);

    runMigrations(db); // 014 to 016 are still to come

    // The tables hold the area's name, as the list spells it.
    const tableAreas = (db.prepare('SELECT area FROM tables ORDER BY rowid').all() as Array<{ area: string }>).map(
      (row) => row.area,
    );
    expect(tableAreas).toEqual(['Teras', 'Teras', 'Indoor', 'Indoor', 'Outdoor', 'Teras']);

    const rows = db.prepare('SELECT id, created_at, updated_at FROM table_areas').all() as Array<{
      id: string;
      created_at: string;
      updated_at: string;
    }>;
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.id).toMatch(/^area-[0-9a-f]{16}$/);
      expect(row.created_at).toBeTruthy();
      expect(row.updated_at).toBeTruthy();
    }
    expect(new Set(rows.map((row) => row.id)).size).toBe(4);

    // One name per outlet, whatever the letter case; another outlet may reuse it.
    const insertArea = db.prepare('INSERT INTO table_areas (id, outlet_id, name) VALUES (?, ?, ?)');
    expect(() => insertArea.run('x1', 'o1', 'TERAS')).toThrow();
    insertArea.run('x2', 'o3', 'Teras');
    expect(() => db.prepare("UPDATE table_areas SET is_active = 2 WHERE id = 'x2'").run()).toThrow();

    runMigrations(db); // a second start adds nothing
    expect((db.prepare('SELECT COUNT(*) AS c FROM table_areas').get() as { c: number }).c).toBe(5);
    db.close();
  });

  describe('014 table codes', () => {
    const migrationsDir = fileURLToPath(new URL('../../src/server/db/migrations', import.meta.url));

    /** A database as the owner has it at 013: tables with old codes (a01, ...) and no code prefixes yet. */
    function dbAt013(seed: (db: ReturnType<typeof openDb>) => void) {
      const db = openDb(':memory:');
      db.exec(`CREATE TABLE _migrations (filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));`);
      const before = readdirSync(migrationsDir)
        .filter((filename) => filename.endsWith('.sql') && filename < '014')
        .sort();
      expect(before).toHaveLength(13);
      for (const filename of before) {
        db.exec(readFileSync(join(migrationsDir, filename), 'utf8'));
        db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
      }
      seed(db);
      return db;
    }

    const addOutlet = (db: ReturnType<typeof openDb>, id: string) =>
      db.prepare('INSERT INTO outlets (id, name) VALUES (?, ?)').run(id, `Outlet ${id}`);
    const addArea = (db: ReturnType<typeof openDb>, outlet: string, name: string, isActive = 1) =>
      db
        .prepare('INSERT INTO table_areas (id, outlet_id, name, is_active) VALUES (?, ?, ?, ?)')
        .run(`area-${outlet}-${name.toLowerCase().replace(/\W+/g, '')}`, outlet, name, isActive);
    const addTable = (
      db: ReturnType<typeof openDb>,
      t: { id: string; outlet: string; area: string; code: string; label: string; createdAt?: string },
    ) =>
      db
        .prepare(
          `INSERT INTO tables (id, outlet_id, area, code, label, qr_token, created_at)
           VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, '2026-01-01 08:00:00'))`,
        )
        .run(t.id, t.outlet, t.area, t.code, t.label, `tok-${t.id}`, t.createdAt ?? null);
    const codes = (db: ReturnType<typeof openDb>, outlet: string) =>
      Object.fromEntries(
        (db.prepare('SELECT id, code FROM tables WHERE outlet_id = ?').all(outlet) as Array<{ id: string; code: string }>).map(
          (row) => [row.id, row.code],
        ),
      );
    const prefixes = (db: ReturnType<typeof openDb>, outlet: string) =>
      Object.fromEntries(
        (
          db.prepare('SELECT name, code_prefix FROM table_areas WHERE outlet_id = ?').all(outlet) as Array<{
            name: string;
            code_prefix: string | null;
          }>
        ).map((row) => [row.name, row.code_prefix]),
      );

    function seedOwnerDb(db: ReturnType<typeof openDb>) {
      addOutlet(db, 'o1');
      addOutlet(db, 'o2');
      for (const name of ['Indoor', 'Teras', 'Terang']) addArea(db, 'o1', name);
      addArea(db, 'o1', 'Kosong'); // an area with no table
      addArea(db, 'o2', 'Indoor');
      const indoor = (id: string, label: string, createdAt: string, code: string) =>
        addTable(db, { id, outlet: 'o1', area: 'Indoor', code, label, createdAt });
      indoor('i-bar', 'Bar', '2026-01-01 09:00:00', 'a01');
      indoor('i-ten', 'Meja 10', '2026-01-01 10:00:00', 'a02');
      indoor('i-two', 'Meja 2', '2026-01-01 10:00:00', 'a03');
      indoor('i-one-late', 'Meja 1', '2026-01-01 10:00:05', 'a04');
      indoor('i-f', 'Meja 3', '2026-01-01 10:00:10', 'a05');
      indoor('i-e', 'Meja 3', '2026-01-01 10:00:10', 'a06');
      addTable(db, { id: 't-1', outlet: 'o1', area: 'Teras', code: 'b01', label: 'Teras 1', createdAt: '2026-01-02 08:00:00' });
      addTable(db, { id: 't-2', outlet: 'o1', area: 'Teras', code: 'b02', label: 'Teras 2', createdAt: '2026-01-02 08:00:01' });
      addTable(db, { id: 'g-1', outlet: 'o1', area: 'Terang', code: 'c01', label: 'Terang 1' });
      // No area row for it: its code stays as it is.
      addTable(db, { id: 'blank-1', outlet: 'o1', area: '', code: 'zz9', label: 'Blank' });
      addTable(db, { id: 'o2-1', outlet: 'o2', area: 'Indoor', code: 'a01', label: 'Meja 1' });
      addTable(db, { id: 'o2-2', outlet: 'o2', area: 'Indoor', code: 'a02', label: 'Meja 2' });
    }

    it('gives every area a prefix and recodes every table of an area in created_at, numeric label and id order', () => {
      const db = dbAt013(seedOwnerDb);
      const tokensBefore = db.prepare('SELECT id, qr_token, label, area, is_active FROM tables ORDER BY id').all();

      runMigrations(db);

      // Areas are taken A to Z, so Terang (before Teras) gets TER and Teras the next free prefix.
      expect(prefixes(db, 'o1')).toEqual({ Indoor: 'IND', Teras: 'TEA', Terang: 'TER', Kosong: 'KOS' });
      expect(prefixes(db, 'o2')).toEqual({ Indoor: 'IND' });
      expect(codes(db, 'o1')).toEqual({
        'i-bar': 'IND-01',
        'i-two': 'IND-02',
        'i-ten': 'IND-03',
        'i-one-late': 'IND-04',
        'i-e': 'IND-05',
        'i-f': 'IND-06',
        't-1': 'TEA-01',
        't-2': 'TEA-02',
        'g-1': 'TER-01',
        'blank-1': 'zz9',
      });
      // Another outlet counts for itself.
      expect(codes(db, 'o2')).toEqual({ 'o2-1': 'IND-01', 'o2-2': 'IND-02' });

      // Nothing else on the tables moved, and the QR tokens are the ones already printed.
      expect(db.prepare('SELECT id, qr_token, label, area, is_active FROM tables ORDER BY id').all()).toEqual(tokensBefore);
      expect((db.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);

      // The migration only ever adds: live tables have no deleted_at.
      expect(
        (db.prepare('SELECT COUNT(*) AS c FROM tables WHERE deleted_at IS NOT NULL').get() as { c: number }).c,
      ).toBe(0);
      db.close();
    });

    it('keeps the prefixes unique within an outlet only', () => {
      const db = dbAt013(seedOwnerDb);
      runMigrations(db);
      const insertArea = db.prepare('INSERT INTO table_areas (id, outlet_id, name, code_prefix) VALUES (?, ?, ?, ?)');
      expect(() => insertArea.run('dup-1', 'o1', 'Baru', 'IND')).toThrow();
      insertArea.run('ok-1', 'o2', 'Baru', 'TER');
      // Areas without a prefix (old rows during an upgrade) are not in each other's way.
      insertArea.run('null-1', 'o1', 'Null Satu', null);
      insertArea.run('null-2', 'o1', 'Null Dua', null);
      db.close();
    });

    it('adds nothing on a second start', () => {
      const db = dbAt013(seedOwnerDb);
      runMigrations(db);
      const afterFirst = { o1: codes(db, 'o1'), o2: codes(db, 'o2'), p1: prefixes(db, 'o1') };
      runMigrations(db);
      expect({ o1: codes(db, 'o1'), o2: codes(db, 'o2'), p1: prefixes(db, 'o1') }).toEqual(afterFirst);
      expect((db.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);
      db.close();
    });

    it('recodes a database that goes through 013 and 014 in one start, spelling variants included', () => {
      const db = openDb(':memory:');
      db.exec(`CREATE TABLE _migrations (filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));`);
      for (const filename of readdirSync(migrationsDir)
        .filter((f) => f.endsWith('.sql') && f < '013')
        .sort()) {
        db.exec(readFileSync(join(migrationsDir, filename), 'utf8'));
        db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
      }
      addOutlet(db, 'o1');
      addTable(db, { id: 'a', outlet: 'o1', area: 'Indoor', code: 'a01', label: 'Meja 1', createdAt: '2026-01-01 08:00:00' });
      addTable(db, { id: 'b', outlet: 'o1', area: 'indoor', code: 'a02', label: 'Meja 2', createdAt: '2026-01-01 08:00:01' });
      addTable(db, { id: 'c', outlet: 'o1', area: ' indoor ', code: 'a03', label: 'Meja 3', createdAt: '2026-01-01 08:00:02' });
      addTable(db, { id: 'd', outlet: 'o1', area: 'Teras', code: 'a04', label: 'Meja 4', createdAt: '2026-01-01 08:00:03' });

      runMigrations(db);
      expect(prefixes(db, 'o1')).toEqual({ Indoor: 'IND', Teras: 'TER' });
      expect(codes(db, 'o1')).toEqual({ a: 'IND-01', b: 'IND-02', c: 'IND-03', d: 'TER-01' });
      db.close();
    });

    it('works out the prefix of every kind of name', () => {
      const db = dbAt013((seedDb) => {
        addOutlet(seedDb, 'o1');
        for (const name of ['Lantai 2', 'Teras Atas', 'Area VIP Lantai', 'Lt', '2', 'Cafe\u0301']) addArea(seedDb, 'o1', name);
        addTable(seedDb, { id: 't', outlet: 'o1', area: 'Lt', code: 'a01', label: 'Meja 1' });
      });
      runMigrations(db);
      expect(prefixes(db, 'o1')).toEqual({
        'Lantai 2': 'LAN',
        'Teras Atas': 'TEA',
        'Area VIP Lantai': 'AVL',
        Lt: 'LTX',
        '2': 'TBL',
        'Cafe\u0301': 'CAF',
      });
      expect(codes(db, 'o1')).toEqual({ t: 'LTX-01' });
      db.close();
    });

    it('steps over a number an untouched table already holds, so the unique code never trips', () => {
      const db = dbAt013((seedDb) => {
        addOutlet(seedDb, 'o1');
        addArea(seedDb, 'o1', 'Indoor');
        // A table with no area row keeps its code, even when it is already a new-style code.
        addTable(seedDb, { id: 'blank', outlet: 'o1', area: '', code: 'IND-01', label: 'Blank' });
        addTable(seedDb, { id: 'i1', outlet: 'o1', area: 'Indoor', code: 'a01', label: 'Meja 1', createdAt: '2026-01-01 08:00:00' });
        addTable(seedDb, { id: 'i2', outlet: 'o1', area: 'Indoor', code: 'a02', label: 'Meja 2', createdAt: '2026-01-01 08:00:01' });
      });
      runMigrations(db);
      expect(codes(db, 'o1')).toEqual({ blank: 'IND-01', i1: 'IND-02', i2: 'IND-03' });
      db.close();
    });

    it('recodes tables whose old codes are the new codes shifted by one, without tripping the unique code', () => {
      const db = dbAt013((seedDb) => {
        addOutlet(seedDb, 'o1');
        addArea(seedDb, 'o1', 'Indoor');
        // Old codes that already look like the new ones, in the opposite order.
        addTable(seedDb, { id: 'x1', outlet: 'o1', area: 'Indoor', code: 'IND-02', label: 'Meja 1', createdAt: '2026-01-01 08:00:00' });
        addTable(seedDb, { id: 'x2', outlet: 'o1', area: 'Indoor', code: 'IND-01', label: 'Meja 2', createdAt: '2026-01-01 08:00:01' });
        addTable(seedDb, { id: 'x3', outlet: 'o1', area: 'Indoor', code: 'IND-03', label: 'Meja 3', createdAt: '2026-01-01 08:00:02' });
      });
      runMigrations(db);
      expect(codes(db, 'o1')).toEqual({ x1: 'IND-01', x2: 'IND-02', x3: 'IND-03' });
      db.close();
    });

    it('migrates an empty database and one with areas but no tables', () => {
      const empty = openDb(':memory:');
      runMigrations(empty);
      expect((empty.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);
      empty.close();

      const db = dbAt013((seedDb) => {
        addOutlet(seedDb, 'o1');
        addArea(seedDb, 'o1', 'Indoor');
      });
      runMigrations(db);
      expect(prefixes(db, 'o1')).toEqual({ Indoor: 'IND' });
      db.close();
    });

    it('runs its data step once, right after its SQL and in the same transaction', () => {
      const db = dbAt013(seedOwnerDb);
      const seen: string[][] = [];
      const step = (stepDb: ReturnType<typeof openDb>) => {
        const columns = (stepDb.prepare('PRAGMA table_info(table_areas)').all() as Array<{ name: string }>).map(
          (c) => c.name,
        );
        const recorded = (stepDb.prepare('SELECT filename FROM _migrations').all() as Array<{ filename: string }>).map(
          (r) => r.filename,
        );
        seen.push([columns.includes('code_prefix') ? 'sql-applied' : 'sql-missing', recorded.includes('014_table_codes.sql') ? 'recorded' : 'not-yet']);
      };
      runMigrations(db, { '014_table_codes.sql': step });
      runMigrations(db, { '014_table_codes.sql': step });
      expect(seen).toEqual([['sql-applied', 'not-yet']]);
      db.close();
    });

    it('rolls the whole migration back when its data step fails, and applies it on the next start', () => {
      const db = dbAt013(seedOwnerDb);
      const before = codes(db, 'o1');
      const boom = () => {
        throw new Error('data step failed');
      };
      expect(() => runMigrations(db, { '014_table_codes.sql': boom })).toThrow('data step failed');
      const columns = (table: string) =>
        (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
      expect(columns('table_areas')).not.toContain('code_prefix');
      expect(columns('tables')).not.toContain('deleted_at');
      expect(
        (db.prepare("SELECT COUNT(*) AS c FROM _migrations WHERE filename = '014_table_codes.sql'").get() as { c: number }).c,
      ).toBe(0);
      expect(codes(db, 'o1')).toEqual(before);

      runMigrations(db);
      expect(codes(db, 'o1')['i-bar']).toBe('IND-01');
      expect((db.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);
      db.close();
    });
  });

  describe('015 drop unused table columns', () => {
    const migrationsDir = fileURLToPath(new URL('../../src/server/db/migrations', import.meta.url));
    type Db = ReturnType<typeof openDb>;

    const columnsOf = (db: Db, table: string) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);

    const TABLE_ROWS =
      'SELECT id, outlet_id, area, code, label, qr_token, is_active, created_at, updated_at, deleted_at FROM tables ORDER BY id';
    const AREA_ROWS =
      'SELECT id, outlet_id, name, is_active, created_at, updated_at, code_prefix FROM table_areas ORDER BY id';

    /** A database as the owner has it at 014: tables still carrying seats and a status, areas an order number. */
    function dbAt014() {
      const db = openDb(':memory:');
      db.exec(`CREATE TABLE _migrations (filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));`);
      const before = readdirSync(migrationsDir)
        .filter((filename) => filename.endsWith('.sql') && filename < '015')
        .sort();
      expect(before).toHaveLength(14);
      for (const filename of before) {
        // The data step of 014 is skipped: the codes are set by hand below.
        db.exec(readFileSync(join(migrationsDir, filename), 'utf8'));
        db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
      }
      db.prepare("INSERT INTO outlets (id, name) VALUES ('o1', 'Azhariv Coffee')").run();
      db.prepare("INSERT INTO outlets (id, name) VALUES ('o2', 'Azhariv Dua')").run();
      const insertArea = db.prepare(
        'INSERT INTO table_areas (id, outlet_id, name, sort_order, is_active, code_prefix) VALUES (?, ?, ?, ?, ?, ?)',
      );
      insertArea.run('a-ind', 'o1', 'Indoor', 10, 1, 'IND');
      insertArea.run('a-ter', 'o1', 'Teras', 20, 0, 'TER');
      insertArea.run('a-o2', 'o2', 'Indoor', 10, 1, 'IND');
      const insertTable = db.prepare(
        `INSERT INTO tables (id, outlet_id, area, code, label, qr_token, capacity, status, is_active, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      insertTable.run('t1', 'o1', 'Indoor', 'IND-01', 'Meja 1', 'tok-1', 4, 'AVAILABLE', 1, null);
      insertTable.run('t2', 'o1', 'Indoor', 'IND-02', 'Meja 2', 'tok-2', 2, 'OCCUPIED', 1, null);
      insertTable.run('t3', 'o1', 'Teras', 'TER-01', 'Teras 1', 'tok-3', 6, 'AVAILABLE', 0, '2026-12-30 08:00:00');
      insertTable.run('t4', 'o2', 'Indoor', 'IND-01', 'Meja 1', 'tok-4', 4, 'AVAILABLE', 1, null);
      return db;
    }

    it('drops tables.capacity, tables.status and table_areas.sort_order and keeps every other column', () => {
      const db = dbAt014();
      expect(columnsOf(db, 'tables')).toEqual(expect.arrayContaining(['capacity', 'status']));
      expect(columnsOf(db, 'table_areas')).toContain('sort_order');
      const tablesBefore = db.prepare(TABLE_ROWS).all();
      const areasBefore = db.prepare(AREA_ROWS).all();

      runMigrations(db);

      expect(columnsOf(db, 'tables')).toEqual([
        'id',
        'outlet_id',
        'area',
        'code',
        'label',
        'qr_token',
        'is_active',
        'created_at',
        'updated_at',
        'deleted_at',
      ]);
      expect(columnsOf(db, 'table_areas')).toEqual([
        'id',
        'outlet_id',
        'name',
        'is_active',
        'created_at',
        'updated_at',
        'code_prefix',
      ]);

      // Every row is still there with the same code, label, qr_token, area and deleted_at.
      expect(db.prepare(TABLE_ROWS).all()).toEqual(tablesBefore);
      expect(db.prepare(AREA_ROWS).all()).toEqual(areasBefore);
      expect(tablesBefore).toHaveLength(4);
      expect(
        (db.prepare("SELECT deleted_at FROM tables WHERE id = 't3'").get() as { deleted_at: string }).deleted_at,
      ).toBe('2026-12-30 08:00:00');
      expect(
        (db.prepare("SELECT qr_token FROM tables WHERE id = 't2'").get() as { qr_token: string }).qr_token,
      ).toBe('tok-2');
      expect((db.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);
      db.close();
    });

    it('keeps the constraints and indexes of both tables working', () => {
      const db = dbAt014();
      runMigrations(db);

      const insertTable = db.prepare(
        'INSERT INTO tables (id, outlet_id, area, code, label, qr_token) VALUES (?, ?, ?, ?, ?, ?)',
      );
      insertTable.run('n1', 'o1', 'Indoor', 'IND-03', 'Meja 3', 'tok-n1');
      expect(() => insertTable.run('n2', 'o1', 'Indoor', 'IND-03', 'Meja 3b', 'tok-n2')).toThrow();
      expect(() => insertTable.run('n3', 'o1', 'Indoor', 'IND-04', 'Meja 4', 'tok-n1')).toThrow();
      expect(() => db.prepare("UPDATE tables SET is_active = 2 WHERE id = 'n1'").run()).toThrow();
      // The columns are gone, so a statement that still names them fails.
      expect(() => db.prepare("UPDATE tables SET capacity = 2 WHERE id = 'n1'").run()).toThrow();
      expect(() => db.prepare("UPDATE tables SET status = 'AVAILABLE' WHERE id = 'n1'").run()).toThrow();
      expect(() => db.prepare("UPDATE table_areas SET sort_order = 5 WHERE id = 'a-ind'").run()).toThrow();

      const insertArea = db.prepare('INSERT INTO table_areas (id, outlet_id, name, code_prefix) VALUES (?, ?, ?, ?)');
      insertArea.run('b1', 'o1', 'Lantai 2', 'LAN');
      expect(() => insertArea.run('b2', 'o1', 'LANTAI 2', 'LAB')).toThrow();
      expect(() => insertArea.run('b3', 'o1', 'Lain', 'LAN')).toThrow();
      db.close();
    });

    it('adds nothing on a second start', () => {
      const db = dbAt014();
      runMigrations(db);
      const tablesAfterFirst = db.prepare(TABLE_ROWS).all();
      runMigrations(db);
      expect(db.prepare(TABLE_ROWS).all()).toEqual(tablesAfterFirst);
      expect((db.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);
      db.close();
    });

    it('leaves a fresh database without the three columns', () => {
      const db = openDb(':memory:');
      runMigrations(db);
      expect(columnsOf(db, 'tables')).not.toContain('capacity');
      expect(columnsOf(db, 'tables')).not.toContain('status');
      expect(columnsOf(db, 'table_areas')).not.toContain('sort_order');
      db.close();
    });
  });

  describe('016 category kind', () => {
    const migrationsDir = fileURLToPath(new URL('../../src/server/db/migrations', import.meta.url));

    const KINDS = 'SELECT id, kind FROM categories ORDER BY id';
    const PRODUCT_ROWS = 'SELECT id, category_id, station, deleted_at, is_active FROM products ORDER BY id';

    /**
     * A database as the owner has it at 015, with one category for each way the backfill can go. Each product is
     * [station, deleted]; a deleted one has a deleted_at and is inactive, as soft delete leaves it.
     */
    function dbAt015() {
      const db = openDb(':memory:');
      db.exec(`CREATE TABLE _migrations (filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));`);
      const before = readdirSync(migrationsDir)
        .filter((filename) => filename.endsWith('.sql') && filename < '016')
        .sort();
      expect(before).toHaveLength(15);
      for (const filename of before) {
        // The data step of 014 is skipped: no table exists here.
        db.exec(readFileSync(join(migrationsDir, filename), 'utf8'));
        db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
      }
      db.prepare("INSERT INTO outlets (id, name) VALUES ('o1', 'Azhariv Coffee')").run();
      db.prepare("INSERT INTO outlets (id, name) VALUES ('o2', 'Azhariv Dua')").run();
      const insertCategory = db.prepare(
        'INSERT INTO categories (id, outlet_id, name, sort_order, is_active, is_addon) VALUES (?, ?, ?, ?, ?, ?)',
      );
      const insertProduct = db.prepare(
        `INSERT INTO products (id, outlet_id, category_id, sku, name, station, base_price, is_active, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, 20000, ?, ?)`,
      );
      let n = 0;
      const category = (id: string, outlet: string, isAddon: 0 | 1, products: Array<[string, boolean?]>) => {
        insertCategory.run(id, outlet, `Category ${id}`, 1, 1, isAddon);
        for (const [station, deleted] of products) {
          n += 1;
          insertProduct.run(
            `p${n}`,
            outlet,
            id,
            `SKU-${n}`,
            `Menu ${n}`,
            station,
            deleted ? 0 : 1,
            deleted ? '2026-12-30 08:00:00' : null,
          );
        }
      };
      category('c-bar', 'o1', 0, [['BAR'], ['BAR'], ['KITCHEN']]);
      category('c-kitchen', 'o1', 0, [['KITCHEN'], ['KITCHEN'], ['BAR']]);
      category('c-tie', 'o1', 0, [['BAR'], ['KITCHEN']]);
      category('c-empty', 'o1', 0, []);
      category('c-none', 'o1', 0, [['NONE'], ['NONE']]);
      // Deleted menus do not vote: the two deleted Kitchen menus would win, the live Bar menu must.
      category('c-del-kitchen', 'o1', 0, [['BAR'], ['KITCHEN', true], ['KITCHEN', true]]);
      // And the other way: the two deleted Bar menus would win, the live Kitchen menu must.
      category('c-del-bar', 'o1', 0, [['KITCHEN'], ['BAR', true], ['BAR', true]]);
      // Only NONE menus next to one Kitchen menu: NONE counts for neither side, so Kitchen leads.
      category('c-none-kitchen', 'o1', 0, [['NONE'], ['NONE'], ['KITCHEN']]);
      category('c-other-outlet', 'o2', 0, [['KITCHEN']]);
      // An add-on category stays without a type, even with a Kitchen menu inside.
      category('c-addon', 'o1', 1, [['NONE'], ['KITCHEN']]);
      category('c-addon-empty', 'o1', 1, []);
      return db;
    }

    it('adds a kind column that only holds DRINK, FOOD or nothing', () => {
      const db = dbAt015();
      runMigrations(db);
      const column = (db.prepare('PRAGMA table_info(categories)').all() as Array<{
        name: string;
        notnull: number;
        type: string;
      }>).find((c) => c.name === 'kind');
      expect(column).toMatchObject({ name: 'kind', type: 'TEXT', notnull: 0 });

      const set = (value: string | null) =>
        db.prepare("UPDATE categories SET kind = ? WHERE id = 'c-empty'").run(value);
      set('FOOD');
      set('DRINK');
      set(null);
      expect(() => set('SNACK')).toThrow();
      expect(() => set('drink')).toThrow();
      expect(() => set('')).toThrow();
      db.close();
    });

    it('turns a Kitchen majority into FOOD and everything else into DRINK, counting live menus only', () => {
      const db = dbAt015();
      runMigrations(db);

      const kinds = Object.fromEntries(
        (db.prepare(KINDS).all() as Array<{ id: string; kind: string | null }>).map((row) => [row.id, row.kind]),
      );
      expect(kinds).toEqual({
        'c-bar': 'DRINK', // 2 Bar, 1 Kitchen
        'c-kitchen': 'FOOD', // 2 Kitchen, 1 Bar
        'c-tie': 'DRINK', // 1 each: a tie is the Bar default
        'c-empty': 'DRINK', // no menu to judge by
        'c-none': 'DRINK', // only NONE menus
        'c-del-kitchen': 'DRINK', // the deleted Kitchen menus do not count
        'c-del-bar': 'FOOD', // the deleted Bar menus do not count
        'c-none-kitchen': 'FOOD', // NONE is not a vote, so the one Kitchen menu leads
        'c-other-outlet': 'FOOD',
        'c-addon': null,
        'c-addon-empty': null,
      });
      db.close();
    });

    it('changes no menu, no other category column, and adds nothing on a second start', () => {
      const db = dbAt015();
      const productsBefore = db.prepare(PRODUCT_ROWS).all();
      const otherColumns = 'SELECT id, outlet_id, name, sort_order, is_active, is_addon, addon_kind, created_at FROM categories ORDER BY id';
      const categoriesBefore = db.prepare(otherColumns).all();
      expect(productsBefore).toHaveLength(22);

      runMigrations(db);
      expect(db.prepare(PRODUCT_ROWS).all()).toEqual(productsBefore);
      expect(db.prepare(otherColumns).all()).toEqual(categoriesBefore);
      expect((db.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);

      // The owner's hand edit survives a second start: the backfill does not run again.
      db.prepare("UPDATE categories SET kind = 'FOOD' WHERE id = 'c-bar'").run();
      runMigrations(db);
      expect(
        (db.prepare("SELECT kind FROM categories WHERE id = 'c-bar'").get() as { kind: string }).kind,
      ).toBe('FOOD');
      db.close();
    });

    it('leaves a fresh database with the column and no category', () => {
      const db = openDb(':memory:');
      runMigrations(db);
      expect(
        (db.prepare('PRAGMA table_info(categories)').all() as Array<{ name: string }>).map((c) => c.name),
      ).toContain('kind');
      expect((db.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number }).c).toBe(0);
      db.close();
    });
  });

  it('limits stand_number on orders and stand_count on outlets to 1..99', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    db.prepare("INSERT INTO outlets (id, name) VALUES ('o1', 'Azhariv Coffee')").run();
    expect((db.prepare("SELECT stand_count FROM outlets WHERE id = 'o1'").get() as { stand_count: number }).stand_count).toBe(30);
    expect(() => db.prepare("UPDATE outlets SET stand_count = 0 WHERE id = 'o1'").run()).toThrow();
    expect(() => db.prepare("UPDATE outlets SET stand_count = 100 WHERE id = 'o1'").run()).toThrow();
    db.prepare("UPDATE outlets SET stand_count = 99 WHERE id = 'o1'").run();
    db.prepare("UPDATE outlets SET stand_count = 1 WHERE id = 'o1'").run();

    const insertOrder = db.prepare(
      "INSERT INTO orders (id, outlet_id, order_number, source, order_type, stand_number) VALUES (?, 'o1', ?, 'POS', 'DINE_IN', ?)",
    );
    insertOrder.run('ord-none', 'A-1', null);
    insertOrder.run('ord-low', 'A-2', 1);
    insertOrder.run('ord-high', 'A-3', 99);
    expect(() => insertOrder.run('ord-zero', 'A-4', 0)).toThrow();
    expect(() => insertOrder.run('ord-over', 'A-5', 100)).toThrow();
    db.close();
  });

  it('turns the favorites of a database at 003 into Best Seller labels and drops product_favorites', () => {
    const migrationsDir = fileURLToPath(new URL('../../src/server/db/migrations', import.meta.url));
    const db = openDb(':memory:');
    db.exec(`CREATE TABLE _migrations (filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));`);
    for (const filename of ['001_initial.sql', '002_qr_tracking_token.sql', '003_product_favorites.sql']) {
      db.exec(readFileSync(join(migrationsDir, filename), 'utf8'));
      db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
    }
    db.prepare("INSERT INTO outlets (id, name) VALUES ('o1', 'Azhariv Coffee')").run();
    db.prepare(
      "INSERT INTO products (id, outlet_id, sku, name, base_price) VALUES ('p1', 'o1', 'SKU-1', 'Latte', 30000)",
    ).run();
    db.prepare(
      "INSERT INTO products (id, outlet_id, sku, name, base_price) VALUES ('p2', 'o1', 'SKU-2', 'Croissant', 22000)",
    ).run();
    db.prepare("INSERT INTO product_favorites (outlet_id, product_id) VALUES ('o1', 'p1')").run();

    runMigrations(db);

    const highlights = () =>
      Object.fromEntries(
        (db.prepare('SELECT id, highlight FROM products ORDER BY id').all() as Array<{ id: string; highlight: string | null }>).map(
          (r) => [r.id, r.highlight],
        ),
      );
    expect(highlights()).toEqual({ p1: 'BEST_SELLER', p2: null });
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE name IN ('product_favorites', 'idx_product_favorites_product')").all(),
    ).toEqual([]);
    expect((db.prepare('SELECT name FROM products WHERE id = ?').get('p1') as { name: string }).name).toBe('Latte');
    expect((db.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);

    // One label per menu, and only the two known labels.
    db.prepare("UPDATE products SET highlight = 'NEW_MENU' WHERE id = 'p2'").run();
    expect(() => db.prepare("UPDATE products SET highlight = 'FAVORITE' WHERE id = 'p2'").run()).toThrow();

    runMigrations(db); // a second start changes nothing
    expect(highlights()).toEqual({ p1: 'BEST_SELLER', p2: 'NEW_MENU' });
    expect((db.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);

    db.close();
  });

  it('renames standard Ice level and Sugar level options of a database at 009 to percentages, and leaves other options alone', () => {
    const migrationsDir = fileURLToPath(new URL('../../src/server/db/migrations', import.meta.url));
    const db = openDb(':memory:');
    db.exec(`CREATE TABLE _migrations (filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));`);
    const before = readdirSync(migrationsDir)
      .filter((filename) => filename.endsWith('.sql') && filename < '010')
      .sort();
    expect(before).toHaveLength(9);
    for (const filename of before) {
      db.exec(readFileSync(join(migrationsDir, filename), 'utf8'));
      db.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(filename);
    }
    db.prepare("INSERT INTO outlets (id, name) VALUES ('o1', 'Azhariv Coffee')").run();
    db.prepare(
      "INSERT INTO products (id, outlet_id, sku, name, base_price) VALUES ('p1', 'o1', 'SKU-1', 'Latte', 30000)",
    ).run();
    const group = db.prepare(
      'INSERT INTO variant_groups (id, outlet_id, product_id, name, preset) VALUES (?, ?, ?, ?, ?)',
    );
    group.run('g-ice', 'o1', 'p1', 'Ice level', 'ICE_LEVEL');
    group.run('g-sugar', 'o1', 'p1', 'Sugar level', 'SUGAR_LEVEL');
    group.run('g-milk', 'o1', 'p1', 'Milk', null);
    const variant = db.prepare(
      'INSERT INTO variants (id, outlet_id, variant_group_id, name, preset_key, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
    );
    variant.run('i1', 'o1', 'g-ice', 'Normal ice', 'NORMAL', 1);
    variant.run('i2', 'o1', 'g-ice', 'Less ice', 'LESS', 2);
    variant.run('i3', 'o1', 'g-ice', 'No ice', 'NONE', 3);
    variant.run('s1', 'o1', 'g-sugar', 'Normal sugar', 'NORMAL', 1);
    variant.run('s2', 'o1', 'g-sugar', 'Less sugar', 'LESS', 2);
    variant.run('s3', 'o1', 'g-sugar', 'No sugar', 'NONE', 3);
    variant.run('m1', 'o1', 'g-milk', 'Oatside', null, 1);

    runMigrations(db);

    const names = (groupId: string) =>
      (
        db.prepare('SELECT name FROM variants WHERE variant_group_id = ? ORDER BY sort_order').all(groupId) as {
          name: string;
        }[]
      ).map((row) => row.name);
    expect(names('g-ice')).toEqual(['Ice 100%', 'Ice 50%', 'Ice 0%']);
    expect(names('g-sugar')).toEqual(['Sugar 100%', 'Sugar 50%', 'Sugar 0%']);
    expect(names('g-milk')).toEqual(['Oatside']);
    expect((db.prepare('SELECT COUNT(*) AS c FROM _migrations').get() as { c: number }).c).toBe(16);
    db.close();
  });

  it('enables foreign_keys on all DBs and WAL on file DBs, and rolls back failed transactions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pos01-db-'));
    const dbPath = join(dir, 'test.db');
    try {
      const fileDb = openDb(dbPath);
      const fk = fileDb.prepare('PRAGMA foreign_keys').get() as {
        foreign_keys: number;
      };
      const jm = fileDb.prepare('PRAGMA journal_mode').get() as {
        journal_mode: string;
      };
      expect(fk.foreign_keys).toBe(1);
      expect(jm.journal_mode.toLowerCase()).toBe('wal');

      runMigrations(fileDb);

      expect(() =>
        withTransaction(fileDb, () => {
          fileDb
            .prepare("INSERT INTO outlets (id, name) VALUES (?, ?)")
            .run('out-rollback', 'Outlet Uji');
          throw new Error('force rollback');
        }),
      ).toThrow('force rollback');

      const count = (
        fileDb
          .prepare('SELECT COUNT(*) as c FROM outlets WHERE id = ?')
          .get('out-rollback') as { c: number }
      ).c;
      expect(count).toBe(0);

      fileDb.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces UNIQUE(outlet_id, offline_client_id) and enum CHECK constraints', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const { outletId } = seedDefaultOutlet(db);

    db.prepare(
      `INSERT INTO orders (id, outlet_id, order_number, offline_client_id, source, order_type, status)
       VALUES (?, ?, ?, ?, 'POS', 'TAKEAWAY', 'DRAFT')`,
    ).run('ord-1', outletId, '#OFF-001', 'uuid-dup-1');

    expect(() =>
      db
        .prepare(
          `INSERT INTO orders (id, outlet_id, order_number, offline_client_id, source, order_type, status)
           VALUES (?, ?, ?, ?, 'POS', 'TAKEAWAY', 'DRAFT')`,
        )
        .run('ord-2', outletId, '#OFF-002', 'uuid-dup-1'),
    ).toThrow();

    expect(() =>
      db
        .prepare(
          `INSERT INTO users (id, outlet_id, name, role) VALUES (?, ?, ?, ?)`,
        )
        .run('usr-bad', outletId, 'Invalid', 'SUPERADMIN'),
    ).toThrow();

    expect(() =>
      db
        .prepare(
          `INSERT INTO ingredients (id, outlet_id, sku, name, ingredient_type, base_unit, purchase_unit)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('ing-bad', outletId, 'SKU-BAD', 'Bad', 'UNKNOWN', 'g', 'kg'),
    ).toThrow();

    expect(() =>
      db
        .prepare(
          `INSERT INTO ingredients (id, outlet_id, sku, name, ingredient_type, base_unit, purchase_unit, sub_recipe_yield_qty)
           VALUES (?, ?, ?, ?, 'SUB_RECIPE', 'ml', 'ml', 0)`,
        )
        .run('ing-bad-yield', outletId, 'SKU-BAD-YIELD', 'Sirup Invalid'),
    ).toThrow();

    // Valid sub_recipe_yield_qty (> 0) and NULL for RAW ingredients are accepted.
    db.prepare(
      `INSERT INTO ingredients (id, outlet_id, sku, name, ingredient_type, base_unit, purchase_unit, sub_recipe_yield_qty)
       VALUES (?, ?, ?, ?, 'RAW', 'g', 'kg', NULL)`,
    ).run('ing-raw-ok', outletId, 'SKU-RAW-OK', 'Biji Kopi');
    db.prepare(
      `INSERT INTO ingredients (id, outlet_id, sku, name, ingredient_type, base_unit, purchase_unit, sub_recipe_yield_qty)
       VALUES (?, ?, ?, ?, 'SUB_RECIPE', 'ml', 'ml', 1000)`,
    ).run('ing-sub-ok', outletId, 'SKU-SUB-OK', 'Sirup Gula');

    db.close();
  });

  it('seeds 1 outlet, Owner account, default tax rules (Service Charge DINE_IN only), and 3 ojol channels with zero fake menus or orders', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const first = seedDefaultOutlet(db, {
      ownerEmail: 'owner@kafe.test',
      ownerPassword: 'password-uji-123',
      ownerPin: '246810',
    });
    const second = seedDefaultOutlet(db, {
      ownerEmail: 'owner@kafe.test',
      ownerPassword: 'password-uji-123',
      ownerPin: '246810',
    });
    expect(second.outletId).toBe(first.outletId);
    expect(second.ownerId).toBe(first.ownerId);

    const { outletId, ownerId } = first;
    const ownerRow = db
      .prepare(
        'SELECT role, email, password_hash, pin_hash, is_active FROM users WHERE id = ?',
      )
      .get(ownerId) as {
      role: string;
      email: string;
      password_hash: string;
      pin_hash: string;
      is_active: number;
    };
    expect(ownerRow.role).toBe('OWNER');
    expect(ownerRow.email).toBe('owner@kafe.test');
    expect(ownerRow.is_active).toBe(1);
    expect(ownerRow.password_hash).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(ownerRow.pin_hash).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(verifySecret('password-uji-123', ownerRow.password_hash)).toBe(true);
    expect(verifySecret('salah', ownerRow.password_hash)).toBe(false);
    expect(verifySecret('246810', ownerRow.pin_hash)).toBe(true);
    expect(verifySecret('000000', ownerRow.pin_hash)).toBe(false);

    const taxRules = db
      .prepare(
        'SELECT order_type, service_charge_pct, tax_pct, tax_includes_service FROM order_type_tax_rules WHERE outlet_id = ?',
      )
      .all(outletId) as {
      order_type: string;
      service_charge_pct: number;
      tax_pct: number;
      tax_includes_service: number;
    }[];
    expect(taxRules).toHaveLength(3);
    expect(
      taxRules.find((r) => r.order_type === 'DINE_IN')?.service_charge_pct,
    ).toBe(5);
    expect(taxRules.find((r) => r.order_type === 'DINE_IN')?.tax_pct).toBe(10);
    expect(
      taxRules.find((r) => r.order_type === 'TAKEAWAY')?.service_charge_pct,
    ).toBe(0);
    expect(taxRules.find((r) => r.order_type === 'TAKEAWAY')?.tax_pct).toBe(10);
    expect(
      taxRules.find((r) => r.order_type === 'DELIVERY')?.service_charge_pct,
    ).toBe(0);
    expect(taxRules.find((r) => r.order_type === 'DELIVERY')?.tax_pct).toBe(0);

    const channels = db
      .prepare(
        'SELECT channel_code FROM delivery_channels WHERE outlet_id = ? ORDER BY channel_code',
      )
      .all(outletId) as { channel_code: string }[];
    expect(channels.map((c) => c.channel_code)).toEqual([
      'GOFOOD',
      'GRABFOOD',
      'SHOPEEFOOD',
    ]);

    const productCount = (
      db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }
    ).c;
    const orderCount = (
      db.prepare('SELECT COUNT(*) as c FROM orders').get() as { c: number }
    ).c;
    expect(productCount).toBe(0);
    expect(orderCount).toBe(0);

    db.close();
  });

  it('requires explicit owner password and PIN in production when no owner exists yet', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevPassword = process.env.SEED_OWNER_PASSWORD;
    const prevPin = process.env.SEED_OWNER_PIN;
    const db = openDb(':memory:');
    runMigrations(db);

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.SEED_OWNER_PASSWORD;
      delete process.env.SEED_OWNER_PIN;

      expect(() => seedDefaultOutlet(db)).toThrow(/SEED_OWNER_PASSWORD|SEED_OWNER_PIN/);

      // Missing only PIN or only password must also fail in production.
      process.env.SEED_OWNER_PASSWORD = 'prod-only-password';
      expect(() => seedDefaultOutlet(db)).toThrow(/SEED_OWNER_PIN/);
      delete process.env.SEED_OWNER_PASSWORD;

      process.env.SEED_OWNER_PIN = '654321';
      expect(() => seedDefaultOutlet(db)).toThrow(/SEED_OWNER_PASSWORD/);
      delete process.env.SEED_OWNER_PIN;

      const outletCount = (
        db.prepare('SELECT COUNT(*) as c FROM outlets').get() as { c: number }
      ).c;
      const userCount = (
        db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }
      ).c;
      expect(outletCount).toBe(0);
      expect(userCount).toBe(0);

      // Env vars in production allow seeding, and subsequent restarts stay idempotent without env vars.
      process.env.SEED_OWNER_PASSWORD = 'prod-strong-password';
      process.env.SEED_OWNER_PIN = '987654';
      const seeded = seedDefaultOutlet(db);
      delete process.env.SEED_OWNER_PASSWORD;
      delete process.env.SEED_OWNER_PIN;

      const restarted = seedDefaultOutlet(db);
      expect(restarted.outletId).toBe(seeded.outletId);
      expect(restarted.ownerId).toBe(seeded.ownerId);
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
      if (prevPassword === undefined) {
        delete process.env.SEED_OWNER_PASSWORD;
      } else {
        process.env.SEED_OWNER_PASSWORD = prevPassword;
      }
      if (prevPin === undefined) {
        delete process.env.SEED_OWNER_PIN;
      } else {
        process.env.SEED_OWNER_PIN = prevPin;
      }
      db.close();
    }
  });

  it('hashes and verifies secrets cleanly with unique salts', () => {
    const h1 = hashSecret('123456');
    const h2 = hashSecret('123456');
    expect(h1).not.toBe(h2);
    expect(h1).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(verifySecret('123456', h1)).toBe(true);
    expect(verifySecret('654321', h1)).toBe(false);
    expect(verifySecret('123456', 'invalid-hash')).toBe(false);
  });

  it('serves GET /api/health returning { ok: true }', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const app = createApp(db);

    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    db.close();
  });
});
