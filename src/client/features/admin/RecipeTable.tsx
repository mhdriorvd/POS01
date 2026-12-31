import type { ReactNode } from 'react';
import { Plus, Trash } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { formatPct } from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { STANDARD_SIZE_NAMES, type StandardSizeKey } from '../../../shared/standardGroups';
import { cleanRupiahInput, formatRupiahInput } from './inventoryHelpers';
import type { SizeDraft, StandardRecipeLineView } from './StandardGroupsPanel';

export interface RecipeIngredientInfo {
  name: string;
  unit: string;
  /** Average cost of one base unit, in micro-Rupiah. */
  wacCostMicros: number;
}

interface RecipeTableProps {
  lines: readonly StandardRecipeLineView[];
  onLinesChange: (update: (lines: StandardRecipeLineView[]) => StandardRecipeLineView[]) => void;
  ingredientOptions: readonly { id: string; label: string }[];
  ingredientInfo: (ingredientId: string) => RecipeIngredientInfo | undefined;
  /** Size columns next to Regular; empty when the menu has no Size group. */
  sizes: readonly StandardSizeKey[];
  sizeDrafts: Record<StandardSizeKey, SizeDraft>;
  onSizeChange: (key: StandardSizeKey, next: Partial<SizeDraft>) => void;
  /** Role tags matter only to hand-made recipe rules, so the column shows only next to them. */
  showRoleTag: boolean;
  /** The menu price (or an add-on's extra price) the margin row is worked out from. */
  priceRp: number;
  priceLabel?: string;
  /** Price, cost and margin rows under the ingredients. Off for swap items, whose amount is ignored. */
  showSummary?: boolean;
  emptyText: string;
}

const CELL_INPUT_CLASS =
  'min-h-[44px] w-full min-w-0 rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-2.5 py-1.5 text-lead text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]';
const CELL_SELECT_CLASS =
  'min-h-[44px] w-full min-w-0 rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-2.5 py-1.5 text-lead text-[var(--color-text-primary)]';

/**
 * The menu's recipe as one table: one row per ingredient, the Regular amount, and when the menu
 * sells sizes, a column per size for its amount (empty keeps the Regular amount). Under the
 * ingredients: the extra price per size, then price, cost of goods and margin per column.
 */
