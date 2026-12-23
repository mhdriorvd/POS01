import { describe, it, expect } from 'vitest';
import {
  resolveUnitPriceRp,
  calculateLineTotalRp,
  calculateOrderTotals,
} from '../../src/shared/pricing';

describe('Pricing, Service Charge per order_type, Ojol markup & Commission', () => {
  it('applies 5% Service + 10% PB1 on DINE_IN, drops Service on TAKEAWAY, and applies GoFood price + 20% commission on DELIVERY (RF-2.2)', () => {
    const prod = { priceRp: 20000, channelOverrides: { GOFOOD: 26000 } };
    expect(resolveUnitPriceRp(prod, 'DINE_IN')).toBe(20000);
    expect(resolveUnitPriceRp(prod, 'TAKEAWAY')).toBe(20000);
    expect(resolveUnitPriceRp(prod, 'DELIVERY', 'GOFOOD', 25)).toBe(26000);
    // Fallback to default markup when no explicit override
    expect(resolveUnitPriceRp({ priceRp: 20000, channelOverrides: {} }, 'DELIVERY', 'GRABFOOD', 25)).toBe(25000);

    const dineIn = calculateOrderTotals({
      items: [{ unitPriceRp: 20000, variantsDeltaRp: 5000, qty: 2 }], // subtotal 50_000
      taxRule: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
      coupon: null,
      platformCommissionPct: 0,
    });
    expect(dineIn).toEqual({
      subtotalRp: 50000,
      discountRp: 0,
      taxableBaseRp: 50000,
      serviceChargeRp: 2500,
      taxRp: 5250,
      totalRp: 57750,
      platformCommissionRp: 0,
    });

    const takeaway = calculateOrderTotals({
      items: [{ unitPriceRp: 20000, variantsDeltaRp: 5000, qty: 2 }],
      taxRule: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
      coupon: null,
      platformCommissionPct: 0,
    });
    expect(takeaway).toEqual({
      subtotalRp: 50000,
      discountRp: 0,
      taxableBaseRp: 50000,
      serviceChargeRp: 0,
      taxRp: 5000,
      totalRp: 55000,
      platformCommissionRp: 0,
    });

    const gofood = calculateOrderTotals({
      items: [{ unitPriceRp: 26000, variantsDeltaRp: 0, qty: 2 }], // subtotal 52_000
      taxRule: { serviceChargePct: 0, taxPct: 0, taxIncludesService: true },
      coupon: null,
      platformCommissionPct: 20,
    });
    expect(gofood.serviceChargeRp).toBe(0);
    expect(gofood.totalRp).toBe(52000);
    expect(gofood.platformCommissionRp).toBe(10400);
  });

  it('uses normal price for CAFE_COURIER, omitted deliveryChannel, and non-DELIVERY order types', () => {
    const prod = {
      priceRp: 20000,
      channelOverrides: { GOFOOD: 26000, CAFE_COURIER: 22000 },
      channelPrices: { GRABFOOD: 25000, SHOPEEFOOD: 24000 },
    };
    expect(resolveUnitPriceRp(prod, 'DELIVERY', 'CAFE_COURIER', 25)).toBe(20000);
    expect(resolveUnitPriceRp(prod, 'DELIVERY', undefined, 25)).toBe(20000);
    expect(resolveUnitPriceRp(prod, 'DINE_IN', 'GOFOOD', 25)).toBe(20000);
    expect(resolveUnitPriceRp(prod, 'TAKEAWAY', 'GRABFOOD', 25)).toBe(20000);
  });

  it('supports channelPrices from /api/catalog DTOs and gives channelOverrides precedence', () => {
    expect(
      resolveUnitPriceRp(
        { priceRp: 20000, channelPrices: { SHOPEEFOOD: 24500 } },
        'DELIVERY',
        'SHOPEEFOOD',
        25,
      ),
    ).toBe(24500);

    expect(
      resolveUnitPriceRp(
        {
          priceRp: 20000,
          channelOverrides: { GOFOOD: 27000 },
          channelPrices: { GOFOOD: 25000 },
        },
        'DELIVERY',
        'GOFOOD',
        25,
      ),
    ).toBe(27000);

    expect(
      resolveUnitPriceRp({ priceRp: 20000 }, 'DELIVERY', 'GRABFOOD'),
    ).toBe(20000);
  });

  it('clamps taxableBaseRp to 0 when fixed coupon exceeds subtotal (RF-2.4)', () => {
    const res = calculateOrderTotals({
      items: [{ unitPriceRp: 15000, variantsDeltaRp: 0, qty: 1 }],
      taxRule: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
      coupon: { discountType: 'FIXED', value: 50000, minSubtotalRp: 0 },
      platformCommissionPct: 0,
    });
    expect(res.discountRp).toBe(15000);
    expect(res.taxableBaseRp).toBe(0);
    expect(res.serviceChargeRp).toBe(0);
    expect(res.taxRp).toBe(0);
    expect(res.totalRp).toBe(0);
  });

  it('applies PERCENT coupon with optional maxDiscountRp cap and rounds to integer Rupiah', () => {
    const capped = calculateOrderTotals({
      items: [{ unitPriceRp: 50000, variantsDeltaRp: 0, qty: 2 }], // subtotal 100_000
      taxRule: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
      coupon: { discountType: 'PERCENT', value: 30, maxDiscountRp: 20000, minSubtotalRp: 50000 },
      platformCommissionPct: 0,
    });
    // 30% of 100_000 = 30_000, capped to 20_000 -> taxableBase = 80_000
    // service = 4_000, tax = round(84_000 * 0.1) = 8_400, total = 92_400
    expect(capped).toEqual({
      subtotalRp: 100000,
      discountRp: 20000,
      taxableBaseRp: 80000,
      serviceChargeRp: 4000,
      taxRp: 8400,
      totalRp: 92400,
      platformCommissionRp: 0,
    });

    const uncapped = calculateOrderTotals({
      items: [{ unitPriceRp: 33333, variantsDeltaRp: 0, qty: 1 }],
      taxRule: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
      coupon: { discountType: 'PERCENT', value: 10, maxDiscountRp: null },
      platformCommissionPct: 0,
    });
    // 10% of 33_333 = 3_333.3 -> 3_333, taxableBase = 30_000, tax = 3_000, total = 33_000
    expect(uncapped.discountRp).toBe(3333);
    expect(uncapped.taxableBaseRp).toBe(30000);
    expect(uncapped.taxRp).toBe(3000);
    expect(uncapped.totalRp).toBe(33000);
  });

  it('ignores coupon when subtotal is below minSubtotalRp and applies when threshold is met', () => {
    const belowThreshold = calculateOrderTotals({
      items: [{ unitPriceRp: 49000, variantsDeltaRp: 0, qty: 1 }],
      taxRule: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
      coupon: { discountType: 'FIXED', value: 10000, minSubtotalRp: 50000 },
      platformCommissionPct: 0,
    });
    expect(belowThreshold.discountRp).toBe(0);
    expect(belowThreshold.taxableBaseRp).toBe(49000);

    const exactThreshold = calculateOrderTotals({
      items: [{ unitPriceRp: 50000, variantsDeltaRp: 0, qty: 1 }],
      taxRule: { serviceChargePct: 0, taxPct: 10, taxIncludesService: true },
      coupon: { discountType: 'FIXED', value: 10000, minSubtotalRp: 50000 },
      platformCommissionPct: 0,
    });
    expect(exactThreshold.discountRp).toBe(10000);
    expect(exactThreshold.taxableBaseRp).toBe(40000);
    expect(exactThreshold.taxRp).toBe(4000);
    expect(exactThreshold.totalRp).toBe(44000);
  });

  it('excludes service charge from tax base when taxIncludesService is false', () => {
    const res = calculateOrderTotals({
      items: [{ unitPriceRp: 20000, variantsDeltaRp: 5000, qty: 2 }], // subtotal 50_000
      taxRule: { serviceChargePct: 5, taxPct: 10, taxIncludesService: false },
      coupon: null,
      platformCommissionPct: 0,
    });
    expect(res).toEqual({
      subtotalRp: 50000,
      discountRp: 0,
      taxableBaseRp: 50000,
      serviceChargeRp: 2500,
      taxRp: 5000,
      totalRp: 57500,
      platformCommissionRp: 0,
    });
  });

  it('returns zero totals for an empty cart', () => {
    const res = calculateOrderTotals({
      items: [],
      taxRule: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
      coupon: { discountType: 'FIXED', value: 10000, minSubtotalRp: 0 },
      platformCommissionPct: 20,
    });
    expect(res).toEqual({
      subtotalRp: 0,
      discountRp: 0,
      taxableBaseRp: 0,
      serviceChargeRp: 0,
      taxRp: 0,
      totalRp: 0,
      platformCommissionRp: 0,
    });
  });

  it('clamps negative variant deltas so line totals, subtotal, and commission never go negative', () => {
    expect(calculateLineTotalRp(10000, -15000, 2)).toBe(0);
    expect(calculateLineTotalRp(10000, -3000, 2)).toBe(14000);

    const res = calculateOrderTotals({
      items: [
        { unitPriceRp: 10000, variantsDeltaRp: -25000, qty: 2 },
        { unitPriceRp: 20000, variantsDeltaRp: -5000, qty: 1 },
      ],
      taxRule: { serviceChargePct: 5, taxPct: 10, taxIncludesService: true },
      coupon: null,
      platformCommissionPct: 20,
    });
    expect(res.subtotalRp).toBe(15000);
    expect(res.serviceChargeRp).toBe(750);
    expect(res.taxRp).toBe(1575);
    expect(res.totalRp).toBe(17325);
    expect(res.platformCommissionRp).toBe(3000);
  });
});
