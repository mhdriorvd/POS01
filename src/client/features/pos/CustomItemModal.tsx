import { useEffect, useState } from 'react';
import { Check, Coffee, ForkKnife, MinusCircle, WarningCircle } from '@phosphor-icons/react';
import type { Station } from '../../../shared/types';
import { formatRupiah } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { Numpad } from '../../components/ui/Numpad';

export interface CustomItemSubmission {
  name: string;
  unitPriceRp: number;
  station: Station;
  notes: string;
}

export interface CustomItemModalProps {
  open: boolean;
  onClose: () => void;
  onAdd: (item: CustomItemSubmission) => void;
  initialItem?: CustomItemSubmission | null;
}

const STATION_OPTIONS: { value: Station; label: string }[] = [
  { value: 'BAR', label: 'Bar' },
  { value: 'KITCHEN', label: 'Dapur' },
  { value: 'NONE', label: 'Tanpa stasiun' },
];

export function CustomItemModal({
  open,
  onClose,
  onAdd,
  initialItem = null,
}: CustomItemModalProps) {
  const [name, setName] = useState('');
  const [priceStr, setPriceStr] = useState('');
  const [station, setStation] = useState<Station>('BAR');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    if (initialItem) {
      setName(initialItem.name);
      setPriceStr(String(initialItem.unitPriceRp));
      setStation(initialItem.station);
      setNotes(initialItem.notes);
    } else {
      setName('');
      setPriceStr('');
      setStation('BAR');
      setNotes('');
    }
    setError('');
  }, [open, initialItem]);

  const parsedPrice = priceStr.trim() ? Number.parseInt(priceStr, 10) : NaN;

  const handleSubmit = () => {
    setError('');
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Nama item custom wajib diisi.');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setError('Masukkan harga satuan Rupiah yang valid (minimal Rp0).');
      return;
    }
    onAdd({
      name: cleanName,
      unitPriceRp: parsedPrice,
      station,
      notes: notes.trim(),
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      title={initialItem ? 'Ubah item custom' : 'Tambah item custom'}
      onClose={onClose}
      maxWidthClass="max-w-xl"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Batal
        </Button>
      }
    >
      <div className="space-y-4">
        <LabeledInput
          id="custom-item-name"
          label="Nama item custom"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Contoh: Tambah sirup karamel"
          maxLength={120}
        />

        <fieldset className="space-y-2">
          <legend className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
            Stasiun tiket KDS
          </legend>
          <div className="grid grid-cols-3 gap-2">
            {STATION_OPTIONS.map((option) => {
              const isSelected = station === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setStation(option.value)}
                  className={`pressable inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] border px-2 text-[0.875rem] font-semibold ${
                    isSelected
                      ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                      : 'border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'
                  }`}
                >
                  {isSelected ? (
                    <Check
                      size={16}
                      weight="bold"
                      aria-hidden="true"
                      className="text-[var(--color-accent-pay)]"
                    />
                  ) : option.value === 'BAR' ? (
                    <Coffee size={16} weight="regular" aria-hidden="true" />
                  ) : option.value === 'KITCHEN' ? (
                    <ForkKnife size={16} weight="regular" aria-hidden="true" />
                  ) : (
                    <MinusCircle size={16} weight="regular" aria-hidden="true" />
                  )}
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <LabeledInput
          id="custom-item-note"
          label="Catatan item (opsional)"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Contoh: Disajikan terpisah"
          maxLength={300}
        />

        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
            <LabeledInput
              id="custom-item-price"
              label="Harga satuan (Rp)"
              type="text"
              inputMode="numeric"
              value={priceStr}
              onChange={(event) => setPriceStr(event.target.value.replace(/[^\d]/g, ''))}
              placeholder="Contoh: 15000"
              className="tabular-nums"
            />
            <div className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] px-4 py-2.5 text-right">
              <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">Pratinjau harga</p>
              <p className="text-[1.125rem] font-extrabold tabular-nums text-[var(--color-accent-pay)]">
                {formatRupiah(Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0)}
              </p>
            </div>
          </div>

          <Numpad
            value={priceStr}
            onChange={setPriceStr}
            onSubmit={handleSubmit}
            submitLabel={initialItem ? 'Simpan item custom' : 'Tambah ke keranjang'}
            maxLength={9}
          />
        </div>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
          >
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
