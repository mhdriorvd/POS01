/**
 * Ingredient categories the owner picks when adding stock. They group the stock lists
 * (Stock count, Waste, Stock in) so an ingredient is quicker to find.
 * Office supplies and cleaning items are tracked as stock but never go into a menu recipe.
 */
export const INGREDIENT_CATEGORIES = [
  'BASE',
  'DAILY',
  'SYRUP',
  'POWDER',
  'FOOD',
  'PACKAGING',
  'OFFICE',
  'CLEANING',
] as const;

export type IngredientCategory = (typeof INGREDIENT_CATEGORIES)[number];

export const INGREDIENT_CATEGORY_LABELS: Record<IngredientCategory, string> = {
  BASE: 'Base',
  DAILY: 'Daily fresh',
  SYRUP: 'Syrups & sauces',
  POWDER: 'Powders',
  FOOD: 'Food',
  PACKAGING: 'Packaging',
  OFFICE: 'Office supplies',
  CLEANING: 'Cleaning',
};

/** Short hint shown under the category select, so the owner knows what goes where. */
export const INGREDIENT_CATEGORY_HINTS: Record<IngredientCategory, string> = {
  BASE: 'Coffee beans, tea, matcha, and other drink bases.',
  DAILY: 'Milk, cream, fruit, and other items bought fresh.',
  SYRUP: 'Syrups, sauces, and liquid sweeteners.',
  POWDER: 'Chocolate, flavor, and other drink powders.',
  FOOD: 'Bread, pastry, and kitchen ingredients.',
  PACKAGING: 'Cups, lids, straws, and bags.',
  OFFICE: 'Receipt paper, pens, and other office items.',
  CLEANING: 'Soap, sanitizer, and other cleaning items.',
};

/** Categories that never go into a menu recipe. */
export const NON_RECIPE_CATEGORIES: readonly IngredientCategory[] = ['OFFICE', 'CLEANING'];

export function isIngredientCategory(value: unknown): value is IngredientCategory {
  return typeof value === 'string' && (INGREDIENT_CATEGORIES as readonly string[]).includes(value);
}
