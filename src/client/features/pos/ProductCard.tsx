import { Coffee, ForkKnife, Package } from '@phosphor-icons/react';
import type { Station } from '../../../shared/types';
import { formatRupiah } from '../../lib/format';
import type { NormalizedPosProduct } from './CatalogPanel';
import { hasNoPrice } from './posCatalog';

export interface StationPlaceholderIconProps {
  station: Station;
  isCombo?: boolean;
  size?: number;
}

/** Stand-in for a missing photo: a package for combos, a fork and knife for the kitchen, a cup otherwise. */
export function StationPlaceholderIcon({ station, isCombo = false, size = 28 }: StationPlaceholderIconProps) {
  const Icon = isCombo ? Package : station === 'KITCHEN' ? ForkKnife : Coffee;
  return (
    <Icon
      size={size}
      weight="regular"
      aria-hidden="true"
      className="text-[var(--color-text-secondary)]"
    />
  );
}

export interface ProductCardProps {
  product: NormalizedPosProduct;
  displayPriceRp: number;
  inCartQty: number;
  index: number;
  /** Gets the card itself, so a panel the tap opens can hand focus back to it. */
  onSelect: (card: HTMLButtonElement) => void;
}

function InCartBadge({ qty, className }: { qty: number; className: string }) {
  return (
    <span
      aria-label={`${qty} in cart`}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-accent)] text-meta font-bold tabular-nums text-[var(--color-on-accent)] ${className}`}
    >
      {qty}
    </span>
  );
}

function ComboBadge({ className }: { className: string }) {
  return (
    <span
      className={`rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-meta font-semibold text-[var(--color-text-primary)] ${className}`}
    >
      Combo
    </span>
  );
}

/**
 * A menu card: photo, name and price, nothing else. The card is the only button. Tapping calls
 * `onSelect`; the caller decides whether that adds the menu or opens its options.
 */
export function ProductCard({
  product,
  displayPriceRp,
  inCartQty,
  index,
  onSelect,
}: ProductCardProps) {
  const isInCart = inCartQty > 0;
  const isCombo = product.productType === 'COMBO';
  const noPrice = hasNoPrice(product);
  // Sold out wins: a menu with no stock and no price reads as sold out.
  const blockedLabel = !product.isAvailable ? 'Sold out' : noPrice ? 'No price' : null;

  return (
    <button
      type="button"
      disabled={blockedLabel !== null}
      onClick={(event) => onSelect(event.currentTarget)}
      // -webkit-touch-callout only reaches iOS; on Android a long touch on the photo opens the
      // image menu unless the contextmenu event is cancelled.
      onContextMenu={(event) => event.preventDefault()}
      className={`pressable relative flex h-full w-full select-none flex-col rounded-[var(--radius-lg)] p-3 text-left shadow-[var(--shadow-card)] [-webkit-touch-callout:none] ${
        isInCart
          ? 'bg-[var(--color-surface-active)] ring-2 ring-[var(--color-accent)]'
          : 'bg-[var(--color-surface)] hover:bg-[var(--color-surface-receipt)]'
      } disabled:opacity-90`}
    >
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
            <StationPlaceholderIcon station={product.station} isCombo={isCombo} />
          </div>
        )}

        {isInCart ? <InCartBadge qty={inCartQty} className="absolute right-2 top-2" /> : null}

        {blockedLabel ? (
          <div className="absolute inset-0 flex items-center justify-center bg-[var(--color-scrim-solid)]">
            <span className="text-lead font-bold text-[var(--color-on-ink)]">{blockedLabel}</span>
          </div>
        ) : null}
      </div>

      <div className="mt-2.5 flex flex-1 flex-col justify-between gap-1">
        <div className="flex items-start justify-between gap-1.5">
          <span className="line-clamp-2 text-body font-semibold leading-tight text-[var(--color-text-primary)]">
            {product.name}
          </span>
          {isCombo ? <ComboBadge className="shrink-0" /> : null}
        </div>
        {noPrice ? (
          <span className="text-meta font-semibold leading-tight text-[var(--color-text-secondary)]">
            Set the price in admin
          </span>
        ) : (
          <span className="whitespace-nowrap text-lead font-bold leading-tight tabular-nums text-[var(--color-text-primary)]">
            {formatRupiah(displayPriceRp)}
          </span>
        )}
      </div>
    </button>
  );
}
