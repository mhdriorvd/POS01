import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CaretDown,
  DotsThree,
  Minus,
  NotePencil,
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
import { formatRupiah } from '../../lib/format';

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

const ORDER_TYPE_TABS: { value: OrderType; label: string }[] = [
  { value: 'DINE_IN', label: 'Makan di Tempat' },
  { value: 'TAKEAWAY', label: 'Bungkus' },
  { value: 'DELIVERY', label: 'Antar' },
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
      aria-label="Keranjang pesanan"
      className="flex w-full shrink-0 flex-col border-t border-[var(--color-border-divider)] bg-[var(--color-surface)] lg:h-screen lg:w-[36%] lg:min-w-[360px] lg:max-w-[440px] lg:border-l lg:border-t-0"
    >
      {/* 1. Segmented Order Type (AUD-04) */}
      <div className="border-b border-[var(--color-border-divider)] px-4 pb-2.5 pt-3">
        <div
          role="tablist"
          aria-label="Tipe pesanan"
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
                className={`pressable inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border px-3 text-[0.875rem] font-semibold ${
                  selectedTable
                    ? 'border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                    : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                }`}
              >
                <Table size={18} weight="regular" aria-hidden="true" className="shrink-0" />
                <span className="truncate">
                  {selectedTable ? selectedTable.label : 'Pilih meja'}
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenCustomerModal}
                className="pressable inline-flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                <User size={18} weight="regular" aria-hidden="true" className="shrink-0" />
                <span className="truncate">
                  {customerName.trim().length > 0 ? customerName : 'Pelanggan'}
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
                {customerName.trim().length > 0 ? customerName : 'Nama / Antrean'}
              </span>
            </button>
          ) : null}

          {orderType === 'DELIVERY' ? (
            <>
              <div className="min-w-0 flex-1">
                <label htmlFor="pos-delivery-channel" className="sr-only">
                  Channel antar
                </label>
                <select
                  id="pos-delivery-channel"
                  aria-label="Channel antar"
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
                  Nomor order eksternal
                </label>
                <input
                  id="pos-external-ref"
                  type="text"
                  value={externalOrderRef}
                  onChange={(event) => onExternalOrderRefChange(event.target.value)}
                  placeholder="No. order..."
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
          <h2 className="font-mono-code truncate text-[1rem] font-semibold text-[var(--color-text-primary)]">
            {orderNumberLabel}
          </h2>
          <span
            aria-live="polite"
            aria-atomic="true"
            className="whitespace-nowrap text-[0.875rem] font-medium tabular-nums text-[var(--color-text-secondary)]"
          >
            {totalQty} item di keranjang
          </span>
        </div>

        <div ref={menuContainerRef} className="relative">
          <button
            type="button"
            aria-label="Opsi pesanan"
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
              aria-label="Opsi pesanan"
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
                <span>Catatan pesanan</span>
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
                <span>Draf tersimpan</span>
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
                <span>Kosongkan keranjang</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Order-level note indicator */}
      {orderNotes.trim().length > 0 ? (
        <div className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-2 text-[0.8125rem] text-[var(--color-text-secondary)]">
          Catatan pesanan: <span className="font-medium text-[var(--color-text-primary)]">{orderNotes}</span>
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
                Keranjang masih kosong. Ketuk menu di sebelah kiri untuk membuat pesanan.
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
                return (
                  <li key={item.lineId} className="py-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[0.9375rem] font-semibold leading-snug text-[var(--color-text-primary)]">
                        {item.name}
                      </span>
                      <span className="shrink-0 text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)]">
                        {formatRupiah(lineTotalRp)}
                      </span>
                    </div>

                    {item.selectedVariants.length > 0 ? (
                      <p className="mt-1 text-[0.8125rem] leading-snug text-[var(--color-text-secondary)]">
                        Varian:{' '}
                        {item.selectedVariants
                          .map((variant) =>
                            variant.priceDeltaRp > 0
                              ? `${variant.name} (+${formatRupiah(variant.priceDeltaRp)})`
                              : variant.priceDeltaRp < 0
                                ? `${variant.name} (-${formatRupiah(Math.abs(variant.priceDeltaRp))})`
                                : variant.name,
                          )
                          .join(', ')}
                      </p>
                    ) : null}

                    {item.comboSelections.length > 0 ? (
                      <p className="mt-1 text-[0.8125rem] leading-snug text-[var(--color-text-secondary)]">
                        Isi paket:{' '}
                        {item.comboSelections
                          .map((comp) =>
                            comp.variantLabels.length > 0
                              ? `${comp.componentName} (${comp.variantLabels.join(', ')})`
                              : comp.componentName,
                          )
                          .join(', ')}
                      </p>
                    ) : null}

                    {item.notes.trim().length > 0 ? (
                      <p className="mt-1 text-[0.8125rem] leading-snug text-[var(--color-text-secondary)]">
                        Catatan: {item.notes}
                      </p>
                    ) : null}

                    {/* Steppers >= 48px, gap >= 8px (AUD-03) */}
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Kurangi jumlah ${item.name}`}
                        onClick={() => onDecrementQty(item.lineId)}
                        className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        <Minus size={18} weight="bold" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        aria-label={`Ubah jumlah ${item.name}`}
                        onClick={() => onOpenQtyNumpad(item)}
                        className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-2 text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        {item.qty}
                      </button>

                      <button
                        type="button"
                        aria-label={`Tambah jumlah ${item.name}`}
                        onClick={() => onIncrementQty(item.lineId)}
                        className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        <Plus size={18} weight="bold" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onEditItem(item)}
                        className="pressable ml-auto inline-flex min-h-[48px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        Ubah
                      </button>

                      <button
                        type="button"
                        aria-label={`Hapus ${item.name}`}
                        onClick={() => onDeleteItem(item.lineId)}
                        className="pressable inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)] hover:bg-[#FEE2E2]"
                      >
                        <Trash size={18} weight="regular" aria-hidden="true" />
                      </button>
                    </div>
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
            <span>Geser untuk melihat item lainnya</span>
          </div>
        ) : null}
      </div>

      {/* 5. Receipt-style Transparent Summary (AUD-12) */}
      <div className="border-t border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-3">
        <dl className="space-y-1.5 text-[0.875rem]">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-[var(--color-text-secondary)]">Subtotal</dt>
            <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
              {formatRupiah(totals.subtotalRp)}
            </dd>
          </div>

          {totals.discountRp > 0 ? (
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--color-text-secondary)]">
                Diskon{appliedCouponCode ? ` (${appliedCouponCode})` : ''}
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
                Kupon {appliedCouponCode} belum aktif (min. belanja{' '}
                {formatRupiah(appliedCouponMinSubtotalRp ?? 0)})
              </span>
            </div>
          ) : null}

          {totals.serviceChargeRp > 0 ? (
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--color-text-secondary)]">
                Layanan ({formatPct(taxRule.serviceChargePct)})
              </dt>
              <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(totals.serviceChargeRp)}
              </dd>
            </div>
          ) : null}

          {totals.taxRp > 0 ? (
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--color-text-secondary)]">
                Pajak PB1 ({formatPct(taxRule.taxPct)})
              </dt>
              <dd className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(totals.taxRp)}
              </dd>
            </div>
          ) : null}

          <div
            aria-hidden="true"
            className="my-2 border-t border-dashed border-[var(--color-border-control)]"
          />

          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[1rem] font-bold text-[var(--color-text-primary)]">Total</dt>
            <dd className="text-[1.375rem] font-extrabold leading-tight tabular-nums text-[var(--color-text-primary)]">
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
            <span>Kupon</span>
          </button>

          <button
            type="button"
            disabled={items.length === 0 || savingDraft}
            onClick={onSaveDraft}
            className="pressable inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-2 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-60"
          >
            <FloppyDisk size={18} weight="regular" aria-hidden="true" />
            <span>{savingDraft ? 'Menyimpan...' : 'Simpan'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenQrTable}
            className="pressable inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-2 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
          >
            <QrCode size={18} weight="regular" aria-hidden="true" />
            <span>QR Meja</span>
          </button>
        </div>

        <button
          type="button"
          disabled={items.length === 0}
          onClick={onOpenCheckout}
          className="pressable inline-flex min-h-[56px] w-full items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-accent-pay)] px-5 text-[1.125rem] font-bold leading-tight tabular-nums text-[var(--color-on-accent-pay)] hover:bg-[var(--color-accent-pay-pressed)] active:bg-[var(--color-accent-pay-pressed)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {items.length > 0 ? `Bayar • ${formatRupiah(totals.totalRp)}` : 'Pilih menu dulu'}
        </button>
      </div>
    </aside>
  );
}
