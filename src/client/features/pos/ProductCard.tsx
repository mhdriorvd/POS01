import { Coffee, ForkKnife, Package, Plus } from '@phosphor-icons/react';
import type { Station } from '../../../shared/types';
import { formatRupiah } from '../../lib/format';
import type { NormalizedPosProduct } from './CatalogPanel';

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
  temperatureTag: string | null;
  /** Gets the card itself, so a panel the tap opens can hand focus back to it. */
  onSelect: (card: HTMLButtonElement) => void;
}

function InCartBadge({ qty, className }: { qty: number; className: string }) {
  return (
    <span
      aria-label={`${qty} in cart`}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-accent)] text-[0.8125rem] font-bold tabular-nums text-[var(--color-on-accent)] ${className}`}
    >
      {qty}
    </span>
  );
}

function ComboBadge({ className }: { className: string }) {
  return (
    <span
      className={`rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-primary)] ${className}`}
    >
      Combo
    </span>
  );
}

/**
 * Price, the default temperature tag, then the decorative + at the right edge, on one line so
 * the tag never makes the card taller. The price and the + never shrink; the tag does (it
 * truncates, the full text is in its title), so a long tag or a long price cannot push the row
 * out of a narrow card. On an in-cart card (tint fill) the + turns solid accent: a tint circle
 * would vanish into the tinted card.
 */
function PriceRow({
  priceRp,
  tag,
  canAdd,
  isInCart,
}: {
  priceRp: number;
  tag: string | null;
  canAdd: boolean;
  isInCart: boolean;
}) {
  return (
    <div className="flex flex-nowrap items-center gap-x-1">
      <span className="shrink-0 whitespace-nowrap text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)]">
        {formatRupiah(priceRp)}
      </span>
      {tag ? (
        <span
          title={tag}
          className="min-w-0 truncate rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.75rem] font-semibold text-[var(--color-text-primary)]"
        >
          {tag}
        </span>
      ) : null}
      {canAdd ? (
        <span
          aria-hidden="true"
          className={`ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
            isInCart
              ? 'bg-[var(--color-accent)] text-[var(--color-on-accent)]'
              : 'bg-[var(--color-surface-active)] text-[var(--color-accent)]'
          }`}
        >
          <Plus size={18} weight="bold" />
        </span>
      ) : null}
    </div>
  );
}

/**
 * A menu card. The card is the only button: the + is a visual cue, not a control, so a nested
 * button never appears. Tapping calls `onSelect`; the caller decides whether that adds the menu or
 * opens its options.
 */
export function ProductCard({
  product,
  displayPriceRp,
  inCartQty,
  index,
  temperatureTag,
  onSelect,
}: ProductCardProps) {
  const isInCart = inCartQty > 0;
  const isCombo = product.productType === 'COMBO';
  const tag = temperatureTag?.trim() || null;

  return (
    <button
      type="button"
      disabled={!product.isAvailable}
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

        {!product.isAvailable ? (
          <div className="absolute inset-0 flex items-center justify-center bg-[var(--color-scrim-solid)]">
            <span className="text-[0.9375rem] font-bold text-[var(--color-on-ink)]">Sold out</span>
          </div>
        ) : null}
      </div>

      <div className="mt-2.5 flex flex-1 flex-col justify-between gap-2">
        <div className="flex items-start justify-between gap-1.5">
          <span className="line-clamp-2 text-[0.875rem] font-semibold leading-snug text-[var(--color-text-primary)]">
            {product.name}
          </span>
          {isCombo ? <ComboBadge className="shrink-0" /> : null}
        </div>
        <PriceRow priceRp={displayPriceRp} tag={tag} canAdd={product.isAvailable} isInCart={isInCart} />
      </div>
    </button>
  );
}
