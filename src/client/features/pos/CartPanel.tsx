import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CaretDown,
  ClockCounterClockwise,
  DotsThree,
  Files,
  FloppyDisk,
  Hash,
  Moped,
  NotePencil,
  QrCode,
  Table,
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
import { formatPct, type TableDto } from '../../lib/api';
import { countLabel, formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { CartItemRow } from './CartItemRow';
import { PaymentMethodTiles } from './PaymentMethodTiles';
import { COUNT_BADGE_BASE_CLASS } from './PosTopBar';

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
  onRequestClearCart: () => void;
  items: PosCartItem[];
  /** Menu photo by product id; a custom item, a menu without a photo or one that left the catalog shows the station icon. */
  imageUrlByProductId: ReadonlyMap<string, string | null>;
  /** Products that are combos, so a missing photo shows the package icon even before a line has component selections. */
  comboProductIds: ReadonlySet<string>;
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
  onOpenHistory: () => void;
  onOpenQrTable: () => void;
  onOpenCheckout: () => void;
}

/**
 * A button drawn as a text field: the customer name, table and coupon pickers open a modal, but read
 * and look like the inputs around them, so they carry the input border (`data-input-field` tells the
 * theme guard). Warning swaps the border and fill for the warning pair.
 */
const FIELD_BASE =
  'pressable inline-flex min-h-[48px] min-w-0 items-center gap-1.5 rounded-[var(--radius-md)] border px-2.5 text-left text-[0.875rem]';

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
  if (warning) return 'min-w-0 truncate font-medium';
  return `min-w-0 truncate ${
    filled
      ? 'font-medium text-[var(--color-text-primary)]'
      : 'text-[var(--color-text-muted)]'
  }`;
}

