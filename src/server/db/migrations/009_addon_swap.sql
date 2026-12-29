-- How an add-on category's items act on a menu. ADD (syrup, topping) puts the item's recipe on
-- top of the drink. SWAP (milk type, beans) exchanges one line of the menu's recipe for the item's
-- ingredient in the same amount.
ALTER TABLE categories ADD COLUMN addon_kind TEXT NOT NULL DEFAULT 'ADD' CHECK (addon_kind IN ('ADD', 'SWAP'));
-- For a SWAP group: the ingredient of the menu's recipe line that the options exchange.
ALTER TABLE variant_groups ADD COLUMN addon_target_ingredient_id TEXT NULL REFERENCES ingredients(id) ON DELETE SET NULL;
