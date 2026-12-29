-- The category the owner picks for an ingredient (see src/shared/ingredientCategories.ts).
-- Older ingredients keep NULL and show as "No category" until the owner picks one.
ALTER TABLE ingredients ADD COLUMN category TEXT
  CHECK (category IS NULL OR category IN ('BASE', 'DAILY', 'SYRUP', 'POWDER', 'FOOD', 'PACKAGING', 'OFFICE', 'CLEANING'));
