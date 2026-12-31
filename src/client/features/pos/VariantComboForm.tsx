import { useId, useMemo, useState } from 'react';
import { Package } from '@phosphor-icons/react';
import { calculateLineTotalRp, resolveUnitPriceRp } from '../../../shared/pricing';
import {
  HOT_ICE_NOTE,
  iceOptionsLockedByHot,
  syncIceWithTemperature,
} from '../../../shared/standardGroups';
import type { DeliveryChannelCode, OrderType, Station } from '../../../shared/types';
import type { VariantGroupDto } from '../../lib/api';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { OptionGroup, splitAddonGroups, toOptionItems } from '../../components/ui/OptionGroup';
import type {
  PosCartItem,
  SelectedCartVariant,
  SelectedComboComponent,
} from './CartPanel';
import type { NormalizedPosProduct } from './CatalogPanel';
import { markQuietPicks } from './posCatalog';


const STATION_LABELS: Record<Station, string> = {
  BAR: 'Bar',
  KITCHEN: 'Kitchen',
  NONE: 'No station',
};

export interface VariantComboSelectionResult {
  selectedVariants: SelectedCartVariant[];
  comboSelections: SelectedComboComponent[];
  variantsDeltaRp: number;
  notes: string;
  qty: number;
}

/** Picked variant ids per variant group id. */
type GroupSelections = Record<string, string[]>;

function getAvailableVariantIdsForGroup(
  group: VariantGroupDto,
  unavailableSet: ReadonlySet<string>,
): string[] {
  return group.variants
    .filter((v) => v.isActive && v.isAvailable && !unavailableSet.has(v.id))
    .map((v) => v.id);
}

function buildInitialGroupSelections(
  groups: VariantGroupDto[],
  unavailableSet: ReadonlySet<string>,
): GroupSelections {
  const result: GroupSelections = {};
  for (const group of groups) {
    const activeAvailable = group.variants.filter(
      (v) => v.isActive && v.isAvailable && !unavailableSet.has(v.id),
    );
    if (activeAvailable.length === 0) {
      result[group.id] = [];
      continue;
    }
    const defaults = activeAvailable.filter((v) => v.isDefault);
    if (defaults.length > 0) {
      result[group.id] = group.isMultiSelect
        ? defaults.map((v) => v.id)
        : [defaults[0].id];
    } else if (group.isRequired) {
      result[group.id] = [activeAvailable[0].id];
    } else {
      result[group.id] = [];
    }
  }
  // A menu whose default is Hot starts on No ice.
  return syncIceWithTemperature(groups, {}, result);
}

interface InitialFormState {
  parent: GroupSelections;
  combo: Record<string, GroupSelections>;
  notes: string;
  qty: number;
}

/** The line being edited as it stands, or the menu's default picks for a new line. */
function buildInitialFormState(
  product: NormalizedPosProduct,
  productsById: Map<string, NormalizedPosProduct>,
  existingItem: PosCartItem | null,
): InitialFormState {
  if (existingItem) {
    const parent: GroupSelections = {};
    for (const group of product.variantGroups) {
      parent[group.id] = existingItem.selectedVariants
        .filter((v) => v.groupId === group.id)
        .map((v) => v.variantId);
    }
    const combo: Record<string, GroupSelections> = {};
    for (const comp of product.comboItems) {
      if (!comp.allowVariantSelection) continue;
      const compProduct = productsById.get(comp.productId);
      if (!compProduct) continue;
      const savedComp = existingItem.comboSelections.find(
        (sel) => sel.componentProductId === comp.productId,
      );
      const savedVariantSet = new Set(savedComp?.variantIds ?? []);
      const groupMap: GroupSelections = {};
      for (const group of compProduct.variantGroups) {
        groupMap[group.id] = group.variants
          .filter((v) => savedVariantSet.has(v.id))
          .map((v) => v.id);
      }
      combo[comp.productId] = groupMap;
    }
    return { parent, combo, notes: existingItem.notes, qty: existingItem.qty };
  }

  const combo: Record<string, GroupSelections> = {};
  for (const comp of product.comboItems) {
    if (!comp.allowVariantSelection) continue;
    const compProduct = productsById.get(comp.productId);
    if (!compProduct) continue;
    combo[comp.productId] = buildInitialGroupSelections(
      compProduct.variantGroups,
      new Set(compProduct.unavailableVariantIds),
    );
  }
  return {
    parent: buildInitialGroupSelections(product.variantGroups, new Set(product.unavailableVariantIds)),
    combo,
    notes: '',
    qty: 1,
  };
}

