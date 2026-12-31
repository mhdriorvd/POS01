/**
 * Standard option groups for drinks: Temperature, Size, Ice level and Sugar level. The owner
 * ticks a group in the menu form and enters only ingredient amounts; this module turns that into
 * ordinary option groups with recipe rules, and reads such groups back into the form.
 *
 * Every rule works on the menu's base recipe (the Regular, Iced, normal ice, normal sugar drink):
 * - Temperature: Iced keeps the recipe, Hot removes the ice line.
 * - Ice level and Sugar level: Normal keeps it, Less halves the line, No removes it.
 * - Size: Regular keeps it; Large and Jumbo scale each ingredient to the amount entered.
 * The recipe engine applies removes before scales, so the groups combine (Large + Less ice).
 */

export type StandardGroupPreset = 'TEMPERATURE' | 'SIZE' | 'ICE_LEVEL' | 'SUGAR_LEVEL';
export type StandardOptionKey =
  'ICED' | 'HOT' | 'REGULAR' | 'LARGE' | 'JUMBO' | 'NORMAL' | 'LESS' | 'NONE';
export type StandardSizeKey = 'LARGE' | 'JUMBO';

export const STANDARD_GROUP_PRESETS: readonly StandardGroupPreset[] = [
  'TEMPERATURE',
  'SIZE',
  'ICE_LEVEL',
  'SUGAR_LEVEL',
];

/** Role tag that marks the ice line of a base recipe. */
export const ICE_ROLE_TAG = 'ice';
/** Role tag that marks the sugar (sweetener) line of a base recipe. */
export const SUGAR_ROLE_TAG = 'sweet';
/** Less ice and Less sugar use half of the normal amount. */
export const LESS_FACTOR = 0.5;

export const STANDARD_GROUP_NAMES: Record<StandardGroupPreset, string> = {
  TEMPERATURE: 'Temperature',
  SIZE: 'Size',
  ICE_LEVEL: 'Ice level',
  SUGAR_LEVEL: 'Sugar level',
};

export const STANDARD_SIZE_NAMES: Record<StandardSizeKey, string> = {
  LARGE: 'Large',
  JUMBO: 'Jumbo',
};

export interface StandardRecipeLine {
  ingredientId: string;
  qty: number;
  roleTag?: string | null;
}

export interface StandardSizeSpec {
  key: StandardSizeKey;
  priceDeltaRp: number;
  /** Amount of each base-recipe ingredient for this size, by ingredient id. */
  amounts: Record<string, number>;
}

export interface StandardGroupsSpec {
  temperature: boolean;
  iceLevel: boolean;
  sugarLevel: boolean;
  /** null when the menu has no Size group; otherwise the sizes above Regular. */
  sizes: StandardSizeSpec[] | null;
}

export interface StandardRule {
  ruleType: 'REMOVE' | 'SCALE';
  targetRoleTag: string | null;
  targetIngredientId: string | null;
  scaleFactor: number | null;
}

export interface StandardVariant {
  presetKey: StandardOptionKey;
  name: string;
  priceDeltaRp: number;
  isDefault: boolean;
  sortOrder: number;
  rules: StandardRule[];
}

export interface StandardGroup {
  preset: StandardGroupPreset;
  name: string;
  isRequired: true;
  isMultiSelect: false;
  sortOrder: number;
  variants: StandardVariant[];
}

export const EMPTY_STANDARD_SPEC: StandardGroupsSpec = {
  temperature: false,
  iceLevel: false,
  sugarLevel: false,
  sizes: null,
};

const removeRole = (roleTag: string): StandardRule => ({
  ruleType: 'REMOVE',
  targetRoleTag: roleTag,
  targetIngredientId: null,
  scaleFactor: null,
});

const scaleRole = (roleTag: string, factor: number): StandardRule => ({
  ruleType: 'SCALE',
  targetRoleTag: roleTag,
  targetIngredientId: null,
  scaleFactor: factor,
});

/** Total base amount per ingredient, in recipe order. */
export function baseAmounts(baseRecipe: readonly StandardRecipeLine[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const line of baseRecipe) {
    totals.set(line.ingredientId, (totals.get(line.ingredientId) ?? 0) + line.qty);
  }
  return totals;
}

const roundAmount = (value: number) => Math.round(value * 100) / 100;

function sizeRules(
  size: StandardSizeSpec,
  baseRecipe: readonly StandardRecipeLine[],
): StandardRule[] {
  const rules: StandardRule[] = [];
  for (const [ingredientId, base] of baseAmounts(baseRecipe)) {
    const amount = size.amounts[ingredientId] ?? base;
    if (amount === base || base <= 0) continue;
    rules.push(
      amount <= 0
        ? {
            ruleType: 'REMOVE',
            targetRoleTag: null,
            targetIngredientId: ingredientId,
            scaleFactor: null,
          }
        : {
            ruleType: 'SCALE',
            targetRoleTag: null,
            targetIngredientId: ingredientId,
            scaleFactor: amount / base,
          },
    );
  }
  return rules;
}

