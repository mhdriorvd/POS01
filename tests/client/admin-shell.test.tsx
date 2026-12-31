import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AdminShell } from '../../src/client/features/admin/AdminShell';
import { CouponSettingsPage } from '../../src/client/features/admin/CouponSettingsPage';
import { InventoryBatchPage } from '../../src/client/features/admin/InventoryBatchPage';
import { MenuRecipePage } from '../../src/client/features/admin/MenuRecipePage';
import { TableQrPage } from '../../src/client/features/admin/TableQrPage';
import { LoginPage } from '../../src/client/features/auth/LoginPage';
import { LOGIN_BRANDING_STORAGE_KEY } from '../../src/client/features/auth/loginBranding';
import {
  authApi,
  catalogApi,
  setUnauthorizedHandler,
} from '../../src/client/lib/api';
import { formatTableCode } from '../../src/shared/tableCodes';
import { expectNoBorderedControls } from './helpers/themeGuards';

// jsdom has no canvas: hand the chosen file through unshrunk.
vi.mock('../../src/client/features/admin/photoCompress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/client/features/admin/photoCompress')>();
  return { ...actual, compressPhoto: vi.fn(async (file: Blob) => file) };
});

const originalFetch = globalThis.fetch;

beforeEach(() => {
  setUnauthorizedHandler(null);
  globalThis.sessionStorage?.clear();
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

/** Retired token names: no element of a restyled admin screen may still carry them. */
function expectNoLegacyThemeClasses(root: HTMLElement): void {
  const offenders = Array.from(root.querySelectorAll('[class]'))
    .filter((el) => /nav-active|accent-pay|border-control|#1C1917/i.test(el.getAttribute('class') ?? ''))
    .map((el) => `${el.tagName.toLowerCase()}: ${(el.textContent ?? '').trim().slice(0, 40)}`);
  expect(offenders, 'elements with a retired theme token').toEqual([]);
}

describe('AdminShell navigation accessibility', () => {
  it('groups destinations, toggles collapse with aria-expanded, and marks active route with aria-current', () => {
    const onLogout = vi.fn();
    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <AdminShell outletName="Kafe Uji" userName="Owner" onLogout={onLogout}>
          <h1>Stok dan Sub-Resep</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    expect(screen.getByText('Catalog & recipes')).toBeInTheDocument();
    expect(screen.getByText('Inventory')).toBeInTheDocument();
    expect(screen.getByText('Operations')).toBeInTheDocument();
    // The group heading and its Reports page share one name
    expect(screen.getAllByText('Reports')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/admin/reports');
    expect(screen.queryByText('Report summary')).not.toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /^Stock$/i })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: /Menu & recipes/i })).not.toHaveAttribute(
      'aria-current',
    );

    const toggle = screen.getByRole('button', { name: /Collapse menu/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Collapsed rail keeps accessible names and active marker
    expect(screen.getByRole('link', { name: /^Stock$/i })).toHaveAttribute(
      'aria-current',
      'page',
    );

    expect(screen.getByText('Kafe Uji')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Sign out/i }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('marks the active destination with the tint, a brown accent label and bold weight, and keeps the shell borderless', () => {
    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <AdminShell outletName="Kafe Uji" userName="Owner" onLogout={vi.fn()}>
          <h1>Stock</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    const expectActiveMarker = (nav: HTMLElement) => {
      const current = within(nav)
        .getAllByRole('link')
        .find((link) => link.getAttribute('aria-current') === 'page')!;
      expect(current).toHaveAccessibleName('Stock');
      expect(current.className).toContain('bg-[var(--color-surface-active)]');
      expect(current.className).toContain('text-[var(--color-accent)]');
      expect(current.className).toContain('font-bold');
      const others = within(nav)
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-current') !== 'page');
      expect(others.length).toBeGreaterThan(1);
      for (const other of others) {
        expect(other.className).not.toContain('text-[var(--color-accent)]');
        expect(other.className).not.toContain('bg-[var(--color-surface-active)]');
        expect(other.className).toContain('text-[var(--color-text-primary)]');
        expect(other.className).toContain('hover:bg-[var(--color-surface-subtle)]');
      }
    };

    const desktopNav = screen.getByRole('navigation', { name: 'Admin navigation' });
    expectActiveMarker(desktopNav);
    expectNoBorderedControls(document.body);

    // The marker survives icon-only mode
    fireEvent.click(screen.getByRole('button', { name: 'Collapse menu' }));
    expectActiveMarker(desktopNav);
    expectNoBorderedControls(document.body);

    // And the mobile drawer, whose scrim uses the overlay token
    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    expectActiveMarker(screen.getByRole('navigation', { name: 'Mobile admin navigation' }));
    const scrim = screen.getByRole('dialog', { name: /Navigation menu/i }).previousElementSibling!;
    expect(scrim.className).toContain('bg-[var(--color-overlay)]');
    expectNoBorderedControls(document.body);
  });

  it('uses the app name as fallback when outlet name is empty', () => {
    render(
      <MemoryRouter initialEntries={['/admin/menu']}>
        <AdminShell outletName="   " userName="Owner" onLogout={vi.fn()}>
          <h1>Menu</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    expect(screen.getAllByText('Azhariv Coffee').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('[LOGO KAFE]')).not.toBeInTheDocument();
  });

  it('links to the cashier screen from the sidebar, including the collapsed rail and the mobile drawer', () => {
    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <AdminShell outletName="Kafe Uji" userName="Owner" onLogout={vi.fn()}>
          <h1>Stock</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    const desktopNav = screen.getByRole('navigation', { name: 'Admin navigation' });
    const cashierLink = within(desktopNav).getByRole('link', { name: 'Cashier screen' });
    expect(cashierLink).toHaveAttribute('href', '/pos');
    expect(cashierLink).not.toHaveAttribute('aria-current');

    fireEvent.click(screen.getByRole('button', { name: 'Collapse menu' }));
    expect(within(desktopNav).getByRole('link', { name: 'Cashier screen' })).toHaveAttribute('href', '/pos');

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const mobileNav = screen.getByRole('navigation', { name: 'Mobile admin navigation' });
    expect(within(mobileNav).getByRole('link', { name: 'Cashier screen' })).toHaveAttribute('href', '/pos');
  });

  it('opens mobile drawer, closes on Escape, and restores focus to trigger button', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/tables']}>
        <AdminShell outletName="Kafe Uji" userName="Owner" onLogout={vi.fn()}>
          <h1>Tables & QR</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    const trigger = screen.getByRole('button', { name: /Open navigation menu/i });
    trigger.focus();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const dialog = screen.getByRole('dialog', { name: /Navigation menu/i });
    expect(dialog).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Navigation menu/i })).not.toBeInTheDocument();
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

    expect(screen.getByRole('status')).toHaveTextContent(/Loading ingredients/i);

    resolveIngredients(jsonResponse({ ingredients: [] }));

    await waitFor(() => {
      expect(screen.getByText(/No ingredients yet/i)).toBeInTheDocument();
    });
    expect(
      screen.getAllByRole('button', { name: /Add ingredient/i }).length,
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
      expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't load ingredients/i);
    });

    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));

    await waitFor(() => {
      expect(screen.getByText(/No ingredients yet/i)).toBeInTheDocument();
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

    // The login card sits on the canvas: card shadow and radius 16, no outline
    const loginCard = screen.getByRole('main');
    expect(loginCard.className).toContain('rounded-[var(--radius-lg)]');
    expect(loginCard.className).toContain('shadow-[var(--shadow-card)]');
    expect(loginCard.className).not.toMatch(/(^|\s)border(\s|$)/);

    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    expect(screen.getByText(/Enter your email/i)).toBeInTheDocument();
    expect(screen.getByText(/Enter your password/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/auth/login', expect.anything());

    fireEvent.change(screen.getByLabelText(/Email/i), {
      target: { value: 'bukan-email' },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'rahasia123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    expect(screen.getByText(/That email address isn't valid/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/auth/login', expect.anything());
  });

  it('displays server error message when login returns 401', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url === '/api/auth/branding'
          ? jsonResponse({ branding: null })
          : jsonResponse({ error: 'Email atau kata sandi salah.', code: 'INVALID_CREDENTIALS' }, 401),
      ),
    );

    render(
      <MemoryRouter>
        <LoginPage onLoginSuccess={vi.fn()} />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Email/i), {
      target: { value: 'pemilik@kafe.id' },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'salah123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Email atau kata sandi salah.');
    });
  });
});

