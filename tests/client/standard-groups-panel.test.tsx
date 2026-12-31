import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  AddonSections,
  RecipeRolePickers,
  StandardOptionsPanel,
  addonPayload,
  emptyStandardForm,
  enabledSizeKeys,
  standardFormFromGroups,
  standardGroupsPayload,
  type StandardFormState,
  type StandardRecipeLineView,
} from '../../src/client/features/admin/StandardGroupsPanel';
import { RecipeTable } from '../../src/client/features/admin/RecipeTable';
import type { VariantGroupDto } from '../../src/client/lib/api';
import { buildStandardGroups } from '../../src/shared/standardGroups';

const NAMES: Record<string, { name: string; unit: string }> = {
  espresso: { name: 'Espresso', unit: 'g' },
  milk: { name: 'Fresh milk', unit: 'ml' },
  syrup: { name: 'Palm sugar syrup', unit: 'ml' },
  ice: { name: 'Ice cubes', unit: 'g' },
};
// Cost of one base unit in micro-Rupiah: espresso Rp200/g, milk Rp20/ml, syrup Rp30/ml, ice free.
const COST_MICROS: Record<string, number> = { espresso: 200_000, milk: 20_000, syrup: 30_000, ice: 0 };
const ingredientLabel = (id: string) => NAMES[id];

const LINES: StandardRecipeLineView[] = [
  { key: 'l1', ingredientId: 'espresso', qty: '18', roleTag: 'coffee' },
  { key: 'l2', ingredientId: 'milk', qty: '150', roleTag: 'milk' },
  { key: 'l3', ingredientId: 'syrup', qty: '30', roleTag: '' },
  { key: 'l4', ingredientId: 'ice', qty: '150', roleTag: '' },
];

const recipe = (lines: StandardRecipeLineView[]) =>
  lines.map((line) => ({
    ingredientId: line.ingredientId,
    qty: Number(line.qty),
    roleTag: line.roleTag || null,
  }));

function Harness({
  onState,
}: {
  onState: (form: StandardFormState, lines: StandardRecipeLineView[]) => void;
}) {
  const [form, setForm] = useState(emptyStandardForm);
  const [lines, setLines] = useState(LINES);
  onState(form, lines);
  return (
    <>
      <StandardOptionsPanel value={form} onChange={setForm} />
      <RecipeTable
        lines={lines}
        onLinesChange={(update) => setLines(update)}
        ingredientOptions={Object.entries(NAMES).map(([id, info]) => ({ id, label: info.name }))}
        ingredientInfo={(id) => NAMES[id] && { ...NAMES[id], wacCostMicros: COST_MICROS[id] }}
        sizes={enabledSizeKeys(form)}
        sizeDrafts={form.sizes}
        onSizeChange={(key, next) =>
          setForm((prev) => ({ ...prev, sizes: { ...prev.sizes, [key]: { ...prev.sizes[key], ...next } } }))
        }
        showRoleTag={false}
        priceRp={25000}
        emptyText="No ingredients yet."
      />
      <RecipeRolePickers
        value={form}
        baseRecipe={lines}
        onPickRoleLine={(roleTag, lineKey) =>
          setLines((prev) =>
            prev.map((row) =>
              row.key === lineKey
                ? { ...row, roleTag }
                : row.roleTag === roleTag
                  ? { ...row, roleTag: '' }
                  : row,
            ),
          )
        }
        ingredientLabel={ingredientLabel}
      />
    </>
  );
}

