import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CaretDown,
  DotsThree,
  Files,
  FloppyDisk,
  Hash,
  Moped,
  NotePencil,
  QrCode,
  Tag,
  Trash,
  Tray,
  User,
  Warning,
  X,
} from '@phosphor-icons/react';
import type { OrderPricingResult, OrderTaxRuleInput } from '../../../shared/pricing';
import type {
  DeliveryChannelCode,
  OrderType,
  PaymentMethod,
  Station,
} from '../../../shared/types';
import { standLabel } from '../../../shared/stands';
import { formatPct } from '../../lib/api';
import { countLabel, formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { CartItemRow } from './CartItemRow';
import { COUNT_BADGE_BASE_CLASS } from './countBadge';
import { PaymentMethodTiles } from './PaymentMethodTiles';

export interface SelectedCartVariant {
  groupId: string;
  groupName: string;
  variantId: string;
  name: string;
  priceDeltaRp: number;
  /** A default pick (or the No ice Hot forces); the Bill summary leaves it out. See `markQuietPicks`. */
  isQuiet?: boolean;
}

export interface SelectedComboComponent {
  componentProductId: string;
  componentName: string;
  /** How many of this component one combo holds; the Bill prefixes `{n}x ` above one. */
  qty?: number;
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
  selectedStand: number | null;
  onOpenStandPicker: () => void;
  /** Dine-in needs a stand number before payment. */
  standRequired?: boolean;
  customerName: string;
  onOpenCustomerModal: () => void;
  orderNumberLabel: string;
  orderNotes: string;
  onOpenOrderNotes: () => void;
  onRequestClearCart: () => void;
  items: PosCartItem[];
  /**
   * The catalog combos' component quantities (combo product id, then component product id), for a
   * line that stored none. A menu that left the catalog is missing here.
   */
  comboComponentQtysByProductId?: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** The catalog menus' photos by product id, shown small on each Bill line. */
  productImageById?: ReadonlyMap<string, string | null>;
  onDecrementQty: (lineId: string) => void;
  onIncrementQty: (lineId: string) => void;
  onOpenQtyNumpad: (item: PosCartItem) => void;
  onEditItem: (item: PosCartItem, editButton: HTMLButtonElement) => void;
  onDeleteItem: (lineId: string) => void;
  totals: OrderPricingResult;
  taxRule: OrderTaxRuleInput;
  appliedCouponCode: string | null;
  appliedCouponMinSubtotalRp?: number | null;
  isCouponBelowMinimum?: boolean;
  onOpenCoupon: () => void;
  onRemoveCoupon: () => void;
  /** Every method on offer for this order; the tiles show the default first. */
  paymentMethods: PaymentMethod[];
  selectedPaymentMethod: PaymentMethod;
  isOnline: boolean;
  onSelectPaymentMethod: (method: PaymentMethod) => void;
  onSaveDraft: () => void;
  savingDraft?: boolean;
  /** Saved drafts waiting to be resumed: the badge on Drafts. */
  draftCount?: number;
  onOpenDrafts: () => void;
  onOpenQrTable: () => void;
  onOpenCheckout: () => void;
}

/**
 * A button drawn as a text field: the customer name, stand and coupon pickers open a modal, but read
 * and look like the inputs around them, so they carry the input border (`data-input-field` tells the
 * theme guard). Warning swaps the border and fill for the warning pair.
 */
const FIELD_BASE =
  'pressable inline-flex min-h-[48px] min-w-0 items-center gap-1.5 rounded-[var(--radius-md)] border px-2.5 text-left text-body';

/** The icon inside a real select or input: where the field buttons draw theirs (1px border + 10px). */
const INPUT_ICON_CLASS =
  'pointer-events-none absolute left-[11px] top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]';

function fieldClass(warning: boolean): string {
  return `${FIELD_BASE} ${
    warning
      ? 'border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
      : 'border-[var(--color-border-input)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-receipt)]'
  }`;
}

/** The text inside a field: ink once filled, the pale placeholder token while empty. */
function fieldTextClass(filled: boolean, warning: boolean): string {
  if (warning) return 'min-w-0 truncate font-semibold';
  return `min-w-0 truncate ${
    filled
      ? 'font-semibold text-[var(--color-text-primary)]'
      : 'text-[var(--color-text-muted)]'
  }`;
}

/**
 * Drafts and the order menu in the Bill header: 48x48 ghost icons named in `aria-label` (and
 * `title`). Only Save keeps its word; History moved to the top bar (2026-12-29).
 */
const HEADER_ICON_BUTTON_CLASS =
  'pressable relative inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]';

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
  selectedStand,
  onOpenStandPicker,
  standRequired = false,
  customerName,
  onOpenCustomerModal,
  orderNumberLabel,
  orderNotes,
  onOpenOrderNotes,
  onRequestClearCart,
  items,
  comboComponentQtysByProductId,
  productImageById,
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
  onRemoveCoupon,
  paymentMethods,
  selectedPaymentMethod,
  isOnline,
  onSelectPaymentMethod,
  onSaveDraft,
  savingDraft = false,
  draftCount = 0,
  onOpenDrafts,
  onOpenQrTable,
  onOpenCheckout,
}: CartPanelProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const [hasMoreAbove, setHasMoreAbove] = useState(false);
  // Folded to start; the cashier's choice then holds through cart changes (state, not derived).
  const [priceDetailsOpen, setPriceDetailsOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  const totalQty = items.reduce((sum, item) => sum + item.qty, 0);
  const showStandWarning = standRequired && items.length > 0;
  const saveDisabled = items.length === 0 || savingDraft;
  const draftsName = draftCount > 0 ? `Drafts (${draftCount})` : 'Drafts';

  const updateScrollCue = useCallback(() => {
    const el = listRef.current;
    if (!el) {
      setHasMoreBelow(false);
      setHasMoreAbove(false);
      return;
    }
    setHasMoreBelow(el.scrollHeight > el.clientHeight && el.scrollTop + el.clientHeight < el.scrollHeight - 4);
    setHasMoreAbove(el.scrollTop > 4);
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
    // The lines can grow (a note, a longer name) while the items and the list box stay the same.
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild);
    }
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

  const couponBelowMinimum = Boolean(appliedCouponCode && isCouponBelowMinimum);
  const isEmpty = items.length === 0;
  // Only lines can overflow: the empty state never shows the hint.
  const showScrollHint = !isEmpty && hasMoreBelow;

  return (
    <aside
      aria-label="Order cart"
      className="flex w-full shrink-0 flex-col border-t border-[var(--color-border-divider)] bg-[var(--color-surface)] lg:min-h-0 lg:w-[31.5%] lg:min-w-[360px] lg:max-w-[440px] lg:border-l lg:border-t-0"
    >
      <div className="border-b border-[var(--color-border-divider)] px-4 pb-3 pt-2">
        {/* 1. Header: title over the pale item count, then Save, Drafts and the order menu */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-col">
            <h2 className="truncate text-lead font-bold leading-tight text-[var(--color-text-primary)]">
              {orderNumberLabel}
            </h2>
            <span
              aria-live="polite"
              aria-atomic="true"
              className="whitespace-nowrap text-meta font-normal leading-tight tabular-nums text-[var(--color-text-muted)]"
            >
              {countLabel(totalQty, 'item')}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {/* Disabled, Save drops its fill and goes pale so the header's one live action is clear;
                the 48px target stays. */}
            <Button
              variant={saveDisabled ? 'ghost' : 'secondary'}
              disabled={saveDisabled}
              onClick={onSaveDraft}
              className={`min-w-[48px] gap-1.5! whitespace-nowrap px-3! text-meta! ${
                saveDisabled
                  ? 'text-[var(--color-text-muted)]! opacity-100! hover:bg-transparent!'
                  : ''
              }`}
            >
              <FloppyDisk size={18} weight="regular" aria-hidden="true" />
              <span>{savingDraft ? 'Saving...' : 'Save'}</span>
            </Button>

            <button
              type="button"
              aria-label={draftsName}
              title={draftsName}
              onClick={onOpenDrafts}
              className={HEADER_ICON_BUTTON_CLASS}
            >
              <span className="relative inline-flex">
                <Files size={22} weight="regular" aria-hidden="true" />
                {draftCount > 0 ? (
                  <span
                    aria-hidden="true"
                    className={`${COUNT_BADGE_BASE_CLASS} -right-2.5 -top-2`}
                  >
                    {draftCount}
                  </span>
                ) : null}
              </span>
            </button>

            <div ref={menuContainerRef} className="relative">
              <button
                type="button"
                aria-label="Order options"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((prev) => !prev)}
                className={HEADER_ICON_BUTTON_CLASS}
              >
                <DotsThree size={22} weight="bold" aria-hidden="true" />
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  aria-label="Order options"
                  className="absolute right-0 top-full z-20 mt-1.5 w-56 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-1.5 shadow-[var(--shadow-modal)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenOrderNotes();
                    }}
                    className="flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                  >
                    <NotePencil size={18} weight="regular" aria-hidden="true" />
                    <span>Order note</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenQrTable();
                    }}
                    className="flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                  >
                    <QrCode size={18} weight="regular" aria-hidden="true" />
                    <span>Table QR</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={items.length === 0}
                    onClick={() => {
                      setMenuOpen(false);
                      onRequestClearCart();
                    }}
                    className="flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-body font-semibold text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg)] disabled:opacity-50"
                  >
                    <Trash size={18} weight="regular" aria-hidden="true" />
                    <span>Clear cart</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* 2. Order type (AUD-04) */}
        <div
          role="tablist"
          aria-label="Order type"
          className="mt-1 grid grid-cols-3 gap-2 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1"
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
                className={`pressable min-h-[48px] rounded-[var(--radius-sm)] px-2 text-body leading-tight ${
                  isSelected
                    ? 'bg-[var(--color-surface)] font-bold text-[var(--color-text-primary)] shadow-[var(--shadow-raised)]'
                    : 'bg-transparent font-normal text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* 3. Customer: name and stand as input-style fields, or the delivery channel and order number */}
        <div className="mt-2.5 flex min-h-[48px] items-center gap-2">
          {orderType === 'DINE_IN' || orderType === 'TAKEAWAY' ? (
            <button
              type="button"
              data-input-field
              onClick={onOpenCustomerModal}
              className={`${fieldClass(false)} flex-[6]`}
            >
              <User size={18} weight="regular" aria-hidden="true" className="shrink-0" />
              <span className={fieldTextClass(customerName.trim().length > 0, false)}>
                {customerName.trim().length > 0 ? customerName : 'Name / queue no.'}
              </span>
            </button>
          ) : null}

          {orderType === 'DINE_IN' ? (
            <button
              type="button"
              data-input-field
              onClick={onOpenStandPicker}
              aria-describedby={showStandWarning ? 'pos-stand-required-hint' : undefined}
              className={`${fieldClass(showStandWarning)} flex-[5]`}
            >
              {showStandWarning ? (
                <Warning size={18} weight="fill" aria-hidden="true" className="shrink-0" />
              ) : (
                <Hash size={18} weight="regular" aria-hidden="true" className="shrink-0" />
              )}
              <span className={fieldTextClass(selectedStand !== null, showStandWarning)}>
                {selectedStand !== null ? standLabel(selectedStand) : 'Stand no.'}
              </span>
            </button>
          ) : null}

          {orderType === 'DELIVERY' ? (
            <>
              <div className="relative min-w-0 flex-1">
                <label htmlFor="pos-delivery-channel" className="sr-only">
                  Delivery channel
                </label>
                <Moped size={18} weight="regular" aria-hidden="true" className={INPUT_ICON_CLASS} />
                <select
                  id="pos-delivery-channel"
                  aria-label="Delivery channel"
                  value={deliveryChannel ?? ''}
                  onChange={(event) =>
                    onDeliveryChannelChange(event.target.value as DeliveryChannelCode)
                  }
                  className="min-h-[48px] w-full appearance-none truncate rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] pl-[34px] pr-8 text-body font-semibold text-[var(--color-text-primary)]"
                >
                  {deliveryChannels.map((channel) => (
                    <option key={channel.code} value={channel.code}>
                      {channel.name}
                    </option>
                  ))}
                </select>
                <CaretDown
                  size={16}
                  weight="bold"
                  aria-hidden="true"
                  className="pointer-events-none absolute right-[11px] top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]"
                />
              </div>
              <div className="relative min-w-0 flex-1">
                <label htmlFor="pos-external-ref" className="sr-only">
                  External order number
                </label>
                <Hash size={18} weight="regular" aria-hidden="true" className={INPUT_ICON_CLASS} />
                <input
                  id="pos-external-ref"
                  type="text"
                  value={externalOrderRef}
                  onChange={(event) => onExternalOrderRefChange(event.target.value)}
                  placeholder="Order no..."
                  className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] pl-[34px] pr-2.5 text-body font-normal text-[var(--color-text-primary)] placeholder:font-normal placeholder:text-[var(--color-text-muted)]"
                />
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Order-level note indicator */}
      {orderNotes.trim().length > 0 ? (
        <div className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-2 text-meta text-[var(--color-text-secondary)]">
          Order note: <span className="font-semibold text-[var(--color-text-primary)]">{orderNotes}</span>
        </div>
      ) : null}

      {/* 4. Cart item list (AUD-06) */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* An empty cart does not scroll, so no scrollbar shows beside the empty state; it fits the
            list at 1280x800 under the Delivery fields and footer. */}
        <div
          ref={listRef}
          onScroll={updateScrollCue}
          className={`thin-scroll min-h-0 flex-1 px-4 ${isEmpty ? 'overflow-hidden' : 'overflow-y-auto'}`}
        >
          {isEmpty ? (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 py-3 text-center">
              <Tray size={28} weight="regular" aria-hidden="true" className="text-[var(--color-text-secondary)]" />
              <p className="max-w-[260px] text-body leading-snug text-[var(--color-text-secondary)]">
                The cart is empty. Tap a menu item to add it.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--color-border-divider)]">
              {items.map((item) => (
                <CartItemRow
                  key={item.lineId}
                  item={item}
                  comboComponentQtys={
                    item.productId
                      ? (comboComponentQtysByProductId?.get(item.productId) ?? null)
                      : null
                  }
                  imageUrl={item.productId ? (productImageById?.get(item.productId) ?? null) : null}
                  onDecrementQty={onDecrementQty}
                  onIncrementQty={onIncrementQty}
                  onOpenQtyNumpad={onOpenQtyNumpad}
                  onEditItem={onEditItem}
                  onDeleteItem={onDeleteItem}
                />
              ))}
            </ul>
          )}
        </div>

        {/* A thin shade under the top edge once the list has scrolled: a line is cut off above. */}
        {!isEmpty && hasMoreAbove ? (
          <div
            aria-hidden="true"
            data-scroll-shade-top=""
            className="pointer-events-none absolute inset-x-0 top-0 h-3 bg-gradient-to-b from-[var(--color-scroll-shade)] to-transparent"
          />
        ) : null}

        {/* Lies over the bottom of the list (no row of its own) and lets taps through; it goes away
            at the end of the list, so it never covers the last line's controls. */}
        {showScrollHint ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-[var(--color-surface)] to-transparent pb-2 pt-5"
          >
            <span className="inline-flex items-center gap-1 rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-3 py-1 text-meta font-normal text-[var(--color-text-secondary)] shadow-[var(--shadow-raised)]">
              <CaretDown size={14} weight="bold" />
              <span>Scroll to see more items</span>
            </span>
          </div>
        ) : null}
      </div>

      {/* 5. Bottom area, never scrolls: payment method tiles, the folded coupon field and receipt-style summary
          (AUD-12) and Pay, with a safe-area bottom >= 20px above safe-area-inset-bottom (AUD-01, AUD-02, AUD-08) */}
      <div className="space-y-2 border-t border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 pb-[calc(20px+env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-sticky)]">
        {/* The footer stacks 8px apart; 4px more below makes the tiles sit 12px from what follows. */}
        <div className="pb-1">
          <PaymentMethodTiles
            methods={paymentMethods}
            selected={selectedPaymentMethod}
            isOnline={isOnline}
            onSelect={onSelectPaymentMethod}
          />
        </div>

        {/* The breakdown and the coupon field fold behind the Total row's toggle so the lines get the
            room (owner's call 2026-12-30: coupons are rare). An applied coupon stays in view while
            folded, with its discount and its min. spend warning, so the cashier sees it took effect
            and can take it off. */}
        <div>
          <div id="pos-price-details" className="space-y-2">
            {priceDetailsOpen || appliedCouponCode ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-input-field
                    aria-label={appliedCouponCode ? `Coupon ${appliedCouponCode}` : undefined}
                    onClick={onOpenCoupon}
                    className={`${fieldClass(couponBelowMinimum)} flex-1`}
                  >
                    {couponBelowMinimum ? (
                      <Warning size={18} weight="fill" aria-hidden="true" className="shrink-0" />
                    ) : (
                      <Tag size={18} weight="regular" aria-hidden="true" className="shrink-0" />
                    )}
                    {appliedCouponCode ? (
                      <span className="min-w-0 truncate rounded-[var(--radius-pill)] bg-[var(--color-surface-subtle)] px-2.5 py-0.5 font-semibold text-[var(--color-text-primary)]">
                        {appliedCouponCode}
                      </span>
                    ) : (
                      <span className={fieldTextClass(false, false)}>Coupon code</span>
                    )}
                  </button>

                  {/* Taking a coupon off deletes no data, so this is a plain ghost button, not a danger one. */}
                  {appliedCouponCode ? (
                    <button
                      type="button"
                      aria-label={`Remove coupon ${appliedCouponCode}`}
                      onClick={onRemoveCoupon}
                      className="pressable inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
                    >
                      <X size={18} weight="bold" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>

                {couponBelowMinimum ? (
                  <div
                    role="status"
                    className="flex items-start gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2.5 py-2 text-meta font-semibold text-[var(--color-warning-text)]"
                  >
                    <Warning size={16} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                    <span>
                      Coupon {appliedCouponCode} isn't active yet (min. spend{' '}
                      {formatRupiah(appliedCouponMinSubtotalRp ?? 0)})
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}
            <dl className="space-y-1 text-meta empty:hidden">
              {priceDetailsOpen ? (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--color-text-secondary)]">Subtotal</dt>
                  <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                    {formatRupiah(totals.subtotalRp)}
                  </dd>
                </div>
              ) : null}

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

              {priceDetailsOpen && totals.serviceChargeRp > 0 ? (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--color-text-secondary)]">
                    Service ({formatPct(taxRule.serviceChargePct)})
                  </dt>
                  <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                    {formatRupiah(totals.serviceChargeRp)}
                  </dd>
                </div>
              ) : null}

              {priceDetailsOpen && totals.taxRp > 0 ? (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--color-text-secondary)]">
                    PB1 tax ({formatPct(taxRule.taxPct)})
                  </dt>
                  <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                    {formatRupiah(totals.taxRp)}
                  </dd>
                </div>
              ) : null}
            </dl>
          </div>

          {priceDetailsOpen || totals.discountRp > 0 || appliedCouponCode ? (
            <div aria-hidden="true" className="my-1.5 border-t border-[var(--color-border-divider)]" />
          ) : null}

          {/* The row is 32px; the 48x48 toggle reaches 10px into the gap above and 6px into the gap
              below (2px clear of the tiles and of Pay), so the target stays 48px without a 48px row. */}
          <div className="flex min-h-[32px] items-center justify-between gap-2">
            <div className="flex min-w-0 items-center">
              <span className="text-heading font-bold leading-tight text-[var(--color-text-primary)]">
                Total
              </span>
              <button
                type="button"
                aria-expanded={priceDetailsOpen}
                aria-controls="pos-price-details"
                aria-label={priceDetailsOpen ? 'Hide price details and coupon' : 'Show price details and coupon'}
                title={priceDetailsOpen ? 'Hide price details and coupon' : 'Show price details and coupon'}
                onClick={() => setPriceDetailsOpen((prev) => !prev)}
                className="pressable -mb-1.5 -mt-2.5 inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <CaretDown
                  size={18}
                  weight="bold"
                  aria-hidden="true"
                  className={`transition-transform duration-150 motion-reduce:transition-none ${
                    priceDetailsOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>
            <span className="text-heading font-bold leading-tight tabular-nums text-[var(--color-text-primary)]">
              {formatRupiah(totals.totalRp)}
            </span>
          </div>
        </div>

        {showStandWarning ? (
          <p id="pos-stand-required-hint" className="sr-only">
            Dine-in orders need a stand number.
          </p>
        ) : null}

        <Button
          variant="payConfirm"
          size="lg"
          fullWidth
          disabled={items.length === 0}
          aria-describedby={showStandWarning ? 'pos-stand-required-hint' : undefined}
          onClick={showStandWarning ? onOpenStandPicker : onOpenCheckout}
          className="tabular-nums"
        >
          {items.length === 0 ? (
            'Add a menu item first'
          ) : showStandWarning ? (
            <>
              <Hash size={20} weight="bold" aria-hidden="true" className="shrink-0" />
              <span>Choose a stand first</span>
            </>
          ) : (
            `Pay • ${formatRupiah(totals.totalRp)}`
          )}
        </Button>
      </div>
    </aside>
  );
}
