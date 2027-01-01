import { DurableObject } from 'cloudflare:workers';
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { createApp } from '../app';
import { applyMigrations } from '../db/applyMigrations';
import { seedDefaultOutlet } from '../db/seed';
import type { AppEnv } from '../middleware/auth';
import { createRealtimeHub, type RealtimeHub } from '../realtime/hub';
import { expireStaleQrOrdersAllOutlets } from '../services/paymentProvider';
import { DurableSqliteDb } from './durableSqlite';
import { MIGRATIONS } from './migrations';
import { createSqlPhotoStorage } from './sqlPhotoStorage';

/** Same cadence as the Node server's sweep of unpaid QR orders past their time. */
const QR_EXPIRY_SWEEP_INTERVAL_MS = 60_000;

export interface Env {
  POS: DurableObjectNamespace<PosStore>;
  ASSETS: Fetcher;
  /** The first owner account, made once on an empty database. Set with `wrangler secret put`. */
  SEED_OWNER_EMAIL?: string;
  SEED_OWNER_PASSWORD?: string;
  SEED_OWNER_PIN?: string;
}

/** Reads the first owner's login from the secrets; refuses to start without them on an empty database. */
function seedOwner(db: DatabaseSync, env: Env): string | null {
  const hasOwner = db.prepare("SELECT 1 FROM users WHERE role = 'OWNER' LIMIT 1").get();
  const email = env.SEED_OWNER_EMAIL?.trim();
  const password = env.SEED_OWNER_PASSWORD;
  const pin = env.SEED_OWNER_PIN?.trim();
  if (!hasOwner && (!email || !password?.trim() || !pin)) {
    // Never fall back to the development login (admin123 / 123456) on a public address.
    return 'POS01 is not set up yet: set the SEED_OWNER_EMAIL, SEED_OWNER_PASSWORD and SEED_OWNER_PIN secrets, then reload.';
  }
  seedDefaultOutlet(db, { ownerEmail: email, ownerPassword: password, ownerPin: pin });
  return null;
}

/**
 * The whole POS01 API in one Durable Object: one SQLite database, one realtime hub for the cashier,
 * kitchen and QR menu screens, and an alarm in place of the Node server's timer.
 */
export class PosStore extends DurableObject<Env> {
  private readonly db: DatabaseSync;
  private readonly hub: RealtimeHub;
  private readonly app: Hono<AppEnv>;
  private readonly setupError: string | null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = new DurableSqliteDb(ctx.storage.sql, ctx.storage).asDatabase();
    applyMigrations(this.db, MIGRATIONS);
    this.setupError = seedOwner(this.db, env);
    this.hub = createRealtimeHub();
    this.app = createApp(this.db, this.hub, { photos: createSqlPhotoStorage(this.db) });
    void ctx.blockConcurrencyWhile(async () => {
      if ((await ctx.storage.getAlarm()) === null) {
        await ctx.storage.setAlarm(Date.now() + QR_EXPIRY_SWEEP_INTERVAL_MS);
      }
    });
  }

  override async fetch(request: Request): Promise<Response> {
    if (this.setupError) {
      return Response.json({ error: this.setupError, code: 'SETUP_REQUIRED' }, { status: 503 });
    }
    return this.app.fetch(request);
  }

  override async alarm(): Promise<void> {
    try {
      expireStaleQrOrdersAllOutlets(this.db, this.hub);
    } catch (err) {
      console.error('Expired QR order cleanup failed:', err);
    }
    await this.ctx.storage.setAlarm(Date.now() + QR_EXPIRY_SWEEP_INTERVAL_MS);
  }
}

/**
 * Static files (the built app) come from the assets; /api goes to the one PosStore. The client
 * address is taken from Cloudflare, never from headers the browser could fake, so the PIN and login
 * attempt limits count per real visitor.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }
    const headers = new Headers(request.headers);
    headers.delete('x-forwarded-for');
    headers.delete('x-real-ip');
    const clientIp = request.headers.get('cf-connecting-ip');
    if (clientIp) headers.set('x-real-ip', clientIp);
    const store = env.POS.get(env.POS.idFromName('main'));
    return store.fetch(new Request(request, { headers }));
  },
} satisfies ExportedHandler<Env>;
