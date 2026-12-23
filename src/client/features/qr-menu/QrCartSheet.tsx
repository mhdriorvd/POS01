import { useId } from 'react';
import {
  Minus,
  Plus,
  Tag,
  Trash,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import {
  calculateLineTotalRp,
  calculateOrderTotals,
  type OrderTaxRuleInput,
} from '../../../shared/pricing';
import type {
  QrOrderComboSelectionInputDto,
  StockShortageItemDto,
  ValidateQrCouponResultDto,
} from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';

export interface QrCartVariantSelection {
  variantId: string;
  groupName: string;
  name: string;
  priceDeltaRp: number;
}

export interface QrCartComboSelection extends QrOrderComboSelectionInputDto {
  componentName: string;
  variantLabels: string[];
  variantDeltaRp: number;
}

export interface QrCartItem {
  lineId: string;
  productId: string;
  productName: string;
  unitPriceRp: number;
  qty: number;
  selectedVariants: QrCartVariantSelection[];
  comboSelections: QrCartComboSelection[];
  notes: string;
}

export interface QrCartSheetProps {
  open: boolean;
  tableLabel: string;
  items: QrCartItem[];
  taxRule: OrderTaxRuleInput;
  appliedCoupon: ValidateQrCouponResultDto | null;
  couponCodeInput: string;
  couponError: string;
  couponLoading: boolean;
  customerName: string;
  orderNotes: string;
  checkoutError: string;
  stockShortages: StockShortageItemDto[];
  submitting: boolean;
  isClosed: boolean;
  onClose: () => void;
  onUpdateQty: (lineId: string, delta: number) => void;
  onRemoveItem: (lineId: string) => void;
  onCouponCodeChange: (value: string) => void;
  onApplyCoupon: () => void;
  onRemoveCoupon: () => void;
  onCustomerNameChange: (value: string) => void;
  onOrderNotesChange: (value: string) => void;
  onCheckout: () => void;
}

function getItemVariantDelta(item: QrCartItem): number {
  const parentDelta = item.selectedVariants.reduce((sum, v) => sum + v.priceDeltaRp, 0);
  const comboDelta = item.comboSelections.reduce((sum, c) => sum + c.variantDeltaRp, 0);
  return parentDelta + comboDelta;
}

function formatDeltaLabel(deltaRp: number): string {
  if (deltaRp === 0) return '';
  return deltaRp > 0
    ? ` (+${formatRupiah(deltaRp)})`
    : ` (-${formatRupiah(Math.abs(deltaRp))})`;
}

export function QrCartSheet({
  open,
  tableLabel,
  items,
  taxRule,
  appliedCoupon,
  couponCodeInput,
  couponError,
  couponLoading,
  customerName,
  orderNotes,
  checkoutError,
  stockShortages,
  submitting,
  isClosed,
  onClose,
  onUpdateQty,
  onRemoveItem,
  onCouponCodeChange,
  onApplyCoupon,
  onRemoveCoupon,
  onCustomerNameChange,
  onOrderNotesChange,
  onCheckout,
}: QrCartSheetProps) {
  const customerNameId = useId();
  const orderNotesId = useId();
  const couponId = useId();

  const localTotals = calculateOrderTotals({
    items: items.map((item) => ({
      unitPriceRp: item.unitPriceRp,
      variantsDeltaRp: getItemVariantDelta(item),
      qty: item.qty,
    })),
    taxRule,
  });

  const displayTotals = appliedCoupon
    ? {
        subtotalRp: appliedCoupon.subtotalRp,
        discountRp: appliedCoupon.discountRp,
        serviceChargePct: appliedCoupon.serviceChargePct,
        serviceChargeRp: appliedCoupon.serviceChargeRp,
        taxPct: appliedCoupon.taxPct,
        taxRp: appliedCoupon.taxRp,
        totalRp: appliedCoupon.totalRp,
      }
    : {
        subtotalRp: localTotals.subtotalRp,
        discountRp: localTotals.discountRp,
        serviceChargePct: taxRule.serviceChargePct,
        serviceChargeRp: localTotals.serviceChargeRp,
        taxPct: taxRule.taxPct,
        taxRp: localTotals.taxRp,
        totalRp: localTotals.totalRp,
      };

  const handleFocusScroll = (
    e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    e.currentTarget.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  };

  return (
    <Modal
      open={open}
      title={`Keranjang ${tableLabel}`}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      footer={
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={items.length === 0 || submitting || isClosed}
          onClick={onCheckout}
        >
          <span>
            {items.length === 0
              ? 'Pilih menu dulu'
              : submitting
                ? 'Memeriksa stok & membuat pesanan...'
                : `Lanjut bayar • ${formatRupiah(displayTotals.totalRp)}`}
          </span>
        </Button>
      }
    >
      <div className="space-y-4">
        {checkoutError || stockShortages.length > 0 ? (
          <div
            role="alert"
            className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3.5 text-[0.875rem] text-[var(--color-destructive-text)]"
          >
            <div className="flex items-start gap-2">
              <WarningCircle
                size={18}
                weight="fill"
                aria-hidden="true"
                className="mt-0.5 shrink-0"
              />
              <div className="space-y-1">
                <p className="font-bold">
                  {stockShortages.length > 0
                    ? 'Stok tidak mencukupi untuk pesanan ini'
                    : 'Pesanan belum dapat diproses'}
                </p>
                {checkoutError ? (
                  <p className="text-[var(--color-text-primary)]">{checkoutError}</p>
                ) : null}
              </div>
            </div>
            {stockShortages.length > 0 ? (
              <ul className="list-disc space-y-1 pl-7 text-[0.8125rem] font-medium text-[var(--color-text-primary)]">
                {stockShortages.map((s) => (
                  <li key={s.ingredientId}>
                    {s.name}: butuh {s.neededQty} {s.baseUnit}, sisa {s.availableQty} {s.baseUnit}
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
              Keranjang Anda tetap tersimpan. Ubah jumlah atau ganti varian untuk lanjut bayar.
            </p>
          </div>
        ) : null}

        {items.length === 0 ? (
          <p className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4 text-center text-[0.875rem] text-[var(--color-text-secondary)]">
            Keranjang masih kosong. Tutup panel ini untuk memilih menu.
          </p>
        ) : (
          <ul aria-label="Daftar item keranjang" className="divide-y divide-[var(--color-border-divider)]">
            {items.map((item) => {
              const delta = getItemVariantDelta(item);
              const lineTotalRp = calculateLineTotalRp(item.unitPriceRp, delta, item.qty);
              const variantSummary = item.selectedVariants
                .map((v) => `${v.name}${formatDeltaLabel(v.priceDeltaRp)}`)
                .join(', ');
              const comboSummary = item.comboSelections
                .map((c) =>
                  c.variantLabels.length > 0
                    ? `${c.componentName} (${c.variantLabels.join(', ')})`
                    : c.componentName,
                )
                .join('; ');

              return (
                <li key={item.lineId} className="space-y-2 py-3 first:pt-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[0.9375rem] font-semibold text-[var(--color-text-primary)]">
                        {item.productName}
                      </p>
                      {variantSummary ? (
                        <p className="mt-0.5 text-[0.8125rem] text-[var(--color-text-secondary)]">
                          Varian: {variantSummary}
                        </p>
                      ) : null}
                      {comboSummary ? (
                        <p className="mt-0.5 text-[0.8125rem] text-[var(--color-text-secondary)]">
                          Isi paket: {comboSummary}
                        </p>
                      ) : null}
                      {item.notes ? (
                        <p className="mt-0.5 text-[0.8125rem] text-[var(--color-text-secondary)]">
                          Catatan: {item.notes}
                        </p>
                      ) : null}
                    </div>
                    <p className="shrink-0 text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)]">
                      {formatRupiah(lineTotalRp)}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Kurangi jumlah ${item.productName}`}
                        onClick={() => onUpdateQty(item.lineId, -1)}
                        disabled={submitting}
                        className="pressable inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-60"
                      >
                        <Minus size={18} weight="bold" aria-hidden="true" />
                      </button>
                      <span
                        aria-label={`Jumlah ${item.productName}: ${item.qty}`}
                        className="min-w-[32px] text-center text-[0.9375rem] font-bold tabular-nums text-[var(--color-text-primary)]"
                      >
                        {item.qty}
                      </span>
                      <button
                        type="button"
                        aria-label={`Tambah jumlah ${item.productName}`}
                        onClick={() => onUpdateQty(item.lineId, 1)}
                        disabled={submitting}
                        className="pressable inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)] disabled:opacity-60"
                      >
                        <Plus size={18} weight="bold" aria-hidden="true" />
                      </button>
                    </div>

                    <button
                      type="button"
                      aria-label={`Hapus ${item.productName}`}
                      onClick={() => onRemoveItem(item.lineId)}
                      disabled={submitting}
                      className="pressable inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)] hover:bg-[#FEE2E2] disabled:opacity-60"
                    >
                      <Trash size={18} weight="regular" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-3">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={customerNameId}
              className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
            >
              Nama pemesan (opsional)
            </label>
            <input
              id={customerNameId}
              type="text"
              value={customerName}
              onChange={(e) => onCustomerNameChange(e.target.value)}
              onFocus={handleFocusScroll}
              placeholder="Contoh: Raka"
              maxLength={120}
              disabled={submitting}
              className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3.5 py-2 text-[1rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={orderNotesId}
              className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
            >
              Catatan pesanan (opsional)
            </label>
            <textarea
              id={orderNotesId}
              value={orderNotes}
              onChange={(e) => onOrderNotesChange(e.target.value)}
              onFocus={handleFocusScroll}
              rows={2}
              maxLength={500}
              placeholder="Contoh: Antar minuman lebih dulu"
              disabled={submitting}
              className="min-h-[68px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3.5 py-2 text-[1rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={couponId}
              className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
            >
              Kode kupon (opsional)
            </label>
            <div className="flex items-stretch gap-2">
              <input
                id={couponId}
                type="text"
                value={couponCodeInput}
                onChange={(e) => onCouponCodeChange(e.target.value.toUpperCase())}
                onFocus={handleFocusScroll}
                placeholder="Masukkan kode kupon"
                maxLength={40}
                disabled={submitting || couponLoading}
                className="min-h-[48px] min-w-0 flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3.5 py-2 text-[0.9375rem] font-semibold uppercase text-[var(--color-text-primary)] placeholder:font-normal placeholder:normal-case placeholder:text-[var(--color-text-secondary)] disabled:opacity-60"
              />
              <Button
                variant="secondary"
                onClick={onApplyCoupon}
                disabled={
                  submitting ||
                  couponLoading ||
                  items.length === 0 ||
                  couponCodeInput.trim().length === 0
                }
                className="shrink-0"
              >
                <Tag size={16} weight="bold" aria-hidden="true" />
                <span>{couponLoading ? 'Cek...' : 'Terapkan'}</span>
              </Button>
            </div>
            {couponError ? (
              <p
                role="alert"
                className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-[var(--color-destructive-text)]"
              >
                <WarningCircle size={15} weight="fill" aria-hidden="true" className="shrink-0" />
                <span>{couponError}</span>
              </p>
            ) : null}
            {appliedCoupon ? (
              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-accent-pay)] bg-[var(--color-status-online-bg)] px-3 py-2 text-[0.8125rem] font-semibold text-[var(--color-status-online-text)]">
                <span>
                  Kupon {appliedCoupon.coupon.code} aktif ({appliedCoupon.coupon.name}): -{formatRupiah(appliedCoupon.discountRp)}
                </span>
                <button
                  type="button"
                  aria-label="Hapus kupon"
                  onClick={onRemoveCoupon}
                  disabled={submitting}
                  className="pressable inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-status-online-text)] hover:bg-[#D1FAE5]"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <section
          aria-label="Ringkasan harga"
          className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4 text-[0.875rem]"
        >
          <div className="flex items-center justify-between text-[var(--color-text-primary)]">
            <span>Subtotal</span>
            <span className="font-semibold tabular-nums">
              {formatRupiah(displayTotals.subtotalRp)}
            </span>
          </div>
          {displayTotals.discountRp > 0 ? (
            <div className="flex items-center justify-between text-[var(--color-status-online-text)]">
              <span>
                Diskon{appliedCoupon ? ` (${appliedCoupon.coupon.code})` : ''}
              </span>
              <span className="font-semibold tabular-nums">
                -{formatRupiah(displayTotals.discountRp)}
              </span>
            </div>
          ) : null}
          {displayTotals.serviceChargePct > 0 ? (
            <div className="flex items-center justify-between text-[var(--color-text-secondary)]">
              <span>Layanan ({displayTotals.serviceChargePct}%)</span>
              <span className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(displayTotals.serviceChargeRp)}
              </span>
            </div>
          ) : null}
          {displayTotals.taxPct > 0 ? (
            <div className="flex items-center justify-between text-[var(--color-text-secondary)]">
              <span>Pajak PB1 ({displayTotals.taxPct}%)</span>
              <span className="font-semibold tabular-nums text-[var(--color-text-primary)]">
                {formatRupiah(displayTotals.taxRp)}
              </span>
            </div>
          ) : null}
          <div className="flex items-center justify-between border-t border-dashed border-[var(--color-border-control)] pt-2.5">
            <span className="text-[1rem] font-bold text-[var(--color-text-primary)]">
              Total
            </span>
            <span className="text-[1.375rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
              {formatRupiah(displayTotals.totalRp)}
            </span>
          </div>
        </section>
      </div>
    </Modal>
  );
}
