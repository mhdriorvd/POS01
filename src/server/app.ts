import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { createFailedAttemptLimiter } from './lib/rateLimit';
import type { AppEnv } from './middleware/auth';
import { createAuthRoutes } from './routes/auth';
import { createCatalogRoutes } from './routes/catalog';
import { createInventoryRoutes } from './routes/inventory';
import { createOrderRoutes } from './routes/orders';
import { createSettingsRoutes } from './routes/settings';
import { createShiftRoutes } from './routes/shifts';

export function createApp(db: DatabaseSync): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    c.set('db', db);
    await next();
  });

  app.get('/api/health', (c) => {
    try {
      db.prepare('SELECT 1').get();
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 500);
    }
  });

  const sharedLimiter = createFailedAttemptLimiter();

  app.route('/api/auth', createAuthRoutes(sharedLimiter));
  app.route('/api/inventory', createInventoryRoutes());
  app.route('/api/catalog', createCatalogRoutes());
  app.route('/api/settings', createSettingsRoutes());
  app.route('/api/shifts', createShiftRoutes());
  app.route('/api/orders', createOrderRoutes(sharedLimiter));

  return app;
}
