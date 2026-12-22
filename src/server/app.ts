import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';

export function createApp(db: DatabaseSync): Hono {
  const app = new Hono();

  app.get('/api/health', (c) => {
    try {
      db.prepare('SELECT 1').get();
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 500);
    }
  });

  return app;
}
