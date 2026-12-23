-- POS01 initial schema (Phase 1)
-- All currency columns store integer Rupiah.
-- Ingredient WAC stores integer micro-Rupiah (Rupiah * 1000) per base unit.
-- Every operational table includes outlet_id for Phase 2 multi-outlet readiness.

CREATE TABLE outlets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  logo_url TEXT,
  static_qris_url TEXT,
  demo_payment_enabled INTEGER NOT NULL DEFAULT 0 CHECK (demo_payment_enabled IN (0, 1)),
  kds_sla_warn_min INTEGER NOT NULL DEFAULT 10 CHECK (kds_sla_warn_min > 0),
  kds_sla_critical_min INTEGER NOT NULL DEFAULT 15 CHECK (kds_sla_critical_min > kds_sla_warn_min),
  printer_config_json TEXT NOT NULL DEFAULT '{}',
  language TEXT NOT NULL DEFAULT 'id',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  name TEXT NOT NULL,
  email TEXT,
  password_hash TEXT,
  pin_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'CASHIER', 'BARISTA', 'KITCHEN')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX idx_users_outlet_email
  ON users(outlet_id, lower(email))
  WHERE email IS NOT NULL;

CREATE INDEX idx_users_outlet_role ON users(outlet_id, role);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_sessions_user ON sessions(outlet_id, user_id);

CREATE TABLE shifts (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  opened_by_user_id TEXT NOT NULL REFERENCES users(id),
  closed_by_user_id TEXT REFERENCES users(id),
  opening_cash INTEGER NOT NULL DEFAULT 0 CHECK (opening_cash >= 0),
  expected_cash INTEGER,
  actual_cash INTEGER,
  variance INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  opened_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);

CREATE UNIQUE INDEX idx_shifts_one_open_per_outlet
  ON shifts(outlet_id)
  WHERE status = 'OPEN';

CREATE INDEX idx_shifts_outlet_status ON shifts(outlet_id, status, opened_at);

CREATE TABLE cash_movements (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('IN', 'OUT')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_cash_movements_shift ON cash_movements(outlet_id, shift_id);

CREATE TABLE tables (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  area TEXT NOT NULL DEFAULT 'Utama',
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  qr_token TEXT NOT NULL UNIQUE,
  capacity INTEGER NOT NULL DEFAULT 2 CHECK (capacity > 0),
  status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'OCCUPIED')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (outlet_id, code)
);

