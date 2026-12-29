import { describe, expect, it } from 'vitest';
import { resolveItemIngredientUsage } from '../../src/shared/bom';
import {
  buildStandardGroups,
  isIceLockedByHot,
  readStandardGroups,
  standardGroupsProblem,
  syncIceWithTemperature,
  type StandardGroupsSpec,
} from '../../src/shared/standardGroups';

const recipe = [
  { ingredientId: 'espresso', qty: 18, roleTag: 'coffee' },
  { ingredientId: 'milk', qty: 150, roleTag: 'milk' },
  { ingredientId: 'syrup', qty: 30, roleTag: 'sweet' },
  { ingredientId: 'ice', qty: 150, roleTag: 'ice' },
];

const full: StandardGroupsSpec = {
  temperature: true,
  iceLevel: true,
  sugarLevel: true,
  sizes: [
    { key: 'LARGE', priceDeltaRp: 6000, amounts: { espresso: 18, milk: 220, syrup: 40, ice: 200 } },
  ],
};

const variantOf = (preset: string, key: string) => {
  const group = buildStandardGroups(full, recipe).find((g) => g.preset === preset)!;
  return group.variants.find((v) => v.presetKey === key)!;
};

const usage = (...picks: Array<[string, string]>) =>
  Object.fromEntries(
    [
      ...resolveItemIngredientUsage(
        recipe,
        picks.flatMap(([preset, key]) => variantOf(preset, key).rules),
        1,
      ),
    ].map(([id, qty]) => [id, Math.round(qty * 100) / 100]),
  );

describe('buildStandardGroups', () => {
  it('builds the ticked groups in the fixed order with English names and defaults', () => {
    const groups = buildStandardGroups(full, recipe);
    expect(groups.map((g) => g.name)).toEqual(['Temperature', 'Size', 'Ice level', 'Sugar level']);
    expect(groups.map((g) => g.sortOrder)).toEqual([0, 1, 2, 3]);
    expect(groups.every((g) => g.isRequired && !g.isMultiSelect)).toBe(true);
    expect(groups[0].variants.map((v) => [v.name, v.isDefault])).toEqual([
      ['Iced', true],
      ['Hot', false],
    ]);
    expect(groups[1].variants.map((v) => [v.name, v.priceDeltaRp])).toEqual([
      ['Regular', 0],
      ['Large', 6000],
    ]);
    expect(groups[2].variants.map((v) => v.name)).toEqual(['Normal ice', 'Less ice', 'No ice']);
    expect(groups[3].variants.map((v) => v.name)).toEqual([
      'Normal sugar',
      'Less sugar',
      'No sugar',
    ]);
  });

  it('leaves out unticked groups', () => {
    const groups = buildStandardGroups(
      { temperature: false, iceLevel: false, sugarLevel: true, sizes: null },
      recipe,
    );
    expect(groups.map((g) => g.preset)).toEqual(['SUGAR_LEVEL']);
    expect(groups[0].sortOrder).toBe(0);
  });

  it('turns the recipe into stock use: Hot drops the ice, Less halves, No removes', () => {
    expect(usage(['TEMPERATURE', 'ICED'])).toEqual({
      espresso: 18,
      milk: 150,
      syrup: 30,
      ice: 150,
    });
    expect(usage(['TEMPERATURE', 'HOT'])).toEqual({ espresso: 18, milk: 150, syrup: 30 });
    expect(usage(['ICE_LEVEL', 'LESS']).ice).toBe(75);
    expect(usage(['ICE_LEVEL', 'NONE']).ice).toBeUndefined();
    expect(usage(['SUGAR_LEVEL', 'LESS']).syrup).toBe(15);
    expect(usage(['SUGAR_LEVEL', 'NONE']).syrup).toBeUndefined();
  });

  it('uses the entered size amounts, and they combine with the levels', () => {
    expect(usage(['SIZE', 'LARGE'])).toEqual({ espresso: 18, milk: 220, syrup: 40, ice: 200 });
    const largeLess = usage(['SIZE', 'LARGE'], ['ICE_LEVEL', 'LESS'], ['SUGAR_LEVEL', 'NONE']);
    expect(largeLess.ice).toBe(100);
    expect(largeLess.syrup).toBeUndefined();
    expect(largeLess.milk).toBe(220);
  });

  it('an amount of 0 removes that ingredient for the size', () => {
    const groups = buildStandardGroups(
      { ...full, sizes: [{ key: 'LARGE', priceDeltaRp: 0, amounts: { ice: 0 } }] },
      recipe,
    );
    const large = groups.find((g) => g.preset === 'SIZE')!.variants[1];
    expect(large.rules).toEqual([
      { ruleType: 'REMOVE', targetRoleTag: null, targetIngredientId: 'ice', scaleFactor: null },
    ]);
  });

  it('orders Large before Jumbo whatever order they were added in', () => {
    const groups = buildStandardGroups(
      {
        ...full,
        sizes: [
          { key: 'JUMBO', priceDeltaRp: 10000, amounts: {} },
          { key: 'LARGE', priceDeltaRp: 6000, amounts: {} },
        ],
      },
      recipe,
    );
    expect(groups.find((g) => g.preset === 'SIZE')!.variants.map((v) => v.name)).toEqual([
      'Regular',
      'Large',
      'Jumbo',
    ]);
  });
});

