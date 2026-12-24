import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CaretDown,
  DotsThree,
  Minus,
  NotePencil,
  PencilSimple,
  Plus,
  QrCode,
  Tag,
  Trash,
  Tray,
  User,
  FloppyDisk,
  Table,
  Warning,
} from '@phosphor-icons/react';
import {
  calculateLineTotalRp,
  type OrderPricingResult,
  type OrderTaxRuleInput,
} from '../../../shared/pricing';
import type { DeliveryChannelCode, OrderType, Station } from '../../../shared/types';
import { formatPct, type TableDto } from '../../lib/api';
import { countLabel, formatRupiah } from '../../lib/format';

export interface SelectedCartVariant {
  groupId: string;
  groupName: string;
  variantId: string;
  name: string;
  priceDeltaRp: number;
}

export interface SelectedComboComponent {
  componentProductId: string;
  componentName: string;
  variantIds: string[];
  variantLabels: string[];
  priceDeltaRp: number;
}

export interface PosCartItem {
  lineId: string;
  productId: string | null;
  isCustom: boolean;
  name: string;
  sku: string | null;
  station: Station;
  baseUnitPriceRp: number;
  unitPriceRp: number;
  qty: number;
  selectedVariants: SelectedCartVariant[];
  comboSelections: SelectedComboComponent[];
  variantsDeltaRp: number;
  notes: string;
}

export interface NormalizedDeliveryChannel {
  code: DeliveryChannelCode;
  name: string;
  defaultMarkupPct: number;
  commissionPct: number;
}

export interface CartPanelProps {
  orderType: OrderType;
  onOrderTypeChange: (nextType: OrderType) => void;
  deliveryChannel: DeliveryChannelCode | null;
  onDeliveryChannelChange: (nextChannel: DeliveryChannelCode) => void;
  deliveryChannels: NormalizedDeliveryChannel[];
  externalOrderRef: string;
  onExternalOrderRefChange: (value: string) => void;
  selectedTable: TableDto | null;
  onOpenTablePicker: () => void;
  /** Dine-in needs a table before payment (only when the outlet has active tables). */
  tableRequired?: boolean;
  customerName: string;
  onOpenCustomerModal: () => void;
  orderNumberLabel: string;
  orderNotes: string;
  onOpenOrderNotes: () => void;
  onOpenDrafts: () => void;
  onRequestClearCart: () => void;
  items: PosCartItem[];
  onDecrementQty: (lineId: string) => void;
  onIncrementQty: (lineId: string) => void;
  onOpenQtyNumpad: (item: PosCartItem) => void;
  onEditItem: (item: PosCartItem) => void;
  onDeleteItem: (lineId: string) => void;
  totals: OrderPricingResult;
  taxRule: OrderTaxRuleInput;
  appliedCouponCode: string | null;
  appliedCouponMinSubtotalRp?: number | null;
  isCouponBelowMinimum?: boolean;
  onOpenCoupon: () => void;
  onSaveDraft: () => void;
  savingDraft?: boolean;
  onOpenQrTable: () => void;
  onOpenCheckout: () => void;
}

/** One compact line of options for a cart row: variants, then combo contents. */
export function describeCartItemDetail(item: PosCartItem): string {
  const parts: string[] = [];
  if (item.selectedVariants.length > 0) {
    parts.push(item.selectedVariants.map((variant) => variant.name).join(', '));
  }
  if (item.comboSelections.length > 0) {
    parts.push(
      `Includes: ${item.comboSelections
        .map((comp) =>
          comp.variantLabels.length > 0
            ? `${comp.componentName} (${comp.variantLabels.join(', ')})`
            : comp.componentName,
        )
        .join(', ')}`,
    );
  }
  return parts.join(' · ');
}

const ORDER_TYPE_TABS: { value: OrderType; label: string }[] = [
  { value: 'DINE_IN', label: 'Dine in' },
  { value: 'TAKEAWAY', label: 'Takeaway' },
  { value: 'DELIVERY', label: 'Delivery' },
];

