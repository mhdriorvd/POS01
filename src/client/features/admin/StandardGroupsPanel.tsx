import { FoldSection } from './FoldSection';
import type { VariantGroupDto } from '../../lib/api';
import {
  ICE_ROLE_TAG,
  STANDARD_GROUP_NAMES,
  STANDARD_SIZE_NAMES,
  SUGAR_ROLE_TAG,
  baseAmounts,
  buildStandardGroups,
  readStandardGroups,
  standardGroupsProblem,
  type StandardGroupPreset,
  type StandardOptionKey,
  type StandardRecipeLine,
  type StandardSizeKey,
  type StandardSizeSpec,
} from '../../../shared/standardGroups';

const SIZE_KEYS: StandardSizeKey[] = ['LARGE', 'JUMBO'];

export interface SizeDraft {
  enabled: boolean;
  priceDeltaRp: string;
  /** Amount per ingredient id; '' keeps the Regular amount. */
  amounts: Record<string, string>;
}

export interface StandardFormState {
  temperature: boolean;
  iceLevel: boolean;
  sugarLevel: boolean;
  size: boolean;
  sizes: Record<StandardSizeKey, SizeDraft>;
  /** Saved ids, keyed 'TEMPERATURE' for a group and 'TEMPERATURE:HOT' for an option. */
  ids: Record<string, string>;
  /** Ticked add-on categories (syrup, topping); the server builds their option groups. */
  addons: string[];
  /** For ticked swap categories (milk type, beans): category id to the recipe ingredient swapped. */
  addonTargets: Record<string, string>;
}

const emptySize = (): SizeDraft => ({ enabled: false, priceDeltaRp: '', amounts: {} });

export function emptyStandardForm(): StandardFormState {
  return {
    temperature: false,
    iceLevel: false,
    sugarLevel: false,
    size: false,
    sizes: { LARGE: emptySize(), JUMBO: emptySize() },
    ids: {},
    addons: [],
    addonTargets: {},
  };
}

/** The menu's saved standard groups as form state; hand-made groups are left to the caller. */
export function standardFormFromGroups(
  groups: readonly VariantGroupDto[],
  baseRecipe: readonly StandardRecipeLine[],
): StandardFormState {
  const spec = readStandardGroups(groups, baseRecipe);
  const form = emptyStandardForm();
  form.temperature = spec.temperature;
  form.iceLevel = spec.iceLevel;
  form.sugarLevel = spec.sugarLevel;
  form.size = spec.sizes !== null;
  const bases = baseAmounts(baseRecipe);
  for (const size of spec.sizes ?? []) {
    const amounts: Record<string, string> = {};
    for (const [ingredientId, amount] of Object.entries(size.amounts)) {
      amounts[ingredientId] = amount === bases.get(ingredientId) ? '' : String(amount);
    }
    form.sizes[size.key] = { enabled: true, priceDeltaRp: String(size.priceDeltaRp), amounts };
  }
  form.addons = groups.flatMap((group) => (group.addonCategoryId ? [group.addonCategoryId] : []));
  for (const group of groups) {
    if (group.addonCategoryId && group.addonTargetIngredientId) {
      form.addonTargets[group.addonCategoryId] = group.addonTargetIngredientId;
    }
  }
  for (const group of groups) {
    if (!group.preset) continue;
    form.ids[group.preset] = group.id;
    for (const variant of group.variants) {
      if (variant.presetKey) form.ids[`${group.preset}:${variant.presetKey}`] = variant.id;
    }
  }
  return form;
}

export interface StandardGroupPayload {
  id?: string;
  name: string;
  preset: StandardGroupPreset;
  isRequired: boolean;
  isMultiSelect: boolean;
  sortOrder: number;
  variants: {
    id?: string;
    name: string;
    presetKey: StandardOptionKey;
    priceDeltaRp: number;
    isDefault: boolean;
    sortOrder: number;
    isActive: boolean;
    rules: {
      ruleType: 'REMOVE' | 'SCALE';
      targetRoleTag: string | null;
      targetIngredientId: string | null;
      scaleFactor?: number;
    }[];
  }[];
}

/**
 * The ticked standard groups ready to save, or why they can't be saved. `manualGroupNames` are
 * the hand-made groups of the same menu: a standard group may not share a name with one.
 */
