-- One label per menu, chosen by the owner in the menu form and shown as a cashier category.
-- Replaces the favorites list of 003: every favorite becomes a Best Seller.
ALTER TABLE products ADD COLUMN highlight TEXT NULL CHECK (highlight IN ('BEST_SELLER', 'NEW_MENU'));

UPDATE products SET highlight = 'BEST_SELLER' WHERE id IN (SELECT product_id FROM product_favorites);

DROP INDEX IF EXISTS idx_product_favorites_product;
DROP TABLE IF EXISTS product_favorites;
