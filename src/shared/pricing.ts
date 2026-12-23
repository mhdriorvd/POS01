import type { DeliveryChannelCode, OrderType } from './types';

export type OjolChannelCode = Exclude<DeliveryChannelCode, 'CAFE_COURIER'>;

const OJOL_CHANNELS: ReadonlySet<DeliveryChannelCode> = new Set<OjolChannelCode>([
  'GOFOOD',
  'GRABFOOD',
  'SHOPEEFOOD',
]);

export interface ChannelPriceable {
  priceRp: number;
  channelOverrides?: Partial<Record<DeliveryChannelCode, number>>;
  channelPrices?: Partial<Record<DeliveryChannelCode, number>>;
}

export interface OrderPricingItem {
  unitPriceRp: number;
  variantsDeltaRp: number;
  qty: number;
}

export interface OrderTaxRuleInput {
  serviceChargePct: number;
  taxPct: number;
  taxIncludesService: boolean;
}

export type CouponDiscountType = 'FIXED' | 'PERCENT';

export interface CouponPricingInput {
  discountType: CouponDiscountType;
  value: number;
  maxDiscountRp?: number | null;
  minSubtotalRp?: number | null;
}

export interface OrderPricingInput {
  items: readonly OrderPricingItem[];
  taxRule: OrderTaxRuleInput;
  coupon?: CouponPricingInput | null;
  platformCommissionPct?: number;
}

export interface OrderPricingResult {
  subtotalRp: number;
  discountRp: number;
  taxableBaseRp: number;
  serviceChargeRp: number;
  taxRp: number;
  totalRp: number;
  platformCommissionRp: number;
}

function roundRp(value: number): number {
  const rounded = Math.round(value);
  return rounded === 0 ? 0 : rounded;
}

function isOjolChannel(
  channel: DeliveryChannelCode | undefined,
): channel is OjolChannelCode {
  return channel !== undefined && OJOL_CHANNELS.has(channel);
}

/**
 * Resolves the unit price in integer Rupiah for a product given the order type
 * and optional delivery channel. Only ojol delivery channels use channel prices
 * or markup; DINE_IN, TAKEAWAY, and CAFE_COURIER always use the normal price.
 */
export function resolveUnitPriceRp(
  product: ChannelPriceable,
  orderType: OrderType,
  deliveryChannel?: DeliveryChannelCode,
  defaultMarkupPct?: number,
): number {
  if (orderType !== 'DELIVERY' || !isOjolChannel(deliveryChannel)) {
    return roundRp(product.priceRp);
  }

  const resolved =
    product.channelOverrides?.[deliveryChannel] ??
    product.channelPrices?.[deliveryChannel] ??
    roundRp(product.priceRp * (1 + (defaultMarkupPct ?? 0) / 100));

  return roundRp(resolved);
}

function computeCouponDiscountRp(
  subtotalRp: number,
  coupon: CouponPricingInput | null | undefined,
): number {
  if (!coupon) {
    return 0;
  }

  const minSubtotalRp = coupon.minSubtotalRp ?? 0;
  if (subtotalRp < minSubtotalRp) {
    return 0;
  }

  let rawDiscount =
    coupon.discountType === 'FIXED'
      ? coupon.value
      : roundRp(subtotalRp * (coupon.value / 100));

  if (coupon.discountType === 'PERCENT' && coupon.maxDiscountRp != null) {
    rawDiscount = Math.min(rawDiscount, coupon.maxDiscountRp);
  }

  return Math.max(0, Math.min(subtotalRp, roundRp(rawDiscount))) || 0;
}

/**
 * Calculates the non-negative integer Rupiah line total for a cart/order item,
 * clamping unitPriceRp + variantsDeltaRp at 0 so negative variant deltas never
 * yield negative line totals or subtotals.
 */
export function calculateLineTotalRp(
  unitPriceRp: number,
  variantsDeltaRp: number,
  qty: number,
): number {
  return roundRp(Math.max(0, unitPriceRp + variantsDeltaRp) * qty);
}

/**
 * Calculates integer Rupiah order totals following the 7-step PRD §5.3 pipeline:
 * subtotal -> coupon discount (clamped) -> taxable base -> service charge ->
 * PB1 tax -> total -> ojol platform commission.
 */
export function calculateOrderTotals(
  input: OrderPricingInput,
): OrderPricingResult {
  const subtotalRp = roundRp(
    input.items.reduce(
      (sum, item) =>
        sum + calculateLineTotalRp(item.unitPriceRp, item.variantsDeltaRp, item.qty),
      0,
    ),
  );

  const discountRp = computeCouponDiscountRp(subtotalRp, input.coupon);
  const taxableBaseRp = Math.max(0, subtotalRp - discountRp) || 0;
  const serviceChargeRp = roundRp(
    taxableBaseRp * (input.taxRule.serviceChargePct / 100),
  );
  const taxBase =
    taxableBaseRp + (input.taxRule.taxIncludesService ? serviceChargeRp : 0);
  const taxRp = roundRp(taxBase * (input.taxRule.taxPct / 100));
  const totalRp = roundRp(taxableBaseRp + serviceChargeRp + taxRp);
  const platformCommissionRp = roundRp(
    subtotalRp * ((input.platformCommissionPct ?? 0) / 100),
  );

  return {
    subtotalRp,
    discountRp,
    taxableBaseRp,
    serviceChargeRp,
    taxRp,
    totalRp,
    platformCommissionRp,
  };
}
