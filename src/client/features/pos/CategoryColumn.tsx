import { useId } from 'react';
import type { CategoryColumnModel, CategoryColumnTile, CategoryGroupName } from './posCatalog';
import { StationPlaceholderIcon } from './ProductCard';

export interface CategoryColumnProps {
  model: CategoryColumnModel;
  /** A category id, a label chip id, or null for every menu (shared with the chip row). */
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

const TILE_CLASS =
  'pressable relative flex h-16 w-full select-none items-center gap-2 overflow-hidden rounded-[var(--radius-lg)] px-3 text-left [-webkit-touch-callout:none]';

/**
 * Active: solid accent, no photo. Photo: the dark scrim sits under the picture, so the white name
 * stays readable while the photo loads or if it fails. No photo: the soft fill with ink text.
 */
function tileTone(isSelected: boolean, hasPhoto: boolean): string {
  if (isSelected) return 'bg-[var(--color-accent)] text-[var(--color-on-accent)]';
  if (hasPhoto) return 'bg-[var(--color-scrim-solid)] text-[var(--color-on-ink)]';
  return 'bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]';
}

function GroupIcon({ group }: { group: CategoryGroupName }) {
  return (
    <StationPlaceholderIcon
      station={group === 'Drinks' ? 'BAR' : 'KITCHEN'}
      isCombo={group === 'Bundles'}
      size={24}
    />
  );
}

function Tile({
  tile,
  isSelected,
  onSelect,
  isAll = false,
}: {
  tile: CategoryColumnTile;
  isSelected: boolean;
  onSelect: (id: string | null) => void;
  /** The All tile selects every menu (null); any other tile toggles back to All when tapped again. */
  isAll?: boolean;
}) {
  const hasPhoto = tile.imageUrl !== null;
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      onClick={() => onSelect(isAll || isSelected ? null : tile.id)}
      // Same as the menu cards: a long touch on the photo must not open Android's image menu.
      onContextMenu={(event) => event.preventDefault()}
      className={`${TILE_CLASS} ${tileTone(isSelected, hasPhoto)}`}
    >
      {hasPhoto && !isSelected ? (
        <>
          <img
            src={tile.imageUrl ?? undefined}
            alt=""
            width={184}
            height={64}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover"
          />
          <span aria-hidden="true" className="absolute inset-0 bg-[var(--color-overlay-photo)]" />
        </>
      ) : null}
      <span
        title={tile.name}
        className="relative min-w-0 flex-1 truncate text-lead font-semibold leading-tight"
      >
        {tile.name}
      </span>
      {!hasPhoto && !isSelected ? (
        <span className="inline-flex shrink-0">
          <GroupIcon group={tile.group} />
        </span>
      ) : null}
    </button>
  );
}

function TileGroup({
  name,
  tiles,
  selectedId,
  onSelect,
}: {
  name: CategoryGroupName;
  tiles: CategoryColumnTile[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2">
      <p
        id={labelId}
        className="px-1 text-meta font-semibold leading-5 text-[var(--color-text-secondary)]"
      >
        {name}
      </p>
      {tiles.map((tile) => (
        <Tile key={tile.id} tile={tile} isSelected={selectedId === tile.id} onSelect={onSelect} />
      ))}
    </div>
  );
}

/**
 * The category column at xl (1280px) and wider: the All tile on top (every menu, Best Seller, New
 * Menu, Drinks, Food in that order; owner's call 2026-12-30), then the label tiles, then the
 * categories under the Drinks, Food and Bundles headings. Below xl it is hidden and the chip row in the catalog takes its
 * place on the same selection (at 1024-1279 the 208px column would leave the grid only two
 * columns). Tapping the active tile goes back to All.
 */
export function CategoryColumn({ model, selectedId, onSelect }: CategoryColumnProps) {
  // While the menu loads, after a load error, or with no menus there is nothing to pick: no empty
  // 208px panel, the grid column (and its state view) takes the width.
  if (model.labelTiles.length === 0 && model.groups.length === 0) {
    return null;
  }
  return (
    <div className="hidden w-[208px] shrink-0 overflow-y-auto border-r border-[var(--color-border-divider)] bg-[var(--color-surface)] xl:block">
      <div role="group" aria-label="Menu categories" className="flex flex-col gap-4 p-3">
        {model.allTile ? (
          <Tile tile={model.allTile} isSelected={selectedId === null} onSelect={onSelect} isAll />
        ) : null}
        {model.labelTiles.length > 0 ? (
          <div className="flex flex-col gap-2">
            {model.labelTiles.map((tile) => (
              <Tile key={tile.id} tile={tile} isSelected={selectedId === tile.id} onSelect={onSelect} />
            ))}
          </div>
        ) : null}
        {model.groups.map((group) => (
          <TileGroup
            key={group.name}
            name={group.name}
            tiles={group.tiles}
            selectedId={selectedId}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}
