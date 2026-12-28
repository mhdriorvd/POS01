import type { ReactNode } from 'react';
import { resolveUnitPriceRp } from '../../../shared/pricing';
import type {
  DeliveryChannelCode,
  OrderType,
  ProductHighlight,
  ProductType,
  Station,
} from '../../../shared/types';
import type { ComboItemDto, VariantGroupDto } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { StateView } from '../../components/ui/StateView';
import { CategoryColumn } from './CategoryColumn';
import { ProductCard } from './ProductCard';
import {
  resolveTemperatureTag,
  type CategoryColumnModel,
  type HighlightChip,
} from './posCatalog';

// Columns follow the panel width (auto-fill), not the viewport. The photo minimum is 176px
// (spec allows 160-180): wide enough for price + Iced tag + the + on one line. At 1280 the
// 208px category column and the cart leave room for 3 columns, at 1920 for 6; at 1024 (chip
// row, no column) for 3.
const GRID_CLASS = 'grid gap-3 grid-cols-[repeat(auto-fill,minmax(176px,1fr))]';

const CHIP_CLASS =
  'pressable min-h-[48px] shrink-0 whitespace-nowrap rounded-[var(--radius-pill)] px-4 text-[0.875rem]';
const chipTone = (isSelected: boolean) =>
  isSelected
    ? 'bg-[var(--color-accent)] font-semibold text-[var(--color-on-accent)]'
    : 'bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]';

export interface NormalizedPosCategory {
  id: string;
  name: string;
  sortOrder: number;
}

export interface NormalizedPosProduct {
  id: string;
  categoryId: string | null;
  sku: string;
  barcode: string | null;
  name: string;
  description: string;
  imageUrl: string | null;
  productType: ProductType;
  station: Station;
  priceRp: number;
  isAvailable: boolean;
  manualAvailableOverride: boolean;
  unavailableVariantIds: string[];
  channelPrices: Partial<Record<DeliveryChannelCode, number>>;
  channelOverrides: Partial<Record<DeliveryChannelCode, number>>;
  variantGroups: VariantGroupDto[];
  comboItems: ComboItemDto[];
  sortOrder: number;
  /** The owner's menu label: the menu also lists under that label's chip. */
  highlight: ProductHighlight | null;
}

export interface CatalogPanelProps {
  categories: NormalizedPosCategory[];
  products: NormalizedPosProduct[];
  totalActiveProductCount: number;
  /** A category id, a label chip id (`HIGHLIGHT_CHIPS`), or null for every menu. */
  selectedCategoryId: string | null;
  onSelectCategory: (categoryId: string | null) => void;
  /** The label chips to show before the categories: only those with at least one menu. */
  highlightChips: readonly HighlightChip[];
  /** The xl+ category column: the same labels and categories as tiles, grouped. */
  categoryColumn: CategoryColumnModel;
  /** The top bar's search query, already applied to `products`; the empty state names it. */
  searchQuery: string;
  onClearSearch: () => void;
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  channelMarkupPct: number;
  qtyByProductId: Map<string, number>;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  isOwner: boolean;
  onOpenAdmin: () => void;
  /** A card tap, with the card so a panel it opens can hand focus back to it. */
  onSelectProduct: (product: NormalizedPosProduct, card: HTMLButtonElement) => void;
  /** The options panel, when open: first in the grid column, above the chip row and the grid. */
  optionsPanel?: ReactNode;
}

