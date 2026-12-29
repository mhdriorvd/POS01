-- One row per stock-in save (manual or scanned receipt). Its stock movements point here through
-- stock_movements.reference_id (reference_type stays 'STOCK_IN'), so older stock ins are unchanged.
CREATE TABLE stock_in_receipts (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  user_id TEXT REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Proof photos (receipt or the items bought). The file lives on disk under UPLOADS_DIR/stock-in;
-- file_name is made by the server and never taken from the upload.
CREATE TABLE stock_in_photos (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL REFERENCES stock_in_receipts(id) ON DELETE CASCADE,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  sort_order INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_stock_in_photos_receipt ON stock_in_photos (receipt_id, sort_order);
