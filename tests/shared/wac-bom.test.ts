import { describe, it, expect } from 'vitest';
import { computeNewWacMicros } from '../../src/shared/wac';
import {
  resolveItemIngredientUsage,
  computeItemCogsRp,
  evaluateProductAvailability,
  type RecipeLine,
  type VariantRecipeRule,
} from '../../src/shared/bom';

describe('WAC calculations (including RF-1.1 negative and zero prior stock)', () => {
  it('computes weighted average in micro-Rupiah and resets cleanly when oldStock <= 0', () => {
    // 1000g @ Rp200/g (200_000 micros) + 1000g bought for Rp260_000 -> Rp230/g (230_000 micros)
    expect(computeNewWacMicros(1000, 200_000, 1000, 260_000)).toBe(230_000);
    // RF-1.1: prior stock -50g -> reset to incoming unit cost Rp260/g
    expect(computeNewWacMicros(-50, 200_000, 1000, 260_000)).toBe(260_000);
    // Zero prior stock -> reset to incoming unit cost Rp18.5/ml -> 18_500 micros
    expect(computeNewWacMicros(0, 999_999, 1000, 18_500)).toBe(18_500);
  });

  it('supports zero purchase cost (bonus stock) and rounds to nearest integer micro-Rupiah', () => {
    // 100g @ 300_000 micros + 50g @ Rp0 -> 30_000_000 / 150 = 200_000 micros
    expect(computeNewWacMicros(100, 300_000, 50, 0)).toBe(200_000);
    // Rounding check: (1000 * 1000) / 3 = 333_333.33 -> 333_333 micros
    expect(computeNewWacMicros(0, 0, 3, 1000)).toBe(333_333);
  });

  it('throws clear errors when addedQty <= 0 or totalPurchaseCostRp < 0', () => {
    expect(() => computeNewWacMicros(100, 200_000, 0, 10_000)).toThrow(/addedQty/i);
    expect(() => computeNewWacMicros(100, 200_000, -5, 10_000)).toThrow(/addedQty/i);
    expect(() => computeNewWacMicros(100, 200_000, 10, -1)).toThrow(/totalPurchaseCostRp/i);
    expect(() => computeNewWacMicros(100, 200_000, Number.NaN, 10_000)).toThrow();
  });
});

describe('BOM cross-variant rules (RF-1.2) and Hot removal', () => {
  it('applies REMOVE/REPLACE before SCALE so Large + Oat Milk scales Oat Milk and Hot removes Ice/Straw', () => {
    const base: RecipeLine[] = [
      { ingredientId: 'coffee', qty: 18, roleTag: 'COFFEE' },
      { ingredientId: 'milk-fc', qty: 120, roleTag: 'MILK' },
      { ingredientId: 'ice', qty: 100, roleTag: 'ICE' },
      { ingredientId: 'cup-cold', qty: 1, roleTag: 'CUP' },
    ];
    const rulesLargeOat: VariantRecipeRule[] = [
      { ruleType: 'SCALE', targetRoleTag: 'MILK', scaleFactor: 1.35 },
      { ruleType: 'ADD', ingredientId: 'coffee', qty: 6 },
      { ruleType: 'REPLACE', targetRoleTag: 'MILK', replacementIngredientId: 'milk-oat' },
    ];
    const usage = resolveItemIngredientUsage(base, rulesLargeOat, 1);
    expect(usage.get('coffee')).toBe(24);
    expect(usage.get('milk-fc')).toBeUndefined();
    expect(usage.get('milk-oat')).toBeCloseTo(162, 2);

    const rulesHot: VariantRecipeRule[] = [
      { ruleType: 'REMOVE', targetRoleTag: 'ICE' },
      { ruleType: 'REPLACE', targetRoleTag: 'CUP', replacementIngredientId: 'cup-hot' },
    ];
    const hotUsage = resolveItemIngredientUsage(base, rulesHot, 2);
    expect(hotUsage.get('ice')).toBeUndefined();
    expect(hotUsage.get('cup-hot')).toBe(2);
    expect(
      computeItemCogsRp(
        usage,
        new Map([
          ['coffee', 250_000],
          ['milk-oat', 40_000],
          ['ice', 5_000],
          ['cup-cold', 800_000],
        ])
      )
    ).toBe(13780);
  });

  it('supports targetIngredientId matching without roleTag, does not mutate inputs, and handles qty=0 or negative', () => {
    const base: RecipeLine[] = [
      { ingredientId: 'tea', qty: 10 },
      { ingredientId: 'sugar', qty: 20 },
      { ingredientId: 'lemon', qty: 15 },
    ];
    const rules: VariantRecipeRule[] = [
      { ruleType: 'REMOVE', targetIngredientId: 'lemon' },
      { ruleType: 'REPLACE', targetIngredientId: 'sugar', replacementIngredientId: 'honey' },
      { ruleType: 'SCALE', targetIngredientId: 'tea', scaleFactor: 1.5 },
      { ruleType: 'ADD', replacementIngredientId: 'honey', qty: 5 },
    ];

    const baseSnapshot = structuredClone(base);
    const rulesSnapshot = structuredClone(rules);

    const usage = resolveItemIngredientUsage(base, rules, 2);
    expect(usage.get('lemon')).toBeUndefined();
    expect(usage.get('sugar')).toBeUndefined();
    expect(usage.get('tea')).toBe(30);
    // 20 (replaced sugar->honey) + 5 (added honey) = 25 * 2 = 50
    expect(usage.get('honey')).toBe(50);

    // Non-mutation guarantee
    expect(base).toEqual(baseSnapshot);
    expect(rules).toEqual(rulesSnapshot);

    // qty === 0 returns empty Map
    expect(resolveItemIngredientUsage(base, rules, 0).size).toBe(0);

    // qty < 0 throws
    expect(() => resolveItemIngredientUsage(base, rules, -1)).toThrow(/qty/i);
  });

  it('rounds COGS to nearest integer Rupiah and treats missing WAC as 0', () => {
    const usage = new Map([
      ['ing-a', 1],
      ['ing-b', 2],
    ]);
    // 1 * 12_600 + 2 * 0 = 12_600 micros -> 13 Rp
    expect(computeItemCogsRp(usage, new Map([['ing-a', 12_600]]))).toBe(13);
  });
});