export function RecipeTable({
  lines,
  onLinesChange,
  ingredientOptions,
  ingredientInfo,
  sizes,
  sizeDrafts,
  onSizeChange,
  showRoleTag,
  priceRp,
  priceLabel = 'Price',
  showSummary = true,
  emptyText,
}: RecipeTableProps) {
  const columns = `minmax(12rem,1fr) repeat(${1 + sizes.length}, 7rem)${showRoleTag ? ' 8rem' : ''} 3rem`;
  const minWidth = `${12 + 7 * (1 + sizes.length) + (showRoleTag ? 8 : 0) + 3 + 2}rem`;

  // Regular amount per ingredient (an ingredient on two lines counts once, summed).
  const baseTotals = new Map<string, number>();
  for (const line of lines) {
    const qty = Number(line.qty);
    if (!line.ingredientId || !Number.isFinite(qty) || qty <= 0) continue;
    baseTotals.set(line.ingredientId, (baseTotals.get(line.ingredientId) ?? 0) + qty);
  }
  const costOf = (amountOf: (ingredientId: string, base: number) => number) => {
    let micros = 0;
    for (const [ingredientId, base] of baseTotals) {
      micros += (ingredientInfo(ingredientId)?.wacCostMicros ?? 0) * amountOf(ingredientId, base);
    }
    return Math.round(micros / 1000);
  };
  const summary = [
    { key: 'REGULAR', price: priceRp, cost: costOf((_, base) => base) },
    ...sizes.map((key) => {
      const draft = sizeDrafts[key];
      const extra = Number(draft.priceDeltaRp || '0');
      return {
        key,
        price: priceRp + (Number.isFinite(extra) ? extra : 0),
        cost: costOf((ingredientId, base) => {
          const raw = draft.amounts[ingredientId]?.trim() ?? '';
          const amount = Number(raw);
          return raw !== '' && Number.isFinite(amount) && amount >= 0 ? amount : base;
        }),
      };
    }),
  ];

  const setLine = (key: string, next: Partial<StandardRecipeLineView>) =>
    onLinesChange((prev) => prev.map((row) => (row.key === key ? { ...row, ...next } : row)));
  const firstLineOf = new Map<string, string>();
  for (const line of lines) {
    if (line.ingredientId && !firstLineOf.has(line.ingredientId)) firstLineOf.set(line.ingredientId, line.key);
  }

  const row = (children: ReactNode, key: string, className = 'py-1') => (
    <div key={key} role="row" className={`grid items-center gap-2 ${className}`} style={{ gridTemplateColumns: columns }}>
      {children}
    </div>
  );
  const blank = (key: string) => <span key={key} role="cell" aria-hidden="true" />;

  return (
    <div className="space-y-3">
      {lines.length === 0 ? (
        <p className="text-body text-[var(--color-text-secondary)]">{emptyText}</p>
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-3">
          <div role="table" aria-label="Recipe" style={{ minWidth }}>
            {row(
              <>
                <span role="columnheader">Ingredient</span>
                <span role="columnheader">{sizes.length > 0 ? 'Regular' : 'Amount'}</span>
                {sizes.map((key) => (
                  <span key={key} role="columnheader">
                    {STANDARD_SIZE_NAMES[key]}
                  </span>
                ))}
                {showRoleTag ? <span role="columnheader">Role tag</span> : null}
                <span role="columnheader" className="sr-only">
                  Remove
                </span>
              </>,
              'head',
              'pb-1 text-meta font-semibold text-[var(--color-text-secondary)]',
            )}

            {lines.map((line, index) => {
              const info = line.ingredientId ? ingredientInfo(line.ingredientId) : undefined;
              const name = info?.name ?? `ingredient ${index + 1}`;
              const ownsSizes = line.ingredientId !== '' && firstLineOf.get(line.ingredientId) === line.key;
              return row(
                <>
                  <span role="cell">
                    <select
                      aria-label={`Ingredient ${index + 1}`}
                      value={line.ingredientId}
                      onChange={(event) => setLine(line.key, { ingredientId: event.target.value })}
                      className={CELL_SELECT_CLASS}
                    >
                      <option value="">Choose ingredient...</option>
                      {ingredientOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </span>
                  <span role="cell">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      aria-label={`${sizes.length > 0 ? 'Regular amount' : 'Amount'} of ${name}`}
                      value={line.qty}
                      onChange={(event) => setLine(line.key, { qty: event.target.value })}
                      className={CELL_INPUT_CLASS}
                    />
                  </span>
                  {sizes.map((key) =>
                    ownsSizes ? (
                      <span key={key} role="cell">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`${STANDARD_SIZE_NAMES[key]} amount of ${name}`}
                          placeholder={String(baseTotals.get(line.ingredientId) ?? 0)}
                          value={sizeDrafts[key].amounts[line.ingredientId] ?? ''}
                          onChange={(event) =>
                            onSizeChange(key, {
                              amounts: { ...sizeDrafts[key].amounts, [line.ingredientId]: event.target.value },
                            })
                          }
                          className={CELL_INPUT_CLASS}
                        />
                      </span>
                    ) : (
                      blank(key)
                    ),
                  )}
                  {showRoleTag ? (
                    <span role="cell">
                      <input
                        aria-label={`Role tag of ${name}`}
                        value={line.roleTag}
                        onChange={(event) => setLine(line.key, { roleTag: event.target.value })}
                        className={CELL_INPUT_CLASS}
                      />
                    </span>
                  ) : null}
                  <span role="cell">
                    <Button
                      variant="danger"
                      aria-label={`Remove recipe ingredient ${index + 1}`}
                      onClick={() => onLinesChange((prev) => prev.filter((r) => r.key !== line.key))}
                    >
                      <Trash size={18} weight="regular" aria-hidden="true" />
                    </Button>
                  </span>
                </>,
                line.key,
              );
            })}

            {sizes.length > 0
              ? row(
                  <>
                    <span role="rowheader" className="text-body font-semibold">
                      Extra price (Rp)
                    </span>
                    <span role="cell" className="px-2.5 text-body tabular-nums">
                      0
                    </span>
                    {sizes.map((key) => (
                      <span key={key} role="cell">
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={`${STANDARD_SIZE_NAMES[key]} extra price`}
                          placeholder="0"
                          value={formatRupiahInput(sizeDrafts[key].priceDeltaRp)}
                          onChange={(event) => onSizeChange(key, { priceDeltaRp: cleanRupiahInput(event.target.value) })}
                          className={CELL_INPUT_CLASS}
                        />
                      </span>
                    ))}
                    {showRoleTag ? blank('role') : null}
                    {blank('remove')}
                  </>,
                  'extra',
                  'border-t border-[var(--color-border-divider)] pt-2',
                )
              : null}

            {(showSummary
              ? ([
                ['price', priceLabel, (c: (typeof summary)[number]) => formatRupiah(c.price), ''],
                ['cost', 'Cost of goods', (c: (typeof summary)[number]) => formatRupiah(c.cost), ''],
                [
                  'margin',
                  'Margin',
                  (c: (typeof summary)[number]) =>
                    c.price > 0 ? formatPct(Math.round(((c.price - c.cost) / c.price) * 10000) / 100) : '-',
                  'font-bold',
                ],
              ] as const)
              : []
            ).map(([key, label, show, weight], rowIndex) =>
              row(
                <>
                  <span role="rowheader" className="text-body font-semibold">
                    {label}
                  </span>
                  {summary.map((column) => {
                    const negative = key === 'margin' && column.price > 0 && column.cost > column.price;
                    const good = key === 'margin' && !negative && column.price > 0;
                    return (
                      <span
                        key={column.key}
                        role="cell"
                        className={[
                          'px-2.5 text-body tabular-nums',
                          weight,
                          negative ? 'text-[var(--color-destructive-text)]' : '',
                          good ? 'text-[var(--color-status-online-text)]' : '',
                        ].join(' ')}
                      >
                        {show(column)}
                      </span>
                    );
                  })}
                  {showRoleTag ? blank('role') : null}
                  {blank('remove')}
                </>,
                key,
                rowIndex === 0 ? 'mt-1 border-t border-[var(--color-border-divider)] pt-2' : 'py-0.5',
              ),
            )}
          </div>
          {sizes.length > 0 ? (
            <p className="pt-2 text-meta text-[var(--color-text-secondary)]">
              Leave a size box empty to use the Regular amount. 0 leaves the ingredient out of that size.
            </p>
          ) : null}
        </div>
      )}
      <Button
        variant="secondary"
        onClick={() =>
          onLinesChange((prev) => [
            ...prev,
            { key: `br-${Date.now()}-${prev.length}`, ingredientId: '', qty: '', roleTag: '' },
          ])
        }
      >
        <Plus size={16} weight="regular" aria-hidden="true" />
        <span>Add ingredient</span>
      </Button>
    </div>
  );
}