describe('LoginPage outlet branding', () => {
  afterEach(() => {
    window.localStorage.removeItem(LOGIN_BRANDING_STORAGE_KEY);
  });

  it('shows the outlet logo and name from the server and remembers them', async () => {
    globalThis.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        jsonResponse({ branding: { name: 'Rindang Kopi & Dapur', logoUrl: '/demo/logo-rindang.svg' } }),
      ),
    );

    render(
      <MemoryRouter>
        <LoginPage onLoginSuccess={vi.fn()} />
      </MemoryRouter>,
    );

    // The logo stands in for the name and carries it as its accessible name.
    const logo = await screen.findByRole('img', { name: 'Rindang Kopi & Dapur' });
    expect(logo).toHaveAttribute('src', '/demo/logo-rindang.svg');
    expect(screen.queryByText('Rindang Kopi & Dapur')).not.toBeInTheDocument();
    expect(screen.queryByText('Point of sale')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sign in to your account' })).toBeInTheDocument();
    expect(screen.queryByText('[LOGO KAFE]')).not.toBeInTheDocument();
    expect(screen.queryByText(/owner account/i)).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(LOGIN_BRANDING_STORAGE_KEY) ?? 'null')).toEqual({
      name: 'Rindang Kopi & Dapur',
      logoUrl: '/demo/logo-rindang.svg',
    });
  });

  it('falls back to the shop icon and the outlet name when the logo fails to load', async () => {
    globalThis.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(jsonResponse({ branding: { name: 'Rindang Kopi & Dapur', logoUrl: '/missing.svg' } })),
    );

    render(
      <MemoryRouter>
        <LoginPage onLoginSuccess={vi.fn()} />
      </MemoryRouter>,
    );

    fireEvent.error(await screen.findByRole('img', { name: 'Rindang Kopi & Dapur' }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Rindang Kopi & Dapur')).toBeInTheDocument();
    expect(screen.getByText('Point of sale')).toBeInTheDocument();
  });

  it('keeps the cached outlet name while offline and falls back to the app name without one', async () => {
    window.localStorage.setItem(
      LOGIN_BRANDING_STORAGE_KEY,
      JSON.stringify({ name: 'Kafe Tersimpan', logoUrl: null }),
    );
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    const { unmount } = render(
      <MemoryRouter>
        <LoginPage onLoginSuccess={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Kafe Tersimpan')).toBeInTheDocument();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.getByText('Kafe Tersimpan')).toBeInTheDocument();
    unmount();

    window.localStorage.removeItem(LOGIN_BRANDING_STORAGE_KEY);
    render(
      <MemoryRouter>
        <LoginPage onLoginSuccess={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Azhariv Coffee')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
});

describe('Fix Round 1 regression tests', () => {
  it('supports WAI-ARIA ArrowRight keyboard tab navigation and renders error state across InventoryBatchPage tabs', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ error: 'Basis data sibuk.', code: 'DB_BUSY' }, 500),
      );
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <InventoryBatchPage />
      </MemoryRouter>,
    );

    const firstTab = screen.getByRole('tab', { name: 'Ingredients' });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't load ingredients/i);
    });

    expect(firstTab).toHaveAttribute('tabindex', '0');
    const stockInTab = screen.getByRole('tab', { name: 'Stock in' });
    expect(stockInTab).toHaveAttribute('tabindex', '-1');

    // Selected tab is ink, the others a soft fill, and nothing carries an outline
    expect(firstTab.className).toContain('bg-[var(--color-ink)]');
    expect(stockInTab.className).toContain('bg-[var(--color-surface-subtle)]');
    expect(stockInTab.className).not.toContain('bg-[var(--color-ink)]');
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);

    firstTab.focus();
    fireEvent.keyDown(firstTab, { key: 'ArrowRight' });
    expect(stockInTab).toHaveFocus();
    expect(stockInTab).toHaveAttribute('aria-selected', 'true');
    expect(stockInTab.className).toContain('bg-[var(--color-ink)]');
    expect(firstTab.className).toContain('bg-[var(--color-surface-subtle)]');
    expect(stockInTab).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      stockInTab.getAttribute('id'),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't load ingredients/i);

    fireEvent.keyDown(stockInTab, { key: 'ArrowRight' });
    const opnameTab = screen.getByRole('tab', { name: 'Stock count' });
    expect(opnameTab).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't load ingredients/i);

    // Stock count and Waste are separate tabs, count first because it is used every day
    fireEvent.keyDown(opnameTab, { key: 'ArrowRight' });
    const wasteTab = screen.getByRole('tab', { name: 'Waste' });
    expect(wasteTab).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't load ingredients/i);
  });

  it('shows every ingredient with its stock on the count sheet and saves only the counted rows', async () => {
    const ingredient = (id: string, sku: string, name: string, baseUnit: string, currentStock: number) => ({
      id,
      outletId: 'out-1',
      sku,
      name,
      ingredientType: 'RAW',
      baseUnit,
      purchaseUnit: baseUnit,
      purchaseConversion: 1,
      currentStock,
      minStock: 100,
      wacCostMicros: 15000,
      subRecipeYieldQty: null,
      category: null,
      isActive: true,
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    });
    const mockIngredients = [
      ingredient('ing-1', 'GULAP', 'Gula Pasir', 'gram', 500),
      ingredient('ing-2', 'SUSUF', 'Susu Full Cream', 'ml', 0),
    ];

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(jsonResponse({ ingredients: mockIngredients }));
      }
      if (url.includes('/api/inventory/opname') && init?.method === 'POST') {
        return Promise.resolve(
          jsonResponse({
            opnames: [{ id: 'op-1', ingredientId: 'ing-1', systemQty: 500, physicalStock: 450, diffQty: -50 }],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <InventoryBatchPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Gula Pasir')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Stock count' }));
    const table = screen.getByRole('table');
    const gulaRow = within(table).getByRole('row', { name: /Gula Pasir/ });
    expect(gulaRow).toHaveTextContent('500 gram');
    const susuRow = within(table).getByRole('row', { name: /Susu Full Cream/ });
    expect(susuRow).toHaveTextContent('Out of stock');
    expect(screen.getByText('0 of 2 counted')).toBeInTheDocument();

    // Nothing typed: the error shows in the card and nothing is sent
    fireEvent.click(screen.getByRole('button', { name: 'Save stock count' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter the counted stock for at least one ingredient.',
    );

    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/api/inventory/opname')),
    ).toBe(false);

    // Thousand dots appear while typing, and a minus sign can't be typed
    const gulaInput = screen.getByLabelText('Counted stock of Gula Pasir in gram');
    fireEvent.change(gulaInput, { target: { value: '-12500' } });
    expect(gulaInput).toHaveValue('12.500');
    expect(gulaRow).toHaveTextContent('+12.000 gram');

    fireEvent.change(gulaInput, { target: { value: '450' } });
    expect(gulaRow).toHaveTextContent('-50 gram');
    expect(screen.getByText('1 of 2 counted')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Note for Gula Pasir'), { target: { value: 'Sack torn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save stock count' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Stock count saved for 1 ingredient. Stock now matches what you counted.',
    );
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/inventory/opname'));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      items: [{ ingredientId: 'ing-1', physicalStock: 450, note: 'Sack torn' }],
    });
    expect(screen.getByLabelText('Counted stock of Gula Pasir in gram')).toHaveValue('');
  });

  it('uses aria-pressed filter group on TableQrPage and shows empty filtered StateView with reset action', async () => {
    let tablesState = [
      {
        id: 'tbl-1',
        outletId: 'out-1',
        area: 'Indoor',
        code: 'IND-01',
        label: 'Meja 01',
        qrToken: 'abcdef1234567890',
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'tbl-2',
        outletId: 'out-1',
        area: 'Outdoor',
        code: 'OUT-01',
        label: 'Meja 02',
        qrToken: '1234567890abcdef',
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
    ];

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/catalog/tables/tbl-1') && init?.method === 'PATCH') {
        // Another admin deleted the table before this save went through, so the reload finds Indoor empty.
        const saved = tablesState[0];
        tablesState = tablesState.filter((t) => t.id !== 'tbl-1');
        return Promise.resolve(jsonResponse({ table: saved }));
      }
      if (url.includes('/api/catalog/table-areas')) {
        return Promise.resolve(
          jsonResponse({
            areas: [
              { id: 'area-1', name: 'Indoor', isActive: true, tableCount: 1 },
              { id: 'area-2', name: 'Outdoor', isActive: true, tableCount: 1 },
            ],
          }),
        );
      }
      if (url.includes('/api/catalog/tables')) {
        return Promise.resolve(jsonResponse({ tables: tablesState }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <TableQrPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Meja 01')).toBeInTheDocument();
    });

    // The Tables and Areas tabs sit above the area filter chips.
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Tables', 'Areas']);
    const filterGroup = screen.getByRole('group', { name: 'Filter tables by area' });
    expect(filterGroup).toBeInTheDocument();

    const indoorBtn = within(filterGroup).getByRole('button', { name: /^Indoor/ });
    fireEvent.click(indoorBtn);
    expect(indoorBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Meja 02')).not.toBeInTheDocument();
    // Pressed filter is a tinted pill with an ink ring, unpressed is a soft fill, and no control keeps an outline
    expect(indoorBtn.className).toContain('bg-[var(--color-surface-active)]');
    expect(within(filterGroup).getByRole('button', { name: /^All/ }).className).toContain(
      'bg-[var(--color-surface-subtle)]',
    );
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);

    // The sole Indoor table goes while the Indoor filter is on screen
    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 01' }));
    expect(screen.getByRole('checkbox').className).toContain('accent-[var(--color-ink)]');
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
    fireEvent.click(screen.getByRole('button', { name: /Save table/i }));

    await waitFor(() => {
      expect(screen.getByText(/No tables in this area/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Show all areas/i }));
    expect(screen.queryByText('Meja 01')).toBeNull();
    expect(screen.getByText('Meja 02')).toBeInTheDocument();
  });

  it('keeps QR token regeneration inside the table edit form behind an inline confirmation', async () => {
    let token = 'abcdef1234567890';
    const makeTable = () => ({
      id: 'tbl-1',
      outletId: 'out-1',
      area: 'Indoor',
      code: 'IND-01',
      label: 'Meja 01',
      qrToken: token,
      isActive: true,
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/regenerate-qr') && init?.method === 'POST') {
        token = 'zz99yy88xx77ww66';
        return Promise.resolve(jsonResponse({ table: makeTable() }));
      }
      if (url.includes('/api/catalog/table-areas')) {
        return Promise.resolve(
          jsonResponse({
            areas: [{ id: 'area-1', name: 'Indoor', isActive: true, tableCount: 1 }],
          }),
        );
      }
      if (url.includes('/api/catalog/tables')) {
        return Promise.resolve(jsonResponse({ tables: [makeTable()] }));
      }
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <MemoryRouter>
        <TableQrPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Meja 01')).toBeInTheDocument();
    });

    // The row offers only Lihat QR and Ubah
    expect(screen.queryByRole('button', { name: /Regenerate QR token/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 01' }));
    const tokenSection = screen.getByRole('region', { name: 'QR token' });
    expect(within(tokenSection).getByText('abcdef12...')).toBeInTheDocument();

    fireEvent.click(within(tokenSection).getByRole('button', { name: /Regenerate QR token/i }));
    expect(within(tokenSection).getByText(/stops working right away/i)).toBeInTheDocument();
    // Focus lands on the safe choice, then returns to the trigger after cancelling
    expect(within(tokenSection).getByRole('button', { name: 'Keep current token' })).toHaveFocus();
    // Cancelling the confirmation makes no request
    fireEvent.click(within(tokenSection).getByRole('button', { name: 'Keep current token' }));
    expect(within(tokenSection).getByRole('button', { name: /Regenerate QR token/i })).toHaveFocus();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/regenerate-qr')),
    ).toBe(false);

    fireEvent.click(within(tokenSection).getByRole('button', { name: /Regenerate QR token/i }));
    fireEvent.click(within(tokenSection).getByRole('button', { name: /Yes, regenerate token/i }));

    expect(await within(tokenSection).findByRole('status')).toHaveTextContent(/New QR is active/i);
    expect(within(tokenSection).getByText('zz99yy88...')).toBeInTheDocument();
    expect(within(tokenSection).getByRole('button', { name: /View new QR/i })).toHaveFocus();
  });

  it('shows the quick override button only on sold-out or overridden menus and saves the override from the edit form', async () => {
    const baseProduct = {
      outletId: 'out-1',
      categoryId: null,
      barcode: null,
      description: '',
      imageUrl: null,
      productType: 'REGULAR',
      station: 'BAR',
      priceRp: 20000,
      isActive: true,
      sortOrder: 0,
      unavailableVariantIds: [],
      channelPrices: { GOFOOD: 24000 },
      channelPriceOverrides: [],
      estimatedCogsRp: 8000,
      normalMarginPct: 60,
      ojolNetMarginPct: { GOFOOD: 33.33 },
      baseRecipe: [],
      variantGroups: [],
      comboItems: [],
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    };
    const products = [
      { ...baseProduct, id: 'p-ok', sku: 'MNU-1', name: 'Americano', manualAvailableOverride: false, isAvailable: true },
      { ...baseProduct, id: 'p-out', sku: 'MNU-2', name: 'Matcha Latte', manualAvailableOverride: false, isAvailable: false },
      { ...baseProduct, id: 'p-ovr', sku: 'MNU-3', name: 'Croissant', manualAvailableOverride: true, isAvailable: true },
    ];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/override') && init?.method === 'PATCH') {
        return Promise.resolve(jsonResponse({ product: products[0] }));
      }
      if (url.includes('/api/catalog/products/p-ok') && init?.method === 'PATCH') {
        return Promise.resolve(jsonResponse({ product: products[0] }));
      }
      if (url.includes('/api/catalog/products/deleted')) {
        return Promise.resolve(jsonResponse({ products: [] }));
      }
      if (url.includes('/api/catalog')) {
        return Promise.resolve(
          jsonResponse({
            categories: [],
            products,
            deliveryChannels: [
              {
                id: 'ch-1',
                outletId: 'out-1',
                channelCode: 'GOFOOD',
                displayName: 'GoFood',
                isActive: true,
                defaultMarkupPct: 20,
                commissionPct: 20,
                createdAt: '2026-12-23T00:00:00.000Z',
                updatedAt: '2026-12-23T00:00:00.000Z',
              },
            ],
          }),
        );
      }
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(jsonResponse({ ingredients: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <MemoryRouter>
        <MenuRecipePage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Americano')).toBeInTheDocument();
    });

    const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;
    expect(within(rowOf('Americano')).queryByRole('button', { name: /override/i })).not.toBeInTheDocument();
    expect(within(rowOf('Matcha Latte')).getByRole('button', { name: 'Force available' })).toBeInTheDocument();
    expect(within(rowOf('Croissant')).getByRole('button', { name: 'Turn off override' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Ojol margin: channel, price and net margin on one compact line
    const ojol = within(rowOf('Americano')).getByText('GoFood').closest('dl') as HTMLElement;
    expect(ojol).toHaveTextContent('Rp24.000');

    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Americano' }));
    const overrideBox = screen.getByRole('checkbox', { name: /Force available/i });
    expect(overrideBox.className).toContain('accent-[var(--color-ink)]');
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
    expect(overrideBox).not.toBeChecked();
    fireEvent.click(overrideBox);
    fireEvent.click(screen.getByRole('button', { name: /Save menu/i }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/p-ok/override'));
      expect(call).toBeDefined();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ manualOverride: true });
    });
  });

  it('loads inactive ingredients, matches server Ojol net margin formula, and clears stale rule fields in MenuRecipePage', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/catalog/products/deleted')) {
        return Promise.resolve(jsonResponse({ products: [] }));
      }
      if (url.includes('/api/catalog')) {
        return Promise.resolve(
          jsonResponse({
            categories: [],
            products: [
              {
                id: 'prod-1',
                outletId: 'out-1',
                categoryId: null,
                sku: 'MNU-1',
                barcode: null,
                name: 'Kopi Susu',
                description: '',
                imageUrl: null,
                productType: 'REGULAR',
                station: 'BAR',
                priceRp: 20000,
                isActive: true,
                manualAvailableOverride: false,
                sortOrder: 0,
                isAvailable: true,
                unavailableVariantIds: [],
                channelPrices: { GOFOOD: 25000 },
                channelPriceOverrides: [{ channelCode: 'GOFOOD', overridePriceRp: 25000 }],
                estimatedCogsRp: 10000,
                normalMarginPct: 50,
                ojolNetMarginPct: { GOFOOD: 50 },
                baseRecipe: [
                  {
                    ingredientId: 'ing-inactive',
                    ingredientName: 'Susu Lama',
                    baseUnit: 'ml',
                    qty: 100,
                    roleTag: 'MILK',
                  },
                ],
                variantGroups: [
                  {
                    id: 'vg-1',
                    name: 'Ukuran',
                    isRequired: true,
                    isMultiSelect: false,
                    sortOrder: 0,
                    variants: [
                      {
                        id: 'vo-1',
                        name: 'Large',
                        priceDeltaRp: 5000,
                        isDefault: false,
                        sortOrder: 0,
                        isActive: true,
                        isAvailable: true,
                        rules: [
                          {
                            id: 'vr-1',
                            ruleType: 'ADD',
                            targetRoleTag: null,
                            targetIngredientId: 'ing-inactive',
                            replacementIngredientId: null,
                            qty: 50,
                            scaleFactor: null,
                          },
                        ],
                      },
                    ],
                  },
                ],
                comboItems: [],
                createdAt: '2026-12-23T00:00:00.000Z',
                updatedAt: '2026-12-23T00:00:00.000Z',
              },
            ],
            deliveryChannels: [
              {
                id: 'ch-1',
                outletId: 'out-1',
                channelCode: 'GOFOOD',
                displayName: 'GoFood',
                isActive: true,
                defaultMarkupPct: 20,
                commissionPct: 20,
                createdAt: '2026-12-23T00:00:00.000Z',
                updatedAt: '2026-12-23T00:00:00.000Z',
              },
            ],
          }),
        );
      }
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(
          jsonResponse({
            ingredients: [
              {
                id: 'ing-inactive',
                outletId: 'out-1',
                sku: 'SKU-OLD',
                name: 'Susu Lama',
                ingredientType: 'RAW',
                baseUnit: 'ml',
                purchaseUnit: 'ml',
                purchaseConversion: 1,
                currentStock: 0,
                minStock: 0,
                wacCostMicros: 100000,
                subRecipeYieldQty: null,
                category: null,
                isActive: false,
                createdAt: '2026-12-23T00:00:00.000Z',
                updatedAt: '2026-12-23T00:00:00.000Z',
              },
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock;

    render(
      <MemoryRouter>
        <MenuRecipePage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Kopi Susu')).toBeInTheDocument();
    });

    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/api/inventory/ingredients?includeInactive=true'),
      ),
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Edit Kopi Susu' }));
    // Inactive ingredient remains labeled and feeds accurate COGS (100 * 100 = Rp10.000)
    expect(screen.getAllByRole('option', { name: /Susu Lama \(ml\) \(inactive\)/i }).length).toBeGreaterThanOrEqual(1);
    // Delivery prices sit in a fold; its summary names the channel with its own price.
    const delivery = screen.getByRole('button', { name: /^Delivery channel prices/ });
    expect(delivery).toHaveTextContent('Own price on GoFood');
    fireEvent.click(delivery);
    // GoFood override 25.000, komisi 20% = 5.000, netRevenue = 20.000, cogs = 10.000 => margin 50%
    expect(screen.getByText(/Effective price: Rp25\.000 \| Est\. net margin:/i)).toBeInTheDocument();
    expect(screen.getByText(/Effective price: Rp25\.000 \| Est\. net margin:/i)).toHaveTextContent('50%');

    // Negative/invalid override never shows RpNaN
    fireEvent.change(screen.getByLabelText(/GoFood \(markup/i), { target: { value: 'abc' } });
    expect(screen.queryByText(/RpNaN/i)).not.toBeInTheDocument();

    // Switching ruleType clears stale targetIngredientId
    const ruleSelect = screen.getByLabelText(/Rule #1/i);
    fireEvent.change(ruleSelect, { target: { value: 'REMOVE' } });
    expect(screen.getByLabelText(/Or target ingredient/i)).toHaveValue('');
  });
});

describe('Final fix wave regression tests', () => {
  it('uses cookie-only credentials without sessionStorage/Bearer and invokes unauthorized handler on non-auth 401', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/login') {
        return Promise.resolve(
          jsonResponse({
            token: 'raw-secret-token',
            expiresAt: '2026-12-24T00:00:00.000Z',
            user: {
              id: 'u-1',
              outlet_id: 'out-1',
              name: 'Owner',
              email: 'owner@kafe.id',
              role: 'OWNER',
              is_active: true,
              has_pin: true,
              created_at: '2026-12-23T00:00:00.000Z',
              updated_at: '2026-12-23T00:00:00.000Z',
            },
          }),
        );
      }
      if (url === '/api/auth/me') {
        return Promise.resolve(
          jsonResponse({ error: 'Belum masuk.', code: 'UNAUTHORIZED' }, 401),
        );
      }
      return Promise.resolve(
        jsonResponse({ error: 'Sesi berakhir.', code: 'UNAUTHORIZED' }, 401),
      );
    });
    globalThis.fetch = fetchMock;

    await authApi.login('owner@kafe.id', 'rahasia123');
    expect(globalThis.sessionStorage.length).toBe(0);

    await expect(authApi.me()).rejects.toThrow();
    expect(onUnauthorized).not.toHaveBeenCalled();

    const catalogCall = catalogApi.getCatalog(true);
    await expect(catalogCall).rejects.toThrow();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    const lastInit = fetchMock.mock.calls[2][1] as RequestInit;
    expect(lastInit.credentials).toBe('include');
    const hdrs = (lastInit.headers ?? {}) as Record<string, string>;
    expect(hdrs.Authorization).toBeUndefined();
  });

  it('rejects /admin-evil redirect targets on LoginPage and allows /admin/tables', async () => {
    const ownerUser = {
      id: 'u-1',
      outlet_id: 'out-1',
      name: 'Owner',
      email: 'owner@kafe.id',
      role: 'OWNER',
      is_active: true,
      has_pin: true,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
    };
    globalThis.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          token: 'tok',
          expiresAt: '2026-12-24T00:00:00.000Z',
          user: ownerUser,
        }),
      ),
    );

    const { unmount } = render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/admin-evil' } }]}>
        <Routes>
          <Route path="/login" element={<LoginPage onLoginSuccess={vi.fn()} />} />
          <Route path="/admin/inventory" element={<div>Halaman Inventori</div>} />
          <Route path="/admin-evil" element={<div>Halaman Salah</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'owner@kafe.id' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'rahasia123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    await waitFor(() => {
      expect(screen.getByText('Halaman Inventori')).toBeInTheDocument();
    });
    expect(screen.queryByText('Halaman Salah')).not.toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/admin/tables' } }]}>
        <Routes>
          <Route path="/login" element={<LoginPage onLoginSuccess={vi.fn()} />} />
          <Route path="/admin/tables" element={<div>Halaman Meja</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'owner@kafe.id' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'rahasia123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    await waitFor(() => {
      expect(screen.getByText('Halaman Meja')).toBeInTheDocument();
    });
  });

  it('keeps numeric drafts, preserves coupon ISO datetimes, excludes CAFE_COURIER, and keeps canonical order in CouponSettingsPage', async () => {
    let couponPatchBody: Record<string, unknown> | null = null;
    let channelPutBody: { channels: Array<{ channelCode: string }> } | null = null;

    const initialTaxRules = [
      { id: 't1', outletId: 'out-1', orderType: 'DELIVERY', serviceChargePct: 0, taxPct: 10, taxIncludesService: false, updatedAt: '' },
      { id: 't2', outletId: 'out-1', orderType: 'DINE_IN', serviceChargePct: 5, taxPct: 10, taxIncludesService: true, updatedAt: '' },
      { id: 't3', outletId: 'out-1', orderType: 'TAKEAWAY', serviceChargePct: 0, taxPct: 10, taxIncludesService: false, updatedAt: '' },
    ];
    const initialChannels = [
      { id: 'c0', outletId: 'out-1', channelCode: 'CAFE_COURIER', displayName: 'Cafe courier', isActive: true, defaultMarkupPct: 0, commissionPct: 0, createdAt: '', updatedAt: '' },
      { id: 'c1', outletId: 'out-1', channelCode: 'GOFOOD', displayName: 'GoFood', isActive: true, defaultMarkupPct: 20, commissionPct: 20, createdAt: '', updatedAt: '' },
      { id: 'c2', outletId: 'out-1', channelCode: 'GRABFOOD', displayName: 'GrabFood', isActive: true, defaultMarkupPct: 20, commissionPct: 20, createdAt: '', updatedAt: '' },
      { id: 'c3', outletId: 'out-1', channelCode: 'SHOPEEFOOD', displayName: 'ShopeeFood', isActive: true, defaultMarkupPct: 20, commissionPct: 20, createdAt: '', updatedAt: '' },
    ];

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/catalog/coupons/cpn-1') && init?.method === 'PATCH') {
        couponPatchBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Promise.resolve(
          jsonResponse({
            coupon: {
              id: 'cpn-1',
              outletId: 'out-1',
              code: 'PAGI10',
              name: 'Promo Pagi',
              discountType: 'PERCENT',
              discountValue: 10,
              maxDiscountAmount: null,
              minOrderAmount: 0,
              channelScope: 'BOTH',
              quota: null,
              usedCount: 0,
              validFrom: '2026-12-01T08:00:00+07:00',
              validUntil: '2026-12-31T23:59:59+07:00',
              isActive: true,
              createdAt: '',
              updatedAt: '',
            },
          }),
        );
      }
      if (url.includes('/api/catalog/coupons')) {
        return Promise.resolve(
          jsonResponse({
            coupons: [
              {
                id: 'cpn-1',
                outletId: 'out-1',
                code: 'PAGI10',
                name: 'Promo Pagi',
                discountType: 'PERCENT',
                discountValue: 10,
                maxDiscountAmount: null,
                minOrderAmount: 0,
                channelScope: 'BOTH',
                quota: null,
                usedCount: 0,
                validFrom: '2026-12-01T08:00:00+07:00',
                validUntil: '2026-12-31T23:59:59+07:00',
                isActive: true,
                createdAt: '',
                updatedAt: '',
              },
            ],
          }),
        );
      }
      if (url === '/api/settings/tax-rules' && init?.method === 'PUT') {
        return Promise.resolve(jsonResponse({ taxRules: initialTaxRules }));
      }
      if (url === '/api/settings/delivery-channels' && init?.method === 'PUT') {
        channelPutBody = JSON.parse(String(init.body)) as { channels: Array<{ channelCode: string }> };
        return Promise.resolve(
          jsonResponse({
            deliveryChannels: [
              initialChannels[0],
              initialChannels[1],
              initialChannels[2],
              initialChannels[3],
            ],
          }),
        );
      }
      if (url === '/api/settings') {
        return Promise.resolve(
          jsonResponse({
            outlet: {
              id: 'out-1',
              name: 'Kafe Uji',
              address: 'Jl. Uji',
              phone: '0812',
              logoUrl: null,
              staticQrisUrl: null,
              demoPaymentEnabled: false,
              kdsSlaWarnMin: 5,
              kdsSlaCriticalMin: 10,
              standCount: 30,
              printerConfig: {},
              language: 'id',
              createdAt: '',
              updatedAt: '',
            },
            taxRules: initialTaxRules,
            deliveryChannels: initialChannels,
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <CouponSettingsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('PAGI10')).toBeInTheDocument();
    });

    // Preserve ISO datetime when unchanged on edit
    fireEvent.click(screen.getByRole('button', { name: /Edit/i }));
    const couponForm = document.getElementById('coupon-form');
    expect(couponForm).toHaveAttribute('novalidate');
    expect(screen.getByRole('tab', { selected: true }).className).toContain('bg-[var(--color-ink)]');
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
    fireEvent.click(screen.getByRole('button', { name: /Save coupon/i }));
    await waitFor(() => {
      expect(couponPatchBody).not.toBeNull();
    });
    expect(couponPatchBody!.validFrom).toBe('2026-12-01T08:00:00+07:00');
    expect(couponPatchBody!.validUntil).toBe('2026-12-31T23:59:59+07:00');

    // Outlet SLA clears cleanly without snapping back to 1
    fireEvent.click(screen.getByRole('tab', { name: 'Outlet profile & QRIS' }));
    expect(screen.getByRole('checkbox', { name: /payment simulation mode/i }).className).toContain(
      'accent-[var(--color-ink)]',
    );
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
    const slaInput = screen.getByLabelText(/KDS SLA warning/i);
    fireEvent.change(slaInput, { target: { value: '' } });
    expect(slaInput).toHaveValue(null);
    fireEvent.click(screen.getByRole('button', { name: /Save outlet profile/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/KDS SLA limit/i);

    // Tax rules preserve canonical order after save and allow clearing input
    fireEvent.click(screen.getByRole('tab', { name: 'Tax & service' }));
    const taxLabelsBefore = screen.getAllByText(/^(Dine in|Takeaway|Delivery)$/);
    expect(taxLabelsBefore.map((el) => el.textContent)).toEqual([
      'Dine in',
      'Takeaway',
      'Delivery',
    ]);
    const svcInput = document.getElementById('tax-svc-DINE_IN') as HTMLInputElement;
    fireEvent.change(svcInput, { target: { value: '' } });
    expect(svcInput.value).toBe('');
    fireEvent.change(svcInput, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /Save tax rules/i }));
    await waitFor(() => {
      expect(screen.getByText(/Tax and service charge rules saved/i)).toBeInTheDocument();
    });
    expect(
      screen.getAllByText(/^(Dine in|Takeaway|Delivery)$/).map((el) => el.textContent),
    ).toEqual(['Dine in', 'Takeaway', 'Delivery']);

    // Ojol channels exclude CAFE_COURIER and preserve canonical order after save
    fireEvent.click(screen.getByRole('tab', { name: 'Delivery channels' }));
    expect(screen.queryByText(/Cafe courier/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByText(/^(GoFood|GrabFood|ShopeeFood) \(/).map((el) => el.textContent?.split(' (')[0]),
    ).toEqual(['GoFood', 'GrabFood', 'ShopeeFood']);
    fireEvent.click(screen.getByRole('button', { name: /Save channel settings/i }));
    await waitFor(() => {
      expect(channelPutBody).not.toBeNull();
    });
    expect(channelPutBody!.channels.map((ch) => ch.channelCode)).toEqual([
      'GOFOOD',
      'GRABFOOD',
      'SHOPEEFOOD',
    ]);
    expect(
      screen.getAllByText(/^(GoFood|GrabFood|ShopeeFood) \(/).map((el) => el.textContent?.split(' (')[0]),
    ).toEqual(['GoFood', 'GrabFood', 'ShopeeFood']);
  });

  it('clears popup.opener immediately when printing QR sticker and marks #table-form noValidate', async () => {
    const fakePopup = {
      opener: window,
      document: {
        open: vi.fn(),
        write: vi.fn(),
        close: vi.fn(),
      },
    };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(fakePopup as unknown as Window);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:qr-preview');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/qr-svg')) {
        return Promise.resolve(
          new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
            status: 200,
            headers: { 'Content-Type': 'image/svg+xml' },
          }),
        );
      }
      if (url.includes('/api/catalog/table-areas')) {
        return Promise.resolve(
          jsonResponse({
            areas: [{ id: 'area-1', name: 'Indoor', isActive: true, tableCount: 1 }],
          }),
        );
      }
      if (url.includes('/api/catalog/tables')) {
        return Promise.resolve(
          jsonResponse({
            tables: [
              {
                id: 'tbl-1',
                outletId: 'out-1',
                area: 'Indoor',
                code: 'IND-01',
                label: 'Meja 01',
                qrToken: 'abcdef1234567890',
                isActive: true,
                createdAt: '',
                updatedAt: '',
              },
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <TableQrPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Meja 01')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 01' }));
    expect(document.getElementById('table-form')).toHaveAttribute('novalidate');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: /View QR/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Print sticker/i })).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole('button', { name: /Print sticker/i }));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(fakePopup.opener).toBeNull();
  });
});

