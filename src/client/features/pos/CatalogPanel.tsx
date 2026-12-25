import { GridFour, MagnifyingGlass, Plus, SquaresFour, Star, X } from '@phosphor-icons/react';
import { resolveUnitPriceRp } from '../../../shared/pricing';
import type {
  DeliveryChannelCode,
  OrderType,
  ProductType,
  Station,
} from '../../../shared/types';
import type { ComboItemDto, VariantGroupDto } from '../../lib/api';
import { countLabel } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { StateView } from '../../components/ui/StateView';
import { ProductCard } from './ProductCard';
import { resolveTemperatureTag } from './posCatalog';

/** Selection value of the Favorites chip. It sits beside the category ids, which are never this. */
export const FAVORITES_CATEGORY_ID = 'favorites';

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
  /** Starred for the outlet: the menu also lists under the Favorites category. */
  isFavorite: boolean;
}

export interface CatalogPanelProps {
  categories: NormalizedPosCategory[];
  products: NormalizedPosProduct[];
  totalActiveProductCount: number;
  /** A category id, `FAVORITES_CATEGORY_ID`, or null for every menu. */
  selectedCategoryId: string | null;
  onSelectCategory: (categoryId: string | null) => void;
  /** The Favorites chip shows only while at least one menu of the catalog is a favorite. */
  showFavoritesChip: boolean;
  onToggleFavorite: (product: NormalizedPosProduct) => void;
  /** Stars cannot change while offline: the list lives on the server. */
  favoritesDisabled: boolean;
  /** The search field sits at the right end of the category row. */
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onClearSearch: () => void;
  compactGrid: boolean;
  onToggleCompactGrid: () => void;
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  channelMarkupPct: number;
  qtyByProductId: Map<string, number>;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  isOwner: boolean;
  onOpenAdmin: () => void;
  onOpenCustomItem: () => void;
  onSelectProduct: (product: NormalizedPosProduct) => void;
  onLongPressProduct: (product: NormalizedPosProduct) => void;
}