export function standardGroupsPayload(
  form: StandardFormState,
  baseRecipe: readonly StandardRecipeLine[],
  manualGroupNames: readonly string[],
): { groups: StandardGroupPayload[] } | { error: string } {
  const sizes: StandardSizeSpec[] = [];
  if (form.size) {
    const bases = baseAmounts(baseRecipe);
    for (const key of SIZE_KEYS) {
      const draft = form.sizes[key];
      if (!draft.enabled) continue;
      const label = STANDARD_SIZE_NAMES[key];
      const price = Number(draft.priceDeltaRp.trim() || '0');
      const amounts: Record<string, number> = {};
      for (const [ingredientId, raw] of Object.entries(draft.amounts)) {
        if (!bases.has(ingredientId) || raw.trim() === '') continue;
        const amount = Number(raw);
        if (!Number.isFinite(amount)) return { error: `The ${label} amounts must be numbers.` };
        amounts[ingredientId] = amount;
      }
      sizes.push({ key, priceDeltaRp: price, amounts });
    }
  }
  const spec = {
    temperature: form.temperature,
    iceLevel: form.iceLevel,
    sugarLevel: form.sugarLevel,
    sizes: form.size ? sizes : null,
  };
  const problem = standardGroupsProblem(spec, baseRecipe);
  if (problem) return { error: problem };

  const groups = buildStandardGroups(spec, baseRecipe);
  const taken = new Set(manualGroupNames.map((name) => name.trim().toLowerCase()));
  const clash = groups.find((g) => taken.has(g.name.toLowerCase()));
  if (clash) {
    return {
      error: `There is already a hand-made "${clash.name}" group. Remove it, or untick ${clash.name} under Standard options.`,
    };
  }
  return {
    groups: groups.map((group) => ({
      id: form.ids[group.preset],
      name: group.name,
      preset: group.preset,
      isRequired: group.isRequired,
      isMultiSelect: group.isMultiSelect,
      sortOrder: group.sortOrder,
      variants: group.variants.map((variant) => ({
        id: form.ids[`${group.preset}:${variant.presetKey}`],
        name: variant.name,
        presetKey: variant.presetKey,
        priceDeltaRp: variant.priceDeltaRp,
        isDefault: variant.isDefault,
        sortOrder: variant.sortOrder,
        isActive: true,
        rules: variant.rules.map((rule) => ({
          ruleType: rule.ruleType,
          targetRoleTag: rule.targetRoleTag,
          targetIngredientId: rule.targetIngredientId,
          ...(rule.scaleFactor !== null ? { scaleFactor: rule.scaleFactor } : {}),
        })),
      })),
    })),
  };
}

export interface StandardRecipeLineView {
  key: string;
  ingredientId: string;
  qty: string;
  roleTag: string;
}

export interface AddonCategoryOption {
  id: string;
  name: string;
  optionNames: readonly string[];
  /** SWAP categories exchange one recipe line; ADD (the default) put items on top. */
  kind?: 'ADD' | 'SWAP';
  /** For SWAP: the ingredient of each item, used to guess the recipe line when ticked. */
  ingredientIds?: readonly string[];
}

/** The add-on ticks ready to save: swap categories keep their recipe line, or why they can't save. */
export function addonPayload(
  form: StandardFormState,
  categories: readonly AddonCategoryOption[],
  baseRecipe: readonly { ingredientId: string }[],
): { addonCategoryIds: string[]; addonTargets: Record<string, string> } | { error: string } {
  const addonTargets: Record<string, string> = {};
  for (const categoryId of form.addons) {
    const category = categories.find((cat) => cat.id === categoryId);
    if (category?.kind !== 'SWAP') continue;
    const target = form.addonTargets[categoryId];
    if (!target || !baseRecipe.some((line) => line.ingredientId === target)) {
      return { error: `Pick the recipe line that ${category.name} swaps.` };
    }
    addonTargets[categoryId] = target;
  }
  return { addonCategoryIds: [...form.addons], addonTargets };
}

const SELECT_CLASS =
  'min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3.5 py-2 text-lead text-[var(--color-text-primary)]';

const GROUP_TOGGLES: {
  field: 'temperature' | 'iceLevel' | 'sugarLevel' | 'size';
  preset: StandardGroupPreset;
  options: string;
}[] = [
  { field: 'temperature', preset: 'TEMPERATURE', options: 'Iced or Hot. Hot leaves out the ice.' },
  { field: 'size', preset: 'SIZE', options: 'Regular, Large, Jumbo. Amounts and extra prices go in the recipe table.' },
  { field: 'iceLevel', preset: 'ICE_LEVEL', options: 'Ice 100%, 50% (half), 0%.' },
  { field: 'sugarLevel', preset: 'SUGAR_LEVEL', options: 'Sugar 100%, 50% (half), 0%.' },
];

