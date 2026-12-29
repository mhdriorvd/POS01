import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { CaretDown, Check } from '@phosphor-icons/react';
import { formatRupiah } from '../../lib/format';

/** One option as both option screens (cashier popup, QR product popup) hand it over. */
export interface OptionItem {
  id: string;
  name: string;
  priceDeltaRp: number;
  unavailable: boolean;
}

export interface OptionGroupProps {
  name: string;
  isRequired: boolean;
  isMultiSelect: boolean;
  options: OptionItem[];
  selectedIds: readonly string[];
  onToggle: (optionId: string) => void;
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
): OptionItem[] {
  return variants
    .filter((variant) => variant.isActive !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID'))
    .map((variant) => ({
      id: variant.id,
      name: variant.name,
      priceDeltaRp: variant.priceDeltaRp,
      unavailable: !variant.isAvailable || unavailableIds.has(variant.id),
    }));
}

const ARROW_STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

const SOLD_OUT_BADGE =
  'shrink-0 rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-[0.8125rem] font-bold text-[var(--color-on-ink)]';

function tileTone(selected: boolean, unavailable: boolean): string {
  if (unavailable) {
    return 'border-transparent bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-secondary)] opacity-75';
  }
  if (selected) {
    return 'border-[var(--color-ink)] bg-[var(--color-surface-active)] font-bold text-[var(--color-text-primary)]';
  }
  return 'border-transparent bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]';
}

/**
 * One option group, always drawn as a vertical list. Choose-one groups are full-width tiles
 * stacked one per row with no price (the total on the button still counts it). Choose-many
 * groups (syrups, toppings) fold: the header is a button that opens and closes a checklist with
 * the price on the right. It starts open when the group is required or already has a pick, and
 * a closed header says how many are picked.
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
}: OptionGroupProps) {
  const labelId = useId();
  const hintId = useId();
  const listId = useId();
  const [open, setOpen] = useState(() => isRequired || selectedIds.length > 0);
  const optionRefs = useRef(new Map<string, HTMLButtonElement>());
  const selectedSet = new Set(selectedIds);
  const isRadio = !isMultiSelect && isRequired;
  const pickable = options.filter((option) => !option.unavailable);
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

  const hint = optionGroupHint(isRequired, isMultiSelect);
  const pickedCount = isMultiSelect
    ? options.filter((option) => !option.unavailable && selectedSet.has(option.id)).length
    : 0;

  return (
    <div className="space-y-2">
      {isMultiSelect ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((value) => !value)}
          className="pressable flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-sm)] bg-transparent px-1 text-left hover:bg-[var(--color-surface-subtle)]"
        >
          <span className="min-w-0 flex-1">
            <span
              id={labelId}
              className="block text-[0.9375rem] font-bold text-[var(--color-text-primary)]"
            >
              {name}
            </span>
            <span id={hintId} className="block text-[0.8125rem] text-[var(--color-text-secondary)]">
              {hint}
            </span>
          </span>
          {!open && pickedCount > 0 ? (
            <span className="shrink-0 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
              {pickedCount} selected
            </span>
          ) : null}
          <CaretDown
            size={18}
            weight="bold"
            aria-hidden="true"
            className={`shrink-0 text-[var(--color-text-secondary)] transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>
      ) : (
        <div className="flex items-baseline justify-between gap-3">
          <span
            id={labelId}
            className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]"
          >
            {name}
          </span>
          <span
            id={hintId}
            className="shrink-0 text-[0.8125rem] text-[var(--color-text-secondary)]"
          >
            {hint}
          </span>
        </div>
      )}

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
          className="flex flex-col gap-2"
        >
          {options.map((option) => {
            const selected = !option.unavailable && selectedSet.has(option.id);
            return (
              <button
                key={option.id}
                ref={setRef(option.id)}
                type="button"
                disabled={option.unavailable}
                role={isRadio ? 'radio' : undefined}
                aria-checked={isRadio ? selected : undefined}
                aria-pressed={isRadio ? undefined : selected}
                tabIndex={isRadio ? (option.id === tabStopId ? 0 : -1) : undefined}
                onKeyDown={isRadio ? (event) => handleRadioKeyDown(event, option.id) : undefined}
                onClick={() => onToggle(option.id)}
                className={`pressable flex min-h-[48px] w-full items-center gap-3 rounded-[var(--radius-md)] border-2 px-4 py-2 text-left text-[0.9375rem] leading-snug disabled:cursor-not-allowed ${tileTone(
                  selected,
                  option.unavailable,
                )}`}
              >
                <span className="min-w-0 flex-1 break-words">{option.name}</span>
                {option.unavailable ? (
                  <span className={SOLD_OUT_BADGE}>Sold out</span>
                ) : selected ? (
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