CREATE INDEX idx_tables_outlet ON tables(outlet_id, area);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (outlet_id, name)
);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  sku TEXT NOT NULL,
  barcode TEXT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  product_type TEXT NOT NULL DEFAULT 'REGULAR' CHECK (product_type IN ('REGULAR', 'COMBO')),
  station TEXT NOT NULL DEFAULT 'BAR' CHECK (station IN ('BAR', 'KITCHEN', 'NONE')),
  base_price INTEGER NOT NULL DEFAULT 0 CHECK (base_price >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  manual_available_override INTEGER NOT NULL DEFAULT 0 CHECK (manual_available_override IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (outlet_id, sku)
);

CREATE INDEX idx_products_outlet_category ON products(outlet_id, category_id, sort_order);

CREATE TABLE delivery_channels (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  channel_code TEXT NOT NULL CHECK (channel_code IN ('GOFOOD', 'GRABFOOD', 'SHOPEEFOOD', 'CAFE_COURIER')),
  display_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  default_markup_pct REAL NOT NULL DEFAULT 0 CHECK (default_markup_pct >= 0),
  commission_pct REAL NOT NULL DEFAULT 0 CHECK (commission_pct >= 0 AND commission_pct <= 100),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (outlet_id, channel_code)
);

CREATE TABLE product_channel_prices (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  channel_code TEXT NOT NULL CHECK (channel_code IN ('GOFOOD', 'GRABFOOD', 'SHOPEEFOOD', 'CAFE_COURIER')),
  override_price INTEGER NOT NULL CHECK (override_price >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (outlet_id, product_id, channel_code)
);

CREATE TABLE combo_items (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  combo_product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  component_product_id TEXT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  allow_variant_selection INTEGER NOT NULL DEFAULT 1 CHECK (allow_variant_selection IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  CHECK (combo_product_id <> component_product_id),
  UNIQUE (combo_product_id, component_product_id)
);

CREATE INDEX idx_combo_items_combo ON combo_items(outlet_id, combo_product_id);

CREATE TABLE variant_groups (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_required INTEGER NOT NULL DEFAULT 0 CHECK (is_required IN (0, 1)),
  is_multi_select INTEGER NOT NULL DEFAULT 0 CHECK (is_multi_select IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_variant_groups_product ON variant_groups(outlet_id, product_id);

CREATE TABLE variants (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  variant_group_id TEXT NOT NULL REFERENCES variant_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_delta INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_variants_group ON variants(outlet_id, variant_group_id);

CREATE TABLE ingredients (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  ingredient_type TEXT NOT NULL CHECK (ingredient_type IN ('RAW', 'SUB_RECIPE')),
  base_unit TEXT NOT NULL,
  purchase_unit TEXT NOT NULL,
  purchase_conversion REAL NOT NULL DEFAULT 1 CHECK (purchase_conversion > 0),
  current_stock REAL NOT NULL DEFAULT 0,
  min_stock REAL NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  wac_cost_micros INTEGER NOT NULL DEFAULT 0 CHECK (wac_cost_micros >= 0),
  sub_recipe_yield_qty REAL CHECK (sub_recipe_yield_qty IS NULL OR sub_recipe_yield_qty > 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (outlet_id, sku)
);

CREATE INDEX idx_ingredients_outlet_type ON ingredients(outlet_id, ingredient_type);

CREATE TABLE sub_recipe_formulas (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  sub_recipe_ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  component_ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL CHECK (qty > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (sub_recipe_ingredient_id <> component_ingredient_id),
  UNIQUE (sub_recipe_ingredient_id, component_ingredient_id)
);

CREATE INDEX idx_sub_recipe_formulas_parent ON sub_recipe_formulas(outlet_id, sub_recipe_ingredient_id);

CREATE TABLE batch_productions (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  sub_recipe_ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  batch_multiplier REAL NOT NULL DEFAULT 1 CHECK (batch_multiplier > 0),
  theoretical_yield REAL NOT NULL CHECK (theoretical_yield > 0),
  actual_yield REAL NOT NULL CHECK (actual_yield > 0),
  total_cost INTEGER NOT NULL CHECK (total_cost >= 0),
  unit_cost_micros INTEGER NOT NULL CHECK (unit_cost_micros >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_batch_productions_outlet ON batch_productions(outlet_id, created_at);

CREATE TABLE product_recipes (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL CHECK (qty > 0),
  role_tag TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (product_id, ingredient_id)
);

CREATE INDEX idx_product_recipes_product ON product_recipes(outlet_id, product_id);

CREATE TABLE variant_recipe_rules (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  variant_id TEXT NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  rule_type TEXT NOT NULL CHECK (rule_type IN ('ADD', 'REPLACE', 'REMOVE', 'SCALE')),
  target_role_tag TEXT,
  target_ingredient_id TEXT REFERENCES ingredients(id),
  replacement_ingredient_id TEXT REFERENCES ingredients(id),
  qty REAL CHECK (qty IS NULL OR qty > 0),
  scale_factor REAL CHECK (scale_factor IS NULL OR scale_factor > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_variant_recipe_rules_variant ON variant_recipe_rules(outlet_id, variant_id);

CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('STOCK_IN', 'BATCH_CONSUME', 'BATCH_PRODUCE', 'SALE', 'VOID_RESTOCK', 'WASTE', 'OPNAME')),
  qty_delta REAL NOT NULL,
  balance_after REAL NOT NULL,
  unit_cost_micros INTEGER NOT NULL DEFAULT 0,
  total_cost INTEGER NOT NULL DEFAULT 0,
  reference_type TEXT,
  reference_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_stock_movements_ingredient ON stock_movements(outlet_id, ingredient_id, created_at);

CREATE TABLE stock_opnames (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  system_qty REAL NOT NULL,
  actual_qty REAL NOT NULL CHECK (actual_qty >= 0),
  diff_qty REAL NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_stock_opnames_outlet ON stock_opnames(outlet_id, created_at);

CREATE TABLE coupons (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('PERCENT', 'FIXED')),
  discount_value INTEGER NOT NULL CHECK (discount_value > 0),
  max_discount_amount INTEGER CHECK (max_discount_amount IS NULL OR max_discount_amount >= 0),
  min_order_amount INTEGER NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  channel_scope TEXT NOT NULL DEFAULT 'BOTH' CHECK (channel_scope IN ('POS', 'QR', 'BOTH')),
  quota INTEGER CHECK (quota IS NULL OR quota >= 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  valid_from TEXT,
  valid_until TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (outlet_id, code)
);

CREATE TABLE order_type_tax_rules (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_type TEXT NOT NULL CHECK (order_type IN ('DINE_IN', 'TAKEAWAY', 'DELIVERY')),
  service_charge_pct REAL NOT NULL DEFAULT 0 CHECK (service_charge_pct >= 0 AND service_charge_pct <= 100),
  tax_pct REAL NOT NULL DEFAULT 0 CHECK (tax_pct >= 0 AND tax_pct <= 100),
  tax_includes_service INTEGER NOT NULL DEFAULT 1 CHECK (tax_includes_service IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (outlet_id, order_type)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_number TEXT NOT NULL,
  offline_client_id TEXT,
  source TEXT NOT NULL CHECK (source IN ('POS', 'QR')),
  order_type TEXT NOT NULL CHECK (order_type IN ('DINE_IN', 'TAKEAWAY', 'DELIVERY')),
  delivery_channel TEXT CHECK (delivery_channel IS NULL OR delivery_channel IN ('GOFOOD', 'GRABFOOD', 'SHOPEEFOOD', 'CAFE_COURIER')),
  external_order_ref TEXT,
  table_id TEXT REFERENCES tables(id) ON DELETE SET NULL,
  shift_id TEXT REFERENCES shifts(id),
  cashier_id TEXT REFERENCES users(id),
  customer_name TEXT NOT NULL DEFAULT '',
  queue_number TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'AWAITING_PAYMENT', 'AWAITING_VERIFICATION', 'PAID', 'IN_PROGRESS', 'READY', 'COMPLETED', 'CANCELLED', 'VOIDED', 'REFUNDED')),
  subtotal INTEGER NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  manual_discount_amount INTEGER NOT NULL DEFAULT 0 CHECK (manual_discount_amount >= 0),
  manual_discount_reason TEXT,
  manual_discount_approved_by TEXT REFERENCES users(id),
  coupon_id TEXT REFERENCES coupons(id) ON DELETE SET NULL,
  service_charge_pct REAL NOT NULL DEFAULT 0,
  service_charge_amount INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_amount >= 0),
  tax_pct REAL NOT NULL DEFAULT 0,
  tax_amount INTEGER NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total_amount INTEGER NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  platform_commission_pct REAL NOT NULL DEFAULT 0,
  platform_commission_amount INTEGER NOT NULL DEFAULT 0 CHECK (platform_commission_amount >= 0),
  total_cogs_snapshot INTEGER NOT NULL DEFAULT 0 CHECK (total_cogs_snapshot >= 0),
  payment_proof_url TEXT,
  reject_reason TEXT,
  expires_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  paid_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (outlet_id, offline_client_id),
  UNIQUE (outlet_id, order_number)
);

CREATE INDEX idx_orders_outlet_status ON orders(outlet_id, status, created_at);
CREATE INDEX idx_orders_shift ON orders(outlet_id, shift_id);
CREATE INDEX idx_orders_table ON orders(outlet_id, table_id);

CREATE TABLE coupon_usages (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  coupon_id TEXT NOT NULL REFERENCES coupons(id),
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  discount_amount INTEGER NOT NULL CHECK (discount_amount >= 0),
  used_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (coupon_id, order_id)
);

CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  combo_parent_item_id TEXT REFERENCES order_items(id) ON DELETE CASCADE,
  is_custom INTEGER NOT NULL DEFAULT 0 CHECK (is_custom IN (0, 1)),
  product_name_snapshot TEXT NOT NULL,
  station TEXT NOT NULL DEFAULT 'BAR' CHECK (station IN ('BAR', 'KITCHEN', 'NONE')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  variant_total_delta INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL CHECK (line_total >= 0),
  unit_cogs_snapshot INTEGER NOT NULL DEFAULT 0 CHECK (unit_cogs_snapshot >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_order_items_order ON order_items(outlet_id, order_id);

CREATE TABLE order_item_variants (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_item_id TEXT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  variant_id TEXT REFERENCES variants(id) ON DELETE SET NULL,
  variant_group_name_snapshot TEXT NOT NULL,
  variant_name_snapshot TEXT NOT NULL,
  price_delta INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_order_item_variants_item ON order_item_variants(outlet_id, order_item_id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('CASH', 'QRIS_POS', 'QRIS_TABLE', 'CARD', 'TRANSFER', 'GOFOOD_SETTLEMENT', 'GRABFOOD_SETTLEMENT', 'SHOPEEFOOD_SETTLEMENT')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  cash_received INTEGER,
  cash_change INTEGER,
  reference_no TEXT,
  provider TEXT NOT NULL DEFAULT 'MANUAL',
  provider_ref TEXT,
  status TEXT NOT NULL DEFAULT 'PAID' CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'CANCELLED')),
  confirmed_by_user_id TEXT REFERENCES users(id),
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_payments_order ON payments(outlet_id, order_id);

CREATE TABLE refunds (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  refund_shift_id TEXT REFERENCES shifts(id),
  refund_method TEXT NOT NULL CHECK (refund_method IN ('CASH', 'QRIS_POS', 'QRIS_TABLE', 'CARD', 'TRANSFER', 'GOFOOD_SETTLEMENT', 'GRABFOOD_SETTLEMENT', 'SHOPEEFOOD_SETTLEMENT')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  restock_decision TEXT NOT NULL CHECK (restock_decision IN ('RESTOCK', 'WASTE')),
  approved_by_user_id TEXT NOT NULL REFERENCES users(id),
  processed_by_user_id TEXT NOT NULL REFERENCES users(id),
  refunded_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (order_id)
);

CREATE INDEX idx_refunds_shift ON refunds(outlet_id, refund_shift_id);

CREATE TABLE kds_tickets (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kds_station TEXT NOT NULL CHECK (kds_station IN ('BAR', 'KITCHEN')),
  kds_status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (kds_status IN ('QUEUED', 'PREPARING', 'READY')),
  items_json TEXT NOT NULL DEFAULT '[]',
  started_at TEXT,
  ready_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (order_id, kds_station)
);

CREATE INDEX idx_kds_tickets_queue ON kds_tickets(outlet_id, kds_status, kds_station);

CREATE TABLE print_jobs (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  shift_id TEXT REFERENCES shifts(id) ON DELETE SET NULL,
  target TEXT NOT NULL CHECK (target IN ('RECEIPT', 'BAR', 'KITCHEN', 'SHIFT_SUMMARY')),
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'PRINTED', 'FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_print_jobs_status ON print_jobs(outlet_id, status, created_at);
