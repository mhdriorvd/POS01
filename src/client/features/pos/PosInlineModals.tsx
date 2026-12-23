import type { OrderType } from '../../../shared/types';
import type { CouponDto, TableDto } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { Numpad } from '../../components/ui/Numpad';
import type { PosCartItem } from './CartPanel';
import type { AppliedPosCoupon } from './posCatalog';

export interface PosInlineModalsProps {
  orderType: OrderType;
  qtyEditItem: PosCartItem | null;
  qtyInputValue: string;
  onQtyInputChange: (value: string) => void;
  onQtySubmit: () => void;
  onCloseQtyModal: () => void;
  customerModalOpen: boolean;
  customerDraft: string;
  onCustomerDraftChange: (value: string) => void;
  onSaveCustomer: () => void;
  onCloseCustomerModal: () => void;
  orderNotesModalOpen: boolean;
  orderNotesDraft: string;
  onOrderNotesDraftChange: (value: string) => void;
  onSaveOrderNotes: () => void;
  onCloseOrderNotesModal: () => void;
  editItemTarget: PosCartItem | null;
  editItemNoteDraft: string;
  onEditItemNoteDraftChange: (value: string) => void;
  onSaveItemNote: () => void;
  onCloseEditItemModal: () => void;
  clearConfirmOpen: boolean;
  onConfirmClearCart: () => void;
  onCloseClearConfirm: () => void;
  tableModalOpen: boolean;
  tables: TableDto[];
  selectedTable: TableDto | null;
  onSelectTable: (table: TableDto) => void;
  onCloseTableModal: () => void;
  couponModalOpen: boolean;
  coupons: CouponDto[];
  appliedCoupon: AppliedPosCoupon | null;
  couponCodeDraft: string;
  couponError: string;
  onCouponCodeDraftChange: (value: string) => void;
  onApplyCoupon: (rawCode: string) => void;
  onRemoveCoupon: () => void;
  onCloseCouponModal: () => void;
  qrTableModalOpen: boolean;
  onCloseQrTableModal: () => void;
  infoModal: { title: string; message: string } | null;
  onCloseInfoModal: () => void;
}

