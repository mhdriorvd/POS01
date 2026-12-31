import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { formatRupiah, formatDateTimeWib } from '../../src/client/lib/format';
import { Button } from '../../src/client/components/ui/Button';
import { Modal } from '../../src/client/components/ui/Modal';
import { StateView } from '../../src/client/components/ui/StateView';
import { LabeledInput } from '../../src/client/components/ui/LabeledInput';
import { Numpad } from '../../src/client/components/ui/Numpad';
import { expectNoBorderedControls } from './helpers/themeGuards';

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

  it('renders the money, primary and secondary tiers without borders', () => {
    const { container } = render(
      <>
        <Button variant="pay">Pay</Button>
        <Button variant="primary">Start</Button>
        <Button variant="secondary">Save</Button>
        <Button variant="danger">Void</Button>
        <Button variant="ghost" aria-label="Close">
          x
        </Button>
      </>
    );
    const cls = (name: string) => screen.getByRole('button', { name }).className;
    expect(cls('Pay')).toContain('bg-[var(--color-accent)]');
    expect(cls('Pay')).toContain('text-[var(--color-on-accent)]');
    expect(cls('Pay')).toContain('hover:bg-[var(--color-accent-pressed)]');
    expect(cls('Start')).toContain('bg-[var(--color-ink)]');
    expect(cls('Start')).toContain('text-[var(--color-on-ink)]');
    expect(cls('Start')).toContain('hover:bg-[var(--color-ink-hover)]');
    expect(cls('Save')).toContain('bg-[var(--color-surface-subtle)]');
    expect(cls('Save')).toContain('hover:bg-[var(--color-surface-subtle-hover)]');
    expect(cls('Void')).toContain('bg-[var(--color-destructive-bg)]');
    expect(cls('Void')).toContain('text-[var(--color-destructive-text)]');
    expect(cls('Void')).toContain('hover:bg-[var(--color-destructive-bg-hover)]');
    expect(cls('Close')).toContain('bg-transparent');
    expect(cls('Close')).toContain('hover:bg-[var(--color-surface-subtle)]');
    for (const name of ['Pay', 'Start', 'Save', 'Void', 'Close']) {
      expect(cls(name)).not.toMatch(/\bborder\b|border-\[/);
    }
    expectNoBorderedControls(container);
  });
});

describe('Button disabled states', () => {
  it('keeps a disabled pay button readable: soft fill and secondary text, no fade, no hover', () => {
    render(
      <>
        <Button variant="pay" disabled>
          Add a menu item first
        </Button>
        <Button variant="primary" disabled>
          Start
        </Button>
      </>
    );
    const pay = screen.getByRole('button', { name: 'Add a menu item first' }).className;
    expect(pay).toContain('disabled:bg-[var(--color-surface-subtle)]');
    expect(pay).toContain('disabled:text-[var(--color-text-secondary)]');
    expect(pay).not.toContain('opacity');
    // The pressed accent only answers an enabled button.
    expect(pay).toContain('enabled:hover:bg-[var(--color-accent-pressed)]');
    expect(pay).not.toMatch(/(^|\s)hover:bg-/);
    // Other tiers keep the existing fade.
    expect(screen.getByRole('button', { name: 'Start' }).className).toContain('disabled:opacity-60');
  });
});