describe('Number stands setting in Outlet profile', () => {
  const STAND_MESSAGE = 'Number stands must be a whole number from 1 to 99.';
  const outletFixture = {
    id: 'out-1',
    name: 'Kafe Uji',
    address: 'Jl. Uji',
    phone: '0812',
    logoUrl: null,
    staticQrisUrl: null,
    demoPaymentEnabled: false,
    kdsSlaWarnMin: 5,
    kdsSlaCriticalMin: 10,
    standCount: 30,
    printerConfig: {},
    language: 'id',
    createdAt: '',
    updatedAt: '',
  };
  let outletPatches: Array<Record<string, unknown>>;

  async function openOutletTab() {
    outletPatches = [];
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/settings/outlet' && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        outletPatches.push(body);
        return Promise.resolve(jsonResponse({ outlet: { ...outletFixture, ...body } }));
      }
      if (url === '/api/settings') {
        return Promise.resolve(
          jsonResponse({ outlet: outletFixture, taxRules: [], deliveryChannels: [] }),
        );
      }
      if (url.includes('/api/catalog/coupons')) {
        return Promise.resolve(jsonResponse({ coupons: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <CouponSettingsPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Outlet profile & QRIS' }));
    return (await screen.findByLabelText('Number stands')) as HTMLInputElement;
  }

  it('loads the saved count into a numeric field with a hint', async () => {
    const input = await openOutletTab();
    expect(input.id).toBe('outlet-stand-count');
    expect(input).toHaveValue('30');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(
      screen.getByText(
        'How many numbered stands the cashier hands out for dine-in orders (1 to 99).',
      ),
    ).toBeInTheDocument();
  });

  it('saves the new count with the rest of the outlet form', async () => {
    const input = await openOutletTab();
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: /Save outlet profile/i }));

    await waitFor(() => {
      expect(outletPatches).toHaveLength(1);
    });
    expect(outletPatches[0].standCount).toBe(20);
    expect(outletPatches[0].name).toBe('Kafe Uji');
    expect(outletPatches[0].kdsSlaWarnMin).toBe(5);
    await waitFor(() => {
      expect(screen.getByText('Outlet profile and QRIS settings saved.')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Number stands')).toHaveValue('20');
  });

  it.each([
    ['0', '0'],
    ['100', '100'],
    ['blank', ''],
    ['a decimal', '2.5'],
    ['letters', 'abc'],
    ['spaces only', '   '],
  ])('rejects %s without sending anything', async (_name, value) => {
    const input = await openOutletTab();
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: /Save outlet profile/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(STAND_MESSAGE);
    expect(outletPatches).toHaveLength(0);
  });
});

describe('Cafe QRIS in Outlet profile', () => {
  const outletFixture = {
    id: 'out-1',
    name: 'Kafe Uji',
    address: 'Jl. Uji',
    phone: '0812',
    logoUrl: null,
    staticQrisUrl: null as string | null,
    demoPaymentEnabled: false,
    kdsSlaWarnMin: 5,
    kdsSlaCriticalMin: 10,
    standCount: 30,
    printerConfig: {},
    language: 'id',
    createdAt: '',
    updatedAt: '',
  };
  const UPLOADED = '/api/settings/qris-photos/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.jpg';
  let outletPatches: Array<Record<string, unknown>>;
  let uploads: FormData[];

  async function openOutletTab(staticQrisUrl: string | null = null) {
    outletPatches = [];
    uploads = [];
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/settings/qris-photos' && init?.method === 'POST') {
        uploads.push(init.body as FormData);
        return Promise.resolve(jsonResponse({ staticQrisUrl: UPLOADED }, 201));
      }
      if (url === '/api/settings/outlet' && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        outletPatches.push(body);
        return Promise.resolve(jsonResponse({ outlet: { ...outletFixture, ...body } }));
      }
      if (url === '/api/settings') {
        return Promise.resolve(
          jsonResponse({ outlet: { ...outletFixture, staticQrisUrl }, taxRules: [], deliveryChannels: [] }),
        );
      }
      if (url.includes('/api/catalog/coupons')) {
        return Promise.resolve(jsonResponse({ coupons: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    render(
      <MemoryRouter>
        <CouponSettingsPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Outlet profile & QRIS' }));
    await screen.findByLabelText('Number stands');
  }

  it('replaces the QRIS address field with a photo upload and its hint', async () => {
    await openOutletTab();
    expect(screen.queryByLabelText(/Static QRIS image URL/i)).toBeNull();
    expect(screen.getByText('Cafe QRIS')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Shown in the cashier payment popup when QRIS is chosen, and to guests paying from the table QR menu. Use the QRIS image from your bank or payment app.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Upload QRIS photo')).toHaveAttribute('accept', 'image/*');
    expect(screen.queryByRole('img', { name: 'Cafe QRIS' })).toBeNull();
  });

  it('uploads the photo, previews it, and saves its address with the outlet profile', async () => {
    await openOutletTab();
    const file = new File(['qris'], 'qris.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Upload QRIS photo'), { target: { files: [file] } });

    expect(await screen.findByRole('img', { name: 'Cafe QRIS' })).toHaveAttribute('src', UPLOADED);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].get('photo')).toBeInstanceOf(Blob);
    expect(screen.getByLabelText('Change QRIS photo')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Save outlet profile/i }));
    await waitFor(() => {
      expect(outletPatches).toHaveLength(1);
    });
    expect(outletPatches[0].staticQrisUrl).toBe(UPLOADED);
  });

  it('removes a saved QRIS so the cashier shows none', async () => {
    await openOutletTab(UPLOADED);
    expect(await screen.findByRole('img', { name: 'Cafe QRIS' })).toHaveAttribute('src', UPLOADED);
    fireEvent.click(screen.getByRole('button', { name: 'Remove QRIS' }));
    expect(screen.queryByRole('img', { name: 'Cafe QRIS' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Save outlet profile/i }));
    await waitFor(() => {
      expect(outletPatches).toHaveLength(1);
    });
    expect(outletPatches[0].staticQrisUrl).toBeNull();
  });
});

describe('Menu label in the menu form', () => {
  const baseProduct = {
    outletId: 'out-1',
    categoryId: null as string | null,
    barcode: null,
    description: '',
    imageUrl: null as string | null,
    productType: 'REGULAR',
    station: 'BAR',
    priceRp: 20000,
    isActive: true,
    manualAvailableOverride: false,
    isAvailable: true,
    sortOrder: 0,
    unavailableVariantIds: [],
    channelPrices: {},
    channelPriceOverrides: [],
    estimatedCogsRp: 8000,
    normalMarginPct: 60,
    ojolNetMarginPct: {},
    baseRecipe: [],
    variantGroups: [],
    comboItems: [],
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
  const products = [
    { ...baseProduct, id: 'p-latte', sku: 'MNU-1', name: 'Latte', highlight: null },
    { ...baseProduct, id: 'p-kopi', sku: 'MNU-2', name: 'Kopi Hitam', highlight: 'BEST_SELLER' },
  ];

  const categories = [
    {
      id: 'cat-1',
      outletId: 'out-1',
      name: 'Hot coffee',
      sortOrder: 0,
      isActive: true,
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    },
  ];

  async function renderMenuPage() {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/catalog/products') && (init?.method === 'PATCH' || init?.method === 'POST')) {
        return Promise.resolve(jsonResponse({ product: products[0] }, init.method === 'POST' ? 201 : 200));
      }
      if (url.includes('/api/catalog/products/deleted')) {
        return Promise.resolve(jsonResponse({ products: [] }));
      }
      if (url.includes('/api/catalog')) {
        return Promise.resolve(jsonResponse({ categories, products, deliveryChannels: [] }));
      }
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(jsonResponse({ ingredients: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    render(
      <MemoryRouter>
        <MenuRecipePage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Latte')).toBeInTheDocument();
    });
    return fetchMock;
  }

  const savedBody = (fetchMock: ReturnType<typeof vi.fn>, method: 'PATCH' | 'POST') => {
    const call = fetchMock.mock.calls.find(
      ([url, init]) => String(url).startsWith('/api/catalog/products') && init?.method === method,
    );
    expect(call).toBeDefined();
    return JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
  };

  it('hides the hand-made option groups for drinks and keeps them for kitchen menus', async () => {
    await renderMenuPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Latte' }));
    const madeAt = await screen.findByRole('group', { name: 'Made at' });
    expect(within(madeAt).getByRole('radio', { name: 'Bar' })).toBeChecked();
    expect(screen.queryByText('More option groups & recipe rules')).not.toBeInTheDocument();
    fireEvent.click(within(madeAt).getByRole('radio', { name: 'Kitchen' }));
    expect(screen.getByText('More option groups & recipe rules')).toBeInTheDocument();
    expect(screen.getByText('For choices only this menu has, like spice level or rice portion.')).toBeInTheDocument();
  });

  it('leaves only Edit in the menu row: the Favorite button is gone', async () => {
    await renderMenuPage();
    const row = screen.getByText('Kopi Hitam').closest('tr') as HTMLElement;

    expect(within(row).queryByRole('button', { name: /Favorite/i })).not.toBeInTheDocument();
    expect(within(row).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Edit Kopi Hitam',
    ]);
  });

  it('shows Menu label right after Category with None, Best Seller and New Menu, and pre-selects the saved label', async () => {
    await renderMenuPage();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Kopi Hitam' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit menu & recipe' });
    const select = within(dialog).getByRole('combobox', { name: 'Menu label' }) as HTMLSelectElement;
    expect(select.value).toBe('BEST_SELLER');
    expect(Array.from(select.options).map((o) => [o.value, o.textContent])).toEqual([
      ['', 'None'],
      ['BEST_SELLER', 'Best Seller'],
      ['NEW_MENU', 'New Menu'],
    ]);
    expect(select.className).toContain('border-[var(--color-border-input)]');
    const hintId = select.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId as string)).toHaveTextContent('The menu label shows as a category on the cashier screen.');

    const selects = within(dialog).getAllByRole('combobox');
    const categoryIndex = selects.indexOf(within(dialog).getByRole('combobox', { name: 'Category' }));
    expect(selects[categoryIndex + 1]).toBe(select);
  });

  it('saves New Menu as highlight "NEW_MENU" when editing a menu without a label', async () => {
    const fetchMock = await renderMenuPage();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Latte' }));
    const select = screen.getByRole('combobox', { name: 'Menu label' }) as HTMLSelectElement;
    expect(select.value).toBe('');
    fireEvent.change(select, { target: { value: 'NEW_MENU' } });
    fireEvent.click(screen.getByRole('button', { name: /Save menu/i }));

    await waitFor(() => {
      expect(savedBody(fetchMock, 'PATCH').highlight).toBe('NEW_MENU');
    });
    expect(String(fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[0])).toBe(
      '/api/catalog/products/p-latte',
    );
  });

  it('sends highlight null when the owner picks None', async () => {
    const fetchMock = await renderMenuPage();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Kopi Hitam' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Menu label' }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Save menu/i }));

    await waitFor(() => {
      const body = savedBody(fetchMock, 'PATCH');
      expect(body).toHaveProperty('highlight', null);
    });
  });

  it('starts a new menu at None and sends the chosen label on create', async () => {
    const fetchMock = await renderMenuPage();

    fireEvent.click(screen.getByRole('button', { name: /Add menu/i }));
    const dialog = screen.getByRole('dialog', { name: 'New menu' });
    const select = within(dialog).getByRole('combobox', { name: 'Menu label' }) as HTMLSelectElement;
    expect(select.value).toBe('');
    fireEvent.change(within(dialog).getByLabelText('Menu name'), { target: { value: 'Es Kopi Pandan' } });
    const price = within(dialog).getByLabelText('Price (Rp)');
    fireEvent.change(price, { target: { value: '24000' } });
    expect(price).toHaveValue('24.000');
    fireEvent.change(select, { target: { value: 'BEST_SELLER' } });
    fireEvent.click(screen.getByRole('button', { name: /Save menu/i }));

    await waitFor(() => {
      expect(savedBody(fetchMock, 'POST').highlight).toBe('BEST_SELLER');
    });
    expect(savedBody(fetchMock, 'POST').priceRp).toBe(24000);
  });

  it('rests the menu search as a magnifier and widens it to filter the list', async () => {
    await renderMenuPage();
    const search = screen.getByRole('searchbox', { name: 'Search menu, SKU, or barcode' });
    const box = search.closest('[role="search"]') as HTMLElement;
    expect(box).toHaveAttribute('data-open', 'false');
    fireEvent.focus(search);
    expect(box).toHaveAttribute('data-open', 'true');
    expect(box.style.width).toBe('max(40%, 16rem)');
    fireEvent.change(search, { target: { value: 'hitam' } });
    expect(screen.getByText('Kopi Hitam')).toBeInTheDocument();
    expect(screen.queryByText('Latte')).not.toBeInTheDocument();
    fireEvent.blur(search);
    expect(box).toHaveAttribute('data-open', 'true');
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear search' })[0]);
    expect(screen.getByText('Latte')).toBeInTheDocument();
  });

  it('filters menus like the Stock page: category chips, column-title filters, and Clear filters in the table', async () => {
    const saved = [...products];
    products[0] = { ...products[0], categoryId: 'cat-1' };
    products[1] = { ...products[1], isAvailable: false };
    try {
      await renderMenuPage();
      const chips = screen.getByRole('group', { name: 'Filter menus by category' });
      expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual([
        'All2',
        'Hot coffee1',
        'No category1',
      ]);
      expect(within(chips).getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByRole('combobox', { name: 'Category' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();

      const latteRow = screen.getByText('Latte').closest('tr') as HTMLElement;
      expect(within(latteRow).getByText('Hot coffee')).toBeInTheDocument();

      fireEvent.click(within(chips).getByRole('button', { name: /^Hot coffee/ }));
      expect(within(chips).getByRole('button', { name: /^Hot coffee/ })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('Latte')).toBeInTheDocument();
      expect(screen.queryByText('Kopi Hitam')).toBeNull();

      const availability = screen.getByRole('combobox', { name: 'Filter by availability' }) as HTMLSelectElement;
      expect(Array.from(availability.options).map((o) => o.textContent)).toEqual([
        'All (2)',
        'Available (1)',
        'Sold out (1)',
      ]);
      fireEvent.change(availability, { target: { value: 'SOLD_OUT' } });
      expect(screen.getByText('No menus match the filter.')).toBeInTheDocument();
      expect(screen.queryByText('Latte')).toBeNull();

      const type = screen.getByRole('combobox', { name: 'Filter by menu type' }) as HTMLSelectElement;
      expect(Array.from(type.options).map((o) => o.textContent)).toEqual(['All menu types (2)', 'Regular (2)']);

      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(availability.value).toBe('ALL');
      expect(within(chips).getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('Latte')).toBeInTheDocument();
      expect(screen.getByText('Kopi Hitam')).toBeInTheDocument();
      expect(screen.queryByText('No menus match the filter.')).toBeNull();
    } finally {
      products.splice(0, products.length, ...saved);
    }
  });

  it('shows one add button in the header that follows the open tab', async () => {
    await renderMenuPage();
    const header = screen.getByRole('heading', { name: 'Menu & recipes' }).closest('header') as HTMLElement;
    expect(within(header).getAllByRole('button').map((b) => b.textContent)).toEqual(['Add menu']);

    fireEvent.click(screen.getByRole('tab', { name: 'Menu categories' }));
    expect(within(header).getAllByRole('button').map((b) => b.textContent)).toEqual(['Add category']);
    fireEvent.click(within(header).getByRole('button', { name: 'Add category' }));
    expect(screen.getByRole('dialog', { name: 'Add category' })).toBeInTheDocument();
  });

  it('hides the category chips while every menu sits in one group', async () => {
    await renderMenuPage();
    expect(screen.queryByRole('group', { name: 'Filter menus by category' })).toBeNull();
  });

  it('keeps SKU and barcode in a Codes fold and offers a photo upload', async () => {
    await renderMenuPage();
    fireEvent.click(screen.getByRole('button', { name: /Add menu/i }));
    const dialog = screen.getByRole('dialog', { name: 'New menu' });
    expect(within(dialog).queryByLabelText(/Photo URL/)).toBeNull();
    expect(within(dialog).getByLabelText('Upload')).toHaveAttribute('accept', 'image/*');
    expect(within(dialog).queryByRole('button', { name: 'Remove photo' })).toBeNull();

    const codes = within(dialog).getByRole('button', { name: /^Codes/ });
    expect(codes).toHaveTextContent('SKU made on save · No barcode');
    expect(within(dialog).queryByLabelText('SKU')).toBeNull();
    fireEvent.click(codes);
    fireEvent.change(within(dialog).getByLabelText('SKU'), { target: { value: 'KOP-01' } });
    fireEvent.click(codes);
    expect(codes).toHaveTextContent('SKU KOP-01 · No barcode');

    const type = within(dialog).getByRole('group', { name: 'Menu type' });
    expect(within(type).getByRole('radio', { name: 'Regular' })).toBeChecked();
  });

  it('shows a saved photo and removes it from the menu on save', async () => {
    products[0] = { ...products[0], imageUrl: '/api/catalog/menu-photos/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.jpg' };
    try {
      const fetchMock = await renderMenuPage();
      fireEvent.click(screen.getByRole('button', { name: 'Edit Latte' }));
      expect(await screen.findByRole('img', { name: 'Menu photo' })).toHaveAttribute(
        'src',
        '/api/catalog/menu-photos/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.jpg',
      );
      expect(screen.getByLabelText('Change')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
      expect(screen.queryByRole('img', { name: 'Menu photo' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Save menu/i }));
      await waitFor(() => {
        expect(savedBody(fetchMock, 'PATCH').imageUrl).toBeNull();
      });
    } finally {
      products[0] = { ...products[0], imageUrl: null };
    }
  });
});

describe('Deleting and restoring a menu', () => {
  const latte = {
    id: 'p-latte',
    outletId: 'out-1',
    categoryId: 'cat-1',
    sku: 'MNU-1',
    barcode: null,
    name: 'Latte',
    description: '',
    imageUrl: null,
    highlight: null,
    productType: 'REGULAR',
    station: 'BAR',
    priceRp: 20000,
    isActive: true,
    manualAvailableOverride: false,
    isAvailable: true,
    sortOrder: 0,
    unavailableVariantIds: [],
    channelPrices: {},
    channelPriceOverrides: [],
    estimatedCogsRp: 8000,
    normalMarginPct: 60,
    ojolNetMarginPct: {},
    baseRecipe: [],
    variantGroups: [],
    comboItems: [],
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
  const categories = [
    {
      id: 'cat-1',
      outletId: 'out-1',
      name: 'Hot coffee',
      sortOrder: 0,
      isActive: true,
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
    },
  ];
  const deletedMocha = {
    id: 'p-mocha',
    categoryId: 'cat-1',
    name: 'Mocha',
    imageUrl: null,
    productType: 'REGULAR',
    priceRp: 30000,
    deletedAt: '2026-12-31 02:15:00',
  };

  function renderMenuPage(options: { deleteFails?: string } = {}) {
    let active = [latte];
    let deleted = [deletedMocha];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/catalog/products/p-latte' && init?.method === 'DELETE') {
        if (options.deleteFails) {
          return Promise.resolve(jsonResponse({ error: options.deleteFails, code: 'PRODUCT_IN_COMBO' }, 409));
        }
        active = [];
        deleted = [{ ...deletedMocha, id: 'p-latte', name: 'Latte', priceRp: 20000 }, deletedMocha];
        return Promise.resolve(jsonResponse({ deletedId: 'p-latte' }));
      }
      if (url === '/api/catalog/products/p-mocha/restore' && init?.method === 'POST') {
        deleted = deleted.filter((product) => product.id !== 'p-mocha');
        active = [...active, { ...latte, id: 'p-mocha', sku: 'MNU-2', name: 'Mocha', priceRp: 30000 }];
        return Promise.resolve(jsonResponse({ product: active[active.length - 1] }));
      }
      if (url.includes('/api/catalog/products/deleted')) {
        return Promise.resolve(jsonResponse({ products: deleted }));
      }
      if (url.includes('/api/catalog')) {
        return Promise.resolve(jsonResponse({ categories, products: active, deliveryChannels: [] }));
      }
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(jsonResponse({ ingredients: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    render(
      <MemoryRouter>
        <MenuRecipePage />
      </MemoryRouter>,
    );
    return fetchMock;
  }

  it('deletes a menu from its Edit form after a confirmation that says it can be restored', async () => {
    const fetchMock = renderMenuPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Latte' }));
    const form = await screen.findByRole('dialog', { name: 'Edit menu & recipe' });
    fireEvent.click(within(form).getByRole('button', { name: 'Delete' }));

    const confirm = await screen.findByRole('dialog', { name: 'Delete menu?' });
    expect(confirm).toHaveTextContent(
      'Latte leaves the cashier and QR menu and moves to Deleted menus at the bottom of this page. Past orders and reports keep it, and you can restore it at any time.',
    );
    fireEvent.click(within(confirm).getByRole('button', { name: 'Yes, delete menu' }));

    expect(
      await screen.findByText('Menu "Latte" moved to Deleted menus. You can restore it at any time.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url, init]) => url === '/api/catalog/products/p-latte' && init?.method === 'DELETE'),
    ).toBe(true);
    expect(screen.getByRole('button', { name: /Deleted menus \(2\)/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows why a menu cannot be deleted and offers only Close', async () => {
    renderMenuPage({ deleteFails: '"Latte" can\'t be deleted because it is in the combo "Paket Pagi". Remove it from the combo first.' });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Latte' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Edit menu & recipe' })).getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete menu?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Yes, delete menu' }));

    const blocked = await screen.findByRole('dialog', { name: "Can't delete menu" });
    expect(within(blocked).getByRole('alert')).toHaveTextContent(
      '"Latte" can\'t be deleted because it is in the combo "Paket Pagi". Remove it from the combo first.',
    );
    expect(within(blocked).getAllByRole('button').map((button) => button.textContent)).toContain('Close');
    expect(within(blocked).queryByRole('button', { name: 'Yes, delete menu' })).not.toBeInTheDocument();
  });

  it('lists deleted menus folded under the table and restores one', async () => {
    renderMenuPage();
    const toggle = await screen.findByRole('button', { name: /Deleted menus \(1\)/ });
    expect(screen.queryByRole('list', { name: 'Deleted menus' })).not.toBeInTheDocument();
    fireEvent.click(toggle);

    const list = screen.getByRole('list', { name: 'Deleted menus' });
    const row = within(list).getByText('Mocha').closest('li') as HTMLElement;
    expect(row).toHaveTextContent('Hot coffee · Rp30.000 · Deleted 31 Des 2026');
    fireEvent.click(within(row).getByRole('button', { name: 'Restore Mocha' }));

    expect(await screen.findByText('Menu "Mocha" restored.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Deleted menus/ })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Edit Mocha' })).toBeInTheDocument();
  });
});

describe('Add-ons tab (owner 2026-12-31: add-ons no longer mix with the menus)', () => {
  const base = {
    outletId: 'out-1',
    barcode: null,
    description: '',
    imageUrl: null as string | null,
    highlight: null,
    productType: 'REGULAR',
    station: 'BAR',
    isActive: true,
    manualAvailableOverride: false,
    isAvailable: true,
    sortOrder: 0,
    unavailableVariantIds: [],
    channelPrices: {},
    channelPriceOverrides: [],
    estimatedCogsRp: 1000,
    normalMarginPct: 50,
    ojolNetMarginPct: {},
    baseRecipe: [],
    comboItems: [],
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
  const group = (id: string, addonCategoryId: string) => ({
    id,
    name: id,
    preset: null,
    addonCategoryId,
    addonTargetIngredientId: null,
    isRequired: false,
    isMultiSelect: true,
    sortOrder: 0,
    variants: [],
  });
  const category = (id: string, name: string, sortOrder: number, addon?: 'ADD' | 'SWAP') => ({
    id,
    outletId: 'out-1',
    name,
    sortOrder,
    isActive: true,
    isAddon: addon !== undefined,
    addonKind: addon ?? 'ADD',
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  });
  // The Base group sorts first by order, but Additional groups still lead the Add-ons tab
  const categories = [
    category('cat-milk', 'Milk type', 0, 'SWAP'),
    category('cat-coffee', 'Coffee', 1),
    category('cat-food', 'Food', 2),
    category('cat-syrup', 'Syrup', 3, 'ADD'),
  ];
  const products = [
    {
      ...base,
      id: 'p-latte',
      sku: 'MNU-1',
      name: 'Latte',
      categoryId: 'cat-coffee',
      priceRp: 25000,
      variantGroups: [group('g1', 'cat-syrup'), group('g2', 'cat-milk')],
    },
    {
      ...base,
      id: 'p-americano',
      sku: 'MNU-2',
      name: 'Americano',
      categoryId: 'cat-coffee',
      priceRp: 20000,
      variantGroups: [group('g3', 'cat-syrup')],
    },
    { ...base, id: 'p-toast', sku: 'MNU-3', name: 'Toast', categoryId: 'cat-food', station: 'KITCHEN', priceRp: 18000, variantGroups: [] },
    { ...base, id: 'p-oat', sku: 'ADD-1', name: 'Oat milk', categoryId: 'cat-milk', station: 'NONE', priceRp: 0, variantGroups: [] },
    { ...base, id: 'p-hazel', sku: 'ADD-2', name: 'Hazelnut syrup', categoryId: 'cat-syrup', station: 'NONE', priceRp: 5000, variantGroups: [] },
  ];
  const deleted = [
    {
      id: 'p-vanilla',
      categoryId: 'cat-syrup',
      name: 'Vanilla syrup',
      imageUrl: null,
      productType: 'REGULAR',
      priceRp: 5000,
      deletedAt: '2026-12-31 02:15:00',
    },
  ];

  async function renderPage() {
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/catalog/products/deleted')) return Promise.resolve(jsonResponse({ products: deleted }));
      if (url.includes('/api/catalog')) {
        return Promise.resolve(jsonResponse({ categories, products, deliveryChannels: [] }));
      }
      if (url.includes('/api/inventory/ingredients')) return Promise.resolve(jsonResponse({ ingredients: [] }));
      return Promise.resolve(jsonResponse({}));
    }) as unknown as typeof fetch;
    render(
      <MemoryRouter>
        <MenuRecipePage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Latte')).toBeInTheDocument();
    });
  }

  it('keeps add-ons out of the Menus tab and its compact category chips', async () => {
    await renderPage();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Menus & recipes',
      'Add-ons',
      'Menu categories',
    ]);
    expect(screen.queryByText('Hazelnut syrup')).toBeNull();
    expect(screen.queryByText('Oat milk')).toBeNull();
    const chips = screen.getByRole('group', { name: 'Filter menus by category' });
    expect(chips).toHaveAttribute('data-size', 'compact');
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All3', 'Coffee2', 'Food1']);
    const all = within(chips).getByRole('button', { name: /^All/ });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(all.className).toContain('min-h-[36px]');
    expect(all.className).toContain('rounded-[var(--radius-pill)]');
    expect(all.className).not.toContain('bg-[var(--color-ink)]');
    // A deleted add-on waits on its own tab, not under Deleted menus
    expect(screen.queryByRole('button', { name: /Deleted menus/ })).toBeNull();
  });

  it('lists add-ons by group with the menus that offer them, and no menu-only columns', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Add-ons' }));
    const header = screen.getByRole('heading', { name: 'Menu & recipes' }).closest('header') as HTMLElement;
    expect(within(header).getAllByRole('button').map((b) => b.textContent)).toEqual(['Add add-on']);

    const panel = screen.getByRole('tabpanel', { name: 'Add-ons' });
    const table = within(panel).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Add-on',
      'Group',
      'AvailabilityAll (2)Available (2)',
      'Extra price',
      'Est. cost',
      'Used in',
      'Actions',
    ]);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual([
      'Hazelnut syrupADD-2',
      'Oat milkADD-1',
    ]);
    expect(within(rows[0]).getByText('Additional')).toBeInTheDocument();
    expect(within(rows[0]).getByText('2 menus')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Base')).toBeInTheDocument();
    expect(within(rows[1]).getByText('1 menu')).toBeInTheDocument();

    const chips = within(panel).getByRole('group', { name: 'Filter add-ons by group' });
    expect(chips).toHaveAttribute('data-size', 'compact');
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All2', 'Syrup1', 'Milk type1']);
    fireEvent.click(within(chips).getByRole('button', { name: /^Milk type/ }));
    expect(within(panel).queryByText('Hazelnut syrup')).toBeNull();
    expect(within(panel).getByText('Oat milk')).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole('button', { name: /Deleted add-ons \(1\)/ }));
    expect(within(panel).getByRole('list', { name: 'Deleted add-ons' })).toHaveTextContent('Vanilla syrup');
  });

  it('opens Add add-on in the first Additional group, with add-on wording', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Add-ons' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add add-on' }));
    const dialog = screen.getByRole('dialog', { name: 'New add-on' });
    expect((within(dialog).getByRole('combobox', { name: 'Category' }) as HTMLSelectElement).value).toBe('cat-syrup');
    expect(within(dialog).getByLabelText('Extra price (Rp)')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save add-on' })).toBeInTheDocument();
  });
});

describe('Category type: Drink or Food (owner 2026-12-31)', () => {
  const base = {
    outletId: 'out-1',
    barcode: null,
    description: '',
    imageUrl: null as string | null,
    highlight: null,
    productType: 'REGULAR',
    isActive: true,
    manualAvailableOverride: false,
    isAvailable: true,
    sortOrder: 0,
    unavailableVariantIds: [],
    channelPrices: {},
    channelPriceOverrides: [],
    estimatedCogsRp: 8000,
    normalMarginPct: 60,
    ojolNetMarginPct: {},
    baseRecipe: [],
    variantGroups: [],
    comboItems: [],
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
  const category = (id: string, name: string, sortOrder: number, extra: Record<string, unknown> = {}) => ({
    id,
    outletId: 'out-1',
    name,
    sortOrder,
    isActive: true,
    isAddon: false,
    addonKind: 'ADD',
    kind: null as string | null,
    createdAt: '2026-12-23T00:00:00.000Z',
    ...extra,
  });
  // 'Old tab' is a catalog cached before category types existed: it has no kind key at all.
  const { kind: _noKind, ...oldCategory } = category('cat-old', 'Old tab', 2);
  const categories = [
    category('cat-coffee', 'Coffee', 0, { kind: 'DRINK' }),
    category('cat-snack', 'Snack', 1, { kind: 'FOOD' }),
    oldCategory,
    category('cat-syrup', 'Syrup', 3, { isAddon: true, kind: null }),
  ];
  const products = [
    { ...base, id: 'p-latte', sku: 'MNU-1', name: 'Latte', categoryId: 'cat-coffee', station: 'BAR', priceRp: 25000 },
    // A Kitchen menu the owner put in a Drink category by hand: opening it must not move it to the Bar.
    { ...base, id: 'p-dimsum', sku: 'MNU-2', name: 'Dim Sum', categoryId: 'cat-coffee', station: 'KITCHEN', priceRp: 18000 },
  ];

  async function renderPage() {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/catalog/categories') && (init?.method === 'PATCH' || init?.method === 'POST')) {
        return Promise.resolve(jsonResponse({ category: categories[0] }, init.method === 'POST' ? 201 : 200));
      }
      if (url.startsWith('/api/catalog/products') && (init?.method === 'PATCH' || init?.method === 'POST')) {
        return Promise.resolve(jsonResponse({ product: products[0] }, init.method === 'POST' ? 201 : 200));
      }
      if (url.includes('/api/catalog/products/deleted')) return Promise.resolve(jsonResponse({ products: [] }));
      if (url.includes('/api/catalog')) {
        return Promise.resolve(jsonResponse({ categories, products, deliveryChannels: [] }));
      }
      if (url.includes('/api/inventory/ingredients')) return Promise.resolve(jsonResponse({ ingredients: [] }));
      return Promise.resolve(jsonResponse({}));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    render(
      <MemoryRouter>
        <MenuRecipePage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Latte')).toBeInTheDocument();
    });
    return fetchMock;
  }

  const sentBody = (fetchMock: ReturnType<typeof vi.fn>, method: 'PATCH' | 'POST', path: string) => {
    const call = fetchMock.mock.calls.find(
      ([url, init]) => String(url).startsWith(path) && init?.method === method,
    );
    expect(call, `${method} ${path}`).toBeDefined();
    return JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
  };

  function openCategoriesTab() {
    fireEvent.click(screen.getByRole('tab', { name: 'Menu categories' }));
  }
  const categoryRow = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

  describe('category list and form', () => {
    it('shows Drink or Food on each menu category row, and nothing new on add-on and untyped rows', async () => {
      await renderPage();
      openCategoriesTab();

      expect(within(categoryRow('Coffee')).getByText('Drink')).toBeInTheDocument();
      expect(within(categoryRow('Snack')).getByText('Food')).toBeInTheDocument();
      for (const name of ['Old tab', 'Syrup']) {
        const row = categoryRow(name);
        expect(within(row).queryByText('Drink'), name).not.toBeInTheDocument();
        expect(within(row).queryByText('Food'), name).not.toBeInTheDocument();
      }
      // The add-on row keeps the tag it had.
      expect(within(categoryRow('Syrup')).getByText('Additional')).toBeInTheDocument();
    });

    it('starts Add category on Drink, explains what the type does, and sends kind FOOD when Food is chosen', async () => {
      const fetchMock = await renderPage();
      openCategoriesTab();
      fireEvent.click(screen.getByRole('button', { name: 'Add category' }));

      const dialog = screen.getByRole('dialog', { name: 'Add category' });
      const type = within(dialog).getByRole('group', { name: 'Type' });
      expect(within(type).getAllByRole('radio').map((radio) => (radio as HTMLInputElement).labels?.[0]?.textContent)).toEqual([
        'Drink',
        'Food',
      ]);
      expect(within(type).getByRole('radio', { name: 'Drink' })).toBeChecked();
      expect(within(type).getByRole('radio', { name: 'Food' })).not.toBeChecked();
      expect(
        within(dialog).getByText(
          'New menus in a Drink category are made at the Bar, Food at the Kitchen. You can change it per menu.',
        ),
      ).toHaveClass('text-meta');

      fireEvent.change(within(dialog).getByLabelText('Category name'), { target: { value: 'Pastry' } });
      fireEvent.click(within(type).getByRole('radio', { name: 'Food' }));
      expect(within(type).getByRole('radio', { name: 'Food' })).toBeChecked();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save category' }));

      await waitFor(() => {
        expect(sentBody(fetchMock, 'POST', '/api/catalog/categories')).toMatchObject({
          name: 'Pastry',
          isAddon: false,
          kind: 'FOOD',
        });
      });
    });

    it('sends kind DRINK when the owner leaves the type alone', async () => {
      const fetchMock = await renderPage();
      openCategoriesTab();
      fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
      const dialog = screen.getByRole('dialog', { name: 'Add category' });
      fireEvent.change(within(dialog).getByLabelText('Category name'), { target: { value: 'Tea' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save category' }));

      await waitFor(() => {
        expect(sentBody(fetchMock, 'POST', '/api/catalog/categories')).toMatchObject({ name: 'Tea', kind: 'DRINK' });
      });
    });

    it('asks first what the category is for, with Menu chosen', async () => {
      await renderPage();
      openCategoriesTab();
      fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
      const dialog = screen.getByRole('dialog', { name: 'Add category' });

      const categoryFor = within(dialog).getByRole('group', { name: 'Category for' });
      const firstField = dialog.querySelector('form')?.querySelector('input, select, textarea');
      expect(categoryFor).toContainElement(firstField as HTMLElement);
      expect(within(categoryFor).getByRole('radio', { name: 'Menu' })).toBeChecked();
      expect(within(dialog).getByText('Sold in the cashier and QR menu.')).toBeInTheDocument();
      expect(within(dialog).queryByRole('checkbox', { name: /Add-on/ })).not.toBeInTheDocument();

      fireEvent.click(within(categoryFor).getByRole('radio', { name: 'Add-on' }));
      expect(
        within(dialog).getByText(
          'Hidden from the cashier and QR menu. Its items show up as options in the menus that tick it.',
        ),
      ).toBeInTheDocument();
    });

    it('hides Type while Add-on is chosen, sends no kind, and shows it again for Menu', async () => {
      const fetchMock = await renderPage();
      openCategoriesTab();
      fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
      const dialog = screen.getByRole('dialog', { name: 'Add category' });
      fireEvent.change(within(dialog).getByLabelText('Category name'), { target: { value: 'Topping' } });
      fireEvent.click(within(dialog).getByRole('radio', { name: 'Food' }));

      fireEvent.click(within(dialog).getByRole('radio', { name: 'Add-on' }));
      expect(within(dialog).queryByRole('group', { name: 'Type' })).not.toBeInTheDocument();
      expect(
        within(dialog).queryByText(/New menus in a Drink category are made at the Bar/),
      ).not.toBeInTheDocument();

      // Back on Menu, Type is back with the choice made before.
      fireEvent.click(within(dialog).getByRole('radio', { name: 'Menu' }));
      expect(within(dialog).getByRole('radio', { name: 'Food' })).toBeChecked();

      fireEvent.click(within(dialog).getByRole('radio', { name: 'Add-on' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save category' }));
      await waitFor(() => {
        expect(sentBody(fetchMock, 'POST', '/api/catalog/categories')).toMatchObject({ name: 'Topping', isAddon: true });
      });
      expect(sentBody(fetchMock, 'POST', '/api/catalog/categories')).not.toHaveProperty('kind');
    });

    it('preselects the stored kind when editing, and Drink when the category has none', async () => {
      const fetchMock = await renderPage();
      openCategoriesTab();

      fireEvent.click(within(categoryRow('Snack')).getByRole('button', { name: 'Edit' }));
      let dialog = screen.getByRole('dialog', { name: 'Edit category' });
      expect(within(dialog).getByRole('radio', { name: 'Food' })).toBeChecked();
      fireEvent.change(within(dialog).getByLabelText('Category name'), { target: { value: 'Snacks' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save category' }));
      await waitFor(() => {
        expect(sentBody(fetchMock, 'PATCH', '/api/catalog/categories/cat-snack')).toMatchObject({
          name: 'Snacks',
          isAddon: false,
          kind: 'FOOD',
        });
      });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit category' })).not.toBeInTheDocument());

      fireEvent.click(within(categoryRow('Old tab')).getByRole('button', { name: 'Edit' }));
      dialog = screen.getByRole('dialog', { name: 'Edit category' });
      expect(within(dialog).getByRole('radio', { name: 'Drink' })).toBeChecked();
      expect(within(dialog).getByRole('radio', { name: 'Food' })).not.toBeChecked();
    });

    it('hides Type when editing an add-on category, and asks for one when it becomes a menu category', async () => {
      const fetchMock = await renderPage();
      openCategoriesTab();

      fireEvent.click(within(categoryRow('Syrup')).getByRole('button', { name: 'Edit' }));
      const dialog = screen.getByRole('dialog', { name: 'Edit category' });
      expect(within(dialog).queryByRole('group', { name: 'Type' })).not.toBeInTheDocument();
      expect(within(dialog).getByRole('radio', { name: 'Add-on' })).toBeChecked();

      fireEvent.click(within(dialog).getByRole('radio', { name: 'Menu' }));
      const type = within(dialog).getByRole('group', { name: 'Type' });
      expect(within(type).getByRole('radio', { name: 'Drink' })).toBeChecked();
      fireEvent.click(within(type).getByRole('radio', { name: 'Food' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save category' }));

      await waitFor(() => {
        expect(sentBody(fetchMock, 'PATCH', '/api/catalog/categories/cat-syrup')).toMatchObject({
          isAddon: false,
          kind: 'FOOD',
        });
      });
    });

    it('sends no kind when a menu category is edited into an add-on category', async () => {
      const fetchMock = await renderPage();
      openCategoriesTab();

      fireEvent.click(within(categoryRow('Snack')).getByRole('button', { name: 'Edit' }));
      const dialog = screen.getByRole('dialog', { name: 'Edit category' });
      fireEvent.click(within(dialog).getByRole('radio', { name: 'Add-on' }));
      expect(within(dialog).queryByRole('group', { name: 'Type' })).not.toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save category' }));

      await waitFor(() => {
        expect(sentBody(fetchMock, 'PATCH', '/api/catalog/categories/cat-snack')).toMatchObject({ isAddon: true });
      });
      expect(sentBody(fetchMock, 'PATCH', '/api/catalog/categories/cat-snack')).not.toHaveProperty('kind');
    });
  });

  describe('Made at follows the category in the menu form', () => {
    const madeAt = (dialog: HTMLElement) => within(dialog).getByRole('group', { name: 'Made at' });
    const pickCategory = (dialog: HTMLElement, categoryId: string) =>
      fireEvent.change(within(dialog).getByRole('combobox', { name: 'Category' }), { target: { value: categoryId } });
    const fillNewMenu = (dialog: HTMLElement) => {
      fireEvent.change(within(dialog).getByLabelText('Menu name'), { target: { value: 'Es Teh' } });
      fireEvent.change(within(dialog).getByLabelText('Price (Rp)'), { target: { value: '12000' } });
    };

    it('sets Made at to Kitchen for a Food category and to Bar for a Drink category', async () => {
      await renderPage();
      fireEvent.click(screen.getByRole('button', { name: /Add menu/i }));
      const dialog = screen.getByRole('dialog', { name: 'New menu' });
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Bar' })).toBeChecked();

      pickCategory(dialog, 'cat-snack');
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Kitchen' })).toBeChecked();
      pickCategory(dialog, 'cat-coffee');
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Bar' })).toBeChecked();
    });

    it('sends the station of the category picked, on create', async () => {
      const fetchMock = await renderPage();
      fireEvent.click(screen.getByRole('button', { name: /Add menu/i }));
      const dialog = screen.getByRole('dialog', { name: 'New menu' });
      fillNewMenu(dialog);
      pickCategory(dialog, 'cat-snack');
      fireEvent.click(screen.getByRole('button', { name: /Save menu/i }));

      await waitFor(() => {
        expect(sentBody(fetchMock, 'POST', '/api/catalog/products')).toMatchObject({
          categoryId: 'cat-snack',
          station: 'KITCHEN',
        });
      });
    });

    it('keeps a hand-picked Made at, and saves it, until the category changes again', async () => {
      const fetchMock = await renderPage();
      fireEvent.click(screen.getByRole('button', { name: /Add menu/i }));
      const dialog = screen.getByRole('dialog', { name: 'New menu' });
      fillNewMenu(dialog);

      pickCategory(dialog, 'cat-snack');
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Kitchen' })).toBeChecked();
      fireEvent.click(within(madeAt(dialog)).getByRole('radio', { name: 'Bar' }));
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Bar' })).toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: /Save menu/i }));

      await waitFor(() => {
        expect(sentBody(fetchMock, 'POST', '/api/catalog/products')).toMatchObject({
          categoryId: 'cat-snack',
          station: 'BAR',
        });
      });
    });

    it('goes back to the category default when the category changes again after a hand edit', async () => {
      await renderPage();
      fireEvent.click(screen.getByRole('button', { name: /Add menu/i }));
      const dialog = screen.getByRole('dialog', { name: 'New menu' });

      pickCategory(dialog, 'cat-coffee');
      fireEvent.click(within(madeAt(dialog)).getByRole('radio', { name: 'None' }));
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'None' })).toBeChecked();
      pickCategory(dialog, 'cat-snack');
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Kitchen' })).toBeChecked();
    });

    it('leaves Made at alone for a category with no type, and for No category', async () => {
      await renderPage();
      fireEvent.click(screen.getByRole('button', { name: /Add menu/i }));
      const dialog = screen.getByRole('dialog', { name: 'New menu' });

      pickCategory(dialog, 'cat-snack');
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Kitchen' })).toBeChecked();
      pickCategory(dialog, 'cat-old');
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Kitchen' })).toBeChecked();
      pickCategory(dialog, '');
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Kitchen' })).toBeChecked();
    });

    it('still sets an add-on item to no station when an add-on category is picked', async () => {
      const fetchMock = await renderPage();
      fireEvent.click(screen.getByRole('button', { name: /Add menu/i }));
      const dialog = screen.getByRole('dialog', { name: 'New menu' });
      pickCategory(dialog, 'cat-snack');
      pickCategory(dialog, 'cat-syrup');
      // The compact add-on form has no Made at choice, and saves the item without a station.
      expect(within(dialog).queryByRole('group', { name: 'Made at' })).not.toBeInTheDocument();
      fireEvent.change(within(dialog).getByLabelText('Menu name'), { target: { value: 'Vanilla syrup' } });
      fireEvent.change(within(dialog).getByLabelText('Extra price (Rp)'), { target: { value: '5000' } });
      fireEvent.click(screen.getByRole('button', { name: /Save add-on/i }));

      await waitFor(() => {
        expect(sentBody(fetchMock, 'POST', '/api/catalog/products')).toMatchObject({
          categoryId: 'cat-syrup',
          station: 'NONE',
        });
      });
    });

    it('opens an existing Kitchen menu in a Drink category on Kitchen, and saves it there', async () => {
      const fetchMock = await renderPage();
      fireEvent.click(screen.getByRole('button', { name: 'Edit Dim Sum' }));
      const dialog = screen.getByRole('dialog', { name: 'Edit menu & recipe' });
      expect((within(dialog).getByRole('combobox', { name: 'Category' }) as HTMLSelectElement).value).toBe('cat-coffee');
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Kitchen' })).toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: /Save menu/i }));

      await waitFor(() => {
        expect(sentBody(fetchMock, 'PATCH', '/api/catalog/products/p-dimsum')).toMatchObject({
          categoryId: 'cat-coffee',
          station: 'KITCHEN',
        });
      });
    });

    it('moves an existing menu to the new category station only when its category changes', async () => {
      await renderPage();
      fireEvent.click(screen.getByRole('button', { name: 'Edit Latte' }));
      const dialog = screen.getByRole('dialog', { name: 'Edit menu & recipe' });
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Bar' })).toBeChecked();
      pickCategory(dialog, 'cat-snack');
      expect(within(madeAt(dialog)).getByRole('radio', { name: 'Kitchen' })).toBeChecked();
    });

    it('tells the owner that Made at follows the category type and can be changed', async () => {
      await renderPage();
      fireEvent.click(screen.getByRole('button', { name: 'Edit Latte' }));
      const dialog = screen.getByRole('dialog', { name: 'Edit menu & recipe' });
      const hint = within(dialog).getByRole('combobox', { name: 'Menu label' }).getAttribute('aria-describedby');
      expect(document.getElementById(hint as string)).toHaveTextContent(
        'Made at sends the order to that screen. It follows the category type, Bar for Drink and Kitchen for Food, and you can change it.',
      );
    });
  });
});

describe('Tables & QR page', () => {
  function tableFixture(
    id: string,
    area: string,
    code: string,
    label: string,
    extra: Record<string, unknown> = {},
  ) {
    return {
      id,
      outletId: 'out-1',
      area,
      code,
      label,
      qrToken: `tok-${id}-1234567890`,
      isActive: true,
      createdAt: '2026-12-23T00:00:00.000Z',
      updatedAt: '2026-12-23T00:00:00.000Z',
      ...extra,
    };
  }

  const TABLES = [
    tableFixture('tbl-1', 'Indoor', 'IND-01', 'Meja 01'),
    tableFixture('tbl-2', 'Indoor', 'IND-02', 'Meja 02'),
    tableFixture('tbl-3', 'Indoor', 'IND-03', 'Meja 03', { isActive: false }),
    tableFixture('tbl-4', 'Outdoor', 'OUT-01', 'Teras 04'),
    tableFixture('tbl-5', 'Patio', 'PAT-01', 'Patio 05', { isActive: false }),
  ];

  interface AreaFixture {
    id: string;
    name: string;
    isActive: boolean;
    tableCount: number;
    codePrefix: string;
    /** The code the area's next table gets, as the server works it out (deleted tables' numbers are never reused). */
    nextCode: string;
  }

  function areaFixture(name: string, extra: Partial<AreaFixture> = {}): AreaFixture {
    const codePrefix = name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
    return {
      id: `area-${name.toLowerCase()}`,
      name,
      isActive: true,
      tableCount: 0,
      codePrefix,
      nextCode: `${codePrefix}-01`,
      ...extra,
    };
  }

  // The API lists areas A to Z, letter case ignored.
  const byName = (a: AreaFixture, b: AreaFixture) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());

  // Patio is hidden but still holds a table; Lounge holds none.
  const AREAS = [
    areaFixture('Indoor', { tableCount: 3, nextCode: 'IND-04' }),
    areaFixture('Lounge'),
    areaFixture('Outdoor', { tableCount: 1, nextCode: 'OUT-02' }),
    areaFixture('Patio', { tableCount: 1, isActive: false, nextCode: 'PAT-02' }),
  ];

  const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';

  let events: string[];
  let qrCalls: string[];
  let patchBodies: Array<Record<string, unknown>>;
  let tableCreateBodies: Array<Record<string, unknown>>;
  let tableDeleteCalls: Array<{ id: string; url: string }>;
  let areaCalls: Array<{ method: string; url: string; body: Record<string, unknown> | null }>;
  let areasState: AreaFixture[];
  let tablesState: typeof TABLES;
  // Lets a test make the next area write fail, like the server's 409 does.
  let failAreaWrite: ((method: string) => Response | null) | null;
  // Lets a test make the next table delete fail, like the server's 409 for an open order does.
  let failTableDelete: (() => Response | null) | null;

  // Answers like the server does: a renamed area renames its tables, and an area in use cannot go.
  // `delayMs` holds every answer back, so the page is seen between a save and its reload.
  function installFetch(
    qrResponse: (id: string) => Promise<Response>,
    options: { areas?: AreaFixture[]; tables?: typeof TABLES; delayMs?: number } = {},
  ) {
    events = [];
    qrCalls = [];
    patchBodies = [];
    tableCreateBodies = [];
    tableDeleteCalls = [];
    areaCalls = [];
    failAreaWrite = null;
    failTableDelete = null;
    areasState = (options.areas ?? AREAS).map((area) => ({ ...area }));
    tablesState = (options.tables ?? TABLES).map((table) => ({ ...table }));
    const answer = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const qr = /\/api\/catalog\/tables\/([^/?]+)\/qr-svg/.exec(url);
      if (qr) {
        qrCalls.push(qr[1]);
        events.push(`fetch:${qr[1]}`);
        return qrResponse(qr[1]);
      }
      if (url.includes('/api/catalog/table-areas')) {
        const method = init?.method ?? 'GET';
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        const id = /table-areas\/([^/?]+)/.exec(url)?.[1];
        if (method !== 'GET') {
          areaCalls.push({ method, url, body });
          const failure = failAreaWrite?.(method);
          if (failure) return Promise.resolve(failure);
        }
        if (method === 'POST') {
          const created = areaFixture(String(body?.name), { isActive: body?.isActive !== false });
          areasState = [...areasState, created];
          return Promise.resolve(jsonResponse({ area: created }, 201));
        }
        if (method === 'PATCH') {
          const before = areasState.find((area) => area.id === id);
          areasState = areasState.map((area) => (area.id === id ? { ...area, ...body } : area));
          if (before && typeof body?.name === 'string') {
            tablesState = tablesState.map((table) =>
              table.area === before.name ? { ...table, area: body.name as string } : table,
            );
          }
          return Promise.resolve(jsonResponse({ area: areasState.find((area) => area.id === id) }));
        }
        if (method === 'DELETE') {
          const doomed = areasState.find((area) => area.id === id);
          const inUse = tablesState.filter((table) => table.area === doomed?.name).length;
          if (inUse > 0) {
            return Promise.resolve(
              jsonResponse(
                {
                  error: `The area still has ${inUse} ${inUse === 1 ? 'table' : 'tables'}. Delete ${
                    inUse === 1 ? 'it' : 'them'
                  } first.`,
                  code: 'AREA_IN_USE',
                },
                409,
              ),
            );
          }
          areasState = areasState.filter((area) => area.id !== id);
          return Promise.resolve(jsonResponse({ deletedId: id }));
        }
        return Promise.resolve(jsonResponse({ areas: [...areasState].sort(byName) }));
      }
      if (init?.method === 'POST' && /\/api\/catalog\/tables$/.test(url)) {
        // Like the server: the table gets the area's next code, and the area's next code moves on by one.
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        tableCreateBodies.push(body);
        const area = areasState.find((item) => item.name === body.area);
        const number = Number(/(\d+)$/.exec(area?.nextCode ?? '')?.[1] ?? 1);
        const created = tableFixture(
          `tbl-new-${tableCreateBodies.length}`,
          String(body.area),
          area?.nextCode ?? formatTableCode('TBL', number),
          String(body.label),
          { isActive: body.isActive !== false },
        );
        tablesState = [...tablesState, created];
        areasState = areasState.map((item) =>
          item.name === body.area
            ? { ...item, tableCount: item.tableCount + 1, nextCode: formatTableCode(item.codePrefix, number + 1) }
            : item,
        );
        return Promise.resolve(jsonResponse({ table: created }, 201));
      }
      if (init?.method === 'DELETE' && /\/api\/catalog\/tables\/[^/?]+$/.test(url)) {
        const id = /tables\/([^/?]+)$/.exec(url)?.[1] ?? '';
        tableDeleteCalls.push({ id, url });
        const failure = failTableDelete?.();
        if (failure) return Promise.resolve(failure);
        const gone = tablesState.find((table) => table.id === id);
        tablesState = tablesState.filter((table) => table.id !== id);
        areasState = areasState.map((area) =>
          area.name === gone?.area ? { ...area, tableCount: Math.max(0, area.tableCount - 1) } : area,
        );
        return Promise.resolve(jsonResponse({ deletedId: id }));
      }
      if (init?.method === 'PATCH' && url.includes('/api/catalog/tables/')) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patchBodies.push(body);
        const tableId = /tables\/([^/?]+)/.exec(url)?.[1];
        tablesState = tablesState.map((table) => (table.id === tableId ? { ...table, ...body } : table));
        return Promise.resolve(jsonResponse({ table: TABLES[0] }));
      }
      if (url.includes('/api/catalog/tables')) {
        return Promise.resolve(jsonResponse({ tables: tablesState }));
      }
      return Promise.resolve(jsonResponse({}));
    };
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const response = answer(input, init);
      const delayMs = options.delayMs ?? 0;
      if (delayMs === 0) return response;
      return response.then((res) => new Promise<Response>((resolve) => setTimeout(() => resolve(res), delayMs)));
    }) as unknown as typeof fetch;
  }

  function svgResponse(): Promise<Response> {
    return Promise.resolve(
      new Response(SVG, { status: 200, headers: { 'Content-Type': 'image/svg+xml' } }),
    );
  }

  function makePopup() {
    return {
      opener: window as unknown,
      close: vi.fn(),
      document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
    };
  }

  async function renderPage() {
    render(
      <MemoryRouter>
        <TableQrPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Meja 01')).toBeInTheDocument();
    });
  }

  /** The page with no table in it, so the first thing on screen is the empty state. */
  async function renderEmptyPage() {
    render(
      <MemoryRouter>
        <TableQrPage />
      </MemoryRouter>,
    );
    await screen.findByText('No tables yet.');
  }

  it('lists Table, Area and Action only, with no status or token text', async () => {
    installFetch(svgResponse);
    await renderPage();

    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Table',
      'Area',
      'Action',
    ]);
    expect(screen.queryByText(/^(Free|Occupied)$/)).toBeNull();
    expect(screen.queryByText(/QR token/i)).toBeNull();
    expect(screen.queryByText(/tok-tbl-1/)).toBeNull();

    // An inactive table is marked inside its Table cell, so it is clear why it is not printed.
    const inactiveRow = screen.getByText('Meja 03').closest('tr') as HTMLElement;
    expect(within(inactiveRow).getByText('Inactive')).toBeInTheDocument();
    expect(within(screen.getByText('Meja 01').closest('tr') as HTMLElement).queryByText('Inactive')).toBeNull();
  });

  it('drops the Table status field from the Edit form and saves without a status', async () => {
    installFetch(svgResponse);
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 02' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit table' });
    expect(within(dialog).queryByRole('combobox', { name: 'Table status' })).toBeNull();
    // The area of a made table is fixed, so there is no select to pick it from.
    expect(within(dialog).queryAllByRole('combobox')).toEqual([]);
    expect(within(dialog).queryByText(/^(Free|Occupied)$/)).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: /Save table/i }));
    await waitFor(() => {
      expect(patchBodies).toHaveLength(1);
    });
    expect(patchBodies[0]).not.toHaveProperty('status');
    // Neither the code nor the area is sent: both are fixed once the table is made.
    expect(patchBodies[0]).not.toHaveProperty('code');
    expect(patchBodies[0]).not.toHaveProperty('area');
    expect(patchBodies[0]).toMatchObject({ label: 'Meja 02', isActive: true });
    // Seats is gone from the form, so no capacity is sent either.
    expect(patchBodies[0]).not.toHaveProperty('capacity');
  });

  it('has no Seats field in New table or Edit table, and Table label has the row to itself', async () => {
    installFetch(svgResponse);
    await renderPage();

    const expectNoSeats = (dialog: HTMLElement) => {
      expect(within(dialog).queryByLabelText('Seats')).toBeNull();
      expect(within(dialog).queryByText(/seats/i)).toBeNull();
      expect(within(dialog).queryByRole('spinbutton')).toBeNull();
      expect(dialog.querySelector('#table-capacity')).toBeNull();
      // The label is the only typed field, and it is not a half-width cell of a two-column grid.
      expect(within(dialog).getAllByRole('textbox').map((box) => box.id)).toEqual(['table-label']);
      expect(within(dialog).getByLabelText('Table label').closest('[class*="grid-cols"]')).toBeNull();
    };

    fireEvent.click(screen.getByRole('button', { name: 'Add table' }));
    expectNoSeats(screen.getByRole('dialog', { name: 'New table' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 02' }));
    expectNoSeats(screen.getByRole('dialog', { name: 'Edit table' }));
  });

  it('filters by area with compact chips that carry a count, inactive tables included', async () => {
    installFetch(svgResponse);
    await renderPage();

    const chips = screen.getByRole('group', { name: 'Filter tables by area' });
    expect(chips).toHaveAttribute('data-size', 'compact');
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All5',
      'Indoor3',
      'Outdoor1',
      'Patio1',
    ]);
    expect(within(chips).getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(chips).getByRole('button', { name: /^Outdoor/ }));
    expect(screen.getByText('Teras 04')).toBeInTheDocument();
    expect(screen.queryByText('Meja 01')).toBeNull();
  });

  it('shows the pop-up blocked banner and fetches nothing when Print all stickers is blocked', async () => {
    installFetch(svgResponse);
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Print all stickers' }));

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith('', '_blank', 'width=900,height=700');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The browser blocked the print window. Allow pop-ups or use Download SVG.',
    );
    expect(qrCalls).toEqual([]);
  });

  it('opens the print window before any QR is fetched, then prints one sticker per active table in the chosen area', async () => {
    const pending = new Map<string, (res: Response) => void>();
    installFetch(
      (id) =>
        new Promise<Response>((resolve) => {
          pending.set(id, resolve);
        }),
    );
    const popup = makePopup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => {
      events.push('open');
      return popup as unknown as Window;
    });
    await renderPage();

    fireEvent.click(within(screen.getByRole('group', { name: 'Filter tables by area' })).getByRole('button', { name: /^Indoor/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Print all stickers' }));

    // Still waiting on the server: the window is already open and says so.
    expect(openSpy).toHaveBeenCalledWith('', '_blank', 'width=900,height=700');
    expect(events[0]).toBe('open');
    expect(popup.opener).toBeNull();
    expect(popup.document.write).toHaveBeenCalledTimes(1);
    expect(String(popup.document.write.mock.calls[0][0])).toContain('Preparing QR stickers...');
    // The inactive Meja 03 and the Outdoor table are left out.
    expect([...qrCalls].sort()).toEqual(['tbl-1', 'tbl-2']);

    for (const resolve of pending.values()) resolve(new Response(SVG, { status: 200 }));
    await waitFor(() => {
      expect(popup.document.write).toHaveBeenCalledTimes(2);
    });
    const sheet = String(popup.document.write.mock.calls[1][0]);
    expect(sheet.match(/class="sticker"/g)).toHaveLength(2);
    expect(sheet).toContain('Meja 01');
    expect(sheet).toContain('Meja 02');
    expect(sheet).not.toContain('Meja 03');
    expect(sheet).not.toContain('Teras 04');
    expect(sheet).toContain('<title>QR stickers</title>');
    expect(popup.document.close).toHaveBeenCalledTimes(2);
    expect(popup.close).not.toHaveBeenCalled();
  });

  it('closes the print window and says so when a QR cannot be fetched', async () => {
    installFetch((id) =>
      id === 'tbl-2'
        ? Promise.resolve(jsonResponse({ error: 'The QR service is down.', code: 'QR_FAILED' }, 500))
        : svgResponse(),
    );
    const popup = makePopup();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Print all stickers' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't prepare the QR stickers. The QR service is down.",
    );
    expect(popup.close).toHaveBeenCalledTimes(1);
    expect(popup.document.write).toHaveBeenCalledTimes(1);
  });

  it('disables Print all stickers when no active table is listed', async () => {
    installFetch(svgResponse);
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    await renderPage();

    const printAll = screen.getByRole('button', { name: 'Print all stickers' });
    expect(printAll).toBeEnabled();
    fireEvent.click(within(screen.getByRole('group', { name: 'Filter tables by area' })).getByRole('button', { name: /^Patio/ }));
    expect(printAll).toBeDisabled();
    fireEvent.click(printAll);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('has Tables and Areas tabs, and the header buttons follow the open tab', async () => {
    installFetch(svgResponse);
    await renderPage();

    const tablist = screen.getByRole('tablist', { name: 'Table sections' });
    const [tablesTab, areasTab] = within(tablist).getAllByRole('tab');
    expect([tablesTab.textContent, areasTab.textContent]).toEqual(['Tables', 'Areas']);
    expect(tablesTab).toHaveAttribute('aria-selected', 'true');
    expect(areasTab).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('button', { name: 'Print all stickers' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add table' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add area' })).toBeNull();

    fireEvent.click(areasTab);
    expect(areasTab).toHaveAttribute('aria-selected', 'true');
    expect(tablesTab).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('id', 'table-panel-areas');
    expect(screen.getByRole('button', { name: 'Add area' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Print all stickers' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add table' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Filter tables by area' })).toBeNull();

    // Arrow keys move between the tabs, like on Menu & recipes.
    fireEvent.keyDown(areasTab, { key: 'ArrowLeft' });
    expect(tablesTab).toHaveAttribute('aria-selected', 'true');
    expect(tablesTab).toHaveFocus();
  });

  it('lists areas A to Z with their table count and status on the Areas tab, with no display order', async () => {
    installFetch(svgResponse);
    await renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Areas' }));

    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Area',
      'Tables',
      'Status',
      'Action',
    ]);
    expect(within(panel).queryByText('Display order')).toBeNull();
    const rows = within(panel).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent))).toEqual([
      ['Indoor', '3 tables', 'Active', 'EditDelete'],
      ['Lounge', 'No tables yet', 'Active', 'EditDelete'],
      ['Outdoor', '1 table', 'Active', 'EditDelete'],
      ['Patio', '1 table', 'Hidden', 'EditDelete'],
    ]);
    expect(within(rows[0]).getByRole('button', { name: 'Edit area Indoor' })).toBeInTheDocument();
    expect(within(rows[0]).getByRole('button', { name: 'Delete area Indoor' })).toBeInTheDocument();
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
  });

  it('adds an area from the form with no display order, and lists it in its alphabetical place', async () => {
    installFetch(svgResponse);
    await renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Areas' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add area' }));

    const dialog = screen.getByRole('dialog', { name: 'New area' });
    expect(within(dialog).getByLabelText('Area name')).toHaveValue('');
    expect(within(dialog).queryByLabelText('Display order')).toBeNull();
    expect(within(dialog).queryByRole('spinbutton')).toBeNull();
    expect(within(dialog).getByRole('checkbox', { name: 'Show in the table form' })).toBeChecked();
    expectNoBorderedControls(document.body);

    // A blank name stops the save before any request.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save area' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter an area name.');
    fireEvent.change(within(dialog).getByLabelText('Area name'), { target: { value: 'x'.repeat(41) } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save area' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('The area name can be at most 40 characters.');
    expect(areaCalls).toEqual([]);

    fireEvent.change(within(dialog).getByLabelText('Area name'), { target: { value: ' Lantai 2 ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save area' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Area "Lantai 2" added.');
    expect(areaCalls).toHaveLength(1);
    expect(areaCalls[0].method).toBe('POST');
    expect(areaCalls[0].body).toEqual({ name: 'Lantai 2', isActive: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    // Added last, but listed between Indoor and Lounge, as the API answers after the reload.
    const panel = screen.getByRole('tabpanel');
    await waitFor(() => {
      expect(
        within(panel)
          .getAllByRole('row')
          .slice(1)
          .map((row) => within(row).getAllByRole('cell')[0].textContent),
      ).toEqual(['Indoor', 'Lantai 2', 'Lounge', 'Outdoor', 'Patio']);
    });
  });

  it('edits an area, and shows the server message when the name is taken', async () => {
    installFetch(svgResponse);
    await renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Areas' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit area Lounge' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit area' });
    expect(within(dialog).getByLabelText('Area name')).toHaveValue('Lounge');
    expect(within(dialog).queryByLabelText('Display order')).toBeNull();

    failAreaWrite = () =>
      jsonResponse({ error: 'There is already an area called Indoor.', code: 'AREA_NAME_TAKEN' }, 409);
    fireEvent.change(within(dialog).getByLabelText('Area name'), { target: { value: 'indoor' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save area' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('There is already an area called Indoor.');

    failAreaWrite = null;
    fireEvent.change(within(dialog).getByLabelText('Area name'), { target: { value: 'Lantai 2' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Show in the table form' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save area' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Area "Lantai 2" updated.');
    const saved = areaCalls[areaCalls.length - 1];
    expect(saved.method).toBe('PATCH');
    expect(saved.url).toContain('/api/catalog/table-areas/area-lounge');
    expect(saved.body).toEqual({ name: 'Lantai 2', isActive: false });
    const row = within(screen.getByRole('tabpanel')).getByText('Lantai 2').closest('tr') as HTMLElement;
    expect(within(row).getByText('Hidden')).toBeInTheDocument();
  });

  it('confirms before deleting an area, and shows the server message when tables still use it', async () => {
    installFetch(svgResponse);
    await renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Areas' }));

    fireEvent.click(screen.getByRole('button', { name: 'Delete area Indoor' }));
    let dialog = screen.getByRole('dialog', { name: 'Delete area?' });
    expect(dialog).toHaveTextContent('Area Indoor will be deleted permanently.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(areaCalls).toEqual([]);

    failAreaWrite = () =>
      jsonResponse(
        {
          error: 'The area still has 3 tables. Delete them first.',
          code: 'AREA_IN_USE',
        },
        409,
      );
    fireEvent.click(screen.getByRole('button', { name: 'Delete area Indoor' }));
    dialog = screen.getByRole('dialog', { name: 'Delete area?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, delete area' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The area still has 3 tables. Delete them first.',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(screen.getByRole('tabpanel')).getByText('Indoor')).toBeInTheDocument();

    failAreaWrite = null;
    fireEvent.click(screen.getByRole('button', { name: 'Delete area Lounge' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Delete area?' })).getByRole('button', { name: 'Yes, delete area' }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Area "Lounge" deleted.');
    expect(areaCalls[areaCalls.length - 1].method).toBe('DELETE');
    expect(areaCalls[areaCalls.length - 1].url).toContain('/api/catalog/table-areas/area-lounge');
    expect(within(screen.getByRole('tabpanel')).queryByText('Lounge')).toBeNull();
  });

  it('picks the table area from a list of the active areas, with no free-text area field', async () => {
    installFetch(svgResponse);
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add table' }));

    const dialog = screen.getByRole('dialog', { name: 'New table' });
    expect(within(dialog).queryByRole('button', { name: 'Delete table' })).toBeNull();
    const area = within(dialog).getByRole('combobox', { name: 'Area' }) as HTMLSelectElement;
    expect(area.tagName).toBe('SELECT');
    // A first option that is not an area, then the active areas A to Z: the hidden Patio is not offered.
    expect(Array.from(area.options).map((option) => option.textContent)).toEqual([
      'Choose an area',
      'Indoor',
      'Lounge',
      'Outdoor',
    ]);
    expect(area.value).toBe('');
    expect(within(dialog).queryByRole('textbox', { name: 'Area' })).toBeNull();
    expect(within(dialog).getAllByRole('combobox')).toHaveLength(1);
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
  });

  it('sends the chosen area when a table is added', async () => {
    installFetch(svgResponse);
    const created: Array<Record<string, unknown>> = [];
    const base = globalThis.fetch;
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/catalog/tables') && init?.method === 'POST') {
        created.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return Promise.resolve(jsonResponse({ table: TABLES[0] }, 201));
      }
      return base(input, init);
    }) as unknown as typeof fetch;
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Add table' }));
    const dialog = screen.getByRole('dialog', { name: 'New table' });
    // The area comes first: the label is off until it is chosen.
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Area' }), { target: { value: 'Lounge' } });
    fireEvent.change(within(dialog).getByLabelText('Table label'), { target: { value: 'Meja 09' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Save table/i }));

    await waitFor(() => {
      expect(created).toHaveLength(1);
    });
    expect(created[0]).toMatchObject({ area: 'Lounge', label: 'Meja 09' });
    // The server makes the code, so none is sent, and there are no seats to send.
    expect(created[0]).not.toHaveProperty('code');
    expect(created[0]).not.toHaveProperty('capacity');
  });

  it('has no code field: a new table shows the code it will get under the Area select, and it follows the area', async () => {
    installFetch(svgResponse);
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add table' }));

    const dialog = screen.getByRole('dialog', { name: 'New table' });
    expect(within(dialog).queryByLabelText('Table code')).toBeNull();
    expect(dialog.querySelector('#table-code')).toBeNull();
    expect(within(dialog).getAllByRole('textbox').map((box) => box.id)).toEqual(['table-label']);

    const area = within(dialog).getByRole('combobox', { name: 'Area' });
    // With no area chosen there is no code to show yet.
    expect(within(dialog).queryByText(/^Code:/)).toBeNull();
    fireEvent.change(area, { target: { value: 'Indoor' } });
    const code = within(dialog).getByText('Code: IND-04');
    expect(['INPUT', 'SELECT', 'TEXTAREA']).not.toContain(code.tagName);
    expect(area.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.change(area, { target: { value: 'Outdoor' } });
    expect(within(dialog).getByText('Code: OUT-02')).toBeInTheDocument();
    expect(within(dialog).queryByText('Code: IND-04')).toBeNull();
    fireEvent.change(area, { target: { value: 'Lounge' } });
    expect(within(dialog).getByText('Code: LOU-01')).toBeInTheDocument();
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
  });

  // The New table form picks the area first, names the table from it, and remembers the area of the
  // last table saved (owner 2026-12-31: "Indoor 9", "ingat area terakhir").
  describe('New table label follows the area', () => {
    const NAMED_AREAS = [
      areaFixture('Indoor', { tableCount: 8, nextCode: 'IND-09' }),
      areaFixture('Teras', { tableCount: 1, nextCode: 'TER-02' }),
    ];
    const NAMED_TABLES = [
      tableFixture('tbl-1', 'Indoor', 'IND-01', 'Meja 01'),
      tableFixture('tbl-2', 'Teras', 'TER-01', 'Teras 01'),
    ];

    async function renderNamed(options: { areas?: AreaFixture[]; tables?: typeof TABLES; delayMs?: number } = {}) {
      installFetch(svgResponse, { areas: NAMED_AREAS, tables: NAMED_TABLES, ...options });
      await renderPage();
    }

    function openNewTable(): HTMLElement {
      fireEvent.click(screen.getByRole('button', { name: 'Add table' }));
      return screen.getByRole('dialog', { name: 'New table' });
    }

    const areaSelect = (dialog: HTMLElement) =>
      within(dialog).getByRole('combobox', { name: 'Area' }) as HTMLSelectElement;
    const labelField = (dialog: HTMLElement) => within(dialog).getByLabelText('Table label') as HTMLInputElement;
    const pickArea = (dialog: HTMLElement, name: string) =>
      fireEvent.change(areaSelect(dialog), { target: { value: name } });
    const saveButton = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: /Save table/i });
    const follows = (before: Element, after: Element) =>
      Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);

    /** Saves the New table form as it is, then waits for the list to reload with the new table in it. */
    async function saveNewTable(dialog: HTMLElement, label: string) {
      fireEvent.click(saveButton(dialog));
      expect(await screen.findByText(label, { selector: 'p' })).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).toBeNull();
    }

    it('opens with no area: the label is empty and off, with a hint under it, and there is no code line', async () => {
      await renderNamed();
      const dialog = openNewTable();

      const area = areaSelect(dialog);
      expect(area.value).toBe('');
      expect(area).toHaveDisplayValue('Choose an area');
      expect(within(dialog).getByRole('option', { name: 'Choose an area' })).toBeDisabled();

      const label = labelField(dialog);
      expect(label).toBeDisabled();
      expect(label).toHaveValue('');
      const hint = within(dialog).getByText('Choose an area first.');
      expect(hint.className).toContain('text-meta');
      expect(hint.className).toContain('var(--color-text-secondary)');
      expect(label.getAttribute('aria-describedby')).toBe(hint.id);
      expect(follows(label, hint)).toBe(true);
      expect(within(dialog).queryByText(/^Code:/)).toBeNull();
      expect(within(dialog).getAllByRole('textbox').map((box) => box.id)).toEqual(['table-label']);
    });

    it('fills the label from the chosen area, shows its code, and saves what is in the field', async () => {
      await renderNamed();
      const dialog = openNewTable();
      pickArea(dialog, 'Indoor');

      expect(labelField(dialog)).toBeEnabled();
      expect(labelField(dialog)).toHaveValue('Indoor 9');
      expect(within(dialog).queryByText('Choose an area first.')).toBeNull();
      const code = within(dialog).getByText('Code: IND-09');
      // Area first, its code line under it, then the label.
      expect(follows(areaSelect(dialog), code)).toBe(true);
      expect(follows(code, labelField(dialog))).toBe(true);
      expectNoBorderedControls(document.body);
      expectNoLegacyThemeClasses(document.body);

      fireEvent.click(saveButton(dialog));
      await waitFor(() => {
        expect(tableCreateBodies).toHaveLength(1);
      });
      expect(tableCreateBodies[0]).toMatchObject({ area: 'Indoor', label: 'Indoor 9' });
      expect(tableCreateBodies[0]).not.toHaveProperty('code');
    });

    it('keeps a label the owner typed when the area changes, and saves it', async () => {
      await renderNamed();
      const dialog = openNewTable();
      pickArea(dialog, 'Indoor');
      fireEvent.change(labelField(dialog), { target: { value: 'Window seat' } });

      pickArea(dialog, 'Teras');
      expect(labelField(dialog)).toHaveValue('Window seat');
      expect(within(dialog).getByText('Code: TER-02')).toBeInTheDocument();

      fireEvent.click(saveButton(dialog));
      await waitFor(() => {
        expect(tableCreateBodies).toHaveLength(1);
      });
      expect(tableCreateBodies[0]).toMatchObject({ area: 'Teras', label: 'Window seat' });
    });

    it('replaces the pre-fill with the new area\'s when it is untouched or emptied', async () => {
      await renderNamed();
      const dialog = openNewTable();
      pickArea(dialog, 'Indoor');
      expect(labelField(dialog)).toHaveValue('Indoor 9');

      pickArea(dialog, 'Teras');
      expect(labelField(dialog)).toHaveValue('Teras 2');

      fireEvent.change(labelField(dialog), { target: { value: '' } });
      pickArea(dialog, 'Indoor');
      expect(labelField(dialog)).toHaveValue('Indoor 9');

      // One character off the pre-fill counts as typed by the owner, so it stays.
      fireEvent.change(labelField(dialog), { target: { value: 'Indoor 9 ' } });
      pickArea(dialog, 'Teras');
      expect(labelField(dialog)).toHaveValue('Indoor 9 ');
    });

    it('reads numbers of three digits, and leaves the label empty when the number cannot be read', async () => {
      await renderNamed({
        areas: [areaFixture('Indoor', { nextCode: 'IND-100' }), areaFixture('Teras', { nextCode: 'broken' })],
      });
      const dialog = openNewTable();

      pickArea(dialog, 'Indoor');
      expect(labelField(dialog)).toHaveValue('Indoor 100');
      expect(within(dialog).getByText('Code: IND-100')).toBeInTheDocument();

      // No guess: the owner types it, the field is on and the hint is gone.
      pickArea(dialog, 'Teras');
      expect(labelField(dialog)).toHaveValue('');
      expect(labelField(dialog)).toBeEnabled();
      expect(within(dialog).queryByText('Choose an area first.')).toBeNull();
    });

    it('opens the first New table with no area even when the list is filtered to one area', async () => {
      await renderNamed();
      const chips = screen.getByRole('group', { name: 'Filter tables by area' });
      fireEvent.click(within(chips).getByRole('button', { name: /^Teras/ }));

      const dialog = openNewTable();
      expect(areaSelect(dialog).value).toBe('');
      expect(labelField(dialog)).toBeDisabled();
      expect(labelField(dialog)).toHaveValue('');
      expect(within(dialog).queryByText(/^Code:/)).toBeNull();
    });

    it('opens the first New table with no area even when there is only one area', async () => {
      await renderNamed({ areas: [areaFixture('Indoor', { tableCount: 1, nextCode: 'IND-02' })] });
      const dialog = openNewTable();

      expect(Array.from(areaSelect(dialog).options).map((option) => option.textContent)).toEqual([
        'Choose an area',
        'Indoor',
      ]);
      expect(areaSelect(dialog).value).toBe('');
      expect(labelField(dialog)).toBeDisabled();
    });

    it('starts the next New table in the area of the table just saved, with the next number', async () => {
      await renderNamed();
      let dialog = openNewTable();
      pickArea(dialog, 'Indoor');
      await saveNewTable(dialog, 'Indoor 9');
      expect(tableCreateBodies[0]).toMatchObject({ area: 'Indoor', label: 'Indoor 9' });

      // The areas reloaded with IND-10: Indoor is already chosen and the label is filled.
      dialog = openNewTable();
      expect(areaSelect(dialog).value).toBe('Indoor');
      expect(labelField(dialog)).toBeEnabled();
      expect(labelField(dialog)).toHaveValue('Indoor 10');
      expect(within(dialog).getByText('Code: IND-10')).toBeInTheDocument();
      expect(within(dialog).queryByText('Choose an area first.')).toBeNull();

      // Indoor 9, Indoor 10, Indoor 11 in a row.
      await saveNewTable(dialog, 'Indoor 10');
      dialog = openNewTable();
      expect(areaSelect(dialog).value).toBe('Indoor');
      expect(labelField(dialog)).toHaveValue('Indoor 11');
      expect(tableCreateBodies.map((body) => body.label)).toEqual(['Indoor 9', 'Indoor 10']);

      // The label can still be changed, and another area can still be picked.
      pickArea(dialog, 'Teras');
      expect(labelField(dialog)).toHaveValue('Teras 2');
    });

    it('turns Add table off while the list reloads after a save, so the next label never comes from the old number', async () => {
      // Every answer takes 40 ms: the page is seen after the save closed the form, before the reload lands.
      await renderNamed({ delayMs: 40 });
      const dialog = openNewTable();
      pickArea(dialog, 'Indoor');
      fireEvent.click(saveButton(dialog));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });

      // The reload is on the way and the areas on screen still say IND-09: no new form can start from them.
      expect(screen.getByText('Loading tables...')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add table' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Add table' }));
      expect(screen.queryByRole('dialog')).toBeNull();

      // Once the reload lands the button is back, and the label comes from the new number.
      expect(await screen.findByText('Indoor 9', { selector: 'p' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add table' })).toBeEnabled();
      const next = openNewTable();
      expect(areaSelect(next).value).toBe('Indoor');
      expect(labelField(next)).toHaveValue('Indoor 10');
      expect(within(next).getByText('Code: IND-10')).toBeInTheDocument();
    });

    it('turns Add table off during the first load, so it cannot jump to New area before the areas are in', async () => {
      installFetch(svgResponse, { areas: NAMED_AREAS, tables: NAMED_TABLES, delayMs: 40 });
      render(
        <MemoryRouter>
          <TableQrPage />
        </MemoryRouter>,
      );

      // `areas` is still empty here, which is what sends an enabled Add table to the New area form.
      expect(screen.getByText('Loading tables...')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add table' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Add table' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('tab', { name: 'Tables' })).toHaveAttribute('aria-selected', 'true');

      expect(await screen.findByText('Meja 01')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add table' })).toBeEnabled();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('tab', { name: 'Tables' })).toHaveAttribute('aria-selected', 'true');
      expect(areaSelect(openNewTable()).value).toBe('');
    });

    it('remembers the area the table was saved in, not the one the list is filtered to', async () => {
      await renderNamed();
      let dialog = openNewTable();
      pickArea(dialog, 'Teras');
      await saveNewTable(dialog, 'Teras 2');

      const chips = screen.getByRole('group', { name: 'Filter tables by area' });
      fireEvent.click(within(chips).getByRole('button', { name: /^Indoor/ }));
      dialog = openNewTable();
      expect(areaSelect(dialog).value).toBe('Teras');
      expect(labelField(dialog)).toHaveValue('Teras 3');
    });

    it('does not remember an area from a form that was cancelled or whose save failed', async () => {
      await renderNamed();
      let dialog = openNewTable();
      pickArea(dialog, 'Indoor');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      dialog = openNewTable();
      expect(areaSelect(dialog).value).toBe('');
      expect(labelField(dialog)).toBeDisabled();

      const base = globalThis.fetch;
      globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/api/catalog/tables') && init?.method === 'POST') {
          return Promise.resolve(jsonResponse({ error: 'The server is busy.', code: 'BUSY' }, 500));
        }
        return base(input, init);
      }) as unknown as typeof fetch;
      pickArea(dialog, 'Teras');
      fireEvent.click(saveButton(dialog));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('The server is busy.');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      dialog = openNewTable();
      expect(areaSelect(dialog).value).toBe('');
    });

    async function saveIndoorThenOpenAreasTab() {
      await renderNamed();
      const dialog = openNewTable();
      pickArea(dialog, 'Indoor');
      await saveNewTable(dialog, 'Indoor 9');
      fireEvent.click(screen.getByRole('tab', { name: 'Areas' }));
      fireEvent.click(screen.getByRole('button', { name: 'Edit area Indoor' }));
      return screen.getByRole('dialog', { name: 'Edit area' });
    }

    it('falls back to no area when the remembered area is hidden', async () => {
      const areaDialog = await saveIndoorThenOpenAreasTab();
      fireEvent.click(within(areaDialog).getByRole('checkbox', { name: 'Show in the table form' }));
      fireEvent.click(within(areaDialog).getByRole('button', { name: 'Save area' }));
      expect(await screen.findByText('Area "Indoor" updated.')).toBeInTheDocument();
      await waitFor(() => {
        const row = within(screen.getByRole('tabpanel')).getByText('Indoor').closest('tr') as HTMLElement;
        expect(within(row).getByText('Hidden')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('tab', { name: 'Tables' }));
      const dialog = openNewTable();
      expect(Array.from(areaSelect(dialog).options).map((option) => option.textContent)).toEqual([
        'Choose an area',
        'Teras',
      ]);
      expect(areaSelect(dialog).value).toBe('');
      expect(labelField(dialog)).toBeDisabled();
      expect(labelField(dialog)).toHaveValue('');
    });

    it('follows the remembered area when it is renamed, by its id', async () => {
      const areaDialog = await saveIndoorThenOpenAreasTab();
      fireEvent.change(within(areaDialog).getByLabelText('Area name'), { target: { value: 'Lantai 2' } });
      fireEvent.click(within(areaDialog).getByRole('button', { name: 'Save area' }));
      expect(await screen.findByText('Area "Lantai 2" updated.')).toBeInTheDocument();
      await waitFor(() => {
        expect(within(screen.getByRole('tabpanel')).getByText('Lantai 2')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('tab', { name: 'Tables' }));
      const dialog = openNewTable();
      expect(areaSelect(dialog).value).toBe('Lantai 2');
      expect(labelField(dialog)).toHaveValue('Lantai 2 10');
    });

    it('says to choose an area when saved with none, and to enter a label when the label is empty', async () => {
      await renderNamed();
      const dialog = openNewTable();

      fireEvent.click(saveButton(dialog));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Choose an area from the list.');
      expect(tableCreateBodies).toEqual([]);

      pickArea(dialog, 'Indoor');
      fireEvent.change(labelField(dialog), { target: { value: '  ' } });
      fireEvent.click(saveButton(dialog));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Enter a table label.');
      expect(tableCreateBodies).toEqual([]);
    });

    it('leaves the Edit form as it was: the stored label first and never regenerated, the area read-only', async () => {
      await renderNamed();
      fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 01' }));

      const dialog = screen.getByRole('dialog', { name: 'Edit table' });
      const label = labelField(dialog);
      expect(label).toBeEnabled();
      expect(label).toHaveValue('Meja 01');
      expect(within(dialog).queryByText('Choose an area first.')).toBeNull();
      expect(within(dialog).queryByRole('combobox')).toBeNull();
      // Label first, then the area and its code, the opposite of the New table form.
      const area = within(dialog).getByRole('group', { name: 'Area' });
      expect(area).toHaveTextContent('Indoor');
      expect(follows(label, area)).toBe(true);
      expect(follows(area, within(dialog).getByText('Code: IND-01'))).toBe(true);
    });
  });

  it('shows the area and code of an edited table as read-only text, with the hint to delete and add again', async () => {
    installFetch(svgResponse);
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 02' }));

    let dialog = screen.getByRole('dialog', { name: 'Edit table' });
    expect(within(dialog).queryByLabelText('Table code')).toBeNull();
    expect(dialog.querySelector('#table-code')).toBeNull();
    expect(within(dialog).queryByRole('combobox')).toBeNull();
    expect(within(dialog).getByLabelText('Table label')).toHaveValue('Meja 02');
    const areaValue = within(dialog).getByText('Indoor');
    expect(['INPUT', 'SELECT', 'TEXTAREA']).not.toContain(areaValue.tagName);
    // The label and the value are announced together: the value is named "Area".
    expect(within(dialog).getByLabelText('Area')).toBe(areaValue);
    expect(within(dialog).getByRole('group', { name: 'Area' })).toBe(areaValue);
    expect(within(dialog).getByText('Code: IND-02')).toBeInTheDocument();
    expect(
      within(dialog).getByText('To move this table, delete it and add a new one in the other area.'),
    ).toBeInTheDocument();
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    // A table of a hidden area shows it too, with nothing to pick from.
    fireEvent.click(screen.getByRole('button', { name: 'Edit Patio 05' }));
    dialog = screen.getByRole('dialog', { name: 'Edit table' });
    expect(within(dialog).queryByRole('combobox')).toBeNull();
    expect(within(dialog).getByText('Patio')).toBeInTheDocument();
    expect(within(dialog).getByText('Code: PAT-01')).toBeInTheDocument();
  });

  it('puts Delete table at the left of the Edit form footer, and nowhere on the New form', async () => {
    installFetch(svgResponse);
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 02' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit table' });
    const footerButtons = within(dialog)
      .getAllByRole('button')
      .filter((button) => ['Delete table', 'Cancel', 'Save table'].includes(button.textContent ?? ''));
    expect(footerButtons.map((button) => button.textContent)).toEqual(['Delete table', 'Cancel', 'Save table']);
    expect(footerButtons[0].className).toContain('mr-auto');
    expect(footerButtons[0].className).toContain('var(--color-destructive');
  });

  it('confirms before deleting a table, then reloads and keeps the area filter while the area has tables', async () => {
    installFetch(svgResponse);
    await renderPage();
    const chips = () => screen.getByRole('group', { name: 'Filter tables by area' });
    const chipState = () =>
      within(chips())
        .getAllByRole('button')
        .map((chip) => `${chip.textContent}:${chip.getAttribute('aria-pressed')}`);
    fireEvent.click(within(chips()).getByRole('button', { name: /^Indoor/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 02' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Edit table' })).getByRole('button', { name: 'Delete table' }));

    // The confirmation opens over the Edit form, which stays where it was.
    expect(screen.getByRole('dialog', { name: 'Edit table' })).toBeInTheDocument();
    let dialog = screen.getByRole('dialog', { name: 'Delete Meja 02?' });
    expect(dialog).toHaveTextContent(
      'Meja 02 (IND-02) leaves the list and its QR sticker stops working. Past orders keep the table name.',
    );
    expect(within(dialog).getAllByRole('button').map((button) => button.textContent)).toContain('Cancel');
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);

    // Cancel changes nothing and asks the server nothing: only the confirmation goes.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete Meja 02?' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Edit table' })).toBeInTheDocument();
    expect(tableDeleteCalls).toEqual([]);
    expect(screen.getByText('Meja 02')).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole('dialog', { name: 'Edit table' })).getByRole('button', { name: 'Delete table' }));
    dialog = screen.getByRole('dialog', { name: 'Delete Meja 02?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete table' }));

    // A successful delete closes the confirmation and the Edit form under it.
    expect(await screen.findByRole('status')).toHaveTextContent('Table "Meja 02" deleted.');
    expect(tableDeleteCalls).toEqual([{ id: 'tbl-2', url: '/api/catalog/tables/tbl-2' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => {
      expect(screen.queryByText('Meja 02')).toBeNull();
    });
    // Indoor still has tables, so it is still the filter, with its count down by one.
    expect(chipState()).toEqual(['All4:false', 'Indoor2:true', 'Outdoor1:false', 'Patio1:false']);
    expect(screen.getByText('Meja 01')).toBeInTheDocument();
    expect(screen.queryByText('Teras 04')).toBeNull();
  });

  it('keeps the Edit form and its typed label, with Delete table focused, when the delete confirm is cancelled or escaped', async () => {
    installFetch(svgResponse);
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 02' }));
    const edit = screen.getByRole('dialog', { name: 'Edit table' });
    fireEvent.change(within(edit).getByLabelText('Table label'), { target: { value: 'Meja 02 window' } });
    const deleteButton = within(edit).getByRole('button', { name: 'Delete table' });
    const layerOf = (name: string) =>
      Number((screen.getByRole('dialog', { name }).parentElement as HTMLElement).style.zIndex);

    // Cancel closes only the confirmation.
    deleteButton.focus();
    fireEvent.click(deleteButton);
    expect(layerOf('Delete Meja 02?')).toBeGreaterThan(layerOf('Edit table'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete Meja 02?' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Delete Meja 02?' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Edit table' })).toBe(edit);
    expect(within(edit).getByLabelText('Table label')).toHaveValue('Meja 02 window');
    expect(deleteButton).toHaveFocus();

    // Escape does the same, and leaves the form open.
    fireEvent.click(deleteButton);
    expect(screen.getByRole('dialog', { name: 'Delete Meja 02?' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Delete Meja 02?' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Edit table' })).toBe(edit);
    expect(within(edit).getByLabelText('Table label')).toHaveValue('Meja 02 window');
    expect(deleteButton).toHaveFocus();
    expect(tableDeleteCalls).toEqual([]);

    // A second Escape closes the form itself.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('goes back to all areas when the deleted table was the last one of the chosen area, and the area can then go', async () => {
    installFetch(svgResponse, { delayMs: 40 });
    await renderPage();
    const chips = () => screen.getByRole('group', { name: 'Filter tables by area' });

    fireEvent.click(within(chips()).getByRole('button', { name: /^Outdoor/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Teras 04' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Edit table' })).getByRole('button', { name: 'Delete table' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Delete Teras 04?' })).getByRole('button', { name: 'Delete table' }),
    );

    expect(await screen.findByText('Table "Teras 04" deleted.')).toBeInTheDocument();
    await waitFor(() => {
      expect(within(chips()).getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
    });
    expect(within(chips()).queryByRole('button', { name: /^Outdoor/ })).toBeNull();
    expect(screen.getByText('Meja 01')).toBeInTheDocument();

    // Its area is empty now, so the Areas tab lets it go.
    fireEvent.click(screen.getByRole('tab', { name: 'Areas' }));
    const row = within(screen.getByRole('tabpanel')).getByText('Outdoor').closest('tr') as HTMLElement;
    expect(within(row).getByText('No tables yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete area Outdoor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete area' }));
    expect(await screen.findByText('Area "Outdoor" deleted.')).toBeInTheDocument();
  });

  it('shows the server message, with the order number, inside the dialog when the table still has an open order', async () => {
    installFetch(svgResponse);
    await renderPage();
    failTableDelete = () =>
      jsonResponse(
        { error: 'Order POS-0012 on this table is still open. Finish or cancel it first.', code: 'TABLE_HAS_OPEN_ORDER' },
        409,
      );

    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 01' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Edit table' })).getByRole('button', { name: 'Delete table' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete Meja 01?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete table' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Order POS-0012 on this table is still open. Finish or cancel it first.',
    );
    // The dialog stays up over the Edit form, nothing was removed, and no success banner was shown.
    expect(screen.getByRole('dialog', { name: 'Delete Meja 01?' })).toBe(dialog);
    expect(screen.getByRole('dialog', { name: 'Edit table' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Delete table' })).toBeEnabled();
    expect(screen.queryByRole('status')).toBeNull();
    expect(within(screen.getByRole('table')).getByText('Meja 01')).toBeInTheDocument();

    // Once the order is finished, the same dialog goes through.
    failTableDelete = null;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete table' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Table "Meja 01" deleted.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tableDeleteCalls).toHaveLength(2);
  });

  it('builds the area chips from the areas list, A to Z, for areas that hold a table', async () => {
    installFetch(svgResponse, {
      areas: [areaFixture('Teras', { tableCount: 1 }), areaFixture('Indoor', { tableCount: 1 }), areaFixture('Lounge')],
      tables: [tableFixture('tbl-1', 'Indoor', 'IND-01', 'Meja 01'), tableFixture('tbl-2', 'Teras', 'TER-01', 'Teras 02')],
    });
    await renderPage();

    const chips = screen.getByRole('group', { name: 'Filter tables by area' });
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All2', 'Indoor1', 'Teras1']);
  });

  it('sends Add table to a new area form when there is no area to put a table in', async () => {
    installFetch(svgResponse, { areas: [], tables: [] });
    await renderEmptyPage();

    fireEvent.click(screen.getAllByRole('button', { name: 'Add table' })[0]);
    expect(screen.getByRole('tab', { name: 'Areas' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('dialog', { name: 'New area' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'New table' })).toBeNull();
    expect(screen.queryByLabelText('Display order')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('No areas yet.')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Add area' }));
    expect(screen.getByRole('dialog', { name: 'New area' })).toBeInTheDocument();
  });

  it('treats only hidden areas like no areas when a table is added', async () => {
    installFetch(svgResponse, { areas: [areaFixture('Patio', { isActive: false })], tables: [] });
    await renderEmptyPage();

    fireEvent.click(screen.getAllByRole('button', { name: 'Add table' })[0]);
    expect(screen.getByRole('dialog', { name: 'New area' })).toBeInTheDocument();
  });

  it('keeps the filter on a renamed area through the reload, not only in an instant mock', async () => {
    // Every answer takes 40 ms, and the mock renames the area's tables as the server does.
    installFetch(svgResponse, { delayMs: 40 });
    await renderPage();
    const chips = () => screen.getByRole('group', { name: 'Filter tables by area' });
    const chipState = () =>
      within(chips())
        .getAllByRole('button')
        .map((chip) => `${chip.textContent}:${chip.getAttribute('aria-pressed')}`);

    fireEvent.click(within(chips()).getByRole('button', { name: /^Outdoor/ }));
    expect(chipState()).toEqual(['All5:false', 'Indoor3:false', 'Outdoor1:true', 'Patio1:false']);
    fireEvent.click(screen.getByRole('tab', { name: 'Areas' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit area Outdoor' }));
    fireEvent.change(screen.getByLabelText('Area name'), { target: { value: 'Garden' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save area' }));
    await screen.findByText('Area "Garden" updated.');
    fireEvent.click(screen.getByRole('tab', { name: 'Tables' }));

    // The list reloads (40 ms), then Garden is the chip on screen, in its A to Z place, and it is still the one pressed.
    await waitFor(() => {
      expect(chipState()).toEqual(['All5:false', 'Garden1:true', 'Indoor3:false', 'Patio1:false']);
    });
    expect(screen.getByText('Teras 04')).toBeInTheDocument();
    expect(screen.queryByText('Meja 01')).toBeNull();
  });
});