export function PosInlineModals({
  orderType,
  qtyEditItem,
  qtyInputValue,
  onQtyInputChange,
  onQtySubmit,
  onCloseQtyModal,
  customerModalOpen,
  customerDraft,
  onCustomerDraftChange,
  onSaveCustomer,
  onCloseCustomerModal,
  orderNotesModalOpen,
  orderNotesDraft,
  onOrderNotesDraftChange,
  onSaveOrderNotes,
  onCloseOrderNotesModal,
  editItemTarget,
  editItemNoteDraft,
  onEditItemNoteDraftChange,
  onSaveItemNote,
  onCloseEditItemModal,
  clearConfirmOpen,
  onConfirmClearCart,
  onCloseClearConfirm,
  tableModalOpen,
  tables,
  selectedTable,
  onSelectTable,
  onCloseTableModal,
  couponModalOpen,
  coupons,
  appliedCoupon,
  couponCodeDraft,
  couponError,
  onCouponCodeDraftChange,
  onApplyCoupon,
  onRemoveCoupon,
  onCloseCouponModal,
  qrTableModalOpen,
  onCloseQrTableModal,
  infoModal,
  onCloseInfoModal,
}: PosInlineModalsProps) {
  const activeTables = tables.filter((t) => t.isActive);
  const posCoupons = coupons.filter((c) => c.isActive && c.channelScope !== 'QR');

  return (
    <>
      <Modal
        open={qtyEditItem !== null}
        title={qtyEditItem ? `Ubah jumlah: ${qtyEditItem.name}` : 'Ubah jumlah'}
        onClose={onCloseQtyModal}
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <div className="rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] px-4 py-3 text-center text-[1.375rem] font-extrabold tabular-nums text-[var(--color-text-primary)]">
            {qtyInputValue || '0'}
          </div>
          <Numpad
            value={qtyInputValue}
            onChange={onQtyInputChange}
            onSubmit={onQtySubmit}
            submitLabel="Simpan jumlah"
            maxLength={3}
          />
        </div>
      </Modal>

      <Modal
        open={customerModalOpen}
        title={orderType === 'TAKEAWAY' ? 'Nama atau antrean' : 'Nama pelanggan'}
        onClose={onCloseCustomerModal}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseCustomerModal}>
              Batal
            </Button>
            <Button variant="primary" onClick={onSaveCustomer}>
              Simpan nama
            </Button>
          </>
        }
      >
        <LabeledInput
          id="pos-customer-name-input"
          label="Nama pelanggan (opsional)"
          value={customerDraft}
          onChange={(event) => onCustomerDraftChange(event.target.value)}
          placeholder="Contoh: Budi"
        />
      </Modal>

      <Modal
        open={orderNotesModalOpen}
        title="Catatan pesanan"
        onClose={onCloseOrderNotesModal}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseOrderNotesModal}>
              Batal
            </Button>
            <Button variant="primary" onClick={onSaveOrderNotes}>
              Simpan catatan
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="pos-order-notes-input"
            className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
          >
            Catatan untuk seluruh pesanan
          </label>
          <textarea
            id="pos-order-notes-input"
            rows={3}
            value={orderNotesDraft}
            onChange={(event) => onOrderNotesDraftChange(event.target.value)}
            placeholder="Contoh: Sajikan bersamaan, pisah saus"
            className="w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] p-3 text-[0.9375rem] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]"
          />
        </div>
      </Modal>

      <Modal
        open={editItemTarget !== null}
        title={editItemTarget ? `Catatan: ${editItemTarget.name}` : 'Ubah item'}
        onClose={onCloseEditItemModal}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseEditItemModal}>
              Batal
            </Button>
            <Button variant="primary" onClick={onSaveItemNote}>
              Simpan perubahan
            </Button>
          </>
        }
      >
        <LabeledInput
          id="pos-item-note-input"
          label="Catatan item"
          value={editItemNoteDraft}
          onChange={(event) => onEditItemNoteDraftChange(event.target.value)}
          placeholder="Contoh: Kurangi gula, pisah es"
        />
      </Modal>

      <Modal
        open={clearConfirmOpen}
        title="Kosongkan keranjang?"
        onClose={onCloseClearConfirm}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <Button variant="secondary" onClick={onCloseClearConfirm}>
              Batal
            </Button>
            <Button variant="danger" onClick={onConfirmClearCart}>
              Kosongkan sekarang
            </Button>
          </>
        }
      >
        <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
          Semua item di keranjang saat ini akan dihapus dan kupon yang diterapkan dilepas.
        </p>
      </Modal>

      <Modal
        open={tableModalOpen}
        title="Pilih meja"
        onClose={onCloseTableModal}
        maxWidthClass="max-w-xl"
      >
        {activeTables.length === 0 ? (
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Belum ada meja aktif. Tambahkan meja di menu Meja & QR pada Admin.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {activeTables.map((table) => {
              const isSelected = selectedTable?.id === table.id;
              return (
                <button
                  key={table.id}
                  type="button"
                  onClick={() => onSelectTable(table)}
                  className={`pressable flex min-h-[56px] flex-col items-start justify-center rounded-[var(--radius-md)] border px-3 py-2 text-left ${
                    isSelected
                      ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)]'
                      : 'border-[var(--color-border-control)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-subtle)]'
                  }`}
                >
                  <span className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
                    {table.label}
                  </span>
                  <span className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                    {table.status === 'OCCUPIED' ? 'Terisi' : 'Kosong'} ({table.capacity} kursi)
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Modal>

      <Modal
        open={couponModalOpen}
        title="Terapkan kupon"
        onClose={onCloseCouponModal}
        maxWidthClass="max-w-md"
        footer={
          <>
            {appliedCoupon ? (
              <Button variant="danger" onClick={onRemoveCoupon}>
                Lepas kupon
              </Button>
            ) : null}
            <Button variant="secondary" onClick={onCloseCouponModal}>
              Tutup
            </Button>
            <Button variant="primary" onClick={() => onApplyCoupon(couponCodeDraft)}>
              Gunakan kupon
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <LabeledInput
            id="pos-coupon-code"
            label="Kode kupon"
            value={couponCodeDraft}
            error={couponError}
            onChange={(event) => onCouponCodeDraftChange(event.target.value.toUpperCase())}
            placeholder="Contoh: NGOPI10"
          />
          {posCoupons.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                Kupon aktif
              </p>
              <div className="flex flex-wrap gap-2">
                {posCoupons.map((coupon) => (
                  <button
                    key={coupon.id}
                    type="button"
                    onClick={() => onApplyCoupon(coupon.code)}
                    className="pressable inline-flex min-h-[48px] items-center rounded-[var(--radius-sm)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 text-[0.875rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
                  >
                    {coupon.code}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={qrTableModalOpen}
        title="QR Meja"
        onClose={onCloseQrTableModal}
        maxWidthClass="max-w-sm"
        footer={
          <Button variant="secondary" onClick={onCloseQrTableModal}>
            Tutup
          </Button>
        }
      >
        <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
          {selectedTable
            ? `Meja terpilih: ${selectedTable.label}. Kode meja: ${selectedTable.code}. Cetak atau kelola stiker QR melalui menu Meja & QR di Admin.`
            : 'Pilih meja terlebih dahulu pada tipe pesanan Makan di Tempat untuk melihat kode QR meja.'}
        </p>
      </Modal>

      <Modal
        open={infoModal !== null}
        title={infoModal?.title ?? ''}
        onClose={onCloseInfoModal}
        maxWidthClass="max-w-sm"
        footer={
          <Button variant="secondary" onClick={onCloseInfoModal}>
            Tutup
          </Button>
        }
      >
        <p className="text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
          {infoModal?.message}
        </p>
      </Modal>
    </>
  );
}
