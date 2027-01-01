import { describe, expect, it } from 'vitest';
import { groupCategories } from '../../src/client/features/admin/categoryGroups';
import {
  CHART_OTHER_COLOR,
  CHART_SERIES_COLORS,
} from '../../src/client/features/admin/chartColors';
import type { CategorySalesDto } from '../../src/client/lib/api';

function category(
  id: string | null,
  name: string | null,
  sortOrder: number | null,
  itemSalesRp: number,
): CategorySalesDto {
  return { categoryId: id, categoryName: name, sortOrder, qtySold: 1, itemSalesRp };
}

// Eight categories in catalog order; the sales of "c3" and "c5" and "c7" are the three smallest
const EIGHT: CategorySalesDto[] = [
  category('c1', 'Coffee', 1, 900_000),
  category('c2', 'Tea', 2, 500_000),
  category('c3', 'Juice', 3, 20_000),
  category('c4', 'Pastry', 4, 700_000),
  category('c5', 'Salad', 5, 10_000),
  category('c6', 'Rice', 6, 600_000),
  category('c7', 'Soup', 7, 30_000),
  category('c8', 'Snack', 8, 800_000),
];

describe('groupCategories', () => {
  it('keeps every category, in catalog order, when there are 6 or fewer', () => {
    const current = [
      // Given out of catalog order on purpose
      category('c3', 'Pastry', 3, 100_000),
      category('c1', 'Coffee', 1, 900_000),
      category('c2', 'Tea', 2, 300_000),
    ];

    const groups = groupCategories(current, null);

    expect(groups.map((group) => group.label)).toEqual(['Coffee', 'Tea', 'Pastry']);
    expect(groups.map((group) => group.currentRp)).toEqual([900_000, 300_000, 100_000]);
    expect(groups.map((group) => group.color)).toEqual([
      CHART_SERIES_COLORS[0],
      CHART_SERIES_COLORS[1],
      CHART_SERIES_COLORS[2],
    ]);
    expect(groups.map((group) => group.key)).toEqual(['c1', 'c2', 'c3']);
  });

  it('keeps all 6 of exactly 6 categories and folds nothing', () => {
    const six = EIGHT.slice(0, 6);

    const groups = groupCategories(six, null);

    expect(groups).toHaveLength(6);
    expect(groups.map((group) => group.label)).not.toContain('Other');
    expect(groups.map((group) => group.color)).toEqual(CHART_SERIES_COLORS.slice(0, 6));
  });

  it('keeps the 5 largest of 8 in catalog order and folds the other 3 into Other', () => {
    const groups = groupCategories(EIGHT, null);

    // Largest: Coffee 900k, Snack 800k, Pastry 700k, Rice 600k, Tea 500k
    expect(groups.map((group) => group.label)).toEqual([
      'Coffee',
      'Tea',
      'Pastry',
      'Rice',
      'Snack',
      'Other',
    ]);
    expect(groups.slice(0, 5).map((group) => group.color)).toEqual(CHART_SERIES_COLORS.slice(0, 5));
    expect(groups[5]).toEqual({
      key: 'other',
      label: 'Other',
      // Juice 20k + Salad 10k + Soup 30k
      currentRp: 60_000,
      previousRp: null,
      color: CHART_OTHER_COLOR,
    });
  });

  it('breaks a tie for the 5th place by name', () => {
    const tied = [
      category('c1', 'Coffee', 1, 900_000),
      category('c2', 'Tea', 2, 800_000),
      category('c3', 'Pastry', 3, 700_000),
      category('c4', 'Rice', 4, 600_000),
      category('c5', 'Snack', 5, 100_000),
      category('c6', 'Juice', 6, 100_000),
      category('c7', 'Soup', 7, 50_000),
    ];

    const groups = groupCategories(tied, null);

    // Juice and Snack both sold 100k; Juice comes first alphabetically, so it keeps the slot
    expect(groups.map((group) => group.label)).toEqual([
      'Coffee',
      'Tea',
      'Pastry',
      'Rice',
      'Juice',
      'Other',
    ]);
    expect(groups[5].currentRp).toBe(150_000);
  });

  it('sums the folded categories for the previous period too', () => {
    const previous = [
      category('c1', 'Coffee', 1, 800_000),
      category('c2', 'Tea', 2, 400_000),
      category('c3', 'Juice', 3, 15_000),
      category('c4', 'Pastry', 4, 650_000),
      category('c5', 'Salad', 5, 25_000),
      category('c6', 'Rice', 6, 550_000),
      category('c7', 'Soup', 7, 5_000),
      category('c8', 'Snack', 8, 900_000),
    ];

    const groups = groupCategories(EIGHT, previous);

    const other = groups[groups.length - 1];
    expect(other.label).toBe('Other');
    expect(other.currentRp).toBe(60_000);
    // Juice 15k + Salad 25k + Soup 5k
    expect(other.previousRp).toBe(45_000);
    expect(groups.map((group) => group.previousRp)).toEqual([
      800_000,
      400_000,
      650_000,
      550_000,
      900_000,
      45_000,
    ]);
  });

  it('labels the category-less entry Uncategorised and keeps it last', () => {
    const current = [
      category('c1', 'Coffee', 1, 900_000),
      category(null, null, null, 120_000),
      category('c2', 'Tea', 2, 300_000),
    ];

    const groups = groupCategories(current, null);

    expect(groups.map((group) => group.label)).toEqual(['Coffee', 'Tea', 'Uncategorised']);
    expect(groups[2].currentRp).toBe(120_000);
    expect(groups[2].color).toBe(CHART_SERIES_COLORS[2]);
  });

  it('includes a category that only sold in the previous period, with 0 now', () => {
    const current = [category('c1', 'Coffee', 1, 900_000)];
    const previous = [category('c1', 'Coffee', 1, 800_000), category('c2', 'Tea', 2, 300_000)];

    const groups = groupCategories(current, previous);

    expect(groups.map((group) => [group.label, group.currentRp, group.previousRp])).toEqual([
      ['Coffee', 900_000, 800_000],
      ['Tea', 0, 300_000],
    ]);
  });

  it('gives a category that only sold now a previous amount of 0', () => {
    const current = [category('c1', 'Coffee', 1, 900_000), category('c2', 'Tea', 2, 300_000)];
    const previous = [category('c1', 'Coffee', 1, 800_000)];

    const groups = groupCategories(current, previous);

    expect(groups[1].previousRp).toBe(0);
  });

  it('has no previous amount at all when there is no previous period', () => {
    const groups = groupCategories(EIGHT, null);

    expect(groups.every((group) => group.previousRp === null)).toBe(true);
  });

  it('returns nothing when neither period sold anything', () => {
    expect(groupCategories([], null)).toEqual([]);
    expect(groupCategories([], [])).toEqual([]);
  });
});
