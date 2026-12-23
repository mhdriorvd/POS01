import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { formatRupiah, formatDateTimeWib } from '../../src/client/lib/format';
import { Button } from '../../src/client/components/ui/Button';
import { Modal } from '../../src/client/components/ui/Modal';
import { StateView } from '../../src/client/components/ui/StateView';
import { LabeledInput } from '../../src/client/components/ui/LabeledInput';
import { Numpad } from '../../src/client/components/ui/Numpad';

describe('formatRupiah and formatDateTimeWib', () => {
  it('formats positive and negative integer Rupiah with dot separators', () => {
    expect(formatRupiah(124950)).toBe('Rp124.950');
    expect(formatRupiah(0)).toBe('Rp0');
    expect(formatRupiah(-5000)).toBe('-Rp5.000');
  });

  it('formats ISO timestamps in WIB timezone including midnight as 00.xx', () => {
    const formatted = formatDateTimeWib('2026-12-23T02:30:00.000Z');
    expect(formatted).toContain('09.30');
    expect(formatted).toContain('WIB');

    const midnightWib = formatDateTimeWib('2026-12-22T17:15:00.000Z');
    expect(midnightWib).toContain('00.15');
    expect(midnightWib).toContain('WIB');
    expect(midnightWib).not.toContain('24.15');
  });

  it('normalizes bare SQLite UTC timestamps to WIB (UTC+7)', () => {
    const sqliteFormatted = formatDateTimeWib('2026-12-23 02:30:00');
    expect(sqliteFormatted).toContain('23 Des 2026');
    expect(sqliteFormatted).toContain('09.30');
    expect(sqliteFormatted).toContain('WIB');

    const sqliteMsFormatted = formatDateTimeWib('2026-12-23 02:30:00.500');
    expect(sqliteMsFormatted).toContain('23 Des 2026');
    expect(sqliteMsFormatted).toContain('09.30');
    expect(sqliteMsFormatted).toContain('WIB');
  });
});

describe('Button', () => {
  it('defaults to native button type="button" with >= 48px touch height', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Simpan draf</Button>);
    const button = screen.getByRole('button', { name: 'Simpan draf' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).toContain('min-h-[48px]');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('supports danger and lg variants and respects disabled', () => {
    const onClick = vi.fn();
    render(
      <Button variant="danger" size="lg" disabled onClick={onClick}>
        Batalkan pesanan
      </Button>
    );
    const button = screen.getByRole('button', { name: 'Batalkan pesanan' });
    expect(button).toBeDisabled();
    expect(button.className).toContain('min-h-[56px]');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('Modal accessibility', () => {
  it('closes on Escape and renders dialog role with aria-modal', () => {
    const onClose = vi.fn();
    render(
      <Modal open title="Pilih meja" onClose={onClose}>
        <button type="button">Meja 01</button>
      </Modal>
    );
    const dialog = screen.getByRole('dialog', { name: 'Pilih meja' });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('traps Tab and Shift+Tab focus inside dialog and restores opener focus on close', () => {
    function ModalHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Buka modal meja
          </button>
          <Modal open={open} title="Pilih meja" onClose={() => setOpen(false)}>
            <button type="button">Meja 01</button>
            <button type="button">Meja 02</button>
          </Modal>
        </div>
      );
    }

    render(<ModalHarness />);
    const opener = screen.getByRole('button', { name: 'Buka modal meja' });
    opener.focus();
    expect(opener).toHaveFocus();

    fireEvent.click(opener);
    const closeBtn = screen.getByRole('button', { name: 'Tutup dialog' });
    const meja2 = screen.getByRole('button', { name: 'Meja 02' });

    expect(closeBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(meja2).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab' });
    expect(closeBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Pilih meja' })).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('does not render dialog when closed', () => {
    render(
      <Modal open={false} title="Pilih meja" onClose={vi.fn()}>
        <button type="button">Meja 01</button>
      </Modal>
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('StateView and LabeledInput', () => {
  it('renders error cause with recovery action and associates label with input', () => {
    const retry = vi.fn();
    render(
      <>
        <StateView
          status="error"
          title="Daftar menu gagal dimuat."
          description="Periksa koneksi jaringan."
          actionLabel="Coba lagi"
          onAction={retry}
        />
        <LabeledInput
          id="kode-kupon"
          label="Kode kupon"
          error="Kode kupon sudah kedaluwarsa."
        />
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(retry).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText('Kode kupon');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(2);
    const inputError = alerts.find((el) => el.id === 'kode-kupon-error');
    expect(inputError).toBeDefined();
    expect(inputError).toHaveTextContent('Kode kupon sudah kedaluwarsa.');
    expect(input).toHaveAttribute('aria-describedby', 'kode-kupon-error');
  });

  it('renders loading and empty states cleanly', () => {
    const { rerender } = render(
      <StateView
        status="loading"
        title="Memuat daftar menu..."
        description="Mohon tunggu sebentar."
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('Memuat daftar menu...');

    rerender(
      <StateView
        status="empty"
        title="Belum ada menu aktif."
        description="Tambah menu di Admin untuk mulai bertransaksi."
      />
    );
    expect(screen.getByText('Belum ada menu aktif.')).toBeInTheDocument();
  });
});

describe('Numpad', () => {
  it('enters digits, deletes last digit, clears, and submits with >= 56px cells', () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    render(<Numpad value="12" onChange={onChange} onSubmit={onSubmit} />);

    const key5 = screen.getByRole('button', { name: '5' });
    expect(key5.className).toContain('min-h-[56px]');
    fireEvent.click(key5);
    expect(onChange).toHaveBeenCalledWith('125');

    fireEvent.click(screen.getByRole('button', { name: 'Hapus satu digit' }));
    expect(onChange).toHaveBeenCalledWith('1');

    const clearButton = screen.getByRole('button', { name: 'Bersihkan' });
    expect(clearButton.className).toContain('text-[0.875rem]');
    expect(clearButton.className).toContain('font-semibold');
    expect(clearButton.className).not.toContain('text-[1.125rem]');
    expect(clearButton.className).not.toContain('font-bold');
    fireEvent.click(clearButton);
    expect(onChange).toHaveBeenCalledWith('');

    fireEvent.click(screen.getByRole('button', { name: 'Terapkan' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
