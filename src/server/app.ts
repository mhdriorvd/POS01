import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { createDiskPhotoStorage } from './lib/diskPhotoStorage';
import type { PhotoStorage } from './lib/photoStore';
import { createFailedAttemptLimiter } from './lib/rateLimit';
import type { AppEnv } from './middleware/auth';
import {
  attachRealtimeHub,
  createRealtimeHub,
  type RealtimeHub,
} from './realtime/hub';
import { createAuthRoutes } from './routes/auth';
import { createCatalogRoutes } from './routes/catalog';
import { createEventRoutes } from './routes/events';
import { createInventoryRoutes } from './routes/inventory';
import { createKdsRoutes } from './routes/kds';
import { createOrderRoutes } from './routes/orders';
import { createPosQrRoutes, createQrRoutes } from './routes/qr';
import { createReportRoutes } from './routes/reports';
import { createSettingsRoutes } from './routes/settings';
import { createShiftRoutes } from './routes/shifts';

export function createApp(
  db: DatabaseSync,
  hub?: RealtimeHub,
  /** `photos` replaces the uploads folder (the Cloudflare Worker keeps photos in its database). */
  options: { uploadsDir?: string; photos?: PhotoStorage } = {},
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const realtimeHub = hub ?? createRealtimeHub();
  attachRealtimeHub(db, realtimeHub);
  const photos =
    options.photos ??
    createDiskPhotoStorage(options.uploadsDir ?? process.env.UPLOADS_DIR ?? './data/uploads');

  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('realtimeHub', realtimeHub);
    c.set('photos', photos);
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
  app.route('/api/events', createEventRoutes());
  app.route('/api/inventory', createInventoryRoutes());
  app.route('/api/catalog', createCatalogRoutes());
  app.route('/api/settings', createSettingsRoutes());
  app.route('/api/shifts', createShiftRoutes());
  app.route('/api/orders', createOrderRoutes(sharedLimiter));
  app.route('/api/kds', createKdsRoutes());
  app.route('/api/qr', createQrRoutes());
  app.route('/api/pos', createPosQrRoutes());
  app.route('/api/reports', createReportRoutes());

  return app;
}
