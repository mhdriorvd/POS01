/**
 * Computes the updated Weighted Average Cost (WAC) in integer micro-Rupiah
 * (Rupiah * 1000 per base unit) after receiving new stock.
 *
 * When prior stock is zero or negative (RF-1.1), the WAC resets directly to
 * the incoming unit cost to avoid negative denominators or division by zero.
 */
export function computeNewWacMicros(
  oldStock: number,
  oldWacMicros: number,
  addedQty: number,
  totalPurchaseCostRp: number
): number {
  if (!Number.isFinite(addedQty) || addedQty <= 0) {
    throw new Error('addedQty must be a finite number greater than 0');
  }
  if (!Number.isFinite(totalPurchaseCostRp) || totalPurchaseCostRp < 0) {
    throw new Error('totalPurchaseCostRp must be a finite number >= 0');
  }
  if (!Number.isFinite(oldStock) || !Number.isFinite(oldWacMicros)) {
    throw new Error('oldStock and oldWacMicros must be finite numbers');
  }

  const incomingTotalMicros = totalPurchaseCostRp * 1000;
  if (oldStock <= 0) {
    return Math.round(incomingTotalMicros / addedQty);
  }

  const existingTotalMicros = oldStock * oldWacMicros;
  return Math.round((existingTotalMicros + incomingTotalMicros) / (oldStock + addedQty));
}
