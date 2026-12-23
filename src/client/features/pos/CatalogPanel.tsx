import {
  Coffee,
  ForkKnife,
  GridFour,
  MagnifyingGlass,
  Package,
  Plus,
  SquaresFour,
  X,
} from '@phosphor-icons/react';
import { resolveUnitPriceRp } from '../../../shared/pricing';
import type {
  DeliveryChannelCode,
  OrderType,
  ProductType,
  Station,
} from '../../../shared/types';
import type { ComboItemDto, VariantGroupDto } from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { StateView } from '../../components/ui/StateView';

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
}

export interface CatalogPanelProps {
  categories: NormalizedPosCategory[];
  products: NormalizedPosProduct[];
  totalActiveProductCount: number;
  selectedCategoryId: string | null;
  onSelectCategory: (categoryId: string | null) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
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
}

function ProductPlaceholderIcon({ product }: { product: NormalizedPosProduct }) {
  if (product.productType === 'COMBO') {
    return <Package size={28} weight="regular" aria-hidden="true" className="text-[var(--color-text-secondary)]" />;
  }
  if (product.station === 'KITCHEN') {
    return <ForkKnife size={28} weight="regular" aria-hidden="true" className="text-[var(--color-text-secondary)]" />;
  }
  return <Coffee size={28} weight="regular" aria-hidden="true" className="text-[var(--color-text-secondary)]" />;
}

