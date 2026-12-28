import { Minus, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { calculateLineTotalRp } from '../../../shared/pricing';
import { formatRupiah } from '../../lib/format';
import type { PosCartItem } from './CartPanel';
import { StationPlaceholderIcon } from './ProductCard';

/** One compact line of options for a cart row: variants, then combo contents. */
export function describeCartItemDetail(item: PosCartItem): string {
  const parts: string[] = [];
  if (item.selectedVariants.length > 0) {
    parts.push(item.selectedVariants.map((variant) => variant.name).join(', '));
  }
  if (item.comboSelections.length > 0) {
    parts.push(
      `Includes: ${item.comboSelections
        .map((comp) =>
          comp.variantLabels.length > 0
            ? `${comp.componentName} (${comp.variantLabels.join(', ')})`
            : comp.componentName,
        )
        .join(', ')}`,
    );
  }
  return parts.join(' · ');
}

export interface CartItemRowProps {
  item: PosCartItem;
  /** Menu photo, or null for a custom item, a menu without a photo or one that left the catalog. */
  imageUrl: string | null;
  /** The line's product is a combo, so a missing photo shows the package icon. */
  isCombo: boolean;
  onDecrementQty: (lineId: string) => void;
  onIncrementQty: (lineId: string) => void;
  onOpenQtyNumpad: (item: PosCartItem) => void;
  /** Gets the Edit button too, so the editor it opens can hand focus back to it. */
  onEditItem: (item: PosCartItem, editButton: HTMLButtonElement) => void;
  onDeleteItem: (lineId: string) => void;
}

/**
 * A cart line: the 48px thumbnail on the left, and to its right the name with the line price, then
 * the variant summary and note chip beside Edit and the quantity stepper. Edit and the stepper stay
 * >= 48px (AUD-03); at qty 1 the minus becomes delete (an undo toast follows).
 */
export function CartItemRow({
  item,
  imageUrl,
  isCombo,
  onDecrementQty,
  onIncrementQty,
  onOpenQtyNumpad,
  onEditItem,
  onDeleteItem,
}: CartItemRowProps) {
  const lineTotalRp = calculateLineTotalRp(item.unitPriceRp, item.variantsDeltaRp, item.qty);
  const detailText = describeCartItemDetail(item);
  const noteText = item.notes.trim();
  const isLastUnit = item.qty <= 1;

  return (
    <li className="flex gap-3 py-1.5">
      <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-thumb)] bg-[var(--color-surface-subtle)]">
        {imageUrl ? (
          <img src={imageUrl} alt="" width={48} height={48} className="h-full w-full object-cover" />
        ) : (
          <StationPlaceholderIcon station={item.station} isCombo={isCombo} size={24} />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="line-clamp-2 min-w-0 flex-1 break-words text-[0.875rem] font-semibold leading-snug text-[var(--color-text-primary)]">
            {item.name}
          </p>
          <span className="shrink-0 text-right text-[0.9375rem] font-bold leading-snug tabular-nums text-[var(--color-text-primary)]">
            {formatRupiah(lineTotalRp)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            {detailText ? (
              <p
                title={detailText}
                className={`break-words text-[0.8125rem] leading-snug text-[var(--color-text-secondary)] ${
                  noteText.length > 0 ? 'truncate' : 'line-clamp-2'
                }`}
              >
                {detailText}
              </p>
            ) : null}
            {noteText.length > 0 ? (
              <div className={`flex ${detailText ? 'mt-1' : ''}`}>
                <span
                  title={`Note: ${noteText}`}
                  className="min-w-0 truncate rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.75rem] font-medium leading-snug text-[var(--color-text-secondary)]"
                >
                  Note: {noteText}
                </span>
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label={`Edit ${item.name}`}
              onClick={(event) => onEditItem(item, event.currentTarget)}
              className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
            >
              <PencilSimple size={20} weight="regular" aria-hidden="true" />
            </button>

            <div className="flex items-center rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-0.5">
              {isLastUnit ? (
                <button
                  type="button"
                  aria-label={`Remove ${item.name}`}
                  onClick={() => onDeleteItem(item.lineId)}
                  className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-full bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg-hover)]"
                >
                  <Trash size={18} weight="regular" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label={`Decrease ${item.name} quantity`}
                  onClick={() => onDecrementQty(item.lineId)}
                  className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-full bg-[var(--color-surface)] text-[var(--color-text-primary)] shadow-[var(--shadow-raised)] hover:bg-[var(--color-surface-subtle-hover)]"
                >
                  <Minus size={18} weight="bold" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                aria-label={`Change ${item.name} quantity`}
                onClick={() => onOpenQtyNumpad(item)}
                className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-pill)] bg-transparent px-1.5 text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]"
              >
                {item.qty}
              </button>

              <button
                type="button"
                aria-label={`Increase ${item.name} quantity`}
                onClick={() => onIncrementQty(item.lineId)}
                className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-full bg-[var(--color-surface)] text-[var(--color-text-primary)] shadow-[var(--shadow-raised)] hover:bg-[var(--color-surface-subtle-hover)]"
              >
                <Plus size={18} weight="bold" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}
