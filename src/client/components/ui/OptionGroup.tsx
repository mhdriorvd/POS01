import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { CaretDown, Check } from '@phosphor-icons/react';
import { formatRupiah } from '../../lib/format';
import {
  optionCaption,
  optionDisplayName,
  type StandardGroupPreset,
  type StandardOptionKey,
} from '../../../shared/standardGroups';
import { OptionIcon, optionIconKey, type OptionIconKey } from './OptionIcon';

/** One option as both option screens (cashier popup, QR product popup) hand it over. */
export interface OptionItem {
  id: string;
  name: string;
  /** What the popup shows when it differs from the name: 50% for Ice 50% under Ice level. */
  label?: string;
  /** A very small word under the label: Normal, Less, None under 100%, 50%, 0%. */
  caption?: string;
  priceDeltaRp: number;
  unavailable: boolean;
  /** Can't be picked with the other picks (Less ice while Hot); not sold out. */
  locked?: boolean;
  /** A cup picture on the segment: Iced, Hot, and the Size options (standard groups only). */
  icon?: OptionIconKey;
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
  /**
   * Shows a choose-one group as a dropdown, like the choose-many ones: a box with the current pick
   * that opens a list of round choices, closing on a pick. The cashier popup uses it for the base
   * swaps (milk type, beans, ...). Its list shows each extra price, cheapest first.
   */
  dropdown?: boolean;
}

/**
 * The note beside a group name. A required choose-one group has none: its segmented control already
 * says "pick one", so repeating Select 1 on every group was noise.
 */
export function optionGroupHint(isRequired: boolean, isMultiSelect: boolean): string | null {
  if (isMultiSelect) return isRequired ? 'Choose at least 1' : 'Optional · Choose any';
  return isRequired ? null : 'Optional';
}

export function formatPriceDelta(priceDeltaRp: number): string | null {
  if (priceDeltaRp === 0) return null;
  if (priceDeltaRp > 0) return `+${formatRupiah(priceDeltaRp)}`;
  return `-${formatRupiah(Math.abs(priceDeltaRp))}`;
}

/**
 * Maps the variants of a group to options: inactive ones go, the rest sort by sort order then
 * name, and a variant switched off or out of stock for this menu is unavailable. With the group's
 * preset, Ice level and Sugar level options get their short label (100%, 50%, 0%), and the
 * Temperature and Size options their cup picture.
 */
