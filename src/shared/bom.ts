import type { ProductType, RecipeRuleType } from './types';

export interface RecipeLine {
  ingredientId: string;
  qty: number;
  roleTag?: string | null;
}

export interface VariantRecipeRule {
  ruleType: RecipeRuleType;
  targetRoleTag?: string | null;
  targetIngredientId?: string | null;
  ingredientId?: string | null;
  replacementIngredientId?: string | null;
  qty?: number | null;
  scaleFactor?: number | null;
}

export interface VariantOptionAvailabilityInput {
  id: string;
  rules: VariantRecipeRule[];
}

export interface RequiredVariantGroupInput {
  id: string;
  variants: VariantOptionAvailabilityInput[];
}

export interface ProductAvailabilityInput {
  productType: ProductType;
  manualOverride: boolean;
  baseRecipe?: RecipeLine[];
  requiredVariantGroups?: RequiredVariantGroupInput[];
  optionalVariants?: VariantOptionAvailabilityInput[];
  componentAvailability?: boolean[];
}

export interface ProductAvailabilityResult {
  isAvailable: boolean;
  unavailableVariantIds: string[];
}

interface WorkingRecipeLine {
  ingredientId: string;
  /** The ingredient the line had in the base recipe, kept through REPLACE. */
  baseIngredientId: string | null;
  qty: number;
  roleTag: string | null;
}

function matchesRuleTarget(line: WorkingRecipeLine, rule: VariantRecipeRule): boolean {
  if (rule.targetRoleTag && line.roleTag === rule.targetRoleTag) {
    return true;
  }
  if (
    rule.targetIngredientId &&
    (line.ingredientId === rule.targetIngredientId || line.baseIngredientId === rule.targetIngredientId)
  ) {
    return true;
  }
  return false;
}

const STOCK_EPSILON = 1e-9;

function hasSufficientStock(
  usage: Map<string, number>,
  stockByIngredient: Map<string, number>
): boolean {
  for (const [ingredientId, neededQty] of usage) {
    if ((stockByIngredient.get(ingredientId) ?? 0) + STOCK_EPSILON < neededQty) {
      return false;
    }
  }
  return true;
}

function buildVariantCombinations(
  groups: RequiredVariantGroupInput[]
): VariantOptionAvailabilityInput[][] {
  let combinations: VariantOptionAvailabilityInput[][] = [[]];
  for (const group of groups) {
    const next: VariantOptionAvailabilityInput[][] = [];
    for (const prefix of combinations) {
      for (const variant of group.variants) {
        next.push([...prefix, variant]);
      }
    }
    combinations = next;
  }
  return combinations;
}

/**
 * Resolves total ingredient usage for `qty` units of a product after applying
 * variant BOM rules in deterministic precedence: REMOVE -> REPLACE -> SCALE -> ADD.
 *
 * Does not mutate `baseRecipe` or `variantRules`.
 */
export function resolveItemIngredientUsage(
  baseRecipe: RecipeLine[],
  variantRules: VariantRecipeRule[],
  qty: number
): Map<string, number> {
  if (!Number.isFinite(qty) || qty < 0) {
    throw new Error('qty must be a finite number >= 0');
  }
  if (qty === 0) {
    return new Map<string, number>();
  }

  let workingLines: WorkingRecipeLine[] = baseRecipe.map((line) => ({
    ingredientId: line.ingredientId,
    baseIngredientId: line.ingredientId,
    qty: line.qty,
    roleTag: line.roleTag ?? null,
  }));

  const removeRules = variantRules.filter((r) => r.ruleType === 'REMOVE');
  const replaceRules = variantRules.filter((r) => r.ruleType === 'REPLACE');
  const scaleRules = variantRules.filter((r) => r.ruleType === 'SCALE');
  const addRules = variantRules.filter((r) => r.ruleType === 'ADD');

  // 1. REMOVE
  if (removeRules.length > 0) {
    workingLines = workingLines.filter(
      (line) => !removeRules.some((rule) => matchesRuleTarget(line, rule))
    );
  }

  // 2. REPLACE (preserves roleTag and the base ingredient id, so later SCALE rules that target the
  //    line by role or by its base ingredient still apply to the replacement, e.g., RF-1.2)
  for (const rule of replaceRules) {
    const replacementId = rule.replacementIngredientId ?? rule.ingredientId ?? null;
    if (!replacementId) {
      throw new Error('REPLACE rule requires replacementIngredientId');
    }
    for (const line of workingLines) {
      if (matchesRuleTarget(line, rule)) {
        line.ingredientId = replacementId;
      }
    }
  }

  // 3. SCALE
  for (const rule of scaleRules) {
    const factor = rule.scaleFactor;
    if (factor == null || !Number.isFinite(factor) || factor <= 0) {
      throw new Error('SCALE rule requires a finite scaleFactor > 0');
    }
    for (const line of workingLines) {
      if (matchesRuleTarget(line, rule)) {
        line.qty *= factor;
      }
    }
  }

  // 4. ADD
  for (const rule of addRules) {
    const addIngredientId =
      rule.ingredientId ?? rule.replacementIngredientId ?? rule.targetIngredientId ?? null;
    const addQty = rule.qty;
    if (!addIngredientId) {
      throw new Error('ADD rule requires ingredientId');
    }
    if (addQty == null || !Number.isFinite(addQty) || addQty <= 0) {
      throw new Error('ADD rule requires a finite qty > 0');
    }
    workingLines.push({
      ingredientId: addIngredientId,
      baseIngredientId: null,
      qty: addQty,
      roleTag: rule.targetRoleTag ?? null,
    });
  }

  const usage = new Map<string, number>();
  for (const line of workingLines) {
    const scaledQty = line.qty * qty;
    usage.set(line.ingredientId, (usage.get(line.ingredientId) ?? 0) + scaledQty);
  }

  for (const [ingredientId, totalQty] of usage) {
    if (totalQty <= 0) {
      usage.delete(ingredientId);
    }
  }

  return usage;
}

