import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../middleware/auth';
import { CatalogError } from '../services/catalogService';
import { setProductFavorite } from '../services/favoritesService';
import { formatZodErrorId } from './catalog';

const favoriteSchema = z.object({
  favorite: z.boolean({ message: 'The favorite value must be true or false.' }),
});

async function readJsonBody(
  c: Context<AppEnv>,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data = await c.req.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: c.json(
        { error: 'Invalid JSON format.', code: 'INVALID_JSON' },
        400,
      ),
    };
  }
}

/** Cashier-screen favorites: one list per outlet, shared by every tablet and account. */
export function createPosFavoriteRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.put(
    '/favorites/:productId',
    requireAuth(['OWNER', 'CASHIER']),
    async (c) => {
      const raw = await readJsonBody(c);
      if (!raw.ok) return raw.response;
      const parsed = favoriteSchema.safeParse(raw.data);
      if (!parsed.success) {
        return c.json(
          {
            error: formatZodErrorId(parsed.error, 'Invalid favorite data.'),
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }
      try {
        const user = c.get('user');
        const result = setProductFavorite(
          c.get('db'),
          user.outletId,
          c.req.param('productId').trim(),
          parsed.data.favorite,
        );
        return c.json(result, 200);
      } catch (err) {
        if (err instanceof CatalogError) {
          return c.json({ error: err.userMessage, code: err.code }, err.status);
        }
        throw err;
      }
    },
  );

  return router;
}
