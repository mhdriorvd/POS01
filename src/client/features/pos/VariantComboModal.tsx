import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Package, Plus, Warning } from '@phosphor-icons/react';
import { calculateLineTotalRp, resolveUnitPriceRp } from '../../../shared/pricing';
import type { DeliveryChannelCode, OrderType, Station } from '../../../shared/types';
import type { VariantGroupDto } from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import type {
  PosCartItem,
  SelectedCartVariant,
  SelectedComboComponent,
} from './CartPanel';
import type { NormalizedPosProduct } from './CatalogPanel';

const PRESET_NOTES = ['Less Sugar', 'Less Ice', 'Extra Hot', 'Pisah saus'] as const;

const STATION_LABELS: Record<Station, string> = {
  BAR: 'Bar',
  KITCHEN: 'Dapur',
  NONE: 'Tanpa stasiun',
};

export interface VariantComboSelectionResult {
  selectedVariants: SelectedCartVariant[];
  comboSelections: SelectedComboComponent[];
  variantsDeltaRp: number;
  notes: string;
  qty: number;
}

export interface VariantComboModalProps {
  open: boolean;
  product: NormalizedPosProduct | null;
  productsById: Map<string, NormalizedPosProduct>;
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  channelMarkupPct: number;
  existingItem?: PosCartItem | null;
  onClose: () => void;
  onSave: (result: VariantComboSelectionResult) => void;
}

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
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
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
  return result;
}

