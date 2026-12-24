/**
 * npm run seed:demo -- --reset [--days=14]
 *
 * Builds a demo database ("Rindang Kopi & Dapur") at DB_PATH (default ./data/pos01.db).
 * --reset deletes the existing database first; stop `npm run dev:server` before that,
 * because the API server keeps the file open.
 */
import { existsSync, rmSync } from 'node:fs';
import { getFinancialSummary, getProductPerformance } from '../services/reportService';
import { openDb } from './client';
import { DEMO_OUTLET_PROFILE, seedDemoData } from './demoSeed';
import { runMigrations } from './migrate';
import { seedDefaultOutlet } from './seed';

const rupiah = (n: number): string => `Rp${Math.round(n).toLocaleString('id-ID')}`;

function main(): void {
  if (process.env.NODE_ENV === 'production') {
    console.error('Demo data cannot be seeded in production.');
    process.exit(1);
  }

  const args = process.argv.slice(2);
  const reset = args.includes('--reset');
  const daysArg = args.find((a) => a.startsWith('--days='));
  const historyDays = daysArg ? Number(daysArg.slice('--days='.length)) : 14;
  if (!Number.isInteger(historyDays) || historyDays < 1 || historyDays > 60) {
    console.error('--days must be a whole number from 1 to 60.');
    process.exit(1);
  }
  const dbPath = process.env.DB_PATH ?? './data/pos01.db';

  if (reset) {
    for (const suffix of ['', '-wal', '-shm']) {
      const file = `${dbPath}${suffix}`;
      if (!existsSync(file)) continue;
      try {
        rmSync(file);
      } catch {
        console.error(
          `Couldn't delete ${file}. Stop "npm run dev:server" first, then run this command again.`,
        );
        process.exit(1);
      }
    }
  }

  const db = openDb(dbPath);
  runMigrations(db);
  const { outletId, ownerId } = seedDefaultOutlet(db);
  const ownerPin = process.env.SEED_OWNER_PIN ?? '123456';

  const started = Date.now();
  let result;
  try {
    result = seedDemoData(db, { outletId, ownerId, ownerPin, historyDays });
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    db.close();
    process.exit(1);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);

  const daily = db
    .prepare(
      `SELECT date(paid_at, '+7 hours') AS day, COUNT(*) AS orders, SUM(total_amount) AS total
       FROM orders
       WHERE outlet_id = ? AND paid_at IS NOT NULL
       GROUP BY day ORDER BY day`,
    )
    .all(outletId) as Array<{ day: string; orders: number; total: number }>;

  const fromIso = `${daily[0]?.day ?? new Date().toISOString().slice(0, 10)}T00:00:00+07:00`;
  const toIso = new Date().toISOString();
  const summary = getFinancialSummary(db, outletId, { fromIso, toIso });
  const top = getProductPerformance(db, outletId, { fromIso, toIso })
    .items.slice()
    .sort((a, b) => b.qtySold - a.qtySold)
    .slice(0, 5);

  console.log(`\nDemo data for "${DEMO_OUTLET_PROFILE.name}" done in ${seconds}s -> ${dbPath}\n`);
  console.log('Sales per day (WIB):');
  for (const d of daily) {
    console.log(`  ${d.day}  ${String(d.orders).padStart(3)} orders  ${rupiah(d.total).padStart(14)}`);
  }
  console.log(`\nSummary for ${historyDays} days + today:`);
  console.log(`  Orders           ${summary.orderCount} (refund ${summary.refundCount})`);
  console.log(`  Gross sales      ${rupiah(summary.grossSalesRp)}`);
  console.log(`  Net sales        ${rupiah(summary.netSalesRp)}`);
  console.log(`  COGS             ${rupiah(summary.totalCogsRp)}`);
  console.log(`  Gross profit     ${rupiah(summary.grossProfitRp)} (margin ${summary.grossMarginPct.toFixed(1)}%)`);
  console.log(`  Delivery app fee ${rupiah(summary.ojolCommissionRp)}`);
  console.log('\nBest sellers:');
  top.forEach((p, i) => console.log(`  ${i + 1}. ${p.productName} (${p.qtySold})`));
  console.log(`\nShifts closed: ${result.shiftsClosed}, open shift now: ${result.openShiftId ? 'yes' : 'no'}`);
  console.log(`Low stock: ${result.lowStockIngredients.join(', ')}`);
  if (result.ordersSkipped > 0) {
    console.log(`Simulated orders skipped: ${result.ordersSkipped}`);
  }
  console.log('\nDemo accounts (the owner comes from the base seed):');
  for (const s of result.staff) {
    console.log(`  ${s.role.padEnd(8)} ${s.name.padEnd(16)} ${s.email.padEnd(20)} password ${s.password}  PIN ${s.pin}`);
  }
  console.log('');
  db.close();
}

main();