/**
 * A tap on a variant: multiple choice toggles it; choose one picks it (exclusive), and a second tap
 * on the picked option clears an optional group (a required group keeps its pick).
 */
function nextGroupSelection(group: VariantGroupDto, current: string[], variantId: string): string[] {
  if (group.isMultiSelect) {
    return current.includes(variantId)
      ? current.filter((id) => id !== variantId)
      : [...current, variantId];
  }
  if (!group.isRequired && current.length === 1 && current[0] === variantId) {
    return [];
  }
  return [variantId];
}

const bySortOrderThenName = (
  a: { sortOrder: number; name: string },
  b: { sortOrder: number; name: string },
) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID');

export interface UseVariantComboFormArgs {
  product: NormalizedPosProduct;
  productsById: Map<string, NormalizedPosProduct>;
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  channelMarkupPct: number;
  existingItem: PosCartItem | null;
}

/**
 * The selection logic of a menu with options: picks per group (parent and combo components),
 * quantity, note, price and validation. The picks start once per mount, so the caller remounts
 * (React `key`) for another menu or another cart line, and a catalog refresh keeps what the
 * cashier chose.
 */
export function useVariantComboForm({
  product,
  productsById,
  orderType,
  deliveryChannel,
  channelMarkupPct,
  existingItem,
}: UseVariantComboFormArgs) {
  const [initial] = useState(() => buildInitialFormState(product, productsById, existingItem));
  const [parentSelections, setParentSelections] = useState<GroupSelections>(initial.parent);
  const [comboVariantSelections, setComboVariantSelections] = useState<
    Record<string, GroupSelections>
  >(initial.combo);
  const [notes, setNotes] = useState(initial.notes);
  const [qty, setQty] = useState(initial.qty);

  // In edit mode the quantity follows the cart line: a quantity changed with the cart stepper or the
  // numpad while the panel is open shows here, so Save changes keeps it. The picks stay as chosen,
  // and a quantity changed in the panel after that is the one saved.
  const lineQty = existingItem?.qty ?? null;
  const [followedLineQty, setFollowedLineQty] = useState(lineQty);
  if (lineQty !== null && lineQty !== followedLineQty) {
    setFollowedLineQty(lineQty);
    setQty(lineQty);
  }

  const sortedComboItems = useMemo(
    () =>
      [...product.comboItems].sort(
        (a, b) =>
          a.sortOrder - b.sortOrder || a.componentName.localeCompare(b.componentName, 'id-ID'),
      ),
    [product],
  );

  const baseUnitPriceRp = useMemo(
    () => resolveUnitPriceRp(product, orderType, deliveryChannel ?? undefined, channelMarkupPct),
    [product, orderType, deliveryChannel, channelMarkupPct],
  );

  const summary = useMemo(() => {
    const validationErrors: string[] = [];
    const selectedVariants: SelectedCartVariant[] = [];
    let variantsDeltaRp = 0;

    const parentUnavailable = new Set(product.unavailableVariantIds);
    for (const group of product.variantGroups) {
      const pickedIds = new Set(parentSelections[group.id] ?? []);
      const activeAvailableIds = getAvailableVariantIdsForGroup(group, parentUnavailable);
      const pickedVariants = group.variants.filter(
        (v) => v.isActive && v.isAvailable && !parentUnavailable.has(v.id) && pickedIds.has(v.id),
      );
      if (group.isRequired && pickedVariants.length === 0) {
        if (activeAvailableIds.length === 0) {
          validationErrors.push(`Every option in "${group.name}" is sold out.`);
        } else {
          validationErrors.push(`Choose at least one option for "${group.name}".`);
        }
      }
      for (const v of pickedVariants) {
        selectedVariants.push({
          groupId: group.id,
          groupName: group.name,
          variantId: v.id,
          name: v.name,
          priceDeltaRp: v.priceDeltaRp,
        });
        variantsDeltaRp += v.priceDeltaRp;
      }
    }

    const comboSelections: SelectedComboComponent[] = [];
    if (product.productType === 'COMBO') {
      for (const comp of sortedComboItems) {
        const compProduct = productsById.get(comp.productId);
        const compVariantIds: string[] = [];
        const compVariantLabels: string[] = [];
        let compDeltaPerUnit = 0;

        if (comp.allowVariantSelection && compProduct) {
          const compUnavailable = new Set(compProduct.unavailableVariantIds);
          const groupSelections = comboVariantSelections[comp.productId] ?? {};
          for (const group of compProduct.variantGroups) {
            const pickedIds = new Set(groupSelections[group.id] ?? []);
            const activeAvailableIds = getAvailableVariantIdsForGroup(group, compUnavailable);
            const pickedVariants = group.variants.filter(
              (v) =>
                v.isActive &&
                v.isAvailable &&
                !compUnavailable.has(v.id) &&
                pickedIds.has(v.id),
            );
            if (group.isRequired && pickedVariants.length === 0) {
              if (activeAvailableIds.length === 0) {
                validationErrors.push(
                  `Every "${group.name}" option for ${comp.componentName} is sold out.`,
                );
              } else {
                validationErrors.push(`Choose "${group.name}" for ${comp.componentName}.`);
              }
            }
            for (const v of pickedVariants) {
              compVariantIds.push(v.id);
              compVariantLabels.push(v.name);
              compDeltaPerUnit += v.priceDeltaRp;
            }
          }
        }

        // Matches server checkout calculation: component delta is multiplied by component qty in combo.
        const totalCompDelta = compDeltaPerUnit * comp.qty;
        variantsDeltaRp += totalCompDelta;
        comboSelections.push({
          componentProductId: comp.productId,
          componentName: comp.componentName,
          qty: comp.qty,
          variantIds: compVariantIds,
          variantLabels: compVariantLabels,
          priceDeltaRp: totalCompDelta,
        });
      }
    }

    return {
      selectedVariants: markQuietPicks(product.variantGroups, selectedVariants),
      comboSelections,
      variantsDeltaRp,
      validationErrors,
    };
  }, [product, parentSelections, sortedComboItems, productsById, comboVariantSelections]);

  const toggleParentVariant = (group: VariantGroupDto, variantId: string) => {
    setParentSelections((prev) =>
      syncIceWithTemperature(product.variantGroups, prev, {
        ...prev,
        [group.id]: nextGroupSelection(group, prev[group.id] ?? [], variantId),
      }),
    );
  };

  const toggleComboVariant = (
    componentProductId: string,
    group: VariantGroupDto,
    variantId: string,
  ) => {
    setComboVariantSelections((prev) => {
      const compMap = prev[componentProductId] ?? {};
      const nextCompMap = {
        ...compMap,
        [group.id]: nextGroupSelection(group, compMap[group.id] ?? [], variantId),
      };
      const compGroups = productsById.get(componentProductId)?.variantGroups ?? [];
      return {
        ...prev,
        [componentProductId]: syncIceWithTemperature(compGroups, compMap, nextCompMap),
      };
    });
  };

  const canSubmit = summary.validationErrors.length === 0;

  return {
    product,
    productsById,
    sortedComboItems,
    parentSelections,
    comboVariantSelections,
    toggleParentVariant,
    toggleComboVariant,
    notes,
    setNotes,
    qty,
    setQty,
    baseUnitPriceRp,
    itemTotalRp: calculateLineTotalRp(baseUnitPriceRp, summary.variantsDeltaRp, qty),
    validationErrors: summary.validationErrors,
    canSubmit,
    /** What the cashier chose, ready for the cart; null while a required group has no pick. */
    buildResult: (): VariantComboSelectionResult | null =>
      canSubmit
        ? {
            selectedVariants: summary.selectedVariants,
            comboSelections: summary.comboSelections,
            variantsDeltaRp: summary.variantsDeltaRp,
            notes: notes.trim(),
            qty,
          }
        : null,
  };
}

