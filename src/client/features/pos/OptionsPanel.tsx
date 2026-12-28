import { useEffect, useRef } from 'react';
import { Warning, X } from '@phosphor-icons/react';
import type { DeliveryChannelCode, OrderType } from '../../../shared/types';
import { formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import type { PosCartItem } from './CartPanel';
import type { NormalizedPosProduct } from './CatalogPanel';
import { StationPlaceholderIcon } from './ProductCard';
import {
  useVariantComboForm,
  VariantComboForm,
  type VariantComboSelectionResult,
} from './VariantComboForm';

export interface OptionsPanelProps {
  product: NormalizedPosProduct;
  productsById: Map<string, NormalizedPosProduct>;
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  channelMarkupPct: number;
  /** A cart line to edit in place (Save changes); without one the panel adds a new line. */
  existingItem?: PosCartItem | null;
  onClose: () => void;
  onSave: (result: VariantComboSelectionResult) => void;
}

/**
 * The cashier's options panel: a white card at the top of the menu-grid column, above the grid,
 * for a menu with options. It is a region, not a dialog, so the grid, the cart and the barcode
 * scanner keep working under it. Header (photo, name, base price, close), the options form in its
 * own scroll, then the confirm button. Focus moves to the name on open; Escape inside closes it.
 * From lg it keeps to 60% of the column's height; below lg the column grows with the page, so
 * the same cap is taken from the viewport.
 */
export function OptionsPanel(props: OptionsPanelProps) {
  // Another menu or another cart line starts from its own picks; the same one keeps them, even
  // when a catalog refresh hands over new objects.
  return (
    <OptionsPanelCard
      key={`${props.product.id}:${props.existingItem?.lineId ?? 'new'}`}
      {...props}
    />
  );
}

function OptionsPanelCard({
  product,
  productsById,
  orderType,
  deliveryChannel,
  channelMarkupPct,
  existingItem = null,
  onClose,
  onSave,
}: OptionsPanelProps) {
  const form = useVariantComboForm({
    product,
    productsById,
    orderType,
    deliveryChannel,
    channelMarkupPct,
    existingItem,
  });
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const validationError = form.validationErrors[0] ?? null;
  const actionLabel = existingItem ? 'Save changes' : 'Add to cart';

  return (
    <section
      role="region"
      aria-label={`Options for ${product.name}`}
      data-options-panel=""
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
      className="flex max-h-[60vh] shrink-0 flex-col overflow-hidden rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] lg:max-h-[60%]"
    >
      <div className="flex shrink-0 items-start gap-3 p-3">
        {product.imageUrl ? (
          <img
            src={product.imageUrl}
            alt=""
            width={80}
            height={80}
            className="h-20 w-20 shrink-0 rounded-[var(--radius-md)] object-cover"
          />
        ) : (
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)]">
            <StationPlaceholderIcon
              station={product.station}
              isCombo={product.productType === 'COMBO'}
            />
          </div>
        )}
        <div className="min-w-0 flex-1 self-center">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="line-clamp-2 break-words text-[1.125rem] font-bold leading-snug text-[var(--color-text-primary)]"
          >
            {product.name}
          </h2>
          <p className="mt-0.5 text-[0.9375rem] font-semibold tabular-nums text-[var(--color-text-primary)]">
            {formatRupiah(form.baseUnitPriceRp)}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close options"
          onClick={onClose}
          className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
        >
          <X size={22} weight="bold" aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 overflow-y-auto px-4 pb-4 pt-1">
        <VariantComboForm form={form} />
      </div>

      <div className="shrink-0 space-y-2 border-t border-[var(--color-border-divider)] p-3">
        {validationError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
          >
            <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{validationError}</span>
          </div>
        ) : null}
        <Button
          variant="primary"
          fullWidth
          disabled={!form.canSubmit}
          onClick={() => {
            const result = form.buildResult();
            if (result) onSave(result);
          }}
        >
          {`${actionLabel} • ${formatRupiah(form.itemTotalRp)}`}
        </Button>
      </div>
    </section>
  );
}
