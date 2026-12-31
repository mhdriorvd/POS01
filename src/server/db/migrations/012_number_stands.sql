-- Owner's call (2026-12-31): a dine-in order at the cashier carries a numbered stand (the card the
-- customer takes to a seat) instead of a table from the Tables list. The number belongs to the order,
-- so it stays on the record after payment; stand_count is how many numbers the outlet has (1..stand_count).
ALTER TABLE orders ADD COLUMN stand_number INTEGER NULL CHECK (stand_number IS NULL OR stand_number BETWEEN 1 AND 99);
ALTER TABLE outlets ADD COLUMN stand_count INTEGER NOT NULL DEFAULT 30 CHECK (stand_count BETWEEN 1 AND 99);
