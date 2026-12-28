import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../src/server/db/client';
import { seedDemoData } from '../../src/server/db/demoSeed';
import { runMigrations } from '../../src/server/db/migrate';
import { seedDefaultOutlet } from '../../src/server/db/seed';
import { getFinancialSummary } from '../../src/server/services/reportService';

// 12:30 WIB, mid-way through the morning shift.
const NOW_MS = Date.parse('2026-12-24T12:30:00+07:00');

function seededDb() {
  const db = openDb(':memory:');
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db, {
    ownerEmail: 'owner@demo.test',
    ownerPassword: 'rahasia123',
    ownerPin: '654321',
  });
  const result = seedDemoData(db, {
    outletId,
    ownerId,
    ownerPin: '654321',
    historyDays: 3,
    nowMs: NOW_MS,
  });
  return { db, outletId, ownerId, result };
}

describe('seedDemoData', () => {
  let db: DatabaseSync;
  let outletId: string;
  let ownerId: string;
  let result: ReturnType<typeof seedDemoData>;

  beforeAll(() => {
    ({ db, outletId, ownerId, result } = seededDb());
  }, 120_000);

  const all = <T>(sql: string, ...params: Array<string | number>): T[] =>
    db.prepare(sql).all(...params) as T[];
  const one = <T>(sql: string, ...params: Array<string | number>): T =>
    db.prepare(sql).get(...params) as T;

  it('builds the full menu with photos that exist in public/', () => {
    const products = all<{ name: string; image_url: string | null }>(
      'SELECT name, image_url FROM products WHERE outlet_id = ?',
      outletId,
    );
    expect(products).toHaveLength(26);
    for (const p of products) {
      expect(p.image_url, p.name).toMatch(/^\/demo\/menu\/[a-z-]+\.webp$/);
      expect(existsSync(join('public', p.image_url as string)), p.image_url as string).toBe(true);
    }
    const outlet = one<{ name: string; logo_url: string }>(
      'SELECT name, logo_url FROM outlets WHERE id = ?',
      outletId,
    );
    expect(outlet.name).toBe('Azhariv Coffee');
    expect(existsSync(join('public', outlet.logo_url))).toBe(true);
  });

  it('labels four popular menus Best Seller and two menus New Menu so both cashier chips show on a fresh demo', () => {
    const labelled = (highlight: string) =>
      all<{ name: string }>(
        'SELECT name FROM products WHERE outlet_id = ? AND highlight = ? ORDER BY sort_order',
        outletId,
        highlight,
      ).map((p) => p.name);
    expect(labelled('BEST_SELLER')).toEqual([
      'Es Kopi Susu Gula Aren',
      'Caffe Latte',
      'Nasi Goreng Kampung',
      'Ayam Geprek',
    ]);
    expect(labelled('NEW_MENU')).toEqual(['Red Velvet Latte', 'Nasi Ayam Sambal Matah']);
    expect(
      one<{ n: number }>('SELECT COUNT(*) AS n FROM products WHERE outlet_id = ? AND highlight IS NOT NULL', outletId).n,
    ).toBe(6);
  });

  it('records trading history every day, including today up to now', () => {
    const days = all<{ day: string; n: number }>(
      `SELECT date(paid_at, '+7 hours') AS day, COUNT(*) AS n FROM orders
       WHERE outlet_id = ? AND paid_at IS NOT NULL GROUP BY day ORDER BY day`,
      outletId,
    );
    expect(days.map((d) => d.day)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
    for (const d of days) expect(d.n).toBeGreaterThan(10);
    const future = one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM orders WHERE outlet_id = ? AND paid_at > ?',
      outletId,
      new Date(NOW_MS).toISOString().slice(0, 19).replace('T', ' '),
    );
    expect(future.n).toBe(0);
    expect(result.ordersSkipped).toBe(0);
    expect(result.refunds).toBeGreaterThanOrEqual(1);
  });

  it('feeds the reports with sales, HPP and refunds', () => {
    const summary = getFinancialSummary(db, outletId, {
      fromIso: '2026-12-21T00:00:00+07:00',
      toIso: '2026-12-24T23:59:59+07:00',
    });
    const paid = one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM orders WHERE outlet_id = ? AND paid_at IS NOT NULL',
      outletId,
    );
    expect(summary.orderCount).toBe(paid.n);
    expect(summary.grossSalesRp).toBeGreaterThan(0);
    expect(summary.totalCogsRp).toBeGreaterThan(0);
    expect(summary.grossMarginPct).toBeGreaterThan(40);
    expect(summary.grossMarginPct).toBeLessThan(90);
    expect(summary.refundCount).toBe(result.refunds);
    expect(summary.ojolCommissionRp).toBeGreaterThan(0);
  });

  it('leaves one shift open for the cashier and closes the past ones', () => {
    const open = all<{ opened_by_user_id: string }>(
      "SELECT opened_by_user_id FROM shifts WHERE outlet_id = ? AND status = 'OPEN'",
      outletId,
    );
    expect(open).toHaveLength(1);
    expect(result.shiftsClosed).toBe(6);
    expect(
      one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM shifts WHERE outlet_id = ? AND status = 'CLOSED' AND closed_at IS NOT NULL",
        outletId,
      ).n,
    ).toBe(6);
  });

  it('only keeps the last minutes of kitchen work in progress and nothing waiting to print', () => {
    const cutoff = new Date(NOW_MS - 25 * 60_000).toISOString().slice(0, 19).replace('T', ' ');
    const staleActive = one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM kds_tickets
       WHERE outlet_id = ? AND kds_status <> 'READY' AND datetime(created_at) < ?`,
      outletId,
      cutoff,
    );
    expect(staleActive.n).toBe(0);
    const pending = one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM print_jobs WHERE outlet_id = ? AND status <> 'PRINTED'",
      outletId,
    );
    expect(pending.n).toBe(0);
    expect(
      one<{ n: number }>("SELECT COUNT(*) AS n FROM orders WHERE outlet_id = ? AND status = 'DRAFT'", outletId).n,
    ).toBe(1);
  });

  it('ends with a short low-stock list and no negative stock', () => {
    const low = all<{ name: string; current_stock: number; min_stock: number }>(
      'SELECT name, current_stock, min_stock FROM ingredients WHERE outlet_id = ? AND current_stock < min_stock',
      outletId,
    );
    expect(low.map((i) => i.name).sort()).toEqual(['Bubuk Matcha Uji', 'Keju Cheddar', 'Susu Oat Barista']);
    for (const i of low) expect(i.current_stock).toBeGreaterThan(0);
    expect(
      one<{ n: number }>('SELECT COUNT(*) AS n FROM ingredients WHERE outlet_id = ? AND current_stock < 0', outletId).n,
    ).toBe(0);
  });

  it('refuses to run twice on the same outlet', () => {
    expect(() =>
      seedDemoData(db, { outletId, ownerId, ownerPin: '654321', historyDays: 1, nowMs: NOW_MS }),
    ).toThrow(/sudah memiliki produk/);
  });
});
