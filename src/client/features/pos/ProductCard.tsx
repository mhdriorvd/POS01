import type { ReactNode } from 'react';
import { Coffee, ForkKnife, Package, Plus, Star } from '@phosphor-icons/react';
import type { Station } from '../../../shared/types';
import { formatRupiah } from '../../lib/format';
import type { NormalizedPosProduct } from './CatalogPanel';
import { useLongPress } from './useLongPress';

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

const noop = () => {};

/** Why the star is locked while the tablet has no connection (the list lives on the server). */
export const FAVORITES_OFFLINE_TITLE = 'Favorites need a connection';

export interface ProductCardProps {
  product: NormalizedPosProduct;
  displayPriceRp: number;
  inCartQty: number;
  compact: boolean;
  index: number;
  temperatureTag: string | null;
  onSelect: () => void;
  /** Press and hold. Without it the card is a plain tap target. */
  onLongPress?: () => void;
  /** Star toggle. Without it the card shows no star. */
  onToggleFavorite?: () => void;
  /** The star shows its state but cannot be changed (offline). */
  favoriteDisabled?: boolean;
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

/**
 * The favorite toggle: a 48px tap target at the card's top-right corner holding a 32px white chip
 * with an ink star, outline when off and filled when on. It is a sibling of the card button, never
 * inside it, so tapping or holding it cannot add the menu or open its options.
 */
function FavoriteStar({
  name,
  isFavorite,
  disabled,
  compact,
  onToggle,
}: {
  name: string;
  isFavorite: boolean;
  disabled: boolean;
  compact: boolean;
  onToggle: () => void;
}) {
  const label = isFavorite ? `Remove ${name} from favorites` : `Add ${name} to favorites`;
  return (
    <button
      type="button"
      aria-pressed={isFavorite}
      aria-label={label}
      title={disabled ? FAVORITES_OFFLINE_TITLE : label}
      disabled={disabled}
      onClick={onToggle}
      className={`pressable absolute inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-full disabled:opacity-60 ${
        // Photo cards: the 48px area starts at the photo's corner, so the chip sits 8px inside it.
        compact ? 'right-0 top-0' : 'right-3 top-3'
      }`}
    >
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-surface)] text-[var(--color-text-primary)] shadow-[var(--shadow-raised)]">
        <Star size={18} weight={isFavorite ? 'fill' : 'regular'} aria-hidden="true" />
      </span>
    </button>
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
 * Price, the default temperature tag, then the decorative + at the right edge. The photo card
 * keeps this on one line so the tag never makes the card taller. The price and the + never
 * shrink; the tag does (it truncates, the full text is in its title), so a long tag or a long
 * price cannot push the row out of a narrow card. The compact card is only 136px wide at its
 * minimum, where price, tag and + cannot share a line, so it may wrap instead.
 */
function PriceRow({
  priceRp,
  tag,
  canAdd,
  wrap,
  badge,
}: {
  priceRp: number;
  tag: string | null;
  canAdd: boolean;
  wrap: boolean;
  badge?: ReactNode;
}) {
  return (
    <div
      className={`flex items-center gap-x-1 ${wrap ? 'flex-wrap gap-y-1.5' : 'flex-nowrap'}`}
    >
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
      {badge}
      {canAdd ? (
        <span
          aria-hidden="true"
          className="ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-surface-active)] text-[var(--color-accent)]"
        >
          <Plus size={18} weight="bold" />
        </span>
      ) : null}
    </div>
  );
}

/**
 * A menu card. The card button holds no other button: the + is a visual cue, not a control, and the
 * favorite star sits beside the card button in the same wrapper. Tapping the card adds the menu with
 * its defaults (decided by the caller); pressing and holding hands over to `onLongPress` (the
 * caller opens the options).
 */
export function ProductCard({
  product,
  displayPriceRp,
  inCartQty,
  compact,
  index,
  temperatureTag,
  onSelect,
  onLongPress,
  onToggleFavorite,
  favoriteDisabled = false,
}: ProductCardProps) {
  const isInCart = inCartQty > 0;
  const isCombo = product.productType === 'COMBO';
  const tag = temperatureTag?.trim() || null;
  // Without a handler a hold would still swallow the click, so the card stays a plain tap target.
  const longPress = useLongPress({
    onLongPress: onLongPress ?? noop,
    enabled: product.isAvailable && onLongPress !== undefined,
  });

  return (
    <div className="relative h-full">
      <button
        type="button"
        disabled={!product.isAvailable}
        onClick={onSelect}
        {...longPress}
        className={`pressable relative flex h-full w-full select-none flex-col rounded-[var(--radius-lg)] p-3 text-left shadow-[var(--shadow-card)] [-webkit-touch-callout:none] ${
          isInCart
            ? 'bg-[var(--color-surface-active)] ring-2 ring-[var(--color-accent)]'
            : 'bg-[var(--color-surface)] hover:bg-[var(--color-surface-receipt)]'
        } disabled:opacity-90`}
      >
        {compact ? (
          <div className="flex flex-1 flex-col justify-between gap-2">
            {/* pr-8 keeps the name clear of the star's 32px chip at the corner. */}
            <span className="line-clamp-2 pr-8 text-[0.875rem] font-semibold leading-snug text-[var(--color-text-primary)]">
              {product.name}
            </span>
            <PriceRow
              priceRp={displayPriceRp}
              tag={tag}
              canAdd={product.isAvailable}
              wrap
              badge={
                <>
                  {!product.isAvailable ? (
                    <span className="inline-flex rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-[0.8125rem] font-bold text-[var(--color-on-ink)]">
                      Sold out
                    </span>
                  ) : isCombo ? (
                    <ComboBadge className="inline-flex" />
                  ) : null}
                  {isInCart ? <InCartBadge qty={inCartQty} className="shrink-0" /> : null}
                </>
              }
            />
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
                  <StationPlaceholderIcon station={product.station} isCombo={isCombo} />
                </div>
              )}

              {/* Top left: the star owns the photo's top-right corner. */}
              {isInCart ? <InCartBadge qty={inCartQty} className="absolute left-2 top-2" /> : null}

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
              <PriceRow priceRp={displayPriceRp} tag={tag} canAdd={product.isAvailable} wrap={false} />
            </div>
          </>
        )}
      </button>

      {onToggleFavorite ? (
        <FavoriteStar
          name={product.name}
          isFavorite={product.isFavorite}
          disabled={favoriteDisabled}
          compact={compact}
          onToggle={onToggleFavorite}
        />
      ) : null}
    </div>
  );
}