/**
 * Why the spec cannot be saved, or null. Ice groups need a recipe line tagged ice, Sugar level a
 * line tagged sweet, and every size a price of 0 or more and no negative amounts.
 */
export function standardGroupsProblem(
  spec: StandardGroupsSpec,
  baseRecipe: readonly StandardRecipeLine[],
): string | null {
  const hasRole = (tag: string) => baseRecipe.some((line) => line.roleTag === tag);
  if ((spec.temperature || spec.iceLevel) && !hasRole(ICE_ROLE_TAG)) {
    return 'Temperature and Ice level need the ice in the base recipe: pick it under Ice in the recipe.';
  }
  if (spec.sugarLevel && !hasRole(SUGAR_ROLE_TAG)) {
    return 'Sugar level needs the sugar in the base recipe: pick it under Sugar in the recipe.';
  }
  if (spec.sizes) {
    if (spec.sizes.length === 0) return 'Size needs Large or Jumbo.';
    for (const size of spec.sizes) {
      const label = STANDARD_SIZE_NAMES[size.key];
      if (!Number.isInteger(size.priceDeltaRp) || size.priceDeltaRp < 0) {
        return `The ${label} price must be a whole Rupiah amount of 0 or more.`;
      }
      for (const amount of Object.values(size.amounts)) {
        if (!Number.isFinite(amount) || amount < 0) {
          return `The ${label} amounts must be 0 or more.`;
        }
      }
    }
  }
  return null;
}

/** The ticked standard groups as ordinary option groups, in their fixed order. */
export function buildStandardGroups(
  spec: StandardGroupsSpec,
  baseRecipe: readonly StandardRecipeLine[],
): StandardGroup[] {
  const groups: StandardGroup[] = [];
  const group = (preset: StandardGroupPreset, variants: StandardVariant[]) =>
    groups.push({
      preset,
      name: STANDARD_GROUP_NAMES[preset],
      isRequired: true,
      isMultiSelect: false,
      sortOrder: groups.length,
      variants,
    });
  const level = (
    normal: string,
    less: string,
    none: string,
    roleTag: string,
  ): StandardVariant[] => [
    {
      presetKey: 'NORMAL',
      name: normal,
      priceDeltaRp: 0,
      isDefault: true,
      sortOrder: 0,
      rules: [],
    },
    {
      presetKey: 'LESS',
      name: less,
      priceDeltaRp: 0,
      isDefault: false,
      sortOrder: 1,
      rules: [scaleRole(roleTag, LESS_FACTOR)],
    },
    {
      presetKey: 'NONE',
      name: none,
      priceDeltaRp: 0,
      isDefault: false,
      sortOrder: 2,
      rules: [removeRole(roleTag)],
    },
  ];

  if (spec.temperature) {
    group('TEMPERATURE', [
      {
        presetKey: 'ICED',
        name: 'Iced',
        priceDeltaRp: 0,
        isDefault: true,
        sortOrder: 0,
        rules: [],
      },
      {
        presetKey: 'HOT',
        name: 'Hot',
        priceDeltaRp: 0,
        isDefault: false,
        sortOrder: 1,
        rules: [removeRole(ICE_ROLE_TAG)],
      },
    ]);
  }
  if (spec.sizes && spec.sizes.length > 0) {
    const order: StandardSizeKey[] = ['LARGE', 'JUMBO'];
    const sizes = [...spec.sizes].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    group('SIZE', [
      {
        presetKey: 'REGULAR',
        name: 'Regular',
        priceDeltaRp: 0,
        isDefault: true,
        sortOrder: 0,
        rules: [],
      },
      ...sizes.map((size, i) => ({
        presetKey: size.key,
        name: STANDARD_SIZE_NAMES[size.key],
        priceDeltaRp: size.priceDeltaRp,
        isDefault: false,
        sortOrder: i + 1,
        rules: sizeRules(size, baseRecipe),
      })),
    ]);
  }
  // Owner's call (2026-12-30): percentages, with the noun kept because tickets print names alone.
  if (spec.iceLevel) group('ICE_LEVEL', level('Ice 100%', 'Ice 50%', 'Ice 0%', ICE_ROLE_TAG));
  if (spec.sugarLevel) {
    group('SUGAR_LEVEL', level('Sugar 100%', 'Sugar 50%', 'Sugar 0%', SUGAR_ROLE_TAG));
  }
  return groups;
}

interface StoredGroup {
  preset?: StandardGroupPreset | null;
  variants: ReadonlyArray<{
    presetKey?: StandardOptionKey | null;
    priceDeltaRp: number;
    rules: ReadonlyArray<{
      ruleType: string;
      targetIngredientId: string | null;
      scaleFactor: number | null;
    }>;
  }>;
}

