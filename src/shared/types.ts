export type Role = 'OWNER' | 'CASHIER' | 'BARISTA' | 'KITCHEN';

export type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';

export type DeliveryChannelCode =
  | 'GOFOOD'
  | 'GRABFOOD'
  | 'SHOPEEFOOD'
  | 'CAFE_COURIER';

export type Station = 'BAR' | 'KITCHEN' | 'NONE';

export type IngredientType = 'RAW' | 'SUB_RECIPE';

export type RecipeRuleType = 'ADD' | 'REPLACE' | 'REMOVE' | 'SCALE';

export type ProductType = 'REGULAR' | 'COMBO';

/** The menu label the owner picks in the menu form; the cashier shows it as a category chip. */
export type ProductHighlight = 'BEST_SELLER' | 'NEW_MENU';

export type OrderStatus =
  | 'DRAFT'
  | 'AWAITING_PAYMENT'
  | 'AWAITING_VERIFICATION'
  | 'PAID'
  | 'IN_PROGRESS'
  | 'READY'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'VOIDED'
  | 'REFUNDED';

export type KdsStatus = 'QUEUED' | 'PREPARING' | 'READY';

export type RestockDecision = 'RESTOCK' | 'WASTE';

export type PaymentMethod =
  | 'CASH'
  | 'QRIS_POS'
  | 'QRIS_TABLE'
  | 'CARD'
  | 'TRANSFER'
  | 'GOFOOD_SETTLEMENT'
  | 'GRABFOOD_SETTLEMENT'
  | 'SHOPEEFOOD_SETTLEMENT';

export type TableStatus = 'AVAILABLE' | 'OCCUPIED';

export interface Outlet {
  id: string;
  name: string;
  address: string;
  phone: string;
  logo_url: string | null;
  created_at: string;
}

export interface User {
  id: string;
  outlet_id: string;
  name: string;
  role: Role;
  is_active: boolean;
  created_at: string;
}

export interface Ingredient {
  id: string;
  outlet_id: string;
  sku: string;
  name: string;
  ingredient_type: IngredientType;
  base_unit: string;
  purchase_unit: string;
  purchase_conversion: number;
  current_stock: number;
  min_stock: number;
  /** Integer micro-Rupiah (Rupiah * 1000) per base unit to prevent rounding drift. */
  wac_cost_micros: number;
  sub_recipe_yield_qty?: number | null;
  is_active: boolean;
}

export interface Product {
  id: string;
  outlet_id: string;
  category_id: string | null;
  sku: string;
  name: string;
  description: string;
  image_url: string | null;
  product_type: ProductType;
  station: Station;
  /** Integer Rupiah. */
  base_price: number;
  is_active: boolean;
  manual_available_override: boolean;
}

export interface Variant {
  id: string;
  outlet_id: string;
  variant_group_id: string;
  name: string;
  /** Integer Rupiah delta added to product base_price. */
  price_delta: number;
  is_default: boolean;
  sort_order: number;
  is_available?: boolean;
}

export interface VariantGroup {
  id: string;
  outlet_id: string;
  product_id: string;
  name: string;
  is_required: boolean;
  is_multi_select: boolean;
  sort_order: number;
  variants?: Variant[];
}

export interface ComboItem {
  id: string;
  outlet_id: string;
  combo_product_id: string;
  component_product_id: string;
  quantity: number;
  allow_variant_selection: boolean;
}

export interface TableItem {
  id: string;
  outlet_id: string;
  area: string;
  code: string;
  label: string;
  qr_token: string;
  capacity: number;
  status: TableStatus;
  is_active: boolean;
}

export interface TaxRule {
  id: string;
  outlet_id: string;
  order_type: OrderType;
  service_charge_pct: number;
  tax_pct: number;
  tax_includes_service: boolean;
}

export interface DeliveryChannelConfig {
  id: string;
  outlet_id: string;
  channel_code: DeliveryChannelCode;
  display_name: string;
  is_active: boolean;
  default_markup_pct: number;
  commission_pct: number;
}