/** Ticks the standard groups; with Size, also which sizes above Regular the menu sells. */
export function StandardOptionsPanel({
  value,
  onChange,
}: {
  value: StandardFormState;
  onChange: (next: StandardFormState) => void;
}) {
  const toggleGroup = (field: (typeof GROUP_TOGGLES)[number]['field'], checked: boolean) => {
    if (field === 'size' && checked && !value.sizes.LARGE.enabled && !value.sizes.JUMBO.enabled) {
      onChange({
        ...value,
        size: true,
        sizes: { ...value.sizes, LARGE: { ...value.sizes.LARGE, enabled: true } },
      });
      return;
    }
    onChange({ ...value, [field]: checked });
  };
  const setSizeEnabled = (key: StandardSizeKey, enabled: boolean) =>
    onChange({ ...value, sizes: { ...value.sizes, [key]: { ...value.sizes[key], enabled } } });

  return (
    <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-4">
      <div>
        <h3 className="text-lead font-bold">Standard options</h3>
        <p className="text-meta text-[var(--color-text-secondary)]">
          Tick what this drink offers. Recipe changes are made for you.
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {GROUP_TOGGLES.map((toggle) => (
          <label
            key={toggle.field}
            className="flex min-h-[48px] items-start gap-3 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-3 py-2.5"
          >
            <input
              type="checkbox"
              checked={value[toggle.field]}
              onChange={(event) => toggleGroup(toggle.field, event.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-ink)]"
            />
            <span>
              <span className="block text-lead font-semibold">
                {STANDARD_GROUP_NAMES[toggle.preset]}
              </span>
              <span className="block text-meta text-[var(--color-text-secondary)]">
                {toggle.options}
              </span>
            </span>
          </label>
        ))}
      </div>

      {value.size ? (
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-body font-semibold">Sizes</span>
          {SIZE_KEYS.map((key) => (
            <label key={key} className="flex min-h-[44px] items-center gap-2 text-body">
              <input
                type="checkbox"
                checked={value.sizes[key].enabled}
                onChange={(event) => setSizeEnabled(key, event.target.checked)}
                className="h-4 w-4 accent-[var(--color-ink)]"
              />
              <span>{STANDARD_SIZE_NAMES[key]}</span>
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The sizes the recipe table shows a column for: none unless Size is ticked. */
export function enabledSizeKeys(value: StandardFormState): StandardSizeKey[] {
  return value.size ? SIZE_KEYS.filter((key) => value.sizes[key].enabled) : [];
}

/** "Ice in the recipe" and "Sugar in the recipe": which recipe line the ice and sugar groups act on. */
export function RecipeRolePickers({
  value,
  baseRecipe,
  onPickRoleLine,
  ingredientLabel,
}: {
  value: StandardFormState;
  baseRecipe: readonly StandardRecipeLineView[];
  /** Tags one base recipe line with the role (ice or sweet) and clears it from the others. */
  onPickRoleLine: (roleTag: string, lineKey: string) => void;
  ingredientLabel: (ingredientId: string) => { name: string; unit: string };
}) {
  const lines = baseRecipe.filter((line) => line.ingredientId);
  const needsIce = value.temperature || value.iceLevel;
  if (!needsIce && !value.sugarLevel) return null;

  const picker = (roleTag: string, label: string, id: string) => (
    <div>
      <label htmlFor={id} className="mb-1 block text-meta font-semibold">
        {label}
      </label>
      <select
        id={id}
        value={lines.find((line) => line.roleTag === roleTag)?.key ?? ''}
        onChange={(event) => onPickRoleLine(roleTag, event.target.value)}
        className={SELECT_CLASS}
      >
        <option value="">Choose a recipe ingredient...</option>
        {lines.map((line) => {
          const { name, unit } = ingredientLabel(line.ingredientId);
          return (
            <option key={line.key} value={line.key}>
              {`${name} (${line.qty || 0} ${unit})`}
            </option>
          );
        })}
      </select>
    </div>
  );

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {needsIce ? picker(ICE_ROLE_TAG, 'Ice in the recipe', 'std-ice-line') : null}
      {value.sugarLevel ? picker(SUGAR_ROLE_TAG, 'Sugar in the recipe', 'std-sugar-line') : null}
    </div>
  );
}

/** The folded Base (swap) and Additional (add) sections with one tick per add-on category. */
export function AddonSections({
  value,
  onChange,
  baseRecipe,
  ingredientLabel,
  addonCategories = [],
}: {
  value: StandardFormState;
  onChange: (next: StandardFormState) => void;
  baseRecipe: readonly StandardRecipeLineView[];
  ingredientLabel: (ingredientId: string) => { name: string; unit: string };
  /** Active add-on categories with the names of their items, one tick each. */
  addonCategories?: readonly AddonCategoryOption[];
}) {
  const lines = baseRecipe.filter((line) => line.ingredientId);
  const ingredientRows: { ingredientId: string; base: number }[] = [];
  for (const line of lines) {
    const qty = Number(line.qty);
    const existing = ingredientRows.find((row) => row.ingredientId === line.ingredientId);
    const add = Number.isFinite(qty) ? qty : 0;
    if (existing) existing.base += add;
    else ingredientRows.push({ ingredientId: line.ingredientId, base: add });
  }
  const toggleAddon = (category: AddonCategoryOption, checked: boolean) => {
    const addonTargets = { ...value.addonTargets };
    if (checked && category.kind === 'SWAP' && !addonTargets[category.id]) {
      // Guess the line: the first recipe ingredient that is one of the category's items.
      const guess = lines.find((line) => category.ingredientIds?.includes(line.ingredientId));
      if (guess) addonTargets[category.id] = guess.ingredientId;
    }
    onChange({
      ...value,
      addons: checked
        ? [...value.addons.filter((id) => id !== category.id), category.id]
        : value.addons.filter((id) => id !== category.id),
      addonTargets,
    });
  };

  const baseCategories = addonCategories.filter((category) => category.kind === 'SWAP');
  const additionalCategories = addonCategories.filter((category) => category.kind !== 'SWAP');
  const tickedSwaps = baseCategories.filter((category) => value.addons.includes(category.id));
  // A ticked Base category without its recipe line can't be saved, so its section stays open.
  const baseNeedsLine = tickedSwaps.some((category) => {
    const target = value.addonTargets[category.id];
    return !target || !lines.some((line) => line.ingredientId === target);
  });
  const summaryOf = (categories: readonly AddonCategoryOption[], withLine: boolean) => {
    const ticked = categories
      .filter((category) => value.addons.includes(category.id))
      .map((category) => {
        const target = value.addonTargets[category.id];
        return withLine && target ? `${category.name} (${ingredientLabel(target).name})` : category.name;
      });
    return ticked.length > 0 ? ticked.join(', ') : 'None';
  };
  const addonRow = (category: AddonCategoryOption) => {
    const items =
      category.optionNames.length > 0
        ? category.optionNames.join(', ')
        : 'No items yet. Add them in Menus & recipes.';
    return (
      <label key={category.id} className="flex min-h-[44px] min-w-0 items-center gap-3 py-1" title={items}>
        <input
          type="checkbox"
          checked={value.addons.includes(category.id)}
          onChange={(event) => toggleAddon(category, event.target.checked)}
          className="h-4 w-4 shrink-0 accent-[var(--color-ink)]"
        />
        <span className="shrink-0 text-body font-semibold">{category.name}</span>
        <span className="min-w-0 truncate text-meta text-[var(--color-text-secondary)]">{items}</span>
      </label>
    );
  };
  const swapLinePicker = (category: AddonCategoryOption) => {
    const id = `std-swap-${category.id}`;
    return (
      <div key={category.id}>
        <label htmlFor={id} className="mb-1 block text-meta font-semibold">
          {category.name} in the recipe
        </label>
        <select
          id={id}
          value={value.addonTargets[category.id] ?? ''}
          onChange={(event) =>
            onChange({
              ...value,
              addonTargets: { ...value.addonTargets, [category.id]: event.target.value },
            })
          }
          className={SELECT_CLASS}
        >
          <option value="">Choose a recipe ingredient...</option>
          {ingredientRows.map((row) => {
            const { name, unit } = ingredientLabel(row.ingredientId);
            return (
              <option key={row.ingredientId} value={row.ingredientId}>
                {`${name} (${row.base} ${unit})`}
              </option>
            );
          })}
        </select>
      </div>
    );
  };


  if (baseCategories.length === 0 && additionalCategories.length === 0) return null;
  return (
    <>
      {baseCategories.length > 0 ? (
        <FoldSection
          title="Base"
          summary={summaryOf(baseCategories, true)}
          forceOpen={baseNeedsLine}
        >
          <div className="grid gap-x-4 sm:grid-cols-2">{baseCategories.map(addonRow)}</div>
          {tickedSwaps.length > 0 ? (
            <div className="grid gap-3 pt-2 sm:grid-cols-2">{tickedSwaps.map(swapLinePicker)}</div>
          ) : null}
        </FoldSection>
      ) : null}
      {additionalCategories.length > 0 ? (
        <FoldSection title="Additional" summary={summaryOf(additionalCategories, false)}>
          <div className="grid gap-x-4 sm:grid-cols-2">{additionalCategories.map(addonRow)}</div>
        </FoldSection>
      ) : null}
    </>
  );
}