describe('Standard options in the menu form', () => {
  it('builds all four groups from ticks, the ice and sugar picks, and the Large amounts', () => {
    let latest: { form: StandardFormState; lines: StandardRecipeLineView[] } | null = null;
    render(<Harness onState={(form, lines) => (latest = { form, lines })} />);

    fireEvent.click(screen.getByRole('checkbox', { name: /Temperature/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Ice level/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Sugar level/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Size/ }));

    fireEvent.change(screen.getByLabelText('Ice in the recipe'), { target: { value: 'l4' } });
    fireEvent.change(screen.getByLabelText('Sugar in the recipe'), { target: { value: 'l3' } });

    // Ticking Size turns Large on and adds a Large column next to Regular in the recipe table.
    expect(screen.getByRole('checkbox', { name: 'Large' })).toBeChecked();
    const table = screen.getByRole('table', { name: 'Recipe' });
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Ingredient',
      'Regular',
      'Large',
      'Remove',
    ]);
    expect(screen.getByLabelText('Regular amount of Fresh milk')).toHaveValue(150);
    expect(screen.getByLabelText('Large amount of Fresh milk')).toHaveAttribute(
      'placeholder',
      '150',
    );

    fireEvent.change(screen.getByLabelText('Large extra price'), { target: { value: '6000' } });
    expect(screen.getByLabelText('Large extra price')).toHaveValue('6.000');
    fireEvent.change(screen.getByLabelText('Large amount of Fresh milk'), {
      target: { value: '220' },
    });
    fireEvent.change(screen.getByLabelText('Large amount of Ice cubes'), {
      target: { value: '200' },
    });

    // Footer: price, cost and margin per column. Regular costs 18*200 + 150*20 + 30*30 = Rp7.500.
    const footer = (label: string) =>
      within(within(table).getByRole('rowheader', { name: label }).closest('[role="row"]') as HTMLElement)
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
        .filter(Boolean);
    expect(footer('Price')).toEqual(['Rp25.000', 'Rp31.000']);
    expect(footer('Cost of goods')).toEqual(['Rp7.500', 'Rp8.900']);

    const { form, lines } = latest!;
    expect(lines.map((line) => line.roleTag)).toEqual(['coffee', 'milk', 'sweet', 'ice']);
    const result = standardGroupsPayload(form, recipe(lines), ['Milk option']);
    if ('error' in result) throw new Error(result.error);
    expect(result.groups.map((g) => [g.name, g.preset, g.sortOrder])).toEqual([
      ['Temperature', 'TEMPERATURE', 0],
      ['Size', 'SIZE', 1],
      ['Ice level', 'ICE_LEVEL', 2],
      ['Sugar level', 'SUGAR_LEVEL', 3],
    ]);
    const large = result.groups[1].variants[1];
    expect(large).toMatchObject({ name: 'Large', presetKey: 'LARGE', priceDeltaRp: 6000 });
    expect(large.rules.map((r) => [r.targetIngredientId, r.scaleFactor])).toEqual([
      ['milk', 220 / 150],
      ['ice', 200 / 150],
    ]);
  });

  it('asks for the ice line before Temperature can be saved', () => {
    const form = { ...emptyStandardForm(), temperature: true };
    expect(standardGroupsPayload(form, recipe(LINES), [])).toEqual({
      error: expect.stringMatching(/Ice in the recipe/),
    });
  });

  it('refuses a standard group that has the same name as a hand-made group', () => {
    const lines = LINES.map((line) => (line.key === 'l3' ? { ...line, roleTag: 'sweet' } : line));
    const form = { ...emptyStandardForm(), sugarLevel: true };
    expect(standardGroupsPayload(form, recipe(lines), ['sugar level'])).toEqual({
      error: expect.stringMatching(/hand-made "Sugar level" group/),
    });
  });

  it('reads saved groups back with their ids, so saving again keeps the same options', () => {
    const base = recipe(
      LINES.map((line) => (line.key === 'l4' ? { ...line, roleTag: 'ice' } : line)),
    );
    const built = buildStandardGroups(
      {
        temperature: true,
        iceLevel: false,
        sugarLevel: false,
        sizes: [{ key: 'LARGE', priceDeltaRp: 6000, amounts: { milk: 220 } }],
      },
      base,
    );
    const saved: VariantGroupDto[] = built.map((group) => ({
      id: `g-${group.preset}`,
      name: group.name,
      preset: group.preset,
      isRequired: true,
      isMultiSelect: false,
      sortOrder: group.sortOrder,
      variants: group.variants.map((variant) => ({
        id: `v-${variant.presetKey}`,
        name: variant.name,
        presetKey: variant.presetKey,
        priceDeltaRp: variant.priceDeltaRp,
        isDefault: variant.isDefault,
        sortOrder: variant.sortOrder,
        isActive: true,
        isAvailable: true,
        rules: variant.rules.map((rule, i) => ({
          id: `r${i}`,
          ...rule,
          replacementIngredientId: null,
          qty: null,
        })),
      })),
    }));

    const form = standardFormFromGroups(saved, base);
    expect(form).toMatchObject({ temperature: true, size: true, iceLevel: false });
    expect(form.sizes.LARGE).toEqual({
      enabled: true,
      priceDeltaRp: '6000',
      amounts: { espresso: '', milk: '220', syrup: '', ice: '' },
    });

    const again = standardGroupsPayload(form, base, []);
    if ('error' in again) throw new Error(again.error);
    expect(again.groups.map((g) => g.id)).toEqual(['g-TEMPERATURE', 'g-SIZE']);
    expect(again.groups[1].variants.map((v) => v.id)).toEqual(['v-REGULAR', 'v-LARGE']);
  });
});