export function CatalogPanel({
  categories,
  products,
  totalActiveProductCount,
  selectedCategoryId,
  onSelectCategory,
  searchQuery,
  onSearchChange,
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
}: CatalogPanelProps) {
  const trimmedQuery = searchQuery.trim();
  const hasSearchOrFilter = trimmedQuery.length > 0 || selectedCategoryId !== null;

  const gridClasses = compactGrid
    ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5'
    : 'grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4';

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-5 pt-3 focus:outline-none"
    >
      {/* Utility bar: permanent search + Item custom + Grid density toggle (AUD-05, AUD-10) */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex min-w-[200px] flex-1 items-center">
          <label htmlFor="pos-search" className="sr-only">
            Cari menu atau pindai barcode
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
            placeholder="Cari menu atau pindai barcode..."
            autoComplete="off"
            className={`min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] pl-11 ${
              searchQuery.length > 0 ? 'pr-12' : 'pr-3.5'
            } text-[1rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]`}
          />
          {searchQuery.length > 0 ? (
            <button
              type="button"
              aria-label="Hapus pencarian"
              onClick={() => onSearchChange('')}
              className="pressable absolute right-0 inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              <X size={18} weight="bold" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <Button
          variant="secondary"
          onClick={onOpenCustomItem}
          className="shrink-0 whitespace-nowrap"
        >
          <Plus size={18} weight="bold" aria-hidden="true" />
          <span>Item custom</span>
        </Button>

        <button
          type="button"
          aria-pressed={compactGrid}
          aria-label={
            compactGrid
              ? 'Beralih ke grid foto 4 kolom'
              : 'Beralih ke grid ringkas 5 kolom'
          }
          title={compactGrid ? 'Grid foto 4 kolom' : 'Grid ringkas 5 kolom'}
          onClick={onToggleCompactGrid}
          className={`pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-control)] ${
            compactGrid
              ? 'bg-[var(--color-nav-active)] text-[var(--color-on-nav-active)]'
              : 'bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
          }`}
        >
          {compactGrid ? (
            <GridFour size={22} weight="fill" aria-hidden="true" />
          ) : (
            <SquaresFour size={22} weight="regular" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Swipeable category pills with right fade, zero < > arrows (AUD-10) */}
      <div className="relative">
        <div
          role="tablist"
          aria-label="Kategori menu"
          className="flex items-center gap-2 overflow-x-auto pb-1 pr-6"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategoryId === null}
            onClick={() => onSelectCategory(null)}
            className={`pressable min-h-[48px] shrink-0 whitespace-nowrap rounded-[var(--radius-md)] px-4 text-[0.875rem] ${
              selectedCategoryId === null
                ? 'border border-transparent bg-[var(--color-nav-active)] font-semibold text-[var(--color-on-nav-active)]'
                : 'border border-[var(--color-border-control)] bg-[var(--color-surface)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
            }`}
          >
            Semua
          </button>
          {categories.map((category) => {
            const isSelected = selectedCategoryId === category.id;
            return (
              <button
                key={category.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onSelectCategory(category.id)}
                className={`pressable min-h-[48px] shrink-0 whitespace-nowrap rounded-[var(--radius-md)] px-4 text-[0.875rem] ${
                  isSelected
                    ? 'border border-transparent bg-[var(--color-nav-active)] font-semibold text-[var(--color-on-nav-active)]'
                    : 'border border-[var(--color-border-control)] bg-[var(--color-surface)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                }`}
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

      {/* Product Grid or UI States */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {loading ? (
          <div role="status" aria-live="polite" className="space-y-3">
            <p className="text-[0.875rem] font-medium text-[var(--color-text-secondary)]">
              Memuat daftar menu...
            </p>
            <div className={gridClasses} aria-hidden="true">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-3"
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
            title="Daftar menu gagal dimuat dari server."
            description={error}
            actionLabel="Coba lagi"
            onAction={onRetry}
          />
        ) : totalActiveProductCount === 0 ? (
          <StateView
            status="empty"
            title="Belum ada menu aktif. Tambah menu di Admin untuk mulai bertransaksi."
            actionLabel={isOwner ? 'Buka Admin' : undefined}
            onAction={isOwner ? onOpenAdmin : undefined}
          />
        ) : products.length === 0 && hasSearchOrFilter ? (
          <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-6 py-8 text-center">
            <p className="text-[1rem] font-semibold text-[var(--color-text-primary)]">
              {trimmedQuery.length > 0
                ? `Menu "${trimmedQuery}" tidak ditemukan.`
                : 'Belum ada menu pada kategori ini.'}
            </p>
            <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
              Coba kata kunci lain, reset filter, atau tambahkan sebagai item custom.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button
                variant="secondary"
                onClick={() => {
                  onSearchChange('');
                  onSelectCategory(null);
                }}
              >
                Reset pencarian
              </Button>
              <Button variant="secondary" onClick={onOpenCustomItem}>
                <Plus size={18} weight="bold" aria-hidden="true" />
                <span>Item custom</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className={gridClasses}>
            {products.map((product, index) => {
              const inCartQty = qtyByProductId.get(product.id) ?? 0;
              const isInCart = inCartQty > 0;
              const displayPriceRp = resolveUnitPriceRp(
                product,
                orderType,
                deliveryChannel ?? undefined,
                channelMarkupPct,
              );

              return (
                <button
                  key={product.id}
                  type="button"
                  disabled={!product.isAvailable}
                  onClick={() => onSelectProduct(product)}
                  className={`pressable relative flex h-full w-full flex-col rounded-[var(--radius-md)] p-3 text-left ${
                    isInCart
                      ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)]'
                      : 'border border-[var(--color-border-control)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-receipt)]'
                  } disabled:opacity-90`}
                >
                  {compactGrid ? (
                    <div className="flex flex-1 flex-col justify-between gap-2">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[0.9375rem] font-semibold leading-snug text-[var(--color-text-primary)]">
                          {product.name}
                        </span>
                        {isInCart ? (
                          <span
                            aria-label={`${inCartQty} di keranjang`}
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent-pay)] text-[0.8125rem] font-bold tabular-nums text-[var(--color-on-accent-pay)]"
                          >
                            {inCartQty}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-[0.9375rem] font-bold tabular-nums text-[var(--color-accent-pay)]">
                          {formatRupiah(displayPriceRp)}
                        </span>
                        {!product.isAvailable ? (
                          <span className="inline-flex rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-[0.8125rem] font-bold text-[#FFFFFF]">
                            Habis
                          </span>
                        ) : product.productType === 'COMBO' ? (
                          <span className="inline-flex rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
                            Paket
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[var(--radius-sm)] bg-[var(--color-surface-subtle)]">
                        {product.imageUrl ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            width={320}
                            height={240}
                            loading={index < 4 ? 'eager' : 'lazy'}
                            fetchPriority={index === 0 ? 'high' : undefined}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            <ProductPlaceholderIcon product={product} />
                          </div>
                        )}

                        {isInCart ? (
                          <span
                            aria-label={`${inCartQty} di keranjang`}
                            className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-accent-pay)] text-[0.8125rem] font-bold tabular-nums text-[var(--color-on-accent-pay)]"
                          >
                            {inCartQty}
                          </span>
                        ) : null}

                        {!product.isAvailable ? (
                          <div className="absolute inset-0 flex items-center justify-center bg-[var(--color-scrim-solid)]">
                            <span className="text-[0.9375rem] font-bold text-[#FFFFFF]">
                              Habis
                            </span>
                          </div>
                        ) : null}
                      </div>

                      <div className="mt-2.5 flex flex-1 flex-col justify-between gap-1.5">
                        <div className="flex items-start justify-between gap-1.5">
                          <span className="text-[0.9375rem] font-semibold leading-snug text-[var(--color-text-primary)]">
                            {product.name}
                          </span>
                          {product.productType === 'COMBO' ? (
                            <span className="shrink-0 rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
                              Paket
                            </span>
                          ) : null}
                        </div>
                        <span className="text-[0.9375rem] font-bold tabular-nums text-[var(--color-accent-pay)]">
                          {formatRupiah(displayPriceRp)}
                        </span>
                      </div>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
