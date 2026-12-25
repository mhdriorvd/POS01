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
import { expectNoBorderedControls } from './helpers/themeGuards';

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
    expect(screen.getByText('Reports')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Stock & ingredients/i })).toHaveAttribute(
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
    expect(screen.getByRole('link', { name: /Stock & ingredients/i })).toHaveAttribute(
      'aria-current',
      'page',
    );

    expect(screen.getByText('Kafe Uji')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Sign out/i }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('marks the active destination with the tint, a terracotta label and bold weight, and keeps the shell borderless', () => {
    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <AdminShell outletName="Kafe Uji" userName="Owner" onLogout={vi.fn()}>
          <h1>Stock & ingredients</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    const expectActiveMarker = (nav: HTMLElement) => {
      const current = within(nav)
        .getAllByRole('link')
        .find((link) => link.getAttribute('aria-current') === 'page')!;
      expect(current).toHaveAccessibleName('Stock & ingredients');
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

  it('uses the POS01 product name as fallback when outlet name is empty', () => {
    render(
      <MemoryRouter initialEntries={['/admin/menu']}>
        <AdminShell outletName="   " userName="Owner" onLogout={vi.fn()}>
          <h1>Menu</h1>
        </AdminShell>
      </MemoryRouter>,
    );

    expect(screen.getAllByText('POS01').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('[LOGO KAFE]')).not.toBeInTheDocument();
  });

  it('links to the cashier screen from the sidebar, including the collapsed rail and the mobile drawer', () => {
    render(
      <MemoryRouter initialEntries={['/admin/inventory']}>
        <AdminShell outletName="Kafe Uji" userName="Owner" onLogout={vi.fn()}>
          <h1>Stock & ingredients</h1>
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
      expect(screen.getByText(/No ingredients or sub-recipes yet/i)).toBeInTheDocument();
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
      expect(screen.getByText(/No ingredients or sub-recipes yet/i)).toBeInTheDocument();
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

    expect(await screen.findByText('Rindang Kopi & Dapur')).toBeInTheDocument();
    expect(screen.getByAltText('Rindang Kopi & Dapur logo')).toHaveAttribute(
      'src',
      '/demo/logo-rindang.svg',
    );
    expect(screen.getByRole('heading', { name: 'Sign in to your account' })).toBeInTheDocument();
    expect(screen.queryByText('[LOGO KAFE]')).not.toBeInTheDocument();
    expect(screen.queryByText(/owner account/i)).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(LOGIN_BRANDING_STORAGE_KEY) ?? 'null')).toEqual({
      name: 'Rindang Kopi & Dapur',
      logoUrl: '/demo/logo-rindang.svg',
    });
  });

  it('keeps the cached outlet name while offline and falls back to POS01 without one', async () => {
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
    expect(screen.getByText('POS01')).toBeInTheDocument();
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
    const subRecipeTab = screen.getByRole('tab', { name: 'Sub-recipes & batches' });
    expect(subRecipeTab).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't load sub-recipes/i);

    fireEvent.keyDown(subRecipeTab, { key: 'ArrowRight' });
    const opnameTab = screen.getByRole('tab', { name: 'Stock count & waste' });
    expect(opnameTab).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't load ingredients/i);
  });

  it('rejects incomplete opname rows inline and clears stale formula on sub-recipe fetch error', async () => {
    const mockIngredients = [
      {
        id: 'ing-1',
        outletId: 'out-1',
        sku: 'SKU-RAW-1',
        name: 'Gula Pasir',
        ingredientType: 'RAW',
        baseUnit: 'gram',
        purchaseUnit: 'kg',
        purchaseConversion: 1000,
        currentStock: 500,
        minStock: 100,
        wacCostMicros: 15000,
        subRecipeYieldQty: null,
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'sr-1',
        outletId: 'out-1',
        sku: 'SKU-SR-1',
        name: 'Sirup A',
        ingredientType: 'SUB_RECIPE',
        baseUnit: 'ml',
        purchaseUnit: 'ml',
        purchaseConversion: 1,
        currentStock: 100,
        minStock: 50,
        wacCostMicros: 20000,
        subRecipeYieldQty: 1000,
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'sr-2',
        outletId: 'out-1',
        sku: 'SKU-SR-2',
        name: 'Sirup B',
        ingredientType: 'SUB_RECIPE',
        baseUnit: 'ml',
        purchaseUnit: 'ml',
        purchaseConversion: 1,
        currentStock: 50,
        minStock: 20,
        wacCostMicros: 25000,
        subRecipeYieldQty: 500,
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
    ];

    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/inventory/ingredients')) {
        return Promise.resolve(jsonResponse({ ingredients: mockIngredients }));
      }
      if (url.includes('/api/inventory/sub-recipes/sr-1')) {
        return Promise.resolve(
          jsonResponse({
            ingredientId: 'sr-1',
            yieldQty: 1000,
            lines: [
              {
                ingredientId: 'ing-1',
                ingredientName: 'Gula Pasir',
                ingredientSku: 'SKU-RAW-1',
                baseUnit: 'gram',
                qty: 500,
              },
            ],
          }),
        );
      }
      if (url.includes('/api/inventory/sub-recipes/sr-2')) {
        return Promise.resolve(
          jsonResponse({ error: 'Formula korup.', code: 'FORMULA_ERROR' }, 500),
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

    // Opname incomplete row validation
    fireEvent.click(screen.getByRole('tab', { name: 'Stock count & waste' }));
    const opSelect = screen.getByLabelText(/Ingredient #1/i);
    fireEvent.change(opSelect, { target: { value: 'ing-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Save stock count/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Stock count row #1 is incomplete/i);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/api/inventory/opname')),
    ).toBe(false);

    // Sub-recipe stale formula cleared on error
    fireEvent.click(screen.getByRole('tab', { name: 'Sub-recipes & batches' }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Expected yield per batch/i)).toHaveValue(1000);
    });

    fireEvent.change(screen.getByLabelText(/Choose sub-recipe/i), { target: { value: 'sr-2' } });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Formula korup.');
    });
    expect(screen.getByLabelText(/Expected yield per batch/i)).toHaveValue(null);
    expect(screen.getByText(/This formula has no component ingredients yet/i)).toBeInTheDocument();
  });

  it('uses aria-pressed filter group on TableQrPage and shows empty filtered StateView with reset action', async () => {
    let tablesState = [
      {
        id: 'tbl-1',
        outletId: 'out-1',
        area: 'Indoor',
        code: 'T01',
        label: 'Meja 01',
        qrToken: 'abcdef1234567890',
        capacity: 4,
        status: 'AVAILABLE',
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'tbl-2',
        outletId: 'out-1',
        area: 'Outdoor',
        code: 'T02',
        label: 'Meja 02',
        qrToken: '1234567890abcdef',
        capacity: 2,
        status: 'AVAILABLE',
        isActive: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
    ];

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/catalog/tables/tbl-1') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { area: string };
        tablesState = tablesState.map((t) => (t.id === 'tbl-1' ? { ...t, area: body.area } : t));
        return Promise.resolve(jsonResponse({ table: tablesState[0] }));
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

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    const filterGroup = screen.getByRole('group', { name: /Table area filter/i });
    expect(filterGroup).toBeInTheDocument();

    const indoorBtn = screen.getByRole('button', { name: 'Indoor' });
    fireEvent.click(indoorBtn);
    expect(indoorBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Meja 02')).not.toBeInTheDocument();
    // Pressed filter is ink, unpressed is a soft fill, and no control keeps an outline
    expect(indoorBtn.className).toContain('bg-[var(--color-ink)]');
    expect(screen.getByRole('button', { name: 'All areas' }).className).toContain(
      'bg-[var(--color-surface-subtle)]',
    );
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);

    // Move sole Indoor table to Outdoor while Indoor filter stays active
    fireEvent.click(screen.getByRole('button', { name: 'Edit Meja 01' }));
    expect(screen.getByRole('checkbox').className).toContain('accent-[var(--color-ink)]');
    expectNoBorderedControls(document.body);
    expectNoLegacyThemeClasses(document.body);
    fireEvent.change(screen.getByLabelText('Area'), { target: { value: 'Outdoor' } });
    fireEvent.click(screen.getByRole('button', { name: /Save table/i }));

    await waitFor(() => {
      expect(screen.getByText(/No tables in this area/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Show all areas/i }));
    expect(screen.getByText('Meja 01')).toBeInTheDocument();
    expect(screen.getByText('Meja 02')).toBeInTheDocument();
  });

  it('keeps QR token regeneration inside the table edit form behind an inline confirmation', async () => {
    let token = 'abcdef1234567890';
    const makeTable = () => ({
      id: 'tbl-1',
      outletId: 'out-1',
      area: 'Indoor',
      code: 'T01',
      label: 'Meja 01',
      qrToken: token,
      capacity: 4,
      status: 'AVAILABLE',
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

    expect(await within(tokenSection).findByRole('status')).toHaveTextContent(/The new token is active/i);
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
      if (url.includes('/api/catalog/tables')) {
        return Promise.resolve(
          jsonResponse({
            tables: [
              {
                id: 'tbl-1',
                outletId: 'out-1',
                area: 'Indoor',
                code: 'T01',
                label: 'Meja 01',
                qrToken: 'abcdef1234567890',
                capacity: 4,
                status: 'AVAILABLE',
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

describe('Favorite toggle in Menu & recipes', () => {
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
    { ...baseProduct, id: 'p-latte', sku: 'MNU-1', name: 'Latte', isFavorite: false },
    { ...baseProduct, id: 'p-kopi', sku: 'MNU-2', name: 'Kopi Hitam', isFavorite: true },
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

  async function renderMenuPage(favoriteStatus: number) {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/favorite') && init?.method === 'PUT') {
        const id = url.split('/').slice(-2)[0];
        const { favorite } = JSON.parse(String(init.body)) as { favorite: boolean };
        return Promise.resolve(
          favoriteStatus === 200
            ? jsonResponse({ productId: id, isFavorite: favorite })
            : jsonResponse({ error: 'Product not found.', code: 'PRODUCT_NOT_FOUND' }, favoriteStatus),
        );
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

  const favoriteCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith('/favorite') && init?.method === 'PUT');

  it('puts a Favorite toggle left of Edit that shows each menu\'s state', async () => {
    await renderMenuPage(200);
    const row = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

    const latte = within(row('Latte')).getByRole('button', { name: 'Favorite Latte' });
    const edit = within(row('Latte')).getByRole('button', { name: 'Edit Latte' });
    expect(latte).toHaveTextContent('Favorite');
    expect(latte).toHaveAttribute('aria-pressed', 'false');
    expect(latte).toHaveAttribute('title', "Shown in the cashier's Favorites category");
    // The toggle comes right before Edit in the Action cell.
    expect(latte.compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(latte.nextElementSibling).toBe(edit);

    expect(within(row('Kopi Hitam')).getByRole('button', { name: 'Favorite Kopi Hitam' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expectNoBorderedControls(document.body);
  });

  it('turns a menu into a favorite with PUT /favorite, flips the toggle in place and says so', async () => {
    const fetchMock = await renderMenuPage(200);
    const catalogLoads = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/catalog?')).length;
    const loadsBefore = catalogLoads();

    fireEvent.click(screen.getByRole('button', { name: 'Favorite Latte' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Favorite Latte' })).toHaveAttribute('aria-pressed', 'true');
    });
    const calls = favoriteCalls(fetchMock);
    expect(calls).toHaveLength(1);
    expect(String(calls[0][0])).toBe('/api/catalog/products/p-latte/favorite');
    expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ favorite: true });
    expect(screen.getByRole('status')).toHaveTextContent('"Latte" is now in the cashier\'s Favorites.');
    // The row updates from the response; the list is not reloaded.
    expect(catalogLoads()).toBe(loadsBefore);
    expect(screen.getByRole('button', { name: 'Favorite Kopi Hitam' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('takes a favorite back out with { favorite: false }', async () => {
    const fetchMock = await renderMenuPage(200);

    fireEvent.click(screen.getByRole('button', { name: 'Favorite Kopi Hitam' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Favorite Kopi Hitam' })).toHaveAttribute('aria-pressed', 'false');
    });
    expect(JSON.parse(String(favoriteCalls(fetchMock)[0][1]?.body))).toEqual({ favorite: false });
    expect(screen.getByRole('status')).toHaveTextContent('"Kopi Hitam" is no longer in the cashier\'s Favorites.');
  });

  it('disables the toggle while its request is in flight', async () => {
    let finish: (res: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/favorite') && init?.method === 'PUT') return pending;
      if (url.includes('/api/catalog')) {
        return Promise.resolve(jsonResponse({ categories: [], products, deliveryChannels: [] }));
      }
      return Promise.resolve(jsonResponse({ ingredients: [] }));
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

    fireEvent.click(screen.getByRole('button', { name: 'Favorite Latte' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Favorite Latte' })).toBeDisabled();
    });
    finish(jsonResponse({ productId: 'p-latte', isFavorite: true }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Favorite Latte' })).not.toBeDisabled();
    });
  });

  it('leaves the toggle unchanged and shows the server message when the request fails', async () => {
    await renderMenuPage(404);

    fireEvent.click(screen.getByRole('button', { name: 'Favorite Latte' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Product not found.');
    expect(screen.getByRole('button', { name: 'Favorite Latte' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Favorite Latte' })).not.toBeDisabled();
  });

  it('shows a generic failure banner for an unexpected error and keeps the state', async () => {
    await renderMenuPage(200);
    vi.spyOn(catalogApi, 'setFavorite').mockRejectedValueOnce(new Error('boom'));

    fireEvent.click(screen.getByRole('button', { name: 'Favorite Kopi Hitam' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't update the cashier's Favorites.");
    expect(screen.getByRole('button', { name: 'Favorite Kopi Hitam' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not put the toggle on the categories table', async () => {
    await renderMenuPage(200);

    fireEvent.click(screen.getByRole('tab', { name: 'Menu categories' }));

    const row = (await screen.findByText('Hot coffee')).closest('tr') as HTMLElement;
    expect(within(row).getByRole('button', { name: /Edit/ })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /Favorite/i })).not.toBeInTheDocument();
  });
});