export function CatalogPanel({
  categories,
  products,
  totalActiveProductCount,
  selectedCategoryId,
  onSelectCategory,
  showFavoritesChip,
  onToggleFavorite,
  favoritesDisabled,
  searchQuery,
  onSearchChange,
  onClearSearch,
  compactGrid,
  onToggleCompactGrid,
  orderType,
  deliveryChannel,
  channelMarkupPct,
  qtyByProductId,
  loading,
  error,
  onRetry,
  isOwner,
  onOpenAdmin,
  onOpenCustomItem,
  onSelectProduct,
  onLongPressProduct,
}: CatalogPanelProps) {
  const trimmedQuery = searchQuery.trim();
  const hasSearchOrFilter = trimmedQuery.length > 0 || selectedCategoryId !== null;

  // Columns follow the panel width (auto-fill), not the viewport. The photo minimum is 176px
  // (spec allows 160-180): wide enough for price + Iced tag + the + on one line, and still 4
  // columns at 1280 when a vertical scrollbar takes about 15px.
  const gridClasses = compactGrid
    ? 'grid gap-3 grid-cols-[repeat(auto-fill,minmax(136px,1fr))]'
    : 'grid gap-3 grid-cols-[repeat(auto-fill,minmax(176px,1fr))]';

  const favoritesSelected = selectedCategoryId === FAVORITES_CATEGORY_ID;
  const selectedCategory = categories.find((category) => category.id === selectedCategoryId);
  const sectionTitle =
    trimmedQuery.length > 0
      ? 'Search results'
      : favoritesSelected
        ? 'Favorites'
        : (selectedCategory?.name ?? 'All menus');

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-5 pt-3 focus:outline-none"
    >
      {/* Category row: swipeable pills on the left at their natural width (right fade, zero < > arrows,
          AUD-10), the search field filling all the width that is left, never under 200px. Below md the
          search drops to its own full-width row. With nothing selected every menu shows; tapping the
          active chip again clears the selection. */}
      <div
        data-category-row
        className="flex flex-col gap-2 md:flex-row md:items-start md:gap-3"
      >
        <div className="relative min-w-0">
          <div
            role="group"
            aria-label="Menu categories"
            className="flex items-center gap-2 overflow-x-auto pb-1 pr-6"
          >
            {showFavoritesChip ? (
              <button
                type="button"
                aria-pressed={favoritesSelected}
                onClick={() => onSelectCategory(favoritesSelected ? null : FAVORITES_CATEGORY_ID)}
                className={`${CHIP_CLASS} inline-flex items-center gap-1.5 ${chipTone(favoritesSelected)}`}
              >
                <Star size={16} weight="fill" aria-hidden="true" />
                <span>Favorites</span>
              </button>
            ) : null}
            {categories.map((category) => {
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

        <div className="relative flex w-full items-center md:w-auto md:min-w-[200px] md:flex-1">
          <label htmlFor="pos-search" className="sr-only">
            Search menu or scan a barcode
          </label>
          <MagnifyingGlass
            size={20}
            weight="regular"
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 text-[var(--color-text-secondary)]"
          />
          <input
            id="pos-search"
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search menu…"
            autoComplete="off"
            className={`min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] pl-11 ${
              searchQuery.length > 0 ? 'pr-12' : 'pr-3.5'
            } text-[1rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]`}
          />
          {searchQuery.length > 0 ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onSearchChange('')}
              className="pressable absolute right-0 inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              <X size={18} weight="bold" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Section title with the item count, Custom item and the grid density toggle (AUD-10) */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <h2 className="min-w-0 truncate text-[1rem] font-bold text-[var(--color-text-primary)]">
          {sectionTitle}
        </h2>
        {loading || error ? null : (
          <span className="shrink-0 text-[0.8125rem] font-medium text-[var(--color-text-muted)]">
            · {countLabel(products.length, 'item')}
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button
            variant="secondary"
            onClick={onOpenCustomItem}
            className="shrink-0 whitespace-nowrap"
          >
            <Plus size={18} weight="bold" aria-hidden="true" />
            <span>Custom item</span>
          </Button>

          <button
            type="button"
            aria-pressed={compactGrid}
            aria-label={compactGrid ? 'Switch to the photo grid' : 'Switch to the compact grid'}
            title={compactGrid ? 'Photo grid' : 'Compact grid'}
            onClick={onToggleCompactGrid}
            className={`pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] ${
              compactGrid
                ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]'
                : 'bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]'
            }`}
          >
            {compactGrid ? (
              <GridFour size={22} weight="fill" aria-hidden="true" />
            ) : (
              <SquaresFour size={22} weight="regular" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Product Grid or UI States. p-1 with -m-1 gives the in-cart ring and card shadow room
          inside the scroll container (it clips at its padding box) without moving the grid. */}
      <div className="-m-1 min-h-0 flex-1 overflow-y-auto p-1">
        {loading ? (
          <div role="status" aria-live="polite" className="space-y-3">
            <p className="text-[0.875rem] font-medium text-[var(--color-text-secondary)]">
              Loading menu...
            </p>
            <div className={gridClasses} aria-hidden="true">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-3 shadow-[var(--shadow-card)]"
                >
                  {compactGrid ? null : (
                    <div className="aspect-[4/3] w-full rounded-[var(--radius-sm)] bg-[var(--color-surface-subtle)]" />
                  )}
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
        ) : products.length === 0 && hasSearchOrFilter ? (
          <div className="space-y-3 rounded-[var(--radius-lg)] bg-[var(--color-surface)] px-6 py-8 text-center shadow-[var(--shadow-card)]">
            <p className="text-[1rem] font-semibold text-[var(--color-text-primary)]">
              {trimmedQuery.length > 0
                ? `No menu matches "${trimmedQuery}".`
                : 'No menus in this category yet.'}
            </p>
            <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
              Try another keyword, reset the filter, or add it as a custom item.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button
                variant="secondary"
                onClick={() => {
                  onClearSearch();
                  onSelectCategory(null);
                }}
              >
                Reset search
              </Button>
              <Button variant="secondary" onClick={onOpenCustomItem}>
                <Plus size={18} weight="bold" aria-hidden="true" />
                <span>Custom item</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className={gridClasses}>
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
                compact={compactGrid}
                index={index}
                temperatureTag={resolveTemperatureTag(product)}
                onSelect={() => onSelectProduct(product)}
                onLongPress={() => onLongPressProduct(product)}
                onToggleFavorite={() => onToggleFavorite(product)}
                favoriteDisabled={favoritesDisabled}
              />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
