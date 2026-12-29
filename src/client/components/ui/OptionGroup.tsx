import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { CaretDown, Check } from '@phosphor-icons/react';
import { formatRupiah } from '../../lib/format';

/** One option as both option screens (cashier popup, QR product popup) hand it over. */
export interface OptionItem {
  id: string;
  name: string;
  priceDeltaRp: number;
  unavailable: boolean;
  /** Can't be picked with the other picks (Less ice while Hot); not sold out. */
  locked?: boolean;
}

export interface OptionGroupProps {
  name: string;
  isRequired: boolean;
  isMultiSelect: boolean;
  options: OptionItem[];
  selectedIds: readonly string[];
  onToggle: (optionId: string) => void;
  /**
   * How choose-one options sit: `column` stacks them one per row (phones, the QR menu); `row`
   * puts them side by side in one row of equal tiles (the cashier popup). Default `column`.
   */
  layout?: 'column' | 'row';
  /** Replaces the Select 1 hint, e.g. why some options are locked. */
  note?: string;
  /**
   * Inside a grid row of groups (the cashier popup from 36rem), shares the row's tracks through a
   * subgrid, so a header that wraps to two lines keeps its neighbours' tiles and boxes level.
   */
  alignInRow?: boolean;
}

export function optionGroupHint(isRequired: boolean, isMultiSelect: boolean): string {
  if (isMultiSelect) return isRequired ? 'Choose at least 1' : 'Optional · Choose any';
  return isRequired ? 'Select 1' : 'Optional · Select 1';
}

export function formatPriceDelta(priceDeltaRp: number): string | null {
  if (priceDeltaRp === 0) return null;
  if (priceDeltaRp > 0) return `+${formatRupiah(priceDeltaRp)}`;
  return `-${formatRupiah(Math.abs(priceDeltaRp))}`;
}

/**
 * Maps the variants of a group to options: inactive ones go, the rest sort by sort order then
 * name, and a variant switched off or out of stock for this menu is unavailable.
 */
