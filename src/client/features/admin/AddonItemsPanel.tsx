import { useMemo, useState } from 'react';
import { PencilSimple } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { ExpandingSearch } from '../../components/ui/ExpandingSearch';
import { FilterChips } from '../../components/ui/FilterChips';
import { HeaderFilter } from '../../components/ui/HeaderFilter';
import { StateView } from '../../components/ui/StateView';
import type { CatalogProductDto, CategoryDto } from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import {
  AvailabilityBadges,
  availabilityFilterOptions,
  menuAvailability,
  type MenuAvailability,
} from './menuAvailability';

/** Additional groups (syrup, topping) first, then Base groups (milk type, beans), each by its order. */
export function sortAddonCategories(categories: readonly CategoryDto[]): CategoryDto[] {
  return [...categories]
    .filter((cat) => cat.isAddon === true)
    .sort(
      (a, b) =>
        Number(a.addonKind === 'SWAP') - Number(b.addonKind === 'SWAP') ||
        a.sortOrder - b.sortOrder ||
        a.name.localeCompare(b.name, 'id-ID'),
    );
}

/**
 * The Add-ons tab (owner's call 2026-12-31: add-ons were mixed in with the menus). Add-on items are
 * sold only as options inside menus, so their table drops the menu columns (station, margin,
 * delivery prices) and shows how many menus offer each one.
 */