describe('Swapped lines keep their size scaling', () => {
  it('scales a swapped milk line with a Large rule that targets the base milk ingredient', () => {
    const recipe: RecipeLine[] = [
      { ingredientId: 'milk', qty: 150 },
      { ingredientId: 'beans', qty: 18 },
    ];
    const rules: VariantRecipeRule[] = [
      { ruleType: 'REPLACE', targetIngredientId: 'milk', replacementIngredientId: 'oat' },
      { ruleType: 'REPLACE', targetIngredientId: 'beans', replacementIngredientId: 'juwara' },
      { ruleType: 'SCALE', targetIngredientId: 'milk', scaleFactor: 1.5 },
      { ruleType: 'SCALE', targetIngredientId: 'beans', scaleFactor: 2 },
    ];
    const usage = resolveItemIngredientUsage(recipe, rules, 1);
    expect(Object.fromEntries(usage)).toEqual({ oat: 225, juwara: 36 });
  });

  it('does not let an ADD line pick up a rule meant for the base recipe', () => {
    const recipe: RecipeLine[] = [{ ingredientId: 'milk', qty: 150 }];
    const rules: VariantRecipeRule[] = [
      { ruleType: 'ADD', ingredientId: 'milk', qty: 20 },
      { ruleType: 'SCALE', targetIngredientId: 'milk', scaleFactor: 2 },
    ];
    expect(resolveItemIngredientUsage(recipe, rules, 1).get('milk')).toBe(320);
  });
});