export function toOptionItems(
  variants: ReadonlyArray<{
    id: string;
    name: string;
    priceDeltaRp: number;
    sortOrder: number;
    isAvailable: boolean;
    isActive?: boolean;
  }>,
  unavailableIds: ReadonlySet<string>,
  lockedIds: ReadonlySet<string> = new Set(),
): OptionItem[] {
  return variants
    .filter((variant) => variant.isActive !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID'))
    .map((variant) => ({
      id: variant.id,
      name: variant.name,
      priceDeltaRp: variant.priceDeltaRp,
      unavailable: !variant.isAvailable || unavailableIds.has(variant.id),
      locked: lockedIds.has(variant.id),
    }));
}

const ARROW_STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

const ROW_COLUMNS = ['grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-4'] as const;

const SOLD_OUT_BADGE =
  'shrink-0 rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-[0.8125rem] font-bold text-[var(--color-on-ink)]';

function tileTone(selected: boolean, muted: boolean): string {
  if (muted) {
    return 'border-transparent bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-secondary)] opacity-75';
  }
  if (selected) {
    return 'border-[var(--color-ink)] bg-[var(--color-surface-active)] font-bold text-[var(--color-text-primary)]';
  }
  return 'border-transparent bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]';
}

/**
 * One option group. Choose-one groups are tiles with no price (the total on the button still
 * counts it), stacked one per row (`layout="column"`) or side by side in one row
 * (`layout="row"`). Choose-many groups (syrups, toppings) are a dropdown: a box under the group
 * name that shows the picks (or `None`) and opens a checklist with the price on the right. It
 * starts open only when the group is required and nothing is picked yet.
 *
 * A required choose-one group is a radiogroup named after the group: one tab stop, and the arrow
 * keys move and pick, skipping sold-out options. An optional choose-one group is a group of
 * `aria-pressed` tiles, because a second tap clears the pick and a radio must not do that.
 * Choose-many rows are checkboxes.
 */
export function OptionGroup({
  name,
  isRequired,
  isMultiSelect,
  options,
  selectedIds,
  onToggle,
  layout = 'column',
  note,
  alignInRow = false,
}: OptionGroupProps) {
  const labelId = useId();
  const hintId = useId();
  const listId = useId();
  const valueId = useId();
  const [open, setOpen] = useState(() => isRequired && selectedIds.length === 0);
  const optionRefs = useRef(new Map<string, HTMLButtonElement>());
  const selectedSet = new Set(selectedIds);
  const isRadio = !isMultiSelect && isRequired;
  const pickable = options.filter((option) => !option.unavailable && !option.locked);
  const tabStopId = isRadio
    ? (pickable.find((option) => selectedSet.has(option.id)) ?? pickable[0])?.id
    : undefined;

  const setRef = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) optionRefs.current.set(id, el);
    else optionRefs.current.delete(id);
  };

  const handleRadioKeyDown = (event: KeyboardEvent<HTMLButtonElement>, optionId: string) => {
    const step = ARROW_STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const index = pickable.findIndex((option) => option.id === optionId);
    const next = pickable[(index + step + pickable.length) % pickable.length];
    if (!next || next.id === optionId) return;
    if (!selectedSet.has(next.id)) onToggle(next.id);
    optionRefs.current.get(next.id)?.focus();
  };

  const hint = note ?? optionGroupHint(isRequired, isMultiSelect);
  const pickedNames = isMultiSelect
    ? options
        .filter((option) => !option.unavailable && selectedSet.has(option.id))
        .map((option) => option.name)
    : [];
  const isRow = layout === 'row';

  // Header + control, plus the checklist for a dropdown group: one subgrid track each.
  const rowClass = alignInRow
    ? `space-y-2 @xl:grid @xl:grid-rows-subgrid @xl:gap-y-2 @xl:space-y-0 ${
        isMultiSelect ? '@xl:row-span-3' : '@xl:row-span-2'
      }`
    : 'space-y-2';

  return (
    <div className={rowClass}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span id={labelId} className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
          {name}
        </span>
        <span id={hintId} className="shrink-0 text-[0.8125rem] text-[var(--color-text-secondary)]">
          {hint}
        </span>
      </div>

      {isMultiSelect ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          aria-labelledby={`${labelId} ${valueId}`}
          aria-describedby={hintId}
          onClick={() => setOpen((value) => !value)}
          className="pressable flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 text-left text-[0.9375rem] hover:bg-[var(--color-surface-subtle-hover)]"
        >
          <span
            id={valueId}
            className={`min-w-0 flex-1 truncate ${
              pickedNames.length > 0
                ? 'font-semibold text-[var(--color-text-primary)]'
                : 'text-[var(--color-text-secondary)]'
            }`}
          >
            {pickedNames.length > 0 ? pickedNames.join(', ') : 'None'}
          </span>
          <CaretDown
            size={18}
            weight="bold"
            aria-hidden="true"
            className={`shrink-0 text-[var(--color-text-secondary)] transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>
      ) : null}

      {isMultiSelect ? (
        <div
          id={listId}
          role="group"
          aria-labelledby={labelId}
          aria-describedby={hintId}
          hidden={!open}
          className="divide-y divide-[var(--color-border-divider)]"
        >
          {options.map((option) => {
            const checked = !option.unavailable && selectedSet.has(option.id);
            const deltaText = formatPriceDelta(option.priceDeltaRp);
            return (
              <button
                key={option.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                disabled={option.unavailable}
                onClick={() => onToggle(option.id)}
                className={`pressable flex min-h-[52px] w-full items-center gap-3 bg-transparent px-1 text-left text-[0.9375rem] text-[var(--color-text-primary)] enabled:hover:bg-[var(--color-surface-subtle)] disabled:cursor-not-allowed ${
                  option.unavailable ? 'opacity-75' : ''
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-xs)] border-2 ${
                    checked
                      ? 'border-[var(--color-ink)] bg-[var(--color-ink)] text-[var(--color-on-ink)]'
                      : 'border-[var(--color-text-secondary)] bg-[var(--color-surface)]'
                  }`}
                >
                  {checked ? <Check size={14} weight="bold" /> : null}
                </span>
                <span
                  className={`min-w-0 flex-1 break-words ${
                    checked ? 'font-bold' : 'font-medium'
                  } ${option.unavailable ? 'text-[var(--color-text-secondary)]' : ''}`}
                >
                  {option.name}
                </span>
                {option.unavailable ? (
                  <span className={SOLD_OUT_BADGE}>Sold out</span>
                ) : deltaText ? (
                  <span className="shrink-0 text-[0.875rem] font-semibold tabular-nums text-[var(--color-text-secondary)]">
                    {deltaText}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : (
        <div
          role={isRadio ? 'radiogroup' : 'group'}
          aria-labelledby={labelId}
          aria-describedby={hintId}
          className={
            isRow
              ? `grid gap-2 ${ROW_COLUMNS[Math.min(Math.max(options.length, 1), 4) - 1]}`
              : 'flex flex-col gap-2'
          }
        >
          {options.map((option) => {
            const selected = !option.unavailable && selectedSet.has(option.id);
            const muted = option.unavailable || Boolean(option.locked);
            return (
              <button
                key={option.id}
                ref={setRef(option.id)}
                type="button"
                disabled={muted}
                role={isRadio ? 'radio' : undefined}
                aria-checked={isRadio ? selected : undefined}
                aria-pressed={isRadio ? undefined : selected}
                tabIndex={isRadio ? (option.id === tabStopId ? 0 : -1) : undefined}
                onKeyDown={isRadio ? (event) => handleRadioKeyDown(event, option.id) : undefined}
                onClick={() => onToggle(option.id)}
                className={`pressable flex min-h-[48px] w-full min-w-0 rounded-[var(--radius-md)] border-2 py-2 text-[0.9375rem] leading-snug disabled:cursor-not-allowed ${
                  isRow
                    ? 'flex-col items-center justify-center gap-1 px-2 text-center'
                    : 'items-center gap-3 px-4 text-left'
                } ${tileTone(selected, muted)}`}
              >
                <span className={isRow ? 'break-words' : 'min-w-0 flex-1 break-words'}>
                  {option.name}
                </span>
                {option.unavailable ? (
                  <span className={SOLD_OUT_BADGE}>Sold out</span>
                ) : selected && !isRow ? (
                  <Check
                    size={18}
                    weight="bold"
                    aria-hidden="true"
                    className="shrink-0 text-[var(--color-ink)]"
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
