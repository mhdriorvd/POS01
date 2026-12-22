import { serve } from '@hono/node-server';
import { createApp } from './app';
import { openDb } from './db/client';
import { runMigrations } from './db/migrate';
import { seedDefaultOutlet } from './db/seed';

const dbPath = process.env.DB_PATH ?? './data/pos01.db';
const port = Number(process.env.PORT ?? '3001');

const db = openDb(dbPath);
runMigrations(db);
seedDefaultOutlet(db);

const app = createApp(db);

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`POS01 API aktif di http://localhost:${info.port}`);
});

function shutdown(): void {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