export function AddonItemsPanel({
  items,
  categories,
  menus,
  togglingId,
  onEdit,
  onToggleOverride,
  onAdd,
  onOpenCategories,
}: {
  /** Live products whose category is an add-on category. */
  items: CatalogProductDto[];
  /** Every category; the panel keeps the add-on ones. */
  categories: CategoryDto[];
  /** Live products in menu categories, to count where each add-on group is offered. */
  menus: CatalogProductDto[];
  togglingId: string | null;
  onEdit: (item: CatalogProductDto) => void;
  onToggleOverride: (item: CatalogProductDto) => void;
  onAdd: () => void;
  onOpenCategories: () => void;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [availabilityFilter, setAvailabilityFilter] = useState<'ALL' | MenuAvailability>('ALL');

  const addonCategories = useMemo(() => sortAddonCategories(categories), [categories]);
  const groupRank = useMemo(
    () => new Map(addonCategories.map((cat, index) => [cat.id, index])),
    [addonCategories],
  );
  const categoryById = useMemo(
    () => new Map(addonCategories.map((cat) => [cat.id, cat])),
    [addonCategories],
  );

  const sortedItems = useMemo(
    () =>
      [...items].sort(
        (a, b) =>
          (groupRank.get(a.categoryId ?? '') ?? 0) - (groupRank.get(b.categoryId ?? '') ?? 0) ||
          a.name.localeCompare(b.name, 'id-ID'),
      ),
    [items, groupRank],
  );

  // A menu offers every item of an add-on group once it ticks that group in its form.
  const menusUsingGroup = useMemo(() => {
    const counts = new Map<string, number>();
    for (const menu of menus) {
      const groupIds = new Set(
        menu.variantGroups.map((group) => group.addonCategoryId).filter((id): id is string => !!id),
      );
      for (const id of groupIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [menus]);

  const chips = useMemo(
    () => [
      { value: 'ALL', label: 'All', count: items.length },
      ...addonCategories
        .map((cat) => ({
          value: cat.id,
          label: cat.name,
          count: items.filter((item) => item.categoryId === cat.id).length,
        }))
        .filter((chip) => chip.count > 0 || chip.value === groupFilter),
    ],
    [addonCategories, items, groupFilter],
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedItems.filter((item) => {
      if (groupFilter !== 'ALL' && item.categoryId !== groupFilter) return false;
      if (availabilityFilter !== 'ALL' && menuAvailability(item) !== availabilityFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        (item.barcode ?? '').toLowerCase().includes(q)
      );
    });
  }, [sortedItems, searchQuery, groupFilter, availabilityFilter]);

  function clearFilters() {
    setSearchQuery('');
    setGroupFilter('ALL');
    setAvailabilityFilter('ALL');
  }

  if (items.length === 0) {
    return addonCategories.length === 0 ? (
      <StateView
        status="empty"
        title="No add-on categories yet."
        description="Add a category such as Syrup or Milk type in Menu categories and choose Add-on under Category for. Its items are then listed here."
        actionLabel="Open Menu categories"
        onAction={onOpenCategories}
      />
    ) : (
      <StateView
        status="empty"
        title="No add-ons yet."
        description="Add the syrups, toppings or milk types that menus offer as options."
        actionLabel="Add add-on"
        onAction={onAdd}
      />
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <ExpandingSearch
          id="addon-search"
          label="Search add-on, SKU, or barcode"
          placeholder="Add-on name, SKU or barcode"
          value={searchQuery}
          onChange={setSearchQuery}
          layout="inline"
          openWidth="max(40%, 16rem)"
        />
        {chips.length > 2 ? (
          <div className="min-w-0 flex-1">
            <FilterChips
              label="Filter add-ons by group"
              chips={chips}
              value={groupFilter}
              onChange={setGroupFilter}
              size="compact"
            />
          </div>
        ) : null}
      </div>

      <div className="relative overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
        <table className="w-full min-w-[820px] border-collapse text-left text-body">
          <thead>
            <tr className="whitespace-nowrap border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-meta font-semibold text-[var(--color-text-secondary)]">
              <th className="min-w-[13rem] px-4 py-3">Add-on</th>
              <th className="px-4 py-3">Group</th>
              <th className="px-2 py-1.5">
                <HeaderFilter
                  title="Availability"
                  label="Filter add-ons by availability"
                  value={availabilityFilter}
                  allValue="ALL"
                  options={availabilityFilterOptions(items, availabilityFilter)}
                  onChange={setAvailabilityFilter}
                />
              </th>
              <th className="px-4 py-3 text-right">Extra price</th>
              <th className="px-4 py-3 text-right">Est. cost</th>
              <th className="px-4 py-3">Used in</th>
              <th className="sticky right-0 shadow-[-1px_0_0_var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-3 text-right">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-border-divider)]">
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center">
                  <p className="font-semibold text-[var(--color-text-primary)]">No add-ons match the filter.</p>
                  <p className="mt-1 text-[var(--color-text-secondary)]">
                    {groupFilter === 'ALL' && availabilityFilter === 'ALL'
                      ? 'Check the spelling, or search by SKU or barcode instead.'
                      : 'Pick another group or availability, or clear the filters to see every add-on.'}
                  </p>
                  <Button variant="secondary" className="mt-4" onClick={clearFilters}>
                    Clear filters
                  </Button>
                </td>
              </tr>
            ) : null}
            {filteredItems.map((item) => {
              const group = categoryById.get(item.categoryId ?? '');
              const usedIn = menusUsingGroup.get(item.categoryId ?? '') ?? 0;
              return (
                <tr key={item.id} className="align-middle">
                  <td className="px-4 py-3">
                    <span className="font-semibold text-[var(--color-text-primary)]">{item.name}</span>
                    <p className="mt-0.5 text-meta text-[var(--color-text-secondary)]">
                      <span className="font-mono-code">{item.sku}</span>
                    </p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-[var(--color-text-primary)]">
                    {group?.name ?? 'No category'}
                    {group ? (
                      <span className="block text-meta text-[var(--color-text-secondary)]">
                        {group.addonKind === 'SWAP' ? 'Base' : 'Additional'}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <AvailabilityBadges product={item} />
                  </td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">
                    {formatRupiah(item.priceRp)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-[var(--color-text-secondary)]">
                    {formatRupiah(item.estimatedCogsRp)}
                  </td>
                  <td
                    className={`whitespace-nowrap px-4 py-3 tabular-nums ${
                      usedIn === 0 ? 'text-[var(--color-text-secondary)]' : 'text-[var(--color-text-primary)]'
                    }`}
                  >
                    {usedIn === 0 ? 'No menu yet' : `${usedIn} ${usedIn === 1 ? 'menu' : 'menus'}`}
                  </td>
                  <td className="sticky right-0 shadow-[-1px_0_0_var(--color-border-divider)] bg-[var(--color-surface)] px-4 py-3">
                    <div className="flex flex-wrap justify-end gap-2">
                      {item.manualAvailableOverride || (item.isActive && !item.isAvailable) ? (
                        <Button
                          variant={item.manualAvailableOverride ? 'primary' : 'secondary'}
                          disabled={togglingId === item.id}
                          aria-pressed={item.manualAvailableOverride}
                          onClick={() => onToggleOverride(item)}
                        >
                          <span>{item.manualAvailableOverride ? 'Turn off override' : 'Force available'}</span>
                        </Button>
                      ) : null}
                      <Button variant="secondary" aria-label={`Edit ${item.name}`} onClick={() => onEdit(item)}>
                        <PencilSimple size={16} weight="regular" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