describe('Recipe table footer', () => {
  const renderTable = (showSummary?: boolean) =>
    render(
      <RecipeTable
        lines={[{ key: 'l1', ingredientId: 'milk', qty: '1', roleTag: '' }]}
        onLinesChange={() => {}}
        ingredientOptions={[{ id: 'milk', label: 'Fresh milk' }]}
        ingredientInfo={(id) => NAMES[id] && { ...NAMES[id], wacCostMicros: COST_MICROS[id] }}
        sizes={[]}
        sizeDrafts={emptyStandardForm().sizes}
        onSizeChange={() => {}}
        showRoleTag={false}
        priceRp={5000}
        priceLabel="Extra price"
        showSummary={showSummary}
        emptyText="No ingredients yet."
      />,
    );

  it('shows price, cost and margin for an add-on item', () => {
    renderTable();
    const table = screen.getByRole('table', { name: 'Recipe' });
    expect(within(table).getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual([
      'Extra price',
      'Cost of goods',
      'Margin',
    ]);
  });

  it('hides them for a swap item, whose amount is ignored', () => {
    renderTable(false);
    const table = screen.getByRole('table', { name: 'Recipe' });
    expect(within(table).queryAllByRole('rowheader')).toEqual([]);
    expect(screen.getByLabelText('Amount of Fresh milk')).toHaveValue(1);
  });
});

describe('Add-on ticks in the menu form', () => {
  const ADDONS = [
    { id: 'cat-syrup', name: 'Syrup', optionNames: ['Hazelnut', 'Vanilla'] },
    { id: 'cat-top', name: 'Topping', optionNames: [] },
  ];

  it('reads ticked add-on categories from the saved groups', () => {
    const saved: VariantGroupDto[] = [
      {
        id: 'g-syrup',
        name: 'Syrup',
        preset: null,
        addonCategoryId: 'cat-syrup',
        isRequired: false,
        isMultiSelect: true,
        sortOrder: 1003,
        variants: [],
      },
      { id: 'g-milk', name: 'Milk', preset: null, isRequired: true, isMultiSelect: false, sortOrder: 0, variants: [] },
    ];
    expect(standardFormFromGroups(saved, []).addons).toEqual(['cat-syrup']);
    expect(emptyStandardForm().addons).toEqual([]);
  });

  it('shows one tick per add-on category with its items, and ticks it', () => {
    let latest = emptyStandardForm();
    function AddonHarness() {
      const [form, setForm] = useState(emptyStandardForm);
      latest = form;
      return (
        <AddonSections
          value={form}
          onChange={setForm}
          baseRecipe={LINES}
          ingredientLabel={ingredientLabel}
          addonCategories={ADDONS}
        />
      );
    }
    render(<AddonHarness />);
    const section = screen.getByRole('button', { name: /^Additional/ });
    expect(section).toHaveAttribute('aria-expanded', 'false');
    expect(section).toHaveTextContent('None');
    expect(screen.queryByRole('checkbox', { name: /^Syrup/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Base/ })).toBeNull();
    fireEvent.click(section);
    const syrup = screen.getByRole('checkbox', { name: /^Syrup/ });
    expect(syrup.closest('label')).toHaveTextContent('Hazelnut, Vanilla');
    const topping = screen.getByRole('checkbox', { name: /^Topping/ });
    expect(topping.closest('label')).toHaveTextContent('No items yet. Add them in Menus & recipes.');
    fireEvent.click(syrup);
    expect(latest.addons).toEqual(['cat-syrup']);
    fireEvent.click(topping);
    expect(latest.addons).toEqual(['cat-syrup', 'cat-top']);
    fireEvent.click(syrup);
    expect(latest.addons).toEqual(['cat-top']);
    fireEvent.click(section);
    expect(section).toHaveAttribute('aria-expanded', 'false');
    expect(section).toHaveTextContent('Topping');
  });

  const SWAPS = [
    { id: 'cat-milk', name: 'Milk type', kind: 'SWAP' as const, optionNames: ['Milk', 'Oatside'], ingredientIds: ['milk', 'oat'] },
    { id: 'cat-beans', name: 'Beans', kind: 'SWAP' as const, optionNames: ['Blend', 'Juwara'], ingredientIds: ['house', 'juwara'] },
  ];

  it('guesses the swapped recipe line when a swap category is ticked, and lets the owner change it', () => {
    let latest = emptyStandardForm();
    function SwapHarness() {
      const [form, setForm] = useState(emptyStandardForm);
      latest = form;
      return (
        <AddonSections
          value={form}
          onChange={setForm}
          baseRecipe={LINES}
          ingredientLabel={ingredientLabel}
          addonCategories={SWAPS}
        />
      );
    }
    render(<SwapHarness />);
    const base = screen.getByRole('button', { name: /^Base/ });
    fireEvent.click(base);
    expect(screen.queryByLabelText('Milk type in the recipe')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Milk type/ }));
    expect(latest.addonTargets).toEqual({ 'cat-milk': 'milk' });
    const picker = screen.getByLabelText('Milk type in the recipe') as HTMLSelectElement;
    expect(picker.value).toBe('milk');
    expect(within(picker).getByRole('option', { name: 'Fresh milk (150 ml)' })).toBeInTheDocument();

    // No recipe line is one of the Beans items: the owner picks it.
    fireEvent.click(screen.getByRole('checkbox', { name: /^Beans/ }));
    expect(latest.addonTargets['cat-beans']).toBeUndefined();
    expect(addonPayload(latest, SWAPS, recipe(LINES))).toEqual({ error: 'Pick the recipe line that Beans swaps.' });
    // Without its line, Base can't fold away.
    fireEvent.click(base);
    expect(base).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(screen.getByLabelText('Beans in the recipe'), { target: { value: 'espresso' } });
    expect(addonPayload(latest, SWAPS, recipe(LINES))).toEqual({
      addonCategoryIds: ['cat-milk', 'cat-beans'],
      addonTargets: { 'cat-milk': 'milk', 'cat-beans': 'espresso' },
    });
    fireEvent.click(base);
    expect(base).toHaveAttribute('aria-expanded', 'false');
    expect(base).toHaveTextContent('Milk type (Fresh milk), Beans (Espresso)');
  });

  it('reads the swapped line back from the saved group', () => {
    const saved: VariantGroupDto[] = [
      {
        id: 'g-milk',
        name: 'Milk type',
        preset: null,
        addonCategoryId: 'cat-milk',
        addonTargetIngredientId: 'milk',
        isRequired: true,
        isMultiSelect: false,
        sortOrder: 905,
        variants: [],
      },
    ];
    const form = standardFormFromGroups(saved, []);
    expect(form.addons).toEqual(['cat-milk']);
    expect(form.addonTargets).toEqual({ 'cat-milk': 'milk' });
  });
});