describe('readStandardGroups', () => {
  it('reads saved groups back into the same spec', () => {
    const saved = buildStandardGroups(full, recipe).map((g) => ({
      ...g,
      variants: g.variants.map((v) => ({ ...v, rules: v.rules })),
    }));
    expect(readStandardGroups(saved, recipe)).toEqual(full);
  });

  it('returns nothing ticked for groups without a preset', () => {
    expect(readStandardGroups([{ preset: null, variants: [] }], recipe)).toEqual({
      temperature: false,
      iceLevel: false,
      sugarLevel: false,
      sizes: null,
    });
  });
});

describe('standardGroupsProblem', () => {
  it('asks for the ice and sugar lines when their groups are ticked', () => {
    const noRoles = recipe.map((line) => ({ ...line, roleTag: null }));
    expect(standardGroupsProblem({ ...full, sizes: null, sugarLevel: false }, noRoles)).toMatch(
      /Ice in the recipe/,
    );
    expect(
      standardGroupsProblem(
        { temperature: false, iceLevel: false, sugarLevel: true, sizes: null },
        noRoles,
      ),
    ).toMatch(/Sugar in the recipe/);
    expect(standardGroupsProblem(full, recipe)).toBeNull();
  });

  it('rejects a Size with no sizes, a negative price or a negative amount', () => {
    expect(standardGroupsProblem({ ...full, sizes: [] }, recipe)).toMatch(/Large or Jumbo/);
    expect(
      standardGroupsProblem(
        { ...full, sizes: [{ key: 'LARGE', priceDeltaRp: -1, amounts: {} }] },
        recipe,
      ),
    ).toMatch(/Large price/);
    expect(
      standardGroupsProblem(
        { ...full, sizes: [{ key: 'JUMBO', priceDeltaRp: 0, amounts: { milk: -5 } }] },
        recipe,
      ),
    ).toMatch(/Jumbo amounts/);
  });
});

describe('Hot locks Ice level to No ice', () => {
  const groups = [
    {
      id: 't',
      preset: 'TEMPERATURE' as const,
      variants: [
        { id: 'iced', presetKey: 'ICED' as const, isDefault: true },
        { id: 'hot', presetKey: 'HOT' as const, isDefault: false },
      ],
    },
    {
      id: 'i',
      preset: 'ICE_LEVEL' as const,
      variants: [
        { id: 'normal', presetKey: 'NORMAL' as const, isDefault: true },
        { id: 'less', presetKey: 'LESS' as const, isDefault: false },
        { id: 'none', presetKey: 'NONE' as const, isDefault: false },
      ],
    },
  ];

  it('switches to No ice on Hot and back to the default on Iced', () => {
    const iced = { t: ['iced'], i: ['less'] };
    const hot = syncIceWithTemperature(groups, iced, { t: ['hot'], i: ['less'] });
    expect(hot).toEqual({ t: ['hot'], i: ['none'] });
    expect(isIceLockedByHot(groups, hot)).toBe(true);
    expect(syncIceWithTemperature(groups, hot, { t: ['iced'], i: ['none'] })).toEqual({
      t: ['iced'],
      i: ['normal'],
    });
  });

  it('leaves an Iced pick of No ice alone', () => {
    const before = { t: ['iced'], i: ['normal'] };
    expect(syncIceWithTemperature(groups, before, { t: ['iced'], i: ['none'] })).toEqual({
      t: ['iced'],
      i: ['none'],
    });
    expect(isIceLockedByHot(groups, before)).toBe(false);
  });
});