/**
 * Drafts and History in the Bill header: 48x48 ghost icons named in `aria-label` and `title`.
 * With text, Save, Drafts, History and the order menu need about 311px beside the title (title
 * 82-92px), more than the ~370px inside the cart at 1280, so only Save keeps its word.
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
  selectedTable,
  onOpenTablePicker,
  tableRequired = false,
  customerName,
  onOpenCustomerModal,
  orderNumberLabel,
  orderNotes,
  onOpenOrderNotes,
  onRequestClearCart,
  items,
  imageUrlByProductId,
  comboProductIds,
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
  onOpenHistory,
  onOpenQrTable,
  onOpenCheckout,
}: CartPanelProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  const totalQty = items.reduce((sum, item) => sum + item.qty, 0);
  const showTableWarning = tableRequired && items.length > 0;
  const saveDisabled = items.length === 0 || savingDraft;
  const draftsName = draftCount > 0 ? `Drafts (${draftCount})` : 'Drafts';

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

  const couponBelowMinimum = Boolean(appliedCouponCode && isCouponBelowMinimum);

  return (
    <aside
      aria-label="Order cart"
      className="flex w-full shrink-0 flex-col border-t border-[var(--color-border-divider)] bg-[var(--color-surface)] lg:min-h-0 lg:w-[31.5%] lg:min-w-[360px] lg:max-w-[440px] lg:border-l lg:border-t-0"
    >
      <div className="border-b border-[var(--color-border-divider)] px-4 pb-3 pt-2">
        {/* 1. Header: title over the pale item count, then Save, Drafts, History and the order menu */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-col">
            <h2 className="truncate text-[1rem] font-bold leading-tight text-[var(--color-text-primary)]">
              {orderNumberLabel}
            </h2>
            <span
              aria-live="polite"
              aria-atomic="true"
              className="whitespace-nowrap text-[0.8125rem] font-medium leading-tight tabular-nums text-[var(--color-text-muted)]"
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
              className={`min-w-[48px] gap-1.5! whitespace-nowrap px-3! text-[0.8125rem]! ${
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

            <button
              type="button"
              aria-label="History"
              title="History"
              onClick={onOpenHistory}
              className={HEADER_ICON_BUTTON_CLASS}
            >
              <ClockCounterClockwise size={22} weight="regular" aria-hidden="true" />
            </button>

            <div ref={menuContainerRef} className="relative">
              <button
                type="button"
                aria-label="Order options"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((prev) => !prev)}
                className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-md)] bg-transparent text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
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
                      onOpenQrTable();
                    }}
                    className="flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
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
                    className="flex min-h-[48px] w-full items-center gap-2 rounded-[var(--radius-sm)] px-3 text-left text-[0.875rem] font-semibold text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg)] disabled:opacity-50"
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
                className={`pressable min-h-[48px] rounded-[var(--radius-sm)] px-2 text-[0.875rem] leading-tight ${
                  isSelected
                    ? 'bg-[var(--color-surface)] font-bold text-[var(--color-text-primary)] shadow-[var(--shadow-raised)]'
                    : 'bg-transparent font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* 3. Customer: name and table as input-style fields, or the delivery channel and order number */}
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
              onClick={onOpenTablePicker}
              aria-describedby={showTableWarning ? 'pos-table-required-hint' : undefined}
              className={`${fieldClass(showTableWarning)} flex-[5]`}
            >
              {showTableWarning ? (
                <Warning size={18} weight="fill" aria-hidden="true" className="shrink-0" />
              ) : (
                <Table size={18} weight="regular" aria-hidden="true" className="shrink-0" />
              )}
              <span className={fieldTextClass(selectedTable !== null, showTableWarning)}>
                {selectedTable ? selectedTable.label : 'Choose table'}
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
                  className="min-h-[48px] w-full appearance-none truncate rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] pl-[34px] pr-8 text-[0.875rem] font-medium text-[var(--color-text-primary)]"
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
                  placeholder="Order no…"
                  className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] pl-[34px] pr-2.5 text-[0.875rem] font-medium text-[var(--color-text-primary)] placeholder:font-normal placeholder:text-[var(--color-text-muted)]"
                />
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Order-level note indicator */}
      {orderNotes.trim().length > 0 ? (
        <div className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-2 text-[0.8125rem] text-[var(--color-text-secondary)]">
          Order note: <span className="font-medium text-[var(--color-text-primary)]">{orderNotes}</span>
        </div>
      ) : null}

      {/* 4. Cart item list (AUD-06) */}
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
                The cart is empty. Tap a menu item to add it.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--color-border-divider)]">
              {items.map((item) => (
                <CartItemRow
                  key={item.lineId}
                  item={item}
                  imageUrl={item.productId ? (imageUrlByProductId.get(item.productId) ?? null) : null}
                  isCombo={
                    item.comboSelections.length > 0 ||
                    (item.productId !== null && comboProductIds.has(item.productId))
                  }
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

      {/* 5. Bottom area, never scrolls: coupon field, payment method tiles, receipt-style summary
          (AUD-12) and Pay, with a safe-area bottom >= 20px above safe-area-inset-bottom (AUD-01, AUD-02, AUD-08) */}
      <div className="space-y-2 border-t border-[var(--color-border-divider)] bg-[var(--color-surface)] px-4 pb-[calc(20px+env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-sticky)]">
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
            className="flex items-start gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2.5 py-2 text-[0.8125rem] font-medium text-[var(--color-warning-text)]"
          >
            <Warning size={16} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              Coupon {appliedCouponCode} isn't active yet (min. spend{' '}
              {formatRupiah(appliedCouponMinSubtotalRp ?? 0)})
            </span>
          </div>
        ) : null}

        {/* The footer stacks 8px apart; 4px more above and below makes the tiles sit 12px from the
            coupon field and from Subtotal alike. */}
        <div className="py-1">
          <PaymentMethodTiles
            methods={paymentMethods}
            selected={selectedPaymentMethod}
            isOnline={isOnline}
            onSelect={onSelectPaymentMethod}
          />
        </div>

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
            className="my-1.5 border-t border-dashed border-[var(--color-border-divider)]"
          />

          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[1rem] font-bold text-[var(--color-text-primary)]">Total</dt>
            <dd className="text-[1.375rem] font-extrabold leading-tight tabular-nums text-[var(--color-text-primary)]">
              {formatRupiah(totals.totalRp)}
            </dd>
          </div>
        </dl>

        {showTableWarning ? (
          <p id="pos-table-required-hint" className="sr-only">
            Dine-in orders need a table number.
          </p>
        ) : null}

        <Button
          variant="pay"
          size="lg"
          fullWidth
          disabled={items.length === 0}
          aria-describedby={showTableWarning ? 'pos-table-required-hint' : undefined}
          onClick={showTableWarning ? onOpenTablePicker : onOpenCheckout}
          className="tabular-nums"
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
        </Button>
      </div>
    </aside>
  );
}