describe('Alternative-variant and Combo Auto-Habis (RF-1.3)', () => {
  it('keeps latte orderable when Full Cream = 0 but required variant Oat Milk has stock, disabling only Full Cream', () => {
    const res = evaluateProductAvailability(
      {
        productType: 'REGULAR',
        manualOverride: false,
        baseRecipe: [
          { ingredientId: 'coffee', qty: 18, roleTag: 'COFFEE' },
          { ingredientId: 'milk-fc', qty: 120, roleTag: 'MILK' },
        ],
        requiredVariantGroups: [
          {
            id: 'vg-milk',
            variants: [
              { id: 'v-fc', rules: [] },
              {
                id: 'v-oat',
                rules: [
                  {
                    ruleType: 'REPLACE',
                    targetRoleTag: 'MILK',
                    replacementIngredientId: 'milk-oat',
                  },
                ],
              },
            ],
          },
        ],
      },
      new Map([
        ['coffee', 500],
        ['milk-fc', 0],
        ['milk-oat', 1000],
      ])
    );
    expect(res.isAvailable).toBe(true);
    expect(res.unavailableVariantIds).toEqual(['v-fc']);
  });

  it('evaluates multiple required variant groups for feasible combinations', () => {
    const baseRecipe: RecipeLine[] = [
      { ingredientId: 'coffee', qty: 18, roleTag: 'COFFEE' },
      { ingredientId: 'milk-fc', qty: 120, roleTag: 'MILK' },
    ];
    const requiredVariantGroups = [
      {
        id: 'vg-size',
        variants: [
          { id: 'v-reg', rules: [] },
          {
            id: 'v-large',
            rules: [{ ruleType: 'SCALE' as const, targetRoleTag: 'MILK', scaleFactor: 1.35 }],
          },
        ],
      },
      {
        id: 'vg-milk',
        variants: [
          { id: 'v-fc', rules: [] },
          {
            id: 'v-oat',
            rules: [
              {
                ruleType: 'REPLACE' as const,
                targetRoleTag: 'MILK',
                replacementIngredientId: 'milk-oat',
              },
            ],
          },
        ],
      },
    ];

    // milk-oat = 150ml: Regular+Oat needs 120 (OK), Large+Oat needs 162 (NO), Full Cream = 0 (NO)
    const partialRes = evaluateProductAvailability(
      {
        productType: 'REGULAR',
        manualOverride: false,
        baseRecipe,
        requiredVariantGroups,
      },
      new Map([
        ['coffee', 500],
        ['milk-fc', 0],
        ['milk-oat', 150],
      ])
    );
    expect(partialRes.isAvailable).toBe(true);
    expect(partialRes.unavailableVariantIds).toEqual(['v-large', 'v-fc']);

    // Shared base ingredient coffee = 0 -> no combination feasible -> product unavailable
    const outRes = evaluateProductAvailability(
      {
        productType: 'REGULAR',
        manualOverride: false,
        baseRecipe,
        requiredVariantGroups,
      },
      new Map([
        ['coffee', 0],
        ['milk-fc', 500],
        ['milk-oat', 500],
      ])
    );
    expect(outRes.isAvailable).toBe(false);
    expect(outRes.unavailableVariantIds).toEqual(['v-reg', 'v-large', 'v-fc', 'v-oat']);
  });

  it('disables out-of-stock optional variants without making the base product unavailable', () => {
    const res = evaluateProductAvailability(
      {
        productType: 'REGULAR',
        manualOverride: false,
        baseRecipe: [
          { ingredientId: 'coffee', qty: 20, roleTag: 'COFFEE' },
          { ingredientId: 'milk-fc', qty: 120, roleTag: 'MILK' },
        ],
        optionalVariants: [
          {
            id: 'opt-caramel',
            rules: [{ ruleType: 'ADD', ingredientId: 'syrup-caramel', qty: 15 }],
          },
          {
            id: 'opt-extra-shot',
            rules: [{ ruleType: 'ADD', ingredientId: 'coffee', qty: 6 }],
          },
          {
            id: 'opt-vanilla',
            rules: [{ ruleType: 'ADD', ingredientId: 'syrup-vanilla', qty: 15 }],
          },
        ],
      },
      new Map([
        ['coffee', 22], // enough for base (20) but not base + extra shot (26)
        ['milk-fc', 500],
        ['syrup-caramel', 0],
        ['syrup-vanilla', 100],
      ])
    );
    expect(res.isAvailable).toBe(true);
    expect(res.unavailableVariantIds).toEqual(['opt-caramel', 'opt-extra-shot']);
  });

  it('keeps valid optional variants available when product relies on an alternative required variant', () => {
    const res = evaluateProductAvailability(
      {
        productType: 'REGULAR',
        manualOverride: false,
        baseRecipe: [
          { ingredientId: 'coffee', qty: 18, roleTag: 'COFFEE' },
          { ingredientId: 'milk-fc', qty: 120, roleTag: 'MILK' },
        ],
        requiredVariantGroups: [
          {
            id: 'vg-milk',
            variants: [
              { id: 'v-fc', rules: [] },
              {
                id: 'v-oat',
                rules: [
                  {
                    ruleType: 'REPLACE',
                    targetRoleTag: 'MILK',
                    replacementIngredientId: 'milk-oat',
                  },
                ],
              },
            ],
          },
        ],
        optionalVariants: [
          {
            id: 'opt-vanilla',
            rules: [{ ruleType: 'ADD', ingredientId: 'syrup-vanilla', qty: 15 }],
          },
          {
            id: 'opt-caramel',
            rules: [{ ruleType: 'ADD', ingredientId: 'syrup-caramel', qty: 15 }],
          },
        ],
      },
      new Map([
        ['coffee', 500],
        ['milk-fc', 0],
        ['milk-oat', 500],
        ['syrup-vanilla', 100],
        ['syrup-caramel', 0],
      ])
    );
    expect(res.isAvailable).toBe(true);
    expect(res.unavailableVariantIds).toEqual(['v-fc', 'opt-caramel']);
  });

  it('evaluates regular product without variant groups directly against baseRecipe stock', () => {
    const baseRecipe: RecipeLine[] = [
      { ingredientId: 'coffee', qty: 18 },
      { ingredientId: 'water', qty: 150 },
    ];
    expect(
      evaluateProductAvailability(
        { productType: 'REGULAR', manualOverride: false, baseRecipe },
        new Map([
          ['coffee', 18],
          ['water', 150],
        ])
      )
    ).toEqual({ isAvailable: true, unavailableVariantIds: [] });

    expect(
      evaluateProductAvailability(
        { productType: 'REGULAR', manualOverride: false, baseRecipe },
        new Map([
          ['coffee', 17],
          ['water', 150],
        ])
      )
    ).toEqual({ isAvailable: false, unavailableVariantIds: [] });
  });

  it('guards floating-point precision when SCALE 1.1 matches exact stock (100 ml * 1.1 vs 110 ml)', () => {
    const res = evaluateProductAvailability(
      {
        productType: 'REGULAR',
        manualOverride: false,
        baseRecipe: [{ ingredientId: 'milk', qty: 100, roleTag: 'MILK' }],
        requiredVariantGroups: [
          {
            id: 'vg-size',
            variants: [
              {
                id: 'v-scaled',
                rules: [
                  { ruleType: 'SCALE', targetRoleTag: 'MILK', scaleFactor: 1.1 },
                ],
              },
            ],
          },
        ],
      },
      new Map([['milk', 110]])
    );
    expect(res).toEqual({ isAvailable: true, unavailableVariantIds: [] });
  });

  it('respects manualOverride=true regardless of zero stock or unavailable combo components', () => {
    expect(
      evaluateProductAvailability(
        {
          productType: 'REGULAR',
          manualOverride: true,
          baseRecipe: [{ ingredientId: 'coffee', qty: 18 }],
          requiredVariantGroups: [
            { id: 'vg', variants: [{ id: 'v1', rules: [] }] },
          ],
          optionalVariants: [
            { id: 'opt1', rules: [{ ruleType: 'ADD', ingredientId: 'syrup', qty: 10 }] },
          ],
        },
        new Map()
      )
    ).toEqual({ isAvailable: true, unavailableVariantIds: [] });

    expect(
      evaluateProductAvailability(
        {
          productType: 'COMBO',
          manualOverride: true,
          componentAvailability: [false, false],
        },
        new Map()
      )
    ).toEqual({ isAvailable: true, unavailableVariantIds: [] });
  });

  it('marks Combo unavailable when any mandatory component is unavailable or empty', () => {
    expect(
      evaluateProductAvailability(
        {
          productType: 'COMBO',
          manualOverride: false,
          componentAvailability: [true, false],
        },
        new Map()
      )
    ).toEqual({ isAvailable: false, unavailableVariantIds: [] });

    expect(
      evaluateProductAvailability(
        {
          productType: 'COMBO',
          manualOverride: false,
          componentAvailability: [true, true],
        },
        new Map()
      )
    ).toEqual({ isAvailable: true, unavailableVariantIds: [] });

    expect(
      evaluateProductAvailability(
        {
          productType: 'COMBO',
          manualOverride: false,
          componentAvailability: [],
        },
        new Map()
      )
    ).toEqual({ isAvailable: false, unavailableVariantIds: [] });
  });
});
