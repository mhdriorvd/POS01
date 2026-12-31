-- Owner's call (2026-12-31): deleting a menu moves it to Deleted menus instead of removing the row.
-- Past orders keep their link to the menu (reports per menu, stock and COGS on unpaid orders), and
-- the owner can restore it at any time. A deleted menu is also inactive, so the cashier, the QR menu
-- and ordering already turn it away; active_before_delete remembers what Restore puts back.
ALTER TABLE products ADD COLUMN deleted_at TEXT NULL;
ALTER TABLE products ADD COLUMN active_before_delete INTEGER NULL CHECK (active_before_delete IN (0, 1));
