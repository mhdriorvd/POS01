-- Owner's call (2026-12-31): drop the table columns nothing uses any more. No row is deleted and no
-- other column changes; a table keeps its code, label, qr_token, area, is_active and deleted_at.
--
-- tables.capacity: the "Seats" field of the table form. It was shown nowhere else (not in the list,
-- the sticker, the QR menu or the cashier), so the field is gone and so is the column.
ALTER TABLE tables DROP COLUMN capacity;

-- tables.status (AVAILABLE / OCCUPIED): table occupancy, turned off on 2026-12-31 (paying a dine-in
-- order no longer marks the table, and the API stopped returning it). Nothing reads or writes it.
ALTER TABLE tables DROP COLUMN status;

-- table_areas.sort_order: the area display order. Areas are listed A to Z with no ordering setting, so
-- only the backfill in 013_table_areas.sql ever wrote it. 013 stays as it ran; it still writes the column
-- on a fresh database, and this drops it right after.
ALTER TABLE table_areas DROP COLUMN sort_order;