export function CartPanel({
  orderType,
  onOrderTypeChange,
  deliveryChannel,
  onDeliveryChannelChange,
  deliveryChannels,
  externalOrderRef,
  onExternalOrderRefChange,
  selectedTable,
  onOpenTablePicker,
  tableRequired = false,
  customerName,
  onOpenCustomerModal,
  orderNumberLabel,
  orderNotes,
  onOpenOrderNotes,
  onOpenDrafts,
  onRequestClearCart,
  items,
  onDecrementQty,
  onIncrementQty,
  onOpenQtyNumpad,
  onEditItem,
  onDeleteItem,
  totals,
  taxRule,
  appliedCouponCode,
  appliedCouponMinSubtotalRp = null,
  isCouponBelowMinimum = false,
  onOpenCoupon,
  onSaveDraft,
  savingDraft = false,
  onOpenQrTable,
  onOpenCheckout,
}: CartPanelProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  const totalQty = items.reduce((sum, item) => sum + item.qty, 0);
  const showTableWarning = tableRequired && items.length > 0;

  const updateScrollCue = useCallback(() => {
    const el = listRef.current;
    if (!el) {
      setHasMoreBelow(false);
      return;
    }
    setHasMoreBelow(el.scrollHeight > el.clientHeight && el.scrollTop + el.clientHeight < el.scrollHeight - 4);
  }, []);

  useEffect(() => {
    updateScrollCue();
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      updateScrollCue();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [items, updateScrollCue]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  return (
    <aside
      aria-label="Order cart"
      className="flex w-full shrink-0 flex-col border-t border-[var(--color-border-divider)] bg-[var(--color-surface)] lg:h-screen lg:w-[36%] lg:min-w-[360px] lg:max-w-[440px] lg:border-l lg:border-t-0"
    >
      {/* 1. Segmented Order Type (AUD-04) */}
      <div className="border-b border-[var(--color-border-divider)] px-4 pb-2.5 pt-3">
        <div
          role="tablist"
          aria-label="Order type"
          className="grid grid-cols-3 gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1"
        >
          {ORDER_TYPE_TABS.map((tab) => {
            const isSelected = orderType === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onOrderTypeChange(tab.value)}
                className={`pressable min-h-[48px] rounded-[var(--radius-sm)] px-2 text-[0.875rem] leading-tight ${
                  isSelected
                    ? 'border border-[var(--color-border-control)] bg-[var(--color-surface)] font-bold text-[var(--color-text-primary)]'
                    : 'border border-transparent bg-transparent font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* 2. Dynamic Context Strip (AUD-04) */}
        <div className="mt-2.5 flex min-h-[48px] items-center gap-2">
          {orderType === 'DINE_IN' ? (
            <>
              <button
                type="button"
                onClick={onOpenTablePicker}
                aria-describedby={showTableWarning ? 'pos-table-required-hint' : undefined}
                className={`pressable inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border px-3 text-[0.875rem] font-semibold ${
                  selectedTable
                    ? 'border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                    : showTableWarning
                      ? 'border-2 border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                      : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                }`}
              >
                {showTableWarning ? (
                  <Warning size={18} weight="fill" aria-hidden="true" className="shrink-0" />
                ) : (
                  <Table size={18} weight="regular" aria-hidden="true" className="shrink-0" />
                )}
                <span className="truncate">
                  {selectedTable ? selectedTable.label : 'Choose table'}
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenCustomerModal}
                className="pressable inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <User size={18} weight="regular" aria-hidden="true" className="shrink-0" />
                <span className="truncate">
                  {customerName.trim().length > 0 ? customerName : 'Customer'}
                </span>
              </button>
            </>
          ) : null}

          {orderType === 'TAKEAWAY' ? (
            <button
              type="button"
              onClick={onOpenCustomerModal}
              className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              <User size={18} weight="regular" aria-hidden="true" className="shrink-0" />
              <span className="truncate">
                {customerName.trim().length > 0 ? customerName : 'Name / queue no.'}
              </span>
            </button>
          ) : null}

          {orderType === 'DELIVERY' ? (
            <>
              <div className="min-w-0 flex-1">
                <label htmlFor="pos-delivery-channel" className="sr-only">
                  Delivery channel
                </label>
                <select
                  id="pos-delivery-channel"
                  aria-label="Delivery channel"
                  value={deliveryChannel ?? ''}
                  onChange={(event) =>
                    onDeliveryChannelChange(event.target.value as DeliveryChannelCode)
                  }
                  className="min-h-[48px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
                >
                  {deliveryChannels.map((channel) => (
                    <option key={channel.code} value={channel.code}>
                      {channel.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0 flex-1">
                <label htmlFor="pos-external-ref" className="sr-only">
                  External order number
                </label>
                <input
                  id="pos-external-ref"
                  type="text"
                  value={externalOrderRef}
                  onChange={(event) => onExternalOrderRefChange(event.target.value)}
                  placeholder="Order no..."
                  className="min-h-[48px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]"
                />
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* 3. Sub-header order metadata & overflow options */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border-divider)] px-4 py-2">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h2 className="truncate text-[1rem] font-semibold text-[var(--color-text-primary)]">
            {orderNumberLabel}
          </h2>
          <span
            aria-live="polite"
            aria-atomic="true"
            className="whitespace-nowrap text-[0.875rem] font-medium tabular-nums text-[var(--color-text-secondary)]"
          >
            {countLabel(totalQty, 'item')} in cart
          </span>
        </div>

        <div ref={menuContainerRef} className="relative">
          <button
            type="button"
            aria-label="Order options"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <DotsThree size={22} weight="bold" aria-hidden="true" />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              aria-label="Order options"
              className="absolute right-0 top-full z-20 mt-1.5 w-56 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] p-1.5 shadow-[var(--shadow-modal)]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenOrderNotes();
                }}
                className="flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <NotePencil size={18} weight="regular" aria-hidden="true" />
                <span>Order note</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenDrafts();
                }}
                className="flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <FloppyDisk size={18} weight="regular" aria-hidden="true" />
                <span>Saved drafts</span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={items.length === 0}
                onClick={() => {
                  setMenuOpen(false);
                  onRequestClearCart();
                }}
                className="flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-[0.875rem] font-semibold text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg)] disabled:opacity-50"
              >
                <Trash size={18} weight="regular" aria-hidden="true" />
                <span>Clear cart</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Order-level note indicator */}
      {orderNotes.trim().length > 0 ? (
        <div className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-2 text-[0.8125rem] text-[var(--color-text-secondary)]">
          Order note: <span className="font-medium text-[var(--color-text-primary)]">{orderNotes}</span>
        </div>
      ) : null}

      {/* 4. Photo-free Cart Item List (AUD-06) */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={listRef}
          onScroll={updateScrollCue}
          className="min-h-0 flex-1 overflow-y-auto px-4"
        >
          {items.length === 0 ? (
            <div className="flex h-full min-h-[180px] flex-col items-center justify-center gap-2 py-8 text-center">
              <Tray size={32} weight="regular" aria-hidden="true" className="text-[var(--color-text-secondary)]" />
              <p className="max-w-[260px] text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
                The cart is empty. Tap a menu item on the left to start an order.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--color-border-divider)]">
              {items.map((item) => {
                const lineTotalRp = calculateLineTotalRp(
                  item.unitPriceRp,
                  item.variantsDeltaRp,
                  item.qty,
                );
                const detailText = describeCartItemDetail(item);
                const noteText = item.notes.trim();
                const isLastUnit = item.qty <= 1;
                return (
                  <li key={item.lineId} className="flex items-center gap-2 py-1.5">
                    {/* Name + options double as the edit target, so one row holds everything. */}
                    <button
                      type="button"
                      aria-label={`Edit ${item.name}`}
                      onClick={() => onEditItem(item)}
                      className="pressable -ml-1 flex min-h-[48px] min-w-0 flex-1 flex-col justify-center rounded-[var(--radius-sm)] px-1 text-left hover:bg-[var(--color-surface-subtle)]"
                    >
                      <span className="flex min-w-0 items-start gap-1">
                        <span className="line-clamp-2 break-words text-[0.9375rem] font-semibold leading-snug text-[var(--color-text-primary)]">
                          {item.name}
                        </span>
                        <PencilSimple
                          size={14}
                          weight="regular"
                          aria-hidden="true"
                          className="mt-1 shrink-0 text-[var(--color-text-secondary)]"
                        />
                      </span>
                      {detailText ? (
                        <span className="truncate text-[0.8125rem] leading-snug text-[var(--color-text-secondary)]">
                          {detailText}
                        </span>
                      ) : null}
                      {noteText.length > 0 ? (
                        <span className="truncate text-[0.8125rem] italic leading-snug text-[var(--color-text-secondary)]">
                          Note: {noteText}
                        </span>
                      ) : null}
                    </button>

                    {/* Steppers stay >= 48px (AUD-03); at qty 1 the minus becomes delete (undo toast follows). */}
                    <div className="flex shrink-0 items-center overflow-hidden rounded-[var(--radius-sm)] border border-[var(--color-border-control)]">
                      {isLastUnit ? (
                        <button
                          type="button"
                          aria-label={`Remove ${item.name}`}
                          onClick={() => onDeleteItem(item.lineId)}
                          className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)] hover:bg-[#FEE2E2]"
                        >
                          <Trash size={18} weight="regular" aria-hidden="true" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Decrease ${item.name} quantity`}
                          onClick={() => onDecrementQty(item.lineId)}
                          className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                        >
                          <Minus size={18} weight="bold" aria-hidden="true" />
                        </button>
                      )}

                      <button
                        type="button"
                        aria-label={`Change ${item.name} quantity`}
                        onClick={() => onOpenQtyNumpad(item)}
                        className="pressable inline-flex min-h-[48px] min-w-[40px] items-center justify-center border-x border-[var(--color-border-control)] bg-[var(--color-surface)] px-1.5 text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        {item.qty}
                      </button>

                      <button
                        type="button"
                        aria-label={`Increase ${item.name} quantity`}
                        onClick={() => onIncrementQty(item.lineId)}
                        className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        <Plus size={18} weight="bold" aria-hidden="true" />
                      </button>
                    </div>

                    <span className="w-[5.25rem] shrink-0 text-right text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(lineTotalRp)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {hasMoreBelow ? (
          <div
            aria-hidden="true"
            className="flex items-center justify-center gap-1 border-t border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] py-1.5 text-[0.8125rem] font-medium text-[var(--color-text-secondary)]"
          >
            <CaretDown size={14} weight="bold" />
            <span>Scroll to see more items</span>
          </div>
        ) : null}
      </div>

      {/* 5. Receipt-style Transparent Summary (AUD-12) */}
      <div className="border-t border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-2">
        <dl className="space-y-1 text-[0.8125rem]">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-[var(--color-text-secondary)]">Subtotal</dt>
            <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
              {formatRupiah(totals.subtotalRp)}
            </dd>
          </div>

          {totals.discountRp > 0 ? (
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--color-text-secondary)]">
                Discount{appliedCouponCode ? ` (${appliedCouponCode})` : ''}
              </dt>
              <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                -{formatRupiah(totals.discountRp)}
              </dd>
            </div>
          ) : null}

          {appliedCouponCode && isCouponBelowMinimum ? (
            <div
              role="status"
              className="flex items-start gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2.5 py-2 text-[0.8125rem] font-medium text-[var(--color-warning-text)]"
            >
              <Warning size={16} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>
                Coupon {appliedCouponCode} isn't active yet (min. spend{' '}
                {formatRupiah(appliedCouponMinSubtotalRp ?? 0)})
              </span>
            </div>
          ) : null}

          {totals.serviceChargeRp > 0 ? (
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--color-text-secondary)]">
                Service ({formatPct(taxRule.serviceChargePct)})
              </dt>
              <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(totals.serviceChargeRp)}
              </dd>
            </div>
          ) : null}

          {totals.taxRp > 0 ? (
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--color-text-secondary)]">
                PB1 tax ({formatPct(taxRule.taxPct)})
              </dt>
              <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(totals.taxRp)}
              </dd>
            </div>
          ) : null}

          <div
            aria-hidden="true"
            className="my-1.5 border-t border-dashed border-[var(--color-border-control)]"
          />

          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[1rem] font-bold text-[var(--color-text-primary)]">Total</dt>
            <dd className="text-[1.25rem] font-extrabold leading-tight tabular-nums text-[var(--color-text-primary)]">
              {formatRupiah(totals.totalRp)}
            </dd>
          </div>
        </dl>
      </div>

      {/* 6. Unified Footer with safe-area bottom >= 20px above safe-area-inset-bottom (AUD-01, AUD-02, AUD-08) */}
      <div className="space-y-2 border-t border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 pb-[calc(20px+env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-sticky)]">
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={onOpenCoupon}
            className={`pressable inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border px-2 text-[0.875rem] font-semibold ${
              appliedCouponCode && isCouponBelowMinimum
                ? 'border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                : appliedCouponCode
                  ? 'border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                  : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
            }`}
          >
            <Tag size={18} weight="regular" aria-hidden="true" />
            <span>Coupon</span>
          </button>

          <button
            type="button"
            disabled={items.length === 0 || savingDraft}
            onClick={onSaveDraft}
            className="pressable inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-2 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-60"
          >
            <FloppyDisk size={18} weight="regular" aria-hidden="true" />
            <span>{savingDraft ? 'Saving...' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenQrTable}
            className="pressable inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-2 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <QrCode size={18} weight="regular" aria-hidden="true" />
            <span>Table QR</span>
          </button>
        </div>

        {showTableWarning ? (
          <p id="pos-table-required-hint" className="sr-only">
            Dine-in orders need a table number.
          </p>
        ) : null}

        <button
          type="button"
          disabled={items.length === 0}
          aria-describedby={showTableWarning ? 'pos-table-required-hint' : undefined}
          onClick={showTableWarning ? onOpenTablePicker : onOpenCheckout}
          className="pressable inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-accent-pay)] px-5 text-[1.125rem] font-bold leading-tight tabular-nums text-[var(--color-on-accent-pay)] hover:bg-[var(--color-accent-pay-pressed)] active:bg-[var(--color-accent-pay-pressed)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {items.length === 0 ? (
            'Add a menu item first'
          ) : showTableWarning ? (
            <>
              <Table size={20} weight="bold" aria-hidden="true" className="shrink-0" />
              <span>Choose a table first</span>
            </>
          ) : (
            `Pay • ${formatRupiah(totals.totalRp)}`
          )}
        </button>
      </div>
    </aside>
  );
}
