// The migration SQL bundled into the Worker as text (wrangler's Text rule for *.sql): a Worker has
// no folder to read. tests/server/cloudflare-adapter.test.ts fails when a new migration file is
// missing from this list.
import type { Migration } from '../db/applyMigrations';
import m001 from '../db/migrations/001_initial.sql';
import m002 from '../db/migrations/002_qr_tracking_token.sql';
import m003 from '../db/migrations/003_product_favorites.sql';
import m004 from '../db/migrations/004_product_highlight.sql';
import m005 from '../db/migrations/005_standard_groups.sql';
import m006 from '../db/migrations/006_stock_in_receipts.sql';
import m007 from '../db/migrations/007_ingredient_category.sql';
import m008 from '../db/migrations/008_addon_categories.sql';
import m009 from '../db/migrations/009_addon_swap.sql';
import m010 from '../db/migrations/010_ice_sugar_percent.sql';
import m011 from '../db/migrations/011_product_soft_delete.sql';
import m012 from '../db/migrations/012_number_stands.sql';
import m013 from '../db/migrations/013_table_areas.sql';
import m014 from '../db/migrations/014_table_codes.sql';
import m015 from '../db/migrations/015_drop_unused_table_columns.sql';
import m016 from '../db/migrations/016_category_kind.sql';

export const MIGRATIONS: readonly Migration[] = [
  { filename: '001_initial.sql', sql: m001 },
  { filename: '002_qr_tracking_token.sql', sql: m002 },
  { filename: '003_product_favorites.sql', sql: m003 },
  { filename: '004_product_highlight.sql', sql: m004 },
  { filename: '005_standard_groups.sql', sql: m005 },
  { filename: '006_stock_in_receipts.sql', sql: m006 },
  { filename: '007_ingredient_category.sql', sql: m007 },
  { filename: '008_addon_categories.sql', sql: m008 },
  { filename: '009_addon_swap.sql', sql: m009 },
  { filename: '010_ice_sugar_percent.sql', sql: m010 },
  { filename: '011_product_soft_delete.sql', sql: m011 },
  { filename: '012_number_stands.sql', sql: m012 },
  { filename: '013_table_areas.sql', sql: m013 },
  { filename: '014_table_codes.sql', sql: m014 },
  { filename: '015_drop_unused_table_columns.sql', sql: m015 },
  { filename: '016_category_kind.sql', sql: m016 },
];