/**
 * Computes rounded integer Rupiah COGS from resolved ingredient usage and
 * per-ingredient WAC in micro-Rupiah.
 */
export function computeItemCogsRp(
  usage: Map<string, number>,
  ingredientWacMicros: Map<string, number>
): number {
  let totalMicros = 0;
  for (const [ingredientId, usedQty] of usage) {
    totalMicros += usedQty * (ingredientWacMicros.get(ingredientId) ?? 0);
  }
  return Math.round(totalMicros / 1000);
}

/**
 * Evaluates product and variant availability (`Auto-Habis`) from current stock
 * or Combo component availability (RF-1.3).
 */
export function evaluateProductAvailability(
  product: ProductAvailabilityInput,
  stockByIngredient: Map<string, number>
): ProductAvailabilityResult {
  if (product.manualOverride) {
    return { isAvailable: true, unavailableVariantIds: [] };
  }

  if (product.productType === 'COMBO') {
    const components = product.componentAvailability ?? [];
    const isAvailable = components.length > 0 && components.every(Boolean);
    return { isAvailable, unavailableVariantIds: [] };
  }

  const baseRecipe = product.baseRecipe ?? [];
  const requiredGroups = product.requiredVariantGroups ?? [];
  const optionalVariants = product.optionalVariants ?? [];
  const unavailableIds = new Set<string>();

  if (requiredGroups.length === 0) {
    const baseUsage = resolveItemIngredientUsage(baseRecipe, [], 1);
    const isAvailable = hasSufficientStock(baseUsage, stockByIngredient);

    for (const opt of optionalVariants) {
      const optUsage = resolveItemIngredientUsage(baseRecipe, opt.rules, 1);
      if (!hasSufficientStock(optUsage, stockByIngredient)) {
        unavailableIds.add(opt.id);
      }
    }

    return {
      isAvailable,
      unavailableVariantIds: [...unavailableIds],
    };
  }

  const hasEmptyRequiredGroup = requiredGroups.some((g) => g.variants.length === 0);
  const feasibleCombos: VariantRecipeRule[][] = [];
  const feasibleVariantIds = new Set<string>();

  if (!hasEmptyRequiredGroup) {
    const combinations = buildVariantCombinations(requiredGroups);
    for (const combo of combinations) {
      const combinedRules = combo.flatMap((v) => v.rules);
      const comboUsage = resolveItemIngredientUsage(baseRecipe, combinedRules, 1);
      if (hasSufficientStock(comboUsage, stockByIngredient)) {
        feasibleCombos.push(combinedRules);
        for (const variant of combo) {
          feasibleVariantIds.add(variant.id);
        }
      }
    }
  }

  for (const group of requiredGroups) {
    for (const variant of group.variants) {
      if (!feasibleVariantIds.has(variant.id)) {
        unavailableIds.add(variant.id);
      }
    }
  }

  const isAvailable = feasibleCombos.length > 0;

  for (const opt of optionalVariants) {
    const optAvailable =
      feasibleCombos.length > 0
        ? feasibleCombos.some((comboRules) =>
            hasSufficientStock(
              resolveItemIngredientUsage(baseRecipe, [...comboRules, ...opt.rules], 1),
              stockByIngredient
            )
          )
        : hasSufficientStock(resolveItemIngredientUsage(baseRecipe, opt.rules, 1), stockByIngredient);

    if (!optAvailable) {
      unavailableIds.add(opt.id);
    }
  }

  return {
    isAvailable,
    unavailableVariantIds: [...unavailableIds],
  };
}