function parseNoteTokens(notes: string): string[] {
  return notes
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

function togglePresetNote(currentNotes: string, preset: string): string {
  const tokens = parseNoteTokens(currentNotes);
  const existingIdx = tokens.findIndex(
    (token) => token.toLowerCase() === preset.toLowerCase(),
  );
  if (existingIdx >= 0) {
    tokens.splice(existingIdx, 1);
  } else {
    tokens.push(preset);
  }
  return tokens.join(', ');
}

function formatPriceDelta(priceDeltaRp: number): string | null {
  if (priceDeltaRp === 0) return null;
  if (priceDeltaRp > 0) return `+${formatRupiah(priceDeltaRp)}`;
  return `-${formatRupiah(Math.abs(priceDeltaRp))}`;
}

interface VariantGroupSectionProps {
  idPrefix: string;
  group: VariantGroupDto;
  unavailableSet: ReadonlySet<string>;
  selectedIds: string[];
  onToggleVariant: (group: VariantGroupDto, variantId: string) => void;
}

function VariantGroupSection({
  idPrefix,
  group,
  unavailableSet,
  selectedIds,
  onToggleVariant,
}: VariantGroupSectionProps) {
  const selectedSet = new Set(selectedIds);
  const activeVariants = group.variants
    .filter((v) => v.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID'));

  return (
    <fieldset className="space-y-2">
      <legend className="flex flex-wrap items-center gap-2 text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
        <span>{group.name}</span>
        <span
          className={`rounded-[var(--radius-xs)] px-2 py-0.5 text-[0.8125rem] font-semibold ${
            group.isRequired
              ? 'bg-[var(--color-nav-active)] text-[var(--color-on-nav-active)]'
              : 'bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]'
          }`}
        >
          {group.isRequired ? 'Wajib' : 'Opsional'}
        </span>
        <span className="text-[0.8125rem] font-normal text-[var(--color-text-secondary)]">
          {group.isMultiSelect ? 'Pilih banyak' : 'Pilih satu'}
        </span>
      </legend>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {activeVariants.map((variant) => {
          const isUnavailable =
            !variant.isAvailable || unavailableSet.has(variant.id);
          const isSelected = !isUnavailable && selectedSet.has(variant.id);
          const deltaText = formatPriceDelta(variant.priceDeltaRp);

          return (
            <button
              key={`${idPrefix}-${variant.id}`}
              type="button"
              disabled={isUnavailable}
              aria-pressed={isSelected}
              onClick={() => onToggleVariant(group, variant.id)}
              className={`pressable flex min-h-[52px] items-center justify-between gap-2 rounded-[var(--radius-md)] border px-3 py-2 text-left ${
                isUnavailable
                  ? 'border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)] opacity-75'
                  : isSelected
                    ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                    : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-receipt)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                {isSelected ? (
                  <Check
                    size={16}
                    weight="bold"
                    aria-hidden="true"
                    className="shrink-0 text-[var(--color-accent-pay)]"
                  />
                ) : null}
                <span className="truncate text-[0.9375rem] font-semibold">
                  {variant.name}
                </span>
              </span>

              <span className="flex shrink-0 items-center gap-1.5">
                {deltaText ? (
                  <span className="text-[0.8125rem] font-semibold tabular-nums text-[var(--color-text-secondary)]">
                    {deltaText}
                  </span>
                ) : null}
                {isUnavailable ? (
                  <span className="rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-[0.8125rem] font-bold text-[#FFFFFF]">
                    Habis
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export function VariantComboModal({
  open,
  product,
  productsById,
  orderType,
  deliveryChannel,
  channelMarkupPct,
  existingItem = null,
  onClose,
  onSave,
}: VariantComboModalProps) {
  const [parentSelections, setParentSelections] = useState<Record<string, string[]>>({});
  const [comboVariantSelections, setComboVariantSelections] = useState<
    Record<string, Record<string, string[]>>
  >({});
  const [notes, setNotes] = useState('');
  const [qty, setQty] = useState(1);

  const productRef = useRef(product);
  productRef.current = product;
  const existingItemRef = useRef(existingItem);
  existingItemRef.current = existingItem;
  const productsByIdRef = useRef(productsById);
  productsByIdRef.current = productsById;

  const productId = product?.id ?? null;
  const existingLineId = existingItem?.lineId ?? null;

  useEffect(() => {
    const currentProduct = productRef.current;
    if (!open || !currentProduct) {
      return;
    }

    const currentExistingItem = existingItemRef.current;
    const currentProductsById = productsByIdRef.current;
    const parentUnavailable = new Set(currentProduct.unavailableVariantIds);
    if (currentExistingItem) {
      const groupedParent: Record<string, string[]> = {};
      for (const group of currentProduct.variantGroups) {
        groupedParent[group.id] = currentExistingItem.selectedVariants
          .filter((v) => v.groupId === group.id)
          .map((v) => v.variantId);
      }
      setParentSelections(groupedParent);

      const comboMap: Record<string, Record<string, string[]>> = {};
      for (const comp of currentProduct.comboItems) {
        if (!comp.allowVariantSelection) continue;
        const compProduct = currentProductsById.get(comp.productId);
        if (!compProduct) continue;
        const savedComp = currentExistingItem.comboSelections.find(
          (sel) => sel.componentProductId === comp.productId,
        );
        const savedVariantSet = new Set(savedComp?.variantIds ?? []);
        const groupMap: Record<string, string[]> = {};
        for (const group of compProduct.variantGroups) {
          groupMap[group.id] = group.variants
            .filter((v) => savedVariantSet.has(v.id))
            .map((v) => v.id);
        }
        comboMap[comp.productId] = groupMap;
      }
      setComboVariantSelections(comboMap);
      setNotes(currentExistingItem.notes);
      setQty(currentExistingItem.qty);
      return;
    }

    setParentSelections(
      buildInitialGroupSelections(currentProduct.variantGroups, parentUnavailable),
    );
    const comboDefaults: Record<string, Record<string, string[]>> = {};
    for (const comp of currentProduct.comboItems) {
      if (!comp.allowVariantSelection) continue;
      const compProduct = currentProductsById.get(comp.productId);
      if (!compProduct) continue;
      comboDefaults[comp.productId] = buildInitialGroupSelections(
        compProduct.variantGroups,
        new Set(compProduct.unavailableVariantIds),
      );
    }
    setComboVariantSelections(comboDefaults);
    setNotes('');
    setQty(1);
  }, [open, productId, existingLineId]);

  const sortedComboItems = useMemo(() => {
    if (!product) return [];
    return [...product.comboItems].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.componentName.localeCompare(b.componentName, 'id-ID'),
    );
  }, [product]);

  const baseUnitPriceRp = useMemo(() => {
    if (!product) return 0;
    return resolveUnitPriceRp(
      product,
      orderType,
      deliveryChannel ?? undefined,
      channelMarkupPct,
    );
  }, [product, orderType, deliveryChannel, channelMarkupPct]);

  const computedSummary = useMemo(() => {
    if (!product) {
      return {
        selectedVariants: [] as SelectedCartVariant[],
        comboSelections: [] as SelectedComboComponent[],
        variantsDeltaRp: 0,
        validationErrors: [] as string[],
      };
    }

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
          validationErrors.push(`Semua opsi pada "${group.name}" sedang habis.`);
        } else {
          validationErrors.push(`Pilih minimal satu opsi untuk "${group.name}".`);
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
                  `Semua opsi "${group.name}" untuk ${comp.componentName} sedang habis.`,
                );
              } else {
                validationErrors.push(
                  `Pilih "${group.name}" untuk komponen ${comp.componentName}.`,
                );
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
          variantIds: compVariantIds,
          variantLabels: compVariantLabels,
          priceDeltaRp: totalCompDelta,
        });
      }
    }

    return { selectedVariants, comboSelections, variantsDeltaRp, validationErrors };
  }, [product, parentSelections, sortedComboItems, productsById, comboVariantSelections]);

  const handleToggleParentVariant = (group: VariantGroupDto, variantId: string) => {
    setParentSelections((prev) => {
      const current = prev[group.id] ?? [];
      if (group.isMultiSelect) {
        const exists = current.includes(variantId);
        return {
          ...prev,
          [group.id]: exists
            ? current.filter((id) => id !== variantId)
            : [...current, variantId],
        };
      }
      if (!group.isRequired && current.length === 1 && current[0] === variantId) {
        return { ...prev, [group.id]: [] };
      }
      return { ...prev, [group.id]: [variantId] };
    });
  };

  const handleToggleComboVariant = (
    componentProductId: string,
    group: VariantGroupDto,
    variantId: string,
  ) => {
    setComboVariantSelections((prev) => {
      const compMap = prev[componentProductId] ?? {};
      const current = compMap[group.id] ?? [];
      let nextIds: string[];
      if (group.isMultiSelect) {
        nextIds = current.includes(variantId)
          ? current.filter((id) => id !== variantId)
          : [...current, variantId];
      } else if (!group.isRequired && current.length === 1 && current[0] === variantId) {
        nextIds = [];
      } else {
        nextIds = [variantId];
      }
      return {
        ...prev,
        [componentProductId]: {
          ...compMap,
          [group.id]: nextIds,
        },
      };
    });
  };

  const itemTotalRp = calculateLineTotalRp(
    baseUnitPriceRp,
    computedSummary.variantsDeltaRp,
    qty,
  );
  const canSubmit = computedSummary.validationErrors.length === 0;
  const activeNoteTokens = new Set(parseNoteTokens(notes).map((t) => t.toLowerCase()));

  return (
    <Modal
      open={open && product !== null}
      title={product ? product.name : 'Pilih varian'}
      onClose={onClose}
      maxWidthClass="max-w-xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="primary"
            disabled={!canSubmit}
            onClick={() => {
              if (!canSubmit) return;
              onSave({
                selectedVariants: computedSummary.selectedVariants,
                comboSelections: computedSummary.comboSelections,
                variantsDeltaRp: computedSummary.variantsDeltaRp,
                notes: notes.trim(),
                qty,
              });
            }}
          >
            {existingItem
              ? `Simpan perubahan • ${formatRupiah(itemTotalRp)}`
              : `Tambah ke keranjang • ${formatRupiah(itemTotalRp)}`}
          </Button>
        </>
      }
    >
      {product ? (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-3">
            <div>
              <p className="text-[0.875rem] font-medium text-[var(--color-text-secondary)]">
                Harga dasar
              </p>
              <p className="text-[1rem] font-bold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(baseUnitPriceRp)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Kurangi jumlah item"
                disabled={qty <= 1}
                onClick={() => setQty((prev) => Math.max(1, prev - 1))}
                className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-50"
              >
                <Minus size={18} weight="bold" aria-hidden="true" />
              </button>
              <span
                aria-live="polite"
                className="min-w-[36px] text-center text-[1.125rem] font-bold tabular-nums text-[var(--color-text-primary)]"
              >
                {qty}
              </span>
              <button
                type="button"
                aria-label="Tambah jumlah item"
                onClick={() => setQty((prev) => Math.min(999, prev + 1))}
                className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <Plus size={18} weight="bold" aria-hidden="true" />
              </button>
            </div>
          </div>

          {product.variantGroups
            .slice()
            .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID'))
            .map((group) => (
              <VariantGroupSection
                key={group.id}
                idPrefix={`parent-${group.id}`}
                group={group}
                unavailableSet={new Set(product.unavailableVariantIds)}
                selectedIds={parentSelections[group.id] ?? []}
                onToggleVariant={handleToggleParentVariant}
              />
            ))}

          {product.productType === 'COMBO' ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-[0.875rem] font-bold text-[var(--color-text-primary)]">
                <Package size={18} weight="regular" aria-hidden="true" />
                <span>Komponen paket</span>
              </div>

              {sortedComboItems.map((comp) => {
                const compProduct = productsById.get(comp.productId);
                const compGroups =
                  comp.allowVariantSelection && compProduct
                    ? [...compProduct.variantGroups].sort(
                        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'id-ID'),
                      )
                    : [];
                const compUnavailable = new Set(compProduct?.unavailableVariantIds ?? []);

                return (
                  <div
                    key={comp.productId}
                    className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
                        {comp.qty}x {comp.componentName}
                      </p>
                      <span className="rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
                        {STATION_LABELS[comp.componentStation]}
                      </span>
                    </div>

                    {compGroups.length > 0 ? (
                      <div className="space-y-3">
                        {compGroups.map((group) => (
                          <VariantGroupSection
                            key={`${comp.productId}-${group.id}`}
                            idPrefix={`combo-${comp.productId}-${group.id}`}
                            group={group}
                            unavailableSet={compUnavailable}
                            selectedIds={comboVariantSelections[comp.productId]?.[group.id] ?? []}
                            onToggleVariant={(g, vId) =>
                              handleToggleComboVariant(comp.productId, g, vId)
                            }
                          />
                        ))}
                      </div>
                    ) : !comp.allowVariantSelection ? (
                      <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                        Varian komponen mengikuti standar paket.
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          <div className="space-y-2.5">
            <p className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
              Catatan cepat
            </p>
            <div className="flex flex-wrap gap-2">
              {PRESET_NOTES.map((preset) => {
                const isActive = activeNoteTokens.has(preset.toLowerCase());
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setNotes((prev) => togglePresetNote(prev, preset))}
                    className={`pressable inline-flex min-h-[48px] items-center gap-1.5 rounded-[var(--radius-sm)] border px-3 text-[0.875rem] font-semibold ${
                      isActive
                        ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                        : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                    }`}
                  >
                    {isActive ? (
                      <Check
                        size={16}
                        weight="bold"
                        aria-hidden="true"
                        className="text-[var(--color-accent-pay)]"
                      />
                    ) : null}
                    <span>{preset}</span>
                  </button>
                );
              })}
            </div>
            <LabeledInput
              id="variant-combo-notes"
              label="Catatan tambahan (opsional)"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Contoh: Hangat saja, tanpa sedotan"
              maxLength={300}
            />
          </div>

          {computedSummary.validationErrors.length > 0 ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
            >
              <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{computedSummary.validationErrors[0]}</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
