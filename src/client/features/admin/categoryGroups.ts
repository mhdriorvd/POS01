import type { CategorySalesDto } from '../../lib/api';
import { CHART_OTHER_COLOR, CHART_SERIES_COLORS } from './chartColors';

export interface CategoryGroup {
  key: string;
  label: string;
  currentRp: number;
  /** The same group in the previous period; `null` when there is no previous period to compare with. */
  previousRp: number | null;
  /** A colour token: a categorical slot by position, or the grey of "Other". */
  color: string;
}

const UNCATEGORISED_LABEL = 'Uncategorised';
const UNCATEGORISED_KEY = 'uncategorised';
const OTHER_KEY = 'other';

/** A chart shows at most this many slices; above it, the smallest categories fold into "Other". */
const MAX_SLICES = CHART_SERIES_COLORS.length;
/** The categories kept by name when folding, leaving the last slice for "Other". */
const KEPT_WHEN_FOLDING = MAX_SLICES - 1;

interface CategoryTotals {
  key: string;
  label: string;
  sortOrder: number | null;
  currentRp: number;
  previousRp: number;
}

function compareByName(a: { label: string }, b: { label: string }): number {
  return a.label.localeCompare(b.label, 'id-ID');
}

/** Catalog order: by the menu's own sort order, categories without one last, then by name. */
function compareCatalogOrder(a: CategoryTotals, b: CategoryTotals): number {
  if (a.sortOrder !== b.sortOrder) {
    if (a.sortOrder === null) return 1;
    if (b.sortOrder === null) return -1;
    return a.sortOrder - b.sortOrder;
  }
  return compareByName(a, b);
}

function colour(groups: Omit<CategoryGroup, 'color'>[]): CategoryGroup[] {
  return groups.map((group, index) => ({ ...group, color: CHART_SERIES_COLORS[index] }));
}

/**
 * The categories of a chart, in catalog order, each with its slice colour. A category is the same in
 * both periods when it has the same id, and a category that sold in only one of them counts as 0 in
 * the other. More than 6 categories are too many slices to tell apart: the 5 with the most sales now
 * (ties by name) keep their place and the rest fold into one "Other" group, in both periods.
 * `previous` is `null` when the previous period could not be loaded, and then no group has a
 * previous amount.
 */
export function groupCategories(
  current: CategorySalesDto[],
  previous: CategorySalesDto[] | null,
): CategoryGroup[] {
  const byKey = new Map<string, CategoryTotals>();
  const totalsOf = (category: CategorySalesDto): CategoryTotals => {
    const key = category.categoryId ?? UNCATEGORISED_KEY;
    let totals = byKey.get(key);
    if (!totals) {
      totals = {
        key,
        label: category.categoryName ?? UNCATEGORISED_LABEL,
        sortOrder: category.sortOrder,
        currentRp: 0,
        previousRp: 0,
      };
      byKey.set(key, totals);
    }
    return totals;
  };
  for (const category of current) totalsOf(category).currentRp += category.itemSalesRp;
  for (const category of previous ?? []) totalsOf(category).previousRp += category.itemSalesRp;

  const inCatalogOrder = [...byKey.values()].sort(compareCatalogOrder);
  const previousOf = (totals: { previousRp: number }) => (previous === null ? null : totals.previousRp);
  const plain = (totals: CategoryTotals) => ({
    key: totals.key,
    label: totals.label,
    currentRp: totals.currentRp,
    previousRp: previousOf(totals),
  });

  if (inCatalogOrder.length <= MAX_SLICES) return colour(inCatalogOrder.map(plain));

  const largest = new Set(
    [...inCatalogOrder]
      .sort((a, b) => b.currentRp - a.currentRp || compareByName(a, b))
      .slice(0, KEPT_WHEN_FOLDING),
  );
  const kept = inCatalogOrder.filter((totals) => largest.has(totals));
  const folded = inCatalogOrder.filter((totals) => !largest.has(totals));
  const foldedTotals = {
    currentRp: folded.reduce((sum, totals) => sum + totals.currentRp, 0),
    previousRp: folded.reduce((sum, totals) => sum + totals.previousRp, 0),
  };
  return [
    ...colour(kept.map(plain)),
    {
      key: OTHER_KEY,
      label: 'Other',
      currentRp: foldedTotals.currentRp,
      previousRp: previousOf(foldedTotals),
      color: CHART_OTHER_COLOR,
    },
  ];
}
