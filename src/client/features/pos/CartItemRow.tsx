import { Minus, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { calculateLineTotalRp } from '../../../shared/pricing';
import { formatRupiah } from '../../lib/format';
import type { PosCartItem } from './CartPanel';
import { StationPlaceholderIcon } from './ProductCard';

/**
 * The short summary under a Bill line's name (owner's call 2026-12-30: photo, quantity and price
 * stay, the rest is short and not split into rows): the picked options in order, joined with `, `,
 * leaving out the default picks (`isQuiet`, owner's call 2026-12-30: only what differs shows);
 * then each combo component, `{n}x Name (picks)` with the quantity only above one; then the note as
 * `Note: ...`. The three parts are joined with ` · `. Group names and price deltas stay out (the
 * options are self-explanatory and the line total has the deltas). The quantity of a component
 * comes from the line if it stored one, else from the catalog combo by component id.
 */
export function buildBillLineSummary(
  item: PosCartItem,
  comboComponentQtys?: ReadonlyMap<string, number> | null,
): string {
  const parts: string[] = [];
  const shownPicks = item.selectedVariants.filter((variant) => !variant.isQuiet);
  if (shownPicks.length > 0) {
    parts.push(shownPicks.map((variant) => variant.name).join(', '));
  }
  if (item.comboSelections.length > 0) {
    parts.push(
      item.comboSelections
        .map((component) => {
          const qty = component.qty ?? comboComponentQtys?.get(component.componentProductId) ?? 1;
          const name = qty > 1 ? `${qty}x ${component.componentName}` : component.componentName;
          return component.variantLabels.length > 0
            ? `${name} (${component.variantLabels.join(', ')})`
            : name;
        })
        .join(', '),
    );
  }
  const note = item.notes.trim();
  if (note) parts.push(`Note: ${note}`);
  return parts.join(' · ');
}

export interface CartItemRowProps {
  item: PosCartItem;
  /**
   * The catalog combo's component quantities by component product id, for a component the line
   * stored no quantity of; null for a menu that left the catalog.
   */
  comboComponentQtys?: ReadonlyMap<string, number> | null;
  /** The menu's photo, shown small at the start of the line; without one the station icon shows. */
  imageUrl?: string | null;
  onDecrementQty: (lineId: string) => void;
  onIncrementQty: (lineId: string) => void;
  onOpenQtyNumpad: (item: PosCartItem) => void;
  /** Gets the Edit button too, so the editor it opens can hand focus back to it. */
  onEditItem: (item: PosCartItem, editButton: HTMLButtonElement) => void;
  onDeleteItem: (lineId: string) => void;
}

/**
 * A Bill line: the photo (or the station icon), the name with the line total, one short summary of
 * the options, combo contents and note (two lines at most, the full text in its title), and the
 * controls row with the stepper on the left and Edit at the right end. Edit and the stepper stay >= 48px (AUD-03); at qty 1 the minus becomes delete (an
 * undo toast follows).
 */
export function CartItemRow({
  item,
  comboComponentQtys,
  imageUrl,
  onDecrementQty,
  onIncrementQty,
  onOpenQtyNumpad,
  onEditItem,
  onDeleteItem,
}: CartItemRowProps) {
  const lineTotalRp = calculateLineTotalRp(item.unitPriceRp, item.variantsDeltaRp, item.qty);
  const summaryText = buildBillLineSummary(item, comboComponentQtys);
  const isLastUnit = item.qty <= 1;

  return (
    <li className="flex items-start gap-3 py-3">
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          width={48}
          height={48}
          loading="lazy"
          className="h-12 w-12 shrink-0 rounded-[var(--radius-sm)] bg-[var(--color-surface-subtle)] object-cover"
        />
      ) : (
        <div
          data-cart-photo=""
          aria-hidden="true"
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--color-surface-subtle)]"
        >
          <StationPlaceholderIcon
            station={item.station}
            isCombo={item.comboSelections.length > 0}
          />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <p
            title={item.name}
            className="line-clamp-2 min-w-0 flex-1 break-words text-lead font-semibold leading-snug text-[var(--color-text-primary)]"
          >
            {item.name}
          </p>
          <span className="shrink-0 text-right text-lead font-bold leading-snug tabular-nums text-[var(--color-text-primary)]">
            {formatRupiah(lineTotalRp)}
          </span>
        </div>

        {summaryText ? (
          <p
            data-bill-summary=""
            title={summaryText}
            className="mt-0.5 line-clamp-2 break-words text-meta leading-snug text-[var(--color-text-secondary)]"
          >
            {summaryText}
          </p>
        ) : null}

        {/* Owner's call 2026-12-30 ("kuantitas dan tombol delete kebesaran"): each control keeps a 48x48
            target (AUD-03) but draws a 32px circle. The circles sit 8px under the text above, and the
            targets reach 8px into the line's bottom padding, so the line is shorter while the
            targets stay the same. */}
        <div className="-mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center">
            {isLastUnit ? (
              <button
                type="button"
                aria-label={`Remove ${item.name}`}
                onClick={() => onDeleteItem(item.lineId)}
                className="pressable group inline-flex min-h-[48px] min-w-[48px] items-center justify-center bg-transparent text-[var(--color-destructive-text)]"
              >
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-destructive-bg)] group-hover:bg-[var(--color-destructive-bg-hover)]"
                >
                  <Trash size={16} weight="regular" />
                </span>
              </button>
            ) : (
              <button
                type="button"
                aria-label={`Decrease ${item.name} quantity`}
                onClick={() => onDecrementQty(item.lineId)}
                className="pressable group inline-flex min-h-[48px] min-w-[48px] items-center justify-center bg-transparent text-[var(--color-text-primary)]"
              >
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-surface-subtle)] group-hover:bg-[var(--color-surface-subtle-hover)]"
                >
                  <Minus size={16} weight="bold" />
                </span>
              </button>
            )}

            <button
              type="button"
              aria-label={`Change ${item.name} quantity`}
              onClick={() => onOpenQtyNumpad(item)}
              className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] bg-transparent px-1 text-body font-bold tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              {item.qty}
            </button>

            <button
              type="button"
              aria-label={`Increase ${item.name} quantity`}
              onClick={() => onIncrementQty(item.lineId)}
              className="pressable group inline-flex min-h-[48px] min-w-[48px] items-center justify-center bg-transparent text-[var(--color-text-primary)]"
            >
              <span
                aria-hidden="true"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-surface-subtle)] group-hover:bg-[var(--color-surface-subtle-hover)]"
              >
                <Plus size={16} weight="bold" />
              </span>
            </button>
          </div>

          <button
            type="button"
            aria-label={`Edit ${item.name}`}
            onClick={(event) => onEditItem(item, event.currentTarget)}
            className="pressable group inline-flex min-h-[48px] min-w-[48px] items-center justify-center bg-transparent text-[var(--color-text-secondary)]"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full group-hover:bg-[var(--color-surface-subtle)]"
            >
              <PencilSimple size={18} weight="regular" />
            </span>
          </button>
        </div>
      </div>
    </li>
  );
}