/** Reads saved standard groups back into the spec the menu form edits. */
export function readStandardGroups(
  groups: readonly StoredGroup[],
  baseRecipe: readonly StandardRecipeLine[],
): StandardGroupsSpec {
  const byPreset = new Map(groups.filter((g) => g.preset).map((g) => [g.preset!, g]));
  const sizeGroup = byPreset.get('SIZE');
  let sizes: StandardSizeSpec[] | null = null;
  if (sizeGroup) {
    const bases = baseAmounts(baseRecipe);
    sizes = sizeGroup.variants
      .filter((v) => v.presetKey === 'LARGE' || v.presetKey === 'JUMBO')
      .map((v) => {
        const amounts: Record<string, number> = {};
        for (const [ingredientId, base] of bases) {
          const rule = v.rules.find((r) => r.targetIngredientId === ingredientId);
          amounts[ingredientId] = !rule
            ? base
            : rule.ruleType === 'REMOVE'
              ? 0
              : roundAmount(base * (rule.scaleFactor ?? 1));
        }
        return { key: v.presetKey as StandardSizeKey, priceDeltaRp: v.priceDeltaRp, amounts };
      });
  }
  return {
    temperature: byPreset.has('TEMPERATURE'),
    iceLevel: byPreset.has('ICE_LEVEL'),
    sugarLevel: byPreset.has('SUGAR_LEVEL'),
    sizes,
  };
}

interface SelectableGroup {
  id: string;
  preset?: StandardGroupPreset | null;
  variants: ReadonlyArray<{ id: string; presetKey?: StandardOptionKey | null; isDefault: boolean }>;
}

/** True when the menu's Temperature pick is Hot, so its Ice level is locked to No ice. */
export function isIceLockedByHot(
  groups: readonly SelectableGroup[],
  selections: Readonly<Record<string, readonly string[]>>,
): boolean {
  const temperature = groups.find((g) => g.preset === 'TEMPERATURE');
  const hot = temperature?.variants.find((v) => v.presetKey === 'HOT');
  return Boolean(temperature && hot && (selections[temperature.id] ?? []).includes(hot.id));
}

/**
 * Keeps Ice level in step with Temperature after a pick: choosing Hot sets Ice level to No ice;
 * going back from Hot restores the default ice. Other selections pass through unchanged.
 */
export function syncIceWithTemperature(
  groups: readonly SelectableGroup[],
  previous: Readonly<Record<string, readonly string[]>>,
  next: Record<string, string[]>,
): Record<string, string[]> {
  const ice = groups.find((g) => g.preset === 'ICE_LEVEL');
  if (!ice) return next;
  const wasHot = isIceLockedByHot(groups, previous);
  const isHot = isIceLockedByHot(groups, next);
  if (isHot) {
    const none = ice.variants.find((v) => v.presetKey === 'NONE');
    return none ? { ...next, [ice.id]: [none.id] } : next;
  }
  if (wasHot) {
    const normal = ice.variants.find((v) => v.isDefault) ?? ice.variants[0];
    return normal ? { ...next, [ice.id]: [normal.id] } : next;
  }
  return next;
}

/** Shown on the Ice level group while Hot is picked. */
export const HOT_ICE_NOTE = 'No ice with Hot';

/**
 * The short label an option shows inside its group on the option popups: Ice level and Sugar level
 * read 100%, 50%, 0% under their group name. Every other option shows its own name.
 */
export function optionDisplayName(
  preset: StandardGroupPreset | null | undefined,
  variant: { name: string; presetKey?: StandardOptionKey | null },
): string {
  if (preset !== 'ICE_LEVEL' && preset !== 'SUGAR_LEVEL') return variant.name;
  if (variant.presetKey === 'NORMAL') return '100%';
  if (variant.presetKey === 'LESS') return '50%';
  if (variant.presetKey === 'NONE') return '0%';
  return variant.name;
}

/** The very small word under 100%, 50%, 0% on the option popups: Normal, Less, None. */
export function optionCaption(
  preset: StandardGroupPreset | null | undefined,
  presetKey: StandardOptionKey | null | undefined,
): string | undefined {
  if (preset !== 'ICE_LEVEL' && preset !== 'SUGAR_LEVEL') return undefined;
  if (presetKey === 'NORMAL') return 'Normal';
  if (presetKey === 'LESS') return 'Less';
  if (presetKey === 'NONE') return 'None';
  return undefined;
}

/** The Ice level options that can't be picked while Hot is chosen: all but No ice. */
export function iceOptionsLockedByHot(
  groups: readonly SelectableGroup[],
  selections: Readonly<Record<string, readonly string[]>>,
): Set<string> {
  const ice = groups.find((g) => g.preset === 'ICE_LEVEL');
  if (!ice || !isIceLockedByHot(groups, selections)) return new Set();
  return new Set(ice.variants.filter((v) => v.presetKey !== 'NONE').map((v) => v.id));
}
