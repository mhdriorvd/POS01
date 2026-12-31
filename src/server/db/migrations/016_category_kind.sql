-- Owner's call (2026-12-31): every menu category is a Drink or a Food. The type is a label plus a default:
-- a menu picked into a Drink category is made at the Bar, into a Food category at the Kitchen, and the owner
-- can still change the station per menu. Nothing else reads it (no hiding of options, no grouping of chips).
--
-- categories.kind: 'DRINK' or 'FOOD' for a menu category, NULL for an add-on category (is_addon = 1), which
-- has no station of its own.
ALTER TABLE categories ADD COLUMN kind TEXT CHECK (kind IS NULL OR kind IN ('DRINK', 'FOOD'));

-- Backfill, menu categories only: a category is FOOD when more of its live menus (deleted_at IS NULL) are made
-- at the Kitchen than at the Bar, and DRINK otherwise. That covers a tie, an empty category and a category of
-- NONE menus, which is the Bar default they have today. No menu's station changes.
UPDATE categories
SET kind = CASE
  WHEN (SELECT COUNT(*) FROM products p
        WHERE p.category_id = categories.id AND p.deleted_at IS NULL AND p.station = 'KITCHEN')
     > (SELECT COUNT(*) FROM products p
        WHERE p.category_id = categories.id AND p.deleted_at IS NULL AND p.station = 'BAR')
  THEN 'FOOD'
  ELSE 'DRINK'
END
WHERE is_addon = 0;
