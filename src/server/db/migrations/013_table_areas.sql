-- Owner's call (2026-12-31): table areas (Indoor, Teras, ...) are managed like menu categories and
-- picked from a list in the table form, not typed. tables.area stays a TEXT column that holds the
-- area's name, so the QR menu, KDS and cashier keep reading it as before; renaming an area renames it there.
CREATE TABLE table_areas (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One name per outlet, whatever the letter case.
CREATE UNIQUE INDEX idx_table_areas_outlet_name ON table_areas(outlet_id, name COLLATE NOCASE);

-- One area for each distinct area the tables already use (trimmed, letter case ignored), per outlet,
-- ordered by name and spaced 10, 20, 30, ... so the owner can slot a new one in between.
INSERT INTO table_areas (id, outlet_id, name, sort_order)
SELECT 'area-' || lower(hex(randomblob(8))),
       outlet_id,
       name,
       ROW_NUMBER() OVER (PARTITION BY outlet_id ORDER BY name COLLATE NOCASE, name) * 10
FROM (
  SELECT outlet_id, MIN(trim(area)) AS name
  FROM tables
  WHERE trim(area) <> ''
  GROUP BY outlet_id, lower(trim(area))
);

-- A table holds its area's name exactly as the list spells it ('indoor' and ' Indoor ' become 'Indoor').
UPDATE tables
SET area = (
  SELECT a.name FROM table_areas a
  WHERE a.outlet_id = tables.outlet_id AND a.name = trim(tables.area) COLLATE NOCASE
)
WHERE EXISTS (
  SELECT 1 FROM table_areas a
  WHERE a.outlet_id = tables.outlet_id AND a.name = trim(tables.area) COLLATE NOCASE
);