export type VariantComboFormState = ReturnType<typeof useVariantComboForm>;

/**
 * The body of the options form: the variant groups, the combo components with their own groups,
 * then the note field. The quantity, validation messages
 * and the confirm button belong to the surface that hosts it.
 */
export function VariantComboForm({ form }: { form: VariantComboFormState }) {
  const notesId = useId();
  const { product, productsById } = form;
  const parentUnavailable = new Set(product.unavailableVariantIds);
  const sortedGroups = [...product.variantGroups].sort(bySortOrderThenName);
  // Owner's rules (2026-12-30): the standard groups (Temperature, Size, Ice level, Sugar level) are
  // segments, two per row. Below them the base swaps (milk type, beans, ...) are dropdowns, two per
  // row, and the choose-many add-ons (syrup, topping) are dropdowns two per row at the very bottom,
  // even when a base row has room beside it. An odd last group sits alone with the space left empty.
  const { choiceGroups, addonGroups } = splitAddonGroups(sortedGroups);
  const pairedGroups = choiceGroups.filter((group) => group.preset);
  const baseGroups = choiceGroups.filter((group) => !group.preset);
  const parentLocked = iceOptionsLockedByHot(product.variantGroups, form.parentSelections);
  const renderParentGroup = (group: (typeof pairedGroups)[number], dropdown = false) => (
    <OptionGroup
      key={group.id}
      name={group.name}
      isRequired={group.isRequired}
      isMultiSelect={group.isMultiSelect}
      options={toOptionItems(group.variants, parentUnavailable, parentLocked, group.preset)}
      selectedIds={form.parentSelections[group.id] ?? []}
      onToggle={(variantId) => form.toggleParentVariant(group, variantId)}
      layout="row"
      alignInRow
      dropdown={dropdown}
      note={group.preset === 'ICE_LEVEL' && parentLocked.size > 0 ? HOT_ICE_NOTE : undefined}
    />
  );

  return (
    <div className="space-y-5">
      {/* From 36rem of popup width the choose-one groups sit two per row; narrower, they stack. */}
      {pairedGroups.length > 0 ? (
        <div className="grid items-start gap-5 @xl:grid-cols-2">
          {pairedGroups.map((group) => renderParentGroup(group))}
        </div>
      ) : null}
      {baseGroups.length > 0 ? (
        <div data-option-base className="grid items-start gap-5 @xl:grid-cols-2">
          {baseGroups.map((group) => renderParentGroup(group, true))}
        </div>
      ) : null}
      {addonGroups.length > 0 ? (
        <div data-option-addons className="grid items-start gap-5 @xl:grid-cols-2">
          {addonGroups.map((group) => renderParentGroup(group))}
        </div>
      ) : null}

      {product.productType === 'COMBO' ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-body font-bold text-[var(--color-text-primary)]">
            <Package size={18} weight="regular" aria-hidden="true" />
            <span>Combo components</span>
          </div>

          <div className="grid items-start gap-3 @xl:grid-cols-2">
            {form.sortedComboItems.map((comp) => {
              const compProduct = productsById.get(comp.productId);
              const compGroups =
                comp.allowVariantSelection && compProduct
                  ? [...compProduct.variantGroups].sort(bySortOrderThenName)
                  : [];
              const compUnavailable = new Set(compProduct?.unavailableVariantIds ?? []);
              const compLocked = iceOptionsLockedByHot(
                compGroups,
                form.comboVariantSelections[comp.productId] ?? {},
              );

              return (
                <div
                  key={comp.productId}
                  className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-lead font-bold text-[var(--color-text-primary)]">
                      {comp.qty}x {comp.componentName}
                    </p>
                    <span className="rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-primary)]">
                      {STATION_LABELS[comp.componentStation]}
                    </span>
                  </div>

                  {compGroups.length > 0 ? (
                    <div className="space-y-3">
                      {compGroups.map((group) => (
                        <OptionGroup
                          key={`${comp.productId}-${group.id}`}
                          name={group.name}
                          isRequired={group.isRequired}
                          isMultiSelect={group.isMultiSelect}
                          options={toOptionItems(group.variants, compUnavailable, compLocked, group.preset)}
                          note={
                            group.preset === 'ICE_LEVEL' && compLocked.size > 0
                              ? HOT_ICE_NOTE
                              : undefined
                          }
                          selectedIds={form.comboVariantSelections[comp.productId]?.[group.id] ?? []}
                          onToggle={(variantId) =>
                            form.toggleComboVariant(comp.productId, group, variantId)
                          }
                          layout="row"
                        />
                      ))}
                    </div>
                  ) : !comp.allowVariantSelection ? (
                    <p className="text-meta text-[var(--color-text-secondary)]">
                      Component variants follow the combo default.
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="space-y-2.5">
        <LabeledInput
          id={`${notesId}-notes`}
          label="Extra note (optional)"
          value={form.notes}
          onChange={(event) => form.setNotes(event.target.value)}
          placeholder="e.g. Warm only, no straw"
          maxLength={300}
        />
      </div>
    </div>
  );
}
