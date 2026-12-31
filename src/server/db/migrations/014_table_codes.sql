-- Owner's call (2026-12-31): a table's code is made from its area, like an ingredient SKU: the area's
-- 3-letter prefix and the table's number (IND-01). Every table is recoded once, by the data step that
-- runs right after this file (src/server/db/dataSteps/tableCodes.ts); it also gives each existing area
-- its prefix. A table never changes area, and a deleted table only leaves the lists, so its row (and its
-- number) stays for the order history.
ALTER TABLE table_areas ADD COLUMN code_prefix TEXT CHECK (code_prefix IS NULL OR code_prefix GLOB '[A-Z][A-Z][A-Z]');

-- One prefix per area within an outlet. An area is given its prefix when it is made and keeps it through
-- every rename, so the codes already printed stay right.
CREATE UNIQUE INDEX idx_table_areas_outlet_prefix ON table_areas(outlet_id, code_prefix) WHERE code_prefix IS NOT NULL;

-- NULL while the table is in use; the time it was deleted otherwise.
ALTER TABLE tables ADD COLUMN deleted_at TEXT;