export function CatalogPanel({
  categories,
  products,
  totalActiveProductCount,
  selectedCategoryId,
  onSelectCategory,
  highlightChips,
  categoryColumn,
  searchQuery,
  onClearSearch,
  orderType,
  deliveryChannel,
  channelMarkupPct,
  qtyByProductId,
  loading,
  error,
  onRetry,
  isOwner,
  onOpenAdmin,
  onSelectProduct,
  optionsPanel = null,
}: CatalogPanelProps) {
  const trimmedQuery = searchQuery.trim();

  return (
    <main
      id="main-content"
      tabIndex={-1}
      aria-label="Menus"
      className="flex min-h-0 min-w-0 flex-1 flex-col focus:outline-none xl:flex-row"
    >
      {/* xl and wider: the category column left of the grid. */}
      <CategoryColumn
        model={categoryColumn}
        selectedId={selectedCategoryId}
        onSelect={onSelectCategory}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-4 pb-5 pt-3">
        {/* A menu with options opens its panel here, at the top of the column: it keeps to
            max-h-[60%] of the column with its own scroll, and the grid below keeps scrolling. */}
        {optionsPanel}

        {/* Below xl the chip row stands in for the column, on the same selection: label chips first,
            then the categories, at their natural width, swiping sideways under a right fade when
            they overflow (zero < > arrows, AUD-10). The search lives in the top bar. With nothing
            selected every menu shows; tapping the active chip again clears the selection. */}
        <div className="relative min-w-0 xl:hidden">
          <div
            role="group"
            aria-label="Menu categories"
            className="flex items-center gap-2 overflow-x-auto pb-1 pr-6"
          >
            {[
              ...highlightChips.map((chip) => ({ id: chip.id, name: chip.label })),
              ...categories,
            ].map((category) => {
              const isSelected = selectedCategoryId === category.id;
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectCategory(isSelected ? null : category.id)}
                  className={`${CHIP_CLASS} ${chipTone(isSelected)}`}
                >
                  {category.name}
                </button>
              );
            })}
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-[var(--color-canvas)] to-transparent"
          />
        </div>

        {/* Product Grid or UI States. p-1 with -m-1 gives the in-cart ring and card shadow room
            inside the scroll container (it clips at its padding box) without moving the grid. */}
        <div className="-m-1 min-h-0 flex-1 overflow-y-auto p-1">
          {loading ? (
            <div role="status" aria-live="polite" className="space-y-3">
              <p className="text-[0.875rem] font-medium text-[var(--color-text-secondary)]">
                Loading menu...
              </p>
              <div className={GRID_CLASS} aria-hidden="true">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-3 shadow-[var(--shadow-card)]"
                  >
                    <div className="aspect-[4/3] w-full rounded-[var(--radius-sm)] bg-[var(--color-surface-subtle)]" />
                    <div className="mt-2.5 h-4 w-3/4 rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)]" />
                    <div className="mt-2 h-4 w-1/2 rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)]" />
                  </div>
                ))}
              </div>
            </div>
          ) : error ? (
            <StateView
              status="error"
              title="Couldn't load the menu from the server."
              description={error}
              actionLabel="Try again"
              onAction={onRetry}
            />
          ) : totalActiveProductCount === 0 ? (
            <StateView
              status="empty"
              title="No active menus yet. Add menus in Admin to start selling."
              actionLabel={isOwner ? 'Open Admin' : undefined}
              onAction={isOwner ? onOpenAdmin : undefined}
            />
          ) : products.length === 0 ? (
            <div className="space-y-3 rounded-[var(--radius-lg)] bg-[var(--color-surface)] px-6 py-8 text-center shadow-[var(--shadow-card)]">
              <p className="text-[1rem] font-semibold text-[var(--color-text-primary)]">
                {trimmedQuery.length > 0
                  ? `No menus match "${trimmedQuery}".`
                  : 'No menus in this category yet.'}
              </p>
              {trimmedQuery.length > 0 ? (
                <Button variant="secondary" onClick={onClearSearch}>
                  Clear search
                </Button>
              ) : null}
            </div>
          ) : (
            <div className={GRID_CLASS}>
              {products.map((product, index) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  displayPriceRp={resolveUnitPriceRp(
                    product,
                    orderType,
                    deliveryChannel ?? undefined,
                    channelMarkupPct,
                  )}
                  inCartQty={qtyByProductId.get(product.id) ?? 0}
                  index={index}
                  temperatureTag={resolveTemperatureTag(product)}
                  onSelect={(card) => onSelectProduct(product, card)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
