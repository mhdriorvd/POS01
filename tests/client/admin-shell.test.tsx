import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AdminShell } from '../../src/client/features/admin/AdminShell';
import { InventoryBatchPage } from '../../src/client/features/admin/InventoryBatchPage';
import { LoginPage } from '../../src/client/features/auth/LoginPage';
import { clearAuthToken } from '../../src/client/lib/api';

const originalFetch = globalThis.fetch;

beforeEach(() => {
  clearAuthToken();
  vi.restoreAllMocks();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AdminShell navigation accessibility', () => {
  it('groups destinations, toggles collapse with aria-expanded, and marks active route with aria-current', () => {
    const onLogout = vi.fn();
    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <AdminShell outletName="Kafe Uji" userName="Pemilik" onLogout={onLogout}>
          <h1>Stok dan Sub-Resep</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    expect(screen.getByText('Katalog & Resep')).toBeInTheDocument();
    expect(screen.getByText('Inventory')).toBeInTheDocument();
    expect(screen.getByText('Operasional')).toBeInTheDocument();
    expect(screen.getByText('Laporan')).toBeInTheDocument();
    expect(screen.getByText('Pengaturan')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Stok & Bahan/i })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: /Menu & Resep/i })).not.toHaveAttribute(
      'aria-current',
    );

    const toggle = screen.getByRole('button', { name: /Ciutkan menu/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Collapsed rail keeps accessible names and active marker
    expect(screen.getByRole('link', { name: /Stok & Bahan/i })).toHaveAttribute(
      'aria-current',
      'page',
    );

    expect(screen.getByText('Kafe Uji')).toBeInTheDocument();
    expect(screen.getByText('Pemilik')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Keluar/i }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('uses [LOGO KAFE] fallback when outlet name is empty', () => {
    render(
      <MemoryRouter initialEntries={['/admin/menu']}>
        <AdminShell outletName="   " userName="Pemilik" onLogout={vi.fn()}>
          <h1>Menu</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    expect(screen.getAllByText('[LOGO KAFE]').length).toBeGreaterThanOrEqual(1);
  });

  it('opens mobile drawer, closes on Escape, and restores focus to trigger button', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/tables']}>
        <AdminShell outletName="Kafe Uji" userName="Pemilik" onLogout={vi.fn()}>
          <h1>Meja & QR</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    const trigger = screen.getByRole('button', { name: /Buka menu navigasi/i });
    trigger.focus();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const dialog = screen.getByRole('dialog', { name: /Menu navigasi/i });
    expect(dialog).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Menu navigasi/i })).not.toBeInTheDocument();
    });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });
});

describe('InventoryBatchPage states', () => {
  it('shows loading state and then empty state with add ingredient action', async () => {
    let resolveIngredients!: (value: Response) => void;
    globalThis.fetch = vi.fn().mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveIngredients = resolve;
      }),
    );

    render(
      <MemoryRouter>
        <InventoryBatchPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/Memuat daftar bahan/i);

    resolveIngredients(jsonResponse({ ingredients: [] }));

    await waitFor(() => {
      expect(screen.getByText(/Belum ada bahan baku atau sub-resep/i)).toBeInTheDocument();
    });
    expect(
      screen.getAllByRole('button', { name: /Tambah bahan/i }).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('shows error state with retry action when API fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: 'Server tidak merespons.', code: 'SERVER_ERROR' }, 500),
      )
      .mockResolvedValueOnce(jsonResponse({ ingredients: [] }));
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <InventoryBatchPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Daftar bahan gagal dimuat/i);
    });

    fireEvent.click(screen.getByRole('button', { name: /Coba lagi/i }));

    await waitFor(() => {
      expect(screen.getByText(/Belum ada bahan baku atau sub-resep/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('LoginPage validation', () => {
  it('validates email and password inline before sending request', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <LoginPage onLoginSuccess={vi.fn()} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Masuk ke sistem/i }));

    expect(screen.getByText(/Email wajib diisi/i)).toBeInTheDocument();
    expect(screen.getByText(/Kata sandi wajib diisi/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Email/i), {
      target: { value: 'bukan-email' },
    });
    fireEvent.change(screen.getByLabelText(/Kata sandi/i), {
      target: { value: 'rahasia123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke sistem/i }));

    expect(screen.getByText(/Format email tidak valid/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('displays server error message when login returns 401', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      jsonResponse({ error: 'Email atau kata sandi salah.', code: 'INVALID_CREDENTIALS' }, 401),
    );

    render(
      <MemoryRouter>
        <LoginPage onLoginSuccess={vi.fn()} />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Email/i), {
      target: { value: 'pemilik@kafe.id' },
    });
    fireEvent.change(screen.getByLabelText(/Kata sandi/i), {
      target: { value: 'salah123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Masuk ke sistem/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Email atau kata sandi salah.');
    });
  });
});