describe('Modal accessibility', () => {
  it('closes on Escape and renders dialog role with aria-modal', () => {
    const onClose = vi.fn();
    render(
      <Modal open title="Choose table" onClose={onClose}>
        <button type="button">Meja 01</button>
      </Modal>
    );
    const dialog = screen.getByRole('dialog', { name: 'Choose table' });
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
          <Modal open={open} title="Choose table" onClose={() => setOpen(false)}>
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
    const closeBtn = screen.getByRole('button', { name: 'Close dialog' });
    const meja2 = screen.getByRole('button', { name: 'Meja 02' });

    expect(closeBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(meja2).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab' });
    expect(closeBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Choose table' })).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('dims the page with the overlay token and gives the close button no border', () => {
    render(
      <Modal open title="Choose table" onClose={vi.fn()}>
        <button type="button">Meja 01</button>
      </Modal>
    );
    expect(document.querySelector('[class*="bg-[var(--color-overlay)]"]')).not.toBeNull();
    expect(document.body.innerHTML).not.toContain('#1C1917');
    const closeBtn = screen.getByRole('button', { name: 'Close dialog' });
    expect(closeBtn.className).toContain('min-h-[48px]');
    expect(closeBtn.className).toContain('min-w-[48px]');
    expect(closeBtn.className).toContain('bg-transparent');
    expectNoBorderedControls(document.body);
  });

  // Owner's report (2026-12-31): the Delete menu? confirm opened behind the Edit menu & recipe form,
  // because the confirm comes first in the page's JSX and both sat on the same layer.
  function StackedModalsHarness() {
    const [editOpen, setEditOpen] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    return (
      <div>
        <button type="button" onClick={() => setEditOpen(true)}>
          Edit Fried Rice
        </button>
        <Modal open={confirmOpen} title="Delete menu?" onClose={() => setConfirmOpen(false)}>
          <button type="button">Yes, delete menu</button>
        </Modal>
        <Modal open={editOpen} title="Edit menu & recipe" onClose={() => setEditOpen(false)}>
          <button type="button" onClick={() => setConfirmOpen(true)}>
            Delete
          </button>
        </Modal>
      </div>
    );
  }

  function layerOf(dialogName: string): number {
    const dialog = screen.getByRole('dialog', { name: dialogName });
    return Number((dialog.parentElement as HTMLElement).style.zIndex);
  }

  it('puts the dialog opened last on top, wherever it sits in the page', () => {
    render(<StackedModalsHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Fried Rice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(layerOf('Delete menu?')).toBeGreaterThan(layerOf('Edit menu & recipe'));
  });

  it('keeps a dialog opened after an earlier one closed above the one still open', () => {
    function ThreeModalsHarness() {
      const [openA, setOpenA] = useState(false);
      const [openB, setOpenB] = useState(false);
      const [openC, setOpenC] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpenA(true)}>Open A</button>
          <button type="button" onClick={() => setOpenB(true)}>Open B</button>
          <button type="button" onClick={() => setOpenC(true)}>Open C</button>
          <Modal open={openA} title="Dialog A" onClose={() => setOpenA(false)}>
            <p>A</p>
          </Modal>
          <Modal open={openC} title="Dialog C" onClose={() => setOpenC(false)}>
            <p>C</p>
          </Modal>
          <Modal open={openB} title="Dialog B" onClose={() => setOpenB(false)}>
            <p>B</p>
          </Modal>
        </div>
      );
    }

    render(<ThreeModalsHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open B' }));
    // A closes while B stays open, then C opens: counting what is open would give C B's layer again.
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Dialog A' })).getByRole('button', { name: 'Close dialog' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open C' }));

    expect(layerOf('Dialog C')).toBeGreaterThan(layerOf('Dialog B'));
  });

  it('closes only the top dialog on Escape and gives focus back to the button that opened it', () => {
    render(<StackedModalsHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Fried Rice' }));
    const deleteBtn = screen.getByRole('button', { name: 'Delete' });
    deleteBtn.focus();
    fireEvent.click(deleteBtn);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Delete menu?' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Edit menu & recipe' })).toBeInTheDocument();
    expect(deleteBtn).toHaveFocus();
  });

  it('keeps Tab inside the top dialog while another dialog is open under it', () => {
    render(<StackedModalsHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Fried Rice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = screen.getByRole('dialog', { name: 'Delete menu?' });

    fireEvent.keyDown(document, { key: 'Tab' });
    expect(confirm.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(confirm.contains(document.activeElement)).toBe(true);
  });

  it('keeps the page from scrolling until the last open dialog closes, in any closing order', () => {
    document.body.style.overflow = '';
    render(<StackedModalsHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Fried Rice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(document.body.style.overflow).toBe('hidden');

    // The form under the confirm closes first, as it does after a successful delete.
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Edit menu & recipe' })).getByRole('button', { name: 'Close dialog' }));
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
  });

  it('does not render dialog when closed', () => {
    render(
      <Modal open={false} title="Choose table" onClose={vi.fn()}>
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
          actionLabel="Try again"
          onAction={retry}
        />
        <LabeledInput
          id="kode-kupon"
          label="Coupon code"
          error="This coupon code has expired."
        />
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText('Coupon code');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(2);
    const inputError = alerts.find((el) => el.id === 'kode-kupon-error');
    expect(inputError).toBeDefined();
    expect(inputError).toHaveTextContent('This coupon code has expired.');
    expect(input).toHaveAttribute('aria-describedby', 'kode-kupon-error');
  });

  it('outlines LabeledInput with the input border token', () => {
    render(<LabeledInput id="kode-kupon" label="Coupon code" />);
    expect(screen.getByLabelText('Coupon code').className).toContain(
      'border-[var(--color-border-input)]'
    );
  });

  it('keeps the destructive border on a LabeledInput that shows an error', () => {
    render(<LabeledInput id="kode-kupon" label="Coupon code" error="Expired." />);
    const cls = screen.getByLabelText('Coupon code').className;
    expect(cls).toContain('border-[var(--color-destructive)]');
    expect(cls).not.toContain('border-[var(--color-border-input)]');
  });

  it('renders loading and empty states cleanly', () => {
    const { rerender } = render(
      <StateView
        status="loading"
        title="Loading menu..."
        description="Mohon tunggu sebentar."
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading menu...');

    rerender(
      <StateView
        status="empty"
        title="No active menus yet."
        description="Tambah menu di Admin untuk mulai bertransaksi."
      />
    );
    expect(screen.getByText('No active menus yet.')).toBeInTheDocument();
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

    fireEvent.click(screen.getByRole('button', { name: 'Delete one digit' }));
    expect(onChange).toHaveBeenCalledWith('1');

    const clearButton = screen.getByRole('button', { name: 'Clear' });
    expect(clearButton.className).toContain('text-body');
    expect(clearButton.className).toContain('font-semibold');
    expect(clearButton.className).not.toContain('text-title');
    expect(clearButton.className).not.toContain('font-bold');
    fireEvent.click(clearButton);
    expect(onChange).toHaveBeenCalledWith('');

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('draws numpad keys as filled cells without borders', () => {
    render(<Numpad value="12" onChange={vi.fn()} onSubmit={vi.fn()} />);
    const pad = screen.getByRole('group', { name: 'Number pad' });
    expectNoBorderedControls(pad);
    for (const name of ['1', 'Clear', 'Delete one digit']) {
      const cls = screen.getByRole('button', { name }).className;
      expect(cls).toContain('bg-[var(--color-surface-subtle)]');
      expect(cls).toContain('hover:bg-[var(--color-surface-subtle-hover)]');
      expect(cls).not.toMatch(/\bborder\b|border-\[/);
    }
  });

  it('shows its submit key unless showSubmit is off, and then holds only the 12 keys', () => {
    const { unmount } = render(<Numpad value="12" onChange={vi.fn()} onSubmit={vi.fn()} />);
    expect(within(screen.getByRole('group', { name: 'Number pad' })).getAllByRole('button')).toHaveLength(13);
    expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();
    unmount();

    const onChange = vi.fn();
    render(<Numpad value="12" onChange={onChange} showSubmit={false} />);
    const pad = screen.getByRole('group', { name: 'Number pad' });
    expect(within(pad).getAllByRole('button')).toHaveLength(12);
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
    fireEvent.click(within(pad).getByRole('button', { name: '5' }));
    expect(onChange).toHaveBeenCalledWith('125');
  });
});
