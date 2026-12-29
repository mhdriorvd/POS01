-- Marks a menu category whose items are add-ons (syrup, topping): hidden from the cashier and
-- QR menu, and copied as an option group into the menus that tick it.
ALTER TABLE categories ADD COLUMN is_addon INTEGER NOT NULL DEFAULT 0 CHECK (is_addon IN (0, 1));
-- The add-on category an option group was made from; NULL for standard and hand-made groups.
ALTER TABLE variant_groups ADD COLUMN addon_category_id TEXT NULL REFERENCES categories(id) ON DELETE CASCADE;
-- The add-on item an option was made from; NULL for every other option.
ALTER TABLE variants ADD COLUMN addon_product_id TEXT NULL REFERENCES products(id) ON DELETE SET NULL;
