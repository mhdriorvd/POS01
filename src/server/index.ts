import { serve } from '@hono/node-server';
import { createApp } from './app';
import { openDb } from './db/client';
import { runMigrations } from './db/migrate';
import { seedDefaultOutlet } from './db/seed';
import { createRealtimeHub } from './realtime/hub';
import { expireStaleQrOrdersAllOutlets } from './services/paymentProvider';

const QR_EXPIRY_SWEEP_INTERVAL_MS = 60_000;

const dbPath = process.env.DB_PATH ?? './data/pos01.db';
const port = Number(process.env.PORT ?? '3001');

const db = openDb(dbPath);
runMigrations(db);
seedDefaultOutlet(db);

const hub = createRealtimeHub();
const app = createApp(db, hub);

const expirySweepTimer = setInterval(() => {
  try {
    expireStaleQrOrdersAllOutlets(db, hub);
  } catch (err) {
    console.error('Gagal menjalankan pembersihan pesanan QR kedaluwarsa:', err);
  }
}, QR_EXPIRY_SWEEP_INTERVAL_MS);
expirySweepTimer.unref?.();

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`POS01 API aktif di http://localhost:${info.port}`);
});

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  clearInterval(expirySweepTimer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
