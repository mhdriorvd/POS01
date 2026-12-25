-- Favorite menus on the cashier screen: one list per outlet, shared by every tablet and account.
-- Keyed by outlet so the list stays correct whether products are per outlet or shared later.
CREATE TABLE IF NOT EXISTS product_favorites (
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (outlet_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_product_favorites_product ON product_favorites(product_id);
