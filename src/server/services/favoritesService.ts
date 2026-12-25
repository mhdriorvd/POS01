import type { DatabaseSync } from 'node:sqlite';
import { CatalogError } from './catalogService';

/** Ids of the menus the owner marked as favorites for the cashier screen. */
export function listFavoriteProductIds(
  db: DatabaseSync,
  outletId: string,
): Set<string> {
  const rows = db
    .prepare('SELECT product_id FROM product_favorites WHERE outlet_id = ?')
    .all(outletId) as Array<{ product_id: string }>;
  return new Set(rows.map((row) => row.product_id));
}

/**
 * Marks or unmarks a menu as a favorite for the whole outlet. Idempotent: asking for the state a menu
 * already has changes nothing. A menu of another outlet is reported as not found.
 */
export function setProductFavorite(
  db: DatabaseSync,
  outletId: string,
  productId: string,
  favorite: boolean,
): { productId: string; isFavorite: boolean } {
  const product = db
    .prepare('SELECT id FROM products WHERE id = ? AND outlet_id = ?')
    .get(productId, outletId) as { id: string } | undefined;
  if (!product) {
    throw new CatalogError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }

  if (favorite) {
    db.prepare(
      `INSERT INTO product_favorites (outlet_id, product_id, created_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT (outlet_id, product_id) DO NOTHING`,
    ).run(outletId, productId);
  } else {
    db.prepare(
      'DELETE FROM product_favorites WHERE outlet_id = ? AND product_id = ?',
    ).run(outletId, productId);
  }
  return { productId, isFavorite: favorite };
}
