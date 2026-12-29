import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  StandardGroupsPanel,
  addonPayload,
  emptyStandardForm,
  standardFormFromGroups,
  standardGroupsPayload,
  type StandardFormState,
  type StandardRecipeLineView,
} from '../../src/client/features/admin/StandardGroupsPanel';
import type { VariantGroupDto } from '../../src/client/lib/api';
import { buildStandardGroups } from '../../src/shared/standardGroups';

const NAMES: Record<string, { name: string; unit: string }> = {
  espresso: { name: 'Espresso', unit: 'g' },
  milk: { name: 'Fresh milk', unit: 'ml' },
  syrup: { name: 'Palm sugar syrup', unit: 'ml' },
  ice: { name: 'Ice cubes', unit: 'g' },
};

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
    <StandardGroupsPanel
      value={form}
      onChange={setForm}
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
      ingredientLabel={(id) => NAMES[id]}
    />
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

    // Ticking Size turns Large on and lists every recipe ingredient with its Regular amount.
    expect(screen.getByRole('checkbox', { name: 'Large' })).toBeChecked();
    const table = screen.getByRole('table', { name: 'Size amounts' });
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual([
      'Extra price (Rp)',
      'Espresso (g)',
      'Fresh milk (ml)',
      'Palm sugar syrup (ml)',
      'Ice cubes (g)',
    ]);
    expect(screen.getByLabelText('Large amount of Fresh milk')).toHaveAttribute(
      'placeholder',
      '150',
    );

    fireEvent.change(screen.getByLabelText('Large extra price'), { target: { value: '6000' } });
    fireEvent.change(screen.getByLabelText('Large amount of Fresh milk'), {
      target: { value: '220' },
    });
    fireEvent.change(screen.getByLabelText('Large amount of Ice cubes'), {
      target: { value: '200' },
    });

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
        <StandardGroupsPanel
          value={form}
          onChange={setForm}
          baseRecipe={LINES}
          onPickRoleLine={() => {}}
          ingredientLabel={(id) => NAMES[id]}
          addonCategories={ADDONS}
        />
      );
    }
    render(<AddonHarness />);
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
        <StandardGroupsPanel
          value={form}
          onChange={setForm}
          baseRecipe={LINES}
          onPickRoleLine={() => {}}
          ingredientLabel={(id) => NAMES[id]}
          addonCategories={SWAPS}
        />
      );
    }
    render(<SwapHarness />);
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
    fireEvent.change(screen.getByLabelText('Beans in the recipe'), { target: { value: 'espresso' } });
    expect(addonPayload(latest, SWAPS, recipe(LINES))).toEqual({
      addonCategoryIds: ['cat-milk', 'cat-beans'],
      addonTargets: { 'cat-milk': 'milk', 'cat-beans': 'espresso' },
    });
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
