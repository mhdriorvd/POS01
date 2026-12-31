import type { CatalogProductDto } from '../../lib/api';

/** The three states the Availability column shows, in the order its filter lists them. */
export type MenuAvailability = 'AVAILABLE' | 'SOLD_OUT' | 'INACTIVE';
export const MENU_AVAILABILITY_ORDER: MenuAvailability[] = ['AVAILABLE', 'SOLD_OUT', 'INACTIVE'];
export const MENU_AVAILABILITY_LABELS: Record<MenuAvailability, string> = {
  AVAILABLE: 'Available',
  SOLD_OUT: 'Sold out',
  INACTIVE: 'Inactive',
};

export function menuAvailability(product: { isActive: boolean; isAvailable: boolean }): MenuAvailability {
  if (!product.isActive) return 'INACTIVE';
  return product.isAvailable ? 'AVAILABLE' : 'SOLD_OUT';
}

/** Options for the Availability column filter: All, then each state that has items, with counts. */
export function availabilityFilterOptions(
  items: readonly { isActive: boolean; isAvailable: boolean }[],
  current: 'ALL' | MenuAvailability,
): { value: 'ALL' | MenuAvailability; label: string }[] {
  return [
    { value: 'ALL', label: `All (${items.length})` },
    ...MENU_AVAILABILITY_ORDER.map((state) => ({
      value: state,
      count: items.filter((item) => menuAvailability(item) === state).length,
    }))
      .filter((option) => option.count > 0 || option.value === current)
      .map((option) => ({
        value: option.value,
        label: `${MENU_AVAILABILITY_LABELS[option.value]} (${option.count})`,
      })),
  ];
}

/** The Availability cell: Inactive, Available or Sold out, plus Override on when forced. */
export function AvailabilityBadges({
  product,
}: {
  product: Pick<CatalogProductDto, 'isActive' | 'isAvailable' | 'manualAvailableOverride'>;
}) {
  return (
    <div className="flex flex-col items-start gap-1">
      {!product.isActive ? (
        <span className="rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-secondary)]">
          Inactive
        </span>
      ) : product.isAvailable ? (
        <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-primary)]">
          Available
        </span>
      ) : (
        <span className="rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-meta font-bold text-[var(--color-on-ink)]">
          Sold out
        </span>
      )}
      {product.manualAvailableOverride ? (
        <span className="rounded-[var(--radius-xs)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2 py-0.5 text-meta font-semibold text-[var(--color-warning-text)]">
          Override on
        </span>
      ) : null}
    </div>
  );
}
