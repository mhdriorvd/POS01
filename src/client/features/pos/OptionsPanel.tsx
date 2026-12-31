import { useRef } from 'react';
import { Warning, X } from '@phosphor-icons/react';
import type { DeliveryChannelCode, OrderType } from '../../../shared/types';
import { formatRupiah } from '../../lib/format';
import { OptionsFooter } from '../../components/ui/OptionsFooter';
import { MODAL_BASE_Z_INDEX, useModalDialog } from '../../components/ui/Modal';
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
 * The cashier's options popup for a menu with options: a modal dialog in the middle of the screen
 * over a dimmed page. Header (photo, name, description, base price, close), the options form in
 * its own scroll (groups side by side from 36rem of width), then the quantity and confirm button
 * pinned to the bottom. Focus moves to the name on open and stays in the popup; Escape, X or a tap
 * on the dimmed page closes it without adding, and the page puts focus back on the card or ✎ that
 * opened it. The barcode scanner pauses while it is open, as it does for every dialog.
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
  const dialogRef = useRef<HTMLDivElement>(null);
  // The page owns where focus goes after closing (the card can be gone or sold out by then).
  const layer = useModalDialog(true, dialogRef, onClose, {
    initialFocusRef: headingRef,
    restoreFocus: false,
  });

  const validationError = form.validationErrors[0] ?? null;
  const actionLabel = existingItem ? 'Save changes' : 'Add to cart';

  return (
    <div
      className="fixed inset-0 flex items-center justify-center p-4"
      style={{ zIndex: MODAL_BASE_Z_INDEX + layer }}
      role="presentation"
    >
      <div className="fixed inset-0 bg-[var(--color-overlay)]" aria-hidden="true" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Options for ${product.name}`}
        tabIndex={-1}
        data-options-panel=""
        className="relative z-10 flex max-h-[calc(100vh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] shadow-[var(--shadow-modal)] focus:outline-none"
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
              className="line-clamp-2 break-words text-title font-bold leading-snug text-[var(--color-text-primary)]"
            >
              {product.name}
            </h2>
            {product.description.trim() ? (
              <p className="mt-0.5 line-clamp-2 text-meta leading-snug text-[var(--color-text-secondary)]">
                {product.description}
              </p>
            ) : null}
            <p className="mt-0.5 text-lead font-semibold tabular-nums text-[var(--color-text-primary)]">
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

        <div className="@container min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-1">
          <VariantComboForm form={form} />
        </div>

        <div className="shrink-0 border-t border-[var(--color-border-divider)] p-3">
          <OptionsFooter
            qty={form.qty}
            onQtyChange={form.setQty}
            max={999}
            buttonVariant="primary"
            label={`${actionLabel} • ${formatRupiah(form.itemTotalRp)}`}
            disabled={!form.canSubmit}
            onSubmit={() => {
              const result = form.buildResult();
              if (result) onSave(result);
            }}
            alert={
              validationError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3 text-body font-semibold text-[var(--color-destructive-text)]"
                >
                  <Warning size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span>{validationError}</span>
                </div>
              ) : undefined
            }
          />
        </div>
      </div>
    </div>
  );
}