export function toOptionItems(
  variants: ReadonlyArray<{
    id: string;
    name: string;
    priceDeltaRp: number;
    sortOrder: number;
    isAvailable: boolean;
    isActive?: boolean;
    presetKey?: StandardOptionKey | null;
  }>,
  unavailableIds: ReadonlySet<string>,
  lockedIds: ReadonlySet<string> = new Set(),
  preset?: StandardGroupPreset | null,
): OptionItem[] {
  return variants
    .filter((variant) => variant.isActive !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID'))
    .map((variant) => ({
      id: variant.id,
      name: variant.name,
      label: optionDisplayName(preset, variant),
      caption: optionCaption(preset, variant.presetKey),
      priceDeltaRp: variant.priceDeltaRp,
      unavailable: !variant.isAvailable || unavailableIds.has(variant.id),
      locked: lockedIds.has(variant.id),
      icon: optionIconKey(variant.presetKey),
    }));
}

/**
 * Splits a menu's option groups for the cashier popup and the QR menu: choose-one groups (Temperature,
 * Size, milk type, beans, and so on) first, then the choose-many add-ons (syrups, toppings), which
 * always come last, each on its own full-width row. Order inside each part is kept.
 */
export function splitAddonGroups<T extends { isMultiSelect: boolean; preset?: string | null }>(
  groups: readonly T[],
): { choiceGroups: T[]; addonGroups: T[] } {
  const isAddon = (group: T) => group.isMultiSelect && !group.preset;
  return {
    choiceGroups: groups.filter((group) => !isAddon(group)),
    addonGroups: groups.filter(isAddon),
  };
}

const ARROW_STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

const SOLD_OUT_BADGE =
  'shrink-0 rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-meta font-bold text-[var(--color-on-ink)]';

/** One segment of the track: the pick is filled brown with white text, the rest sit on the track. */
function segmentTone(selected: boolean, muted: boolean): string {
  if (muted) {
    return 'bg-transparent font-normal text-[var(--color-text-secondary)] opacity-75';
  }
  if (selected) {
    return 'bg-[var(--color-ink)] font-bold text-[var(--color-on-ink)] shadow-[0_1px_2px_rgba(36,27,22,0.2)]';
  }
  return 'bg-transparent font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]';
}

/**
 * One option group. Choose-one groups are a segmented control with no price (the total on the
 * button still counts it): a light track whose picked segment is filled brown, side by side in one
 * row (`layout="row"`) or stacked one per row (`layout="column"`). Choose-many groups (syrups,
 * toppings), and choose-one groups with `dropdown` (base swaps on the cashier popup), are a
 * dropdown: a box under the group name that shows the picks (or `None`) and opens a list with the
 * extra price on the right, cheapest first. A choose-many list starts open only when the group is
 * required and nothing is picked yet; a choose-one list closes on a pick.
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
  dropdown = false,
}: OptionGroupProps) {
  const labelId = useId();
  const hintId = useId();
  const listId = useId();
  const valueId = useId();
  const [open, setOpen] = useState(() => isRequired && selectedIds.length === 0);
  const optionRefs = useRef(new Map<string, HTMLButtonElement>());
  const selectedSet = new Set(selectedIds);
  const isRadio = !isMultiSelect && isRequired;
  const isDropdown = isMultiSelect || dropdown;
  // A dropdown list (base swaps, syrups, toppings) runs cheapest first, ties in their own order;
  // segments keep the menu's order (Iced before Hot, Regular before Large).
  const listOptions = isDropdown
    ? [...options].sort((a, b) => a.priceDeltaRp - b.priceDeltaRp)
    : options;
  const pickable = listOptions.filter((option) => !option.unavailable && !option.locked);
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
  const pickedNames = isDropdown
    ? options
        .filter((option) => !option.unavailable && selectedSet.has(option.id))
        .map((option) => option.label ?? option.name)
    : [];
  const isRow = layout === 'row';
  // Option text: 14px in the cashier (under a 16px group name), 16px in the QR menu.
  const optionText = isRow ? 'text-body' : 'text-lead';
  const describedBy = hint ? hintId : undefined;

  const header = (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      {/* The group name is 16px. In the cashier its options are 2px smaller, 14px (owner's call
          2026-12-30: name and options must not share a size); the QR menu keeps 16px options. */}
      <span
        id={labelId}
        className={`text-lead font-bold text-[var(--color-text-primary)]`}
      >
        {name}
      </span>
      {hint ? (
        <span id={hintId} className="shrink-0 text-meta text-[var(--color-text-secondary)]">
          {hint}
        </span>
      ) : null}
    </div>
  );

  if (isDropdown) {
    // Header, box, and list: one subgrid track each when it sits in a grid row.
    const multiRowClass = alignInRow
      ? 'space-y-2 @xl:grid @xl:grid-rows-subgrid @xl:row-span-3 @xl:gap-y-2 @xl:space-y-0'
      : 'space-y-2';
    return (
      <div className={multiRowClass}>
        {header}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          aria-labelledby={`${labelId} ${valueId}`}
          aria-describedby={describedBy}
          onClick={() => setOpen((value) => !value)}
          className={`pressable flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-4 text-left ${optionText} hover:bg-[var(--color-surface-subtle-hover)]`}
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
        <div
          id={listId}
          role={isRadio ? 'radiogroup' : 'group'}
          aria-labelledby={labelId}
          aria-describedby={describedBy}
          hidden={!open}
          className="divide-y divide-[var(--color-border-divider)]"
        >
          {!isMultiSelect
            ? listOptions.map((option) => {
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
                    onClick={() => {
                      if (!(isRadio && selected)) onToggle(option.id);
                      setOpen(false);
                    }}
                    className={`pressable flex min-h-[52px] w-full items-center gap-3 bg-transparent px-1 text-left ${optionText} text-[var(--color-text-primary)] enabled:hover:bg-[var(--color-surface-subtle)] disabled:cursor-not-allowed ${
                      muted ? 'opacity-75' : ''
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                        selected
                          ? 'border-[var(--color-ink)] bg-[var(--color-surface)]'
                          : 'border-[var(--color-text-secondary)] bg-[var(--color-surface)]'
                      }`}
                    >
                      {selected ? <span className="h-2.5 w-2.5 rounded-full bg-[var(--color-ink)]" /> : null}
                    </span>
                    <span
                      className={`min-w-0 flex-1 break-words ${selected ? 'font-bold' : 'font-semibold'} ${
                        muted ? 'text-[var(--color-text-secondary)]' : ''
                      }`}
                    >
                      {option.label ?? option.name}
                    </span>
                    {option.unavailable ? (
                      <span className={SOLD_OUT_BADGE}>Sold out</span>
                    ) : formatPriceDelta(option.priceDeltaRp) ? (
                      <span className="shrink-0 text-body font-normal tabular-nums text-[var(--color-text-secondary)]">
                        {formatPriceDelta(option.priceDeltaRp)}
                      </span>
                    ) : null}
                  </button>
                );
              })
            : null}
          {isMultiSelect ? listOptions.map((option) => {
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
                className={`pressable flex min-h-[52px] w-full items-center gap-3 bg-transparent px-1 text-left ${optionText} text-[var(--color-text-primary)] enabled:hover:bg-[var(--color-surface-subtle)] disabled:cursor-not-allowed ${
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
                    checked ? 'font-bold' : 'font-semibold'
                  } ${option.unavailable ? 'text-[var(--color-text-secondary)]' : ''}`}
                >
                  {option.label ?? option.name}
                </span>
                {option.unavailable ? (
                  <span className={SOLD_OUT_BADGE}>Sold out</span>
                ) : deltaText ? (
                  <span className="shrink-0 text-body font-normal tabular-nums text-[var(--color-text-secondary)]">
                    {deltaText}
                  </span>
                ) : null}
              </button>
            );
          }) : null}
        </div>
      </div>
    );
  }

  // Header + control: one subgrid track each, so a header that wraps keeps the tracks level.
  const rowClass = alignInRow
    ? 'space-y-2 @xl:grid @xl:grid-rows-subgrid @xl:row-span-2 @xl:gap-y-2 @xl:space-y-0'
    : 'space-y-2';
  // Side by side (the cashier popup), every segment has the same size in every group: 14px text in
  // a 56px segment (a long name may wrap to two lines, which the owner accepted), and the track is
  // as wide as its segments, sized as a third of the column (two options take two thirds), so
  // Iced | Hot is no wider per segment than 100% | 50% | 0%.
  const segmentText = optionText;
  const rowSlots = Math.max(options.length, 3);
  const trackStyle = isRow && options.length < rowSlots
    ? { width: `calc(${options.length} / ${rowSlots} * 100% + ${(rowSlots - options.length) * 2}px)` }
    : undefined;

  return (
    <div className={rowClass}>
      {header}
      <div
        role={isRadio ? 'radiogroup' : 'group'}
        aria-labelledby={labelId}
        aria-describedby={describedBy}
        style={trackStyle}
        className={`gap-0.5 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-[3px] ${
          isRow ? 'grid auto-cols-fr grid-flow-col' : 'flex flex-col'
        }`}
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
              className={`pressable flex ${isRow ? 'min-h-[56px]' : 'min-h-[48px]'} w-full min-w-0 rounded-[10px] py-1.5 leading-tight transition-colors duration-200 motion-reduce:transition-none disabled:cursor-not-allowed ${segmentText} ${
                isRow
                  ? 'flex-col items-center justify-center gap-1 px-1 text-center'
                  : 'items-center gap-3 px-4 text-left'
              } ${segmentTone(selected, muted)}`}
            >
              {option.icon ? <OptionIcon kind={option.icon} size={isRow ? 32 : 28} /> : null}
              <span className={isRow ? 'flex flex-col items-center break-words' : 'flex min-w-0 flex-1 flex-col break-words'}>
                <span>{option.label ?? option.name}</span>
                {/* The space keeps the spoken name as "100% Normal"; a flex column drops it visually. */}
                {option.caption ? ' ' : null}
                {option.caption ? (
                  <span
                    className={`text-caption font-medium ${
                      selected ? 'text-[var(--color-on-ink)] opacity-85' : 'text-[var(--color-text-secondary)]'
                    }`}
                  >
                    {option.caption}
                  </span>
                ) : null}
              </span>
              {option.unavailable ? (
                <span className={SOLD_OUT_BADGE}>Sold out</span>
              ) : selected && !isRow ? (
                <Check size={18} weight="bold" aria-hidden="true" className="shrink-0 text-[var(--color-on-ink)]" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
