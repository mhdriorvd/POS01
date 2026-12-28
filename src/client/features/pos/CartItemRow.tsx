import { Minus, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { calculateLineTotalRp } from '../../../shared/pricing';
import type { VariantGroupDto } from '../../lib/api';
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

/** A label and value row under a Bill line's name: an option group or a combo component. */
export interface BillLineRow {
  label: string;
  value: string;
}

/**
 * The option rows of a Bill line: one per option group (by group id, or by name when the line has
 * no id), several picks of a group joined with `, `, then one per combo component with its picks or
 * `-`. A component held more than once is named `{n}x Name`, as in the options panel: the quantity
 * comes from the line if it stored one, else from the catalog combo by component id, and a
 * component with neither keeps its plain name. Price deltas stay out: the line total has them. A
 * group is named from the line itself, else from the catalog menu's groups (by group or option
 * id). Returns null when a group cannot be named either way (the menu left the catalog), so the
 * line falls back to the one-line summary. A custom item has no option rows.
 */
export function buildBillLineRows(
  item: PosCartItem,
  variantGroups: readonly VariantGroupDto[] | null,
  comboComponentQtys?: ReadonlyMap<string, number> | null,
): BillLineRow[] | null {
  if (item.isCustom) return [];

  const rows: BillLineRow[] = [];
  const rowByGroup = new Map<string, BillLineRow>();
  for (const variant of item.selectedVariants) {
    const groupName =
      variant.groupName.trim() ||
      variantGroups
        ?.find(
          (group) =>
            (variant.groupId !== '' && group.id === variant.groupId) ||
            group.variants.some((option) => option.id === variant.variantId),
        )
        ?.name.trim() ||
      '';
    if (!groupName) return null;

    // Two groups may share a name in one menu, so the id keeps them apart when the line has it.
    const groupKey = variant.groupId !== '' ? `id:${variant.groupId}` : `name:${groupName}`;
    const groupRow = rowByGroup.get(groupKey);
    if (groupRow) {
      groupRow.value = `${groupRow.value}, ${variant.name}`;
    } else {
      const row = { label: groupName, value: variant.name };
      rowByGroup.set(groupKey, row);
      rows.push(row);
    }
  }

  for (const component of item.comboSelections) {
    const componentQty =
      component.qty ?? comboComponentQtys?.get(component.componentProductId) ?? 1;
    rows.push({
      label: componentQty > 1 ? `${componentQty}x ${component.componentName}` : component.componentName,
      value: component.variantLabels.length > 0 ? component.variantLabels.join(', ') : '-',
    });
  }
  return rows;
}

export interface CartItemRowProps {
  item: PosCartItem;
  /**
   * The catalog menu's option groups, to name a group the line did not store; null for a custom item
   * or a menu that left the catalog.
   */
  variantGroups: readonly VariantGroupDto[] | null;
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

/** Each row: the label on the left in secondary text, the value on the right in ink, both 13px. */
const ROW_CLASS = 'flex items-baseline justify-between gap-3';
const ROW_LABEL_CLASS =
  'min-w-0 max-w-[55%] shrink-0 break-words text-[0.8125rem] leading-snug text-[var(--color-text-secondary)]';
const ROW_VALUE_CLASS =
  'min-w-0 flex-1 text-right text-[0.8125rem] leading-snug text-[var(--color-text-primary)]';

/**
 * A Bill line, with no thumbnail: the name with the line total, then one row per option group (or
 * per combo component), the note row, and the controls row with the stepper on the left and Edit at
 * the right end. Edit and the stepper stay >= 48px (AUD-03); at qty 1 the minus becomes delete (an
 * undo toast follows).
 */
export function CartItemRow({
  item,
  variantGroups,
  comboComponentQtys,
  imageUrl,
  onDecrementQty,
  onIncrementQty,
  onOpenQtyNumpad,
  onEditItem,
  onDeleteItem,
}: CartItemRowProps) {
  const lineTotalRp = calculateLineTotalRp(item.unitPriceRp, item.variantsDeltaRp, item.qty);
  const optionRows = buildBillLineRows(item, variantGroups, comboComponentQtys);
  const summaryText = optionRows === null ? describeCartItemDetail(item) : '';
  const noteText = item.notes.trim();
  const isLastUnit = item.qty <= 1;
  const hasRows = (optionRows !== null && optionRows.length > 0) || noteText.length > 0;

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
            className="line-clamp-2 min-w-0 flex-1 break-words text-[0.9375rem] font-semibold leading-snug text-[var(--color-text-primary)]"
          >
            {item.name}
          </p>
          <span className="shrink-0 text-right text-[0.9375rem] font-bold leading-snug tabular-nums text-[var(--color-text-primary)]">
            {formatRupiah(lineTotalRp)}
          </span>
        </div>

        {summaryText ? (
          <p
            title={summaryText}
            className="mt-1 line-clamp-2 break-words text-[0.8125rem] leading-snug text-[var(--color-text-secondary)]"
          >
            {summaryText}
          </p>
        ) : null}

        {hasRows ? (
          <dl className="mt-1 space-y-0.5">
            {(optionRows ?? []).map((row, index) => (
              <div key={`${index}-${row.label}`} className={ROW_CLASS}>
                <dt className={ROW_LABEL_CLASS}>{row.label}</dt>
                <dd className={`${ROW_VALUE_CLASS} break-words`}>{row.value}</dd>
              </div>
            ))}
            {noteText.length > 0 ? (
              <div className={ROW_CLASS}>
                <dt className={ROW_LABEL_CLASS}>Note</dt>
                <dd title={noteText} className={`${ROW_VALUE_CLASS} truncate`}>
                  {noteText}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}

        <div className="mt-1 flex items-center justify-between gap-2">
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

          <button
            type="button"
            aria-label={`Edit ${item.name}`}
            onClick={(event) => onEditItem(item, event.currentTarget)}
            className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <PencilSimple size={20} weight="regular" aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  );
}
