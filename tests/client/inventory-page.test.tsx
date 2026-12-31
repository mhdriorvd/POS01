import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InventoryBatchPage } from '../../src/client/features/admin/InventoryBatchPage';
import type { IngredientDto, StockMovementDto } from '../../src/client/lib/api';
import { computeNewWacMicros } from '../../src/shared/wac';

vi.mock('../../src/client/features/admin/photoCompress', async () => {
  const actual = await vi.importActual<typeof import('../../src/client/features/admin/photoCompress')>(
    '../../src/client/features/admin/photoCompress',
  );
  return { ...actual, compressPhoto: vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' })) };
});

const originalFetch = globalThis.fetch;

beforeEach(() => {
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

function makeIngredient(overrides: Partial<IngredientDto>): IngredientDto {
  return {
    id: 'ing-x',
    outletId: 'outlet-1',
    sku: 'SKU',
    name: 'Ingredient',
    ingredientType: 'RAW',
    baseUnit: 'gram',
    purchaseUnit: 'kg',
    purchaseConversion: 1000,
    currentStock: 0,
    minStock: 0,
    wacCostMicros: 0,
    subRecipeYieldQty: null,
    category: null,
    isActive: true,
    createdAt: '2026-12-29T00:00:00.000Z',
    updatedAt: '2026-12-29T00:00:00.000Z',
    ...overrides,
  };
}

const MILK = makeIngredient({ id: 'ing-milk', name: 'Susu Full Crem', sku: 'SUFC' });
const COFFEE = makeIngredient({
  id: 'ing-coffee',
  name: 'Arabica beans',
  sku: 'ARBE',
  currentStock: 500,
  minStock: 1000,
  wacCostMicros: 250000,
});
const SUGAR = makeIngredient({
  id: 'ing-sugar',
  name: 'Gula',
  sku: 'GULA',
  currentStock: 5000,
  minStock: 1000,
  wacCostMicros: 18000,
});
const SYRUP = makeIngredient({
  id: 'ing-syrup',
  name: 'Brown sugar syrup',
  sku: 'BRSS',
  ingredientType: 'SUB_RECIPE',
  baseUnit: 'ml',
  purchaseUnit: 'ml',
  purchaseConversion: 1,
  currentStock: 0,
  subRecipeYieldQty: 1000,
});

function mockInventory(ingredients: IngredientDto[], opts: { deleteInUse?: string } = {}) {
  let ledger: StockMovementDto[] = [];
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/inventory/stock-in/receipt') && init?.method === 'POST') {
      const form = init.body as FormData;
      const payload = JSON.parse(String(form.get('payload'))) as {
        lines: { ingredientId: string; purchaseQty?: number; qtyBase?: number; totalCostRp: number }[];
        note?: string;
      };
      const receiptNo = ledger.length + 1;
      const photoIds = form.getAll('photos').map((_, i) => `photo-${receiptNo}-${i + 1}`);
      const stockIns = payload.lines.map((line) => {
        const ing = ingredients.find((item) => item.id === line.ingredientId)!;
        const added = line.purchaseQty ? line.purchaseQty * ing.purchaseConversion : line.qtyBase!;
        const newWac = computeNewWacMicros(ing.currentStock, ing.wacCostMicros, added, line.totalCostRp);
        ingredients = ingredients.map((item) =>
          item.id === ing.id
            ? { ...item, currentStock: item.currentStock + added, wacCostMicros: newWac }
            : item,
        );
        ledger = [
          {
            id: `mov-${ledger.length + 1}`,
            outletId: 'outlet-1',
            ingredientId: ing.id,
            ingredientName: ing.name,
            ingredientSku: ing.sku,
            baseUnit: ing.baseUnit,
            movementType: 'STOCK_IN',
            qtyDelta: added,
            balanceAfter: ing.currentStock + added,
            unitCostMicros: 0,
            totalCostRp: line.totalCostRp,
            referenceType: 'STOCK_IN',
            referenceId: `receipt-${receiptNo}`,
            notes: payload.note ?? '',
            userId: 'u1',
            userName: 'Owner',
            createdAt: '2026-12-29T03:00:00.000Z',
            photoIds,
            deleted: false,
          },
          ...ledger,
        ];
        return { ingredientId: ing.id, addedQtyBase: added, newWacMicros: newWac };
      });
      return Promise.resolve(
        jsonResponse({ receipt: { receiptId: `receipt-${receiptNo}`, photoIds, stockIns } }, 201),
      );
    }
    if (url.includes('/api/inventory/stock-in/') && init?.method === 'DELETE') {
      const id = decodeURIComponent(url.split('/').pop()!);
      const target = ledger.find((mov) => mov.id === id)!;
      const ing = ingredients.find((item) => item.id === target.ingredientId)!;
      const newStock = ing.currentStock - target.qtyDelta;
      ingredients = ingredients.map((item) =>
        item.id === ing.id ? { ...item, currentStock: newStock, wacCostMicros: 250000 } : item,
      );
      const reversalId = `mov-${ledger.length + 1}`;
      ledger = [
        {
          ...target,
          id: reversalId,
          qtyDelta: -target.qtyDelta,
          balanceAfter: newStock,
          totalCostRp: -target.totalCostRp,
          referenceType: 'STOCK_IN_REVERSAL',
          referenceId: target.id,
          photoIds: [],
          deleted: false,
        },
        ...ledger.map((mov) => (mov.id === id ? { ...mov, deleted: true } : mov)),
      ];
      return Promise.resolve(
        jsonResponse({
          deleted: {
            movementId: reversalId,
            deletedMovementId: id,
            ingredientId: ing.id,
            removedQtyBase: target.qtyDelta,
            previousStock: ing.currentStock,
            newStock,
            previousWacMicros: ing.wacCostMicros,
            newWacMicros: 250000,
          },
        }),
      );
    }
    if (url.includes('/api/inventory/opname') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as {
        items: { ingredientId: string; physicalStock: number }[];
      };
      return Promise.resolve(
        jsonResponse({
          opnames: body.items.map((item, index) => ({
            id: `op-${index + 1}`,
            ingredientId: item.ingredientId,
            systemQty: 0,
            physicalStock: item.physicalStock,
            diffQty: 0,
          })),
        }),
      );
    }
    if (url.includes('/api/inventory/waste') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as {
        ingredientId: string;
        qtyBase: number;
        reason: string;
        note?: string;
      };
      const ing = ingredients.find((item) => item.id === body.ingredientId)!;
      const newStock = ing.currentStock - body.qtyBase;
      const totalCostRp = Math.round((body.qtyBase * ing.wacCostMicros) / 1000);
      ingredients = ingredients.map((item) =>
        item.id === ing.id ? { ...item, currentStock: newStock } : item,
      );
      ledger = [
        {
          id: `mov-${ledger.length + 1}`,
          outletId: 'outlet-1',
          ingredientId: ing.id,
          ingredientName: ing.name,
          ingredientSku: ing.sku,
          baseUnit: ing.baseUnit,
          movementType: 'WASTE',
          qtyDelta: -body.qtyBase,
          balanceAfter: newStock,
          unitCostMicros: ing.wacCostMicros,
          totalCostRp,
          referenceType: null,
          referenceId: null,
          notes: body.note ? `${body.reason} - ${body.note}` : body.reason,
          userId: 'user-1',
          userName: 'Owner',
          createdAt: '2026-12-29T05:00:00.000Z',
          photoIds: [],
          deleted: false,
        },
        ...ledger,
      ];
      return Promise.resolve(
        jsonResponse({
          waste: {
            movementId: ledger[0].id,
            ingredientId: ing.id,
            qtyBase: body.qtyBase,
            previousStock: ing.currentStock,
            newStock,
            unitCostMicros: ing.wacCostMicros,
            totalCostRp,
            reason: body.reason,
            note: body.note ?? '',
          },
        }),
      );
    }
    if (url.includes('/api/inventory/ledger')) {
      const movementType = new URL(url, 'http://x').searchParams.get('movementType');
      return Promise.resolve(
        jsonResponse({
          movements: movementType ? ledger.filter((mov) => mov.movementType === movementType) : ledger,
        }),
      );
    }
    if (url.includes('/api/inventory/ingredients') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      const created = makeIngredient({ ...body, id: 'ing-new' });
      ingredients = [...ingredients, created];
      return Promise.resolve(jsonResponse({ ingredient: created }, 201));
    }
    if (url.includes('/api/inventory/ingredients/') && init?.method === 'DELETE') {
      if (opts.deleteInUse) {
        return Promise.resolve(
          jsonResponse({ error: opts.deleteInUse, code: 'INGREDIENT_IN_USE' }, 409),
        );
      }
      const id = decodeURIComponent(url.split('/').pop()!);
      ingredients = ingredients.filter((item) => item.id !== id);
      return Promise.resolve(jsonResponse({ deletedId: id }));
    }
    if (url.includes('/api/inventory/ingredients/') && init?.method === 'PATCH') {
      const id = decodeURIComponent(url.split('/').pop()!);
      const patch = JSON.parse(String(init.body));
      ingredients = ingredients.map((item) => (item.id === id ? { ...item, ...patch } : item));
      return Promise.resolve(jsonResponse({ ingredient: ingredients.find((i) => i.id === id) }));
    }
    if (url.includes('/api/inventory/ingredients')) {
      return Promise.resolve(jsonResponse({ ingredients }));
    }
    if (url.includes('/formula')) {
      return Promise.resolve(jsonResponse({ yieldQty: 1000, lines: [] }));
    }
    return Promise.resolve(jsonResponse({}));
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/admin/inventory']}>
      <InventoryBatchPage />
    </MemoryRouter>,
  );
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByText(name).closest('tr');
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

describe('InventoryBatchPage ingredients table', () => {
  it('shows Out of stock for empty stock, Low only past a set minimum, and No cost yet before any stock in', async () => {
    mockInventory([MILK, COFFEE, SUGAR]);
    renderPage();
    await screen.findByText('Susu Full Crem');

    const milk = within(rowOf('Susu Full Crem'));
    expect(milk.getByText('Out of stock')).toBeInTheDocument();
    expect(milk.queryByText('Low')).not.toBeInTheDocument();
    expect(milk.getByText('No cost yet')).toBeInTheDocument();
    expect(milk.queryByText(/Rp0/)).not.toBeInTheDocument();

    expect(within(rowOf('Arabica beans')).getByText('Low')).toBeInTheDocument();
    expect(within(rowOf('Gula')).getByText('OK')).toBeInTheDocument();
  });

  it('opens Stock in from a raw ingredient row with it preselected and the quantity focused', async () => {
    mockInventory([SUGAR, MILK, SYRUP]);
    renderPage();
    await screen.findByText('Susu Full Crem');

    fireEvent.click(screen.getByRole('button', { name: 'Stock in Susu Full Crem' }));

    expect(screen.getByRole('tab', { name: 'Stock in' })).toHaveAttribute('aria-selected', 'true');
    const select = screen.getByLabelText('Choose ingredient');
    await waitFor(() => expect(select).toHaveValue('ing-milk'));
    expect(screen.getByLabelText('Quantity (kg)')).toHaveFocus();
    // Old sub-recipes (no longer made in the app) are not offered for stock in
    const optionValues = within(select)
      .getAllByRole('option')
      .map((o) => o.getAttribute('value'));
    expect(optionValues).toEqual(['ing-sugar', 'ing-milk']);
  });

  it('has no sub-recipe tab, type choice, or Make batch action', async () => {
    mockInventory([SUGAR, SYRUP]);
    renderPage();
    await screen.findByText('Brown sugar syrup');

    expect(screen.queryByRole('tab', { name: /Sub-recipes/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Ingredient type')).not.toBeInTheDocument();
    const syrup = within(rowOf('Brown sugar syrup'));
    expect(syrup.queryByRole('button', { name: /^Stock in/ })).not.toBeInTheDocument();
    expect(syrup.queryByRole('button', { name: /Make a batch/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add ingredient' }));
    expect(await screen.findByLabelText('Ingredient name')).toBeInTheDocument();
    expect(screen.queryByLabelText('Ingredient type')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Expected yield/)).not.toBeInTheDocument();
  });

  it('counts every row in the base unit, with no unit column or unit choice', async () => {
    const fetchMock = mockInventory([COFFEE, SYRUP]);
    render(
      <MemoryRouter initialEntries={['/admin/inventory?tab=opname']}>
        <InventoryBatchPage />
      </MemoryRouter>,
    );
    const coffeeRow = await screen.findByRole('row', { name: /Arabica beans/ });
    // Stock shows in the base unit even though coffee is bought in kg
    expect(coffeeRow).toHaveTextContent('500 gram');
    expect(screen.queryByRole('columnheader', { name: 'Unit' })).not.toBeInTheDocument();
    expect(within(coffeeRow).queryByRole('combobox')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Counted stock of Arabica beans in gram'), {
      target: { value: '450' },
    });
    expect(coffeeRow).toHaveTextContent('-50 gram');

    fireEvent.click(screen.getByRole('button', { name: 'Save stock count' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Stock count saved for 1 ingredient.');
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/inventory/opname'));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      items: [{ ingredientId: 'ing-coffee', physicalStock: 450 }],
    });
  });

  it('records waste in the unit picked automatically, with current stock and waste history', async () => {
    const fetchMock = mockInventory([COFFEE, SYRUP]);
    render(
      <MemoryRouter initialEntries={['/admin/inventory?tab=waste']}>
        <InventoryBatchPage />
      </MemoryRouter>,
    );

    const history = await screen.findByRole('region', { name: 'Waste history' });
    expect(await within(history).findByText(/No waste recorded yet/)).toBeInTheDocument();
    const current = screen.getByRole('region', { name: 'Current stock' });
    expect(current).toHaveTextContent('Arabica beans');
    expect(current).toHaveTextContent('500 gram');

    // Arabica beans is bought in kg, so kg is picked automatically
    const qty = screen.getByLabelText('Wasted quantity (kg)');
    expect(screen.getByRole('radio', { name: 'kg' })).toBeChecked();
    fireEvent.change(qty, { target: { value: '0.2' } });
    expect(screen.getByText('1 kg = 1.000 gram')).toBeInTheDocument();
    expect(current).toHaveTextContent('-200 gram');
    expect(current).toHaveTextContent('300 gram');
    expect(current).toHaveTextContent('Rp50.000');

    // A missing reason shows under its field and takes the focus, nothing is sent
    fireEvent.click(screen.getByRole('button', { name: 'Record waste' }));
    expect(await screen.findByText('Enter why it was wasted.')).toBeInTheDocument();
    expect(screen.getByLabelText('Waste reason')).toHaveFocus();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/inventory/waste'))).toBe(false);

    fireEvent.change(screen.getByLabelText('Waste reason'), { target: { value: 'Bag left open' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record waste' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Waste recorded: -200 gram of Arabica beans, Rp50.000.',
    );
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/inventory/waste'));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      ingredientId: 'ing-coffee',
      qtyBase: 200,
      reason: 'Bag left open',
    });
    expect(await within(history).findByText('Bag left open')).toBeInTheDocument();
    expect(history).toHaveTextContent('-200 gram');
    await waitFor(() => expect(current).toHaveTextContent('300 gram'));
  });

  it('switches the waste unit back to the purchase unit when another ingredient is picked', async () => {
    mockInventory([COFFEE, SUGAR]);
    render(
      <MemoryRouter initialEntries={['/admin/inventory?tab=waste']}>
        <InventoryBatchPage />
      </MemoryRouter>,
    );
    await screen.findByRole('region', { name: 'Current stock' });
    fireEvent.click(screen.getByRole('radio', { name: 'gram' }));
    expect(screen.getByLabelText('Wasted quantity (gram)')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Choose ingredient'), { target: { value: 'ing-sugar' } });
    expect(screen.getByLabelText('Wasted quantity (kg)')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Current stock' })).toHaveTextContent('Gula');
  });

  it('keeps Stock count and Waste on their own tabs, and old links open Stock count', async () => {
    mockInventory([SUGAR]);
    render(
      <MemoryRouter initialEntries={['/admin/inventory?tab=opname-waste']}>
        <InventoryBatchPage />
      </MemoryRouter>,
    );

    const countTab = screen.getByRole('tab', { name: 'Stock count' });
    expect(countTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('button', { name: 'Save stock count' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record waste' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Waste' }));
    expect(await screen.findByRole('button', { name: 'Record waste' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save stock count' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /&/ })).not.toBeInTheDocument();
  });
});

describe('InventoryBatchPage ingredient categories', () => {
  const MATCHA = makeIngredient({ id: 'ing-matcha', name: 'Matcha powder', sku: 'MATCH', category: 'BASE', currentStock: 300 });
  const BEANS = { ...COFFEE, category: 'BASE' as const };
  const FRESH_MILK = { ...MILK, category: 'DAILY' as const, baseUnit: 'ml', purchaseUnit: 'liter', currentStock: 2000 };
  const CUPS = makeIngredient({ id: 'ing-cup', name: 'Cup 16 oz', sku: 'CUPSX', category: 'PACKAGING', baseUnit: 'pcs', purchaseUnit: 'pcs', purchaseConversion: 1, currentStock: 50 });

  it('shows the category of each ingredient and filters the list by category', async () => {
    mockInventory([CUPS, FRESH_MILK, BEANS, SUGAR]);
    renderPage();
    await screen.findByText('Gula');

    const beansRow = screen.getByRole('row', { name: /Arabica beans/ });
    expect(beansRow).toHaveTextContent('Base');
    expect(screen.getByRole('row', { name: /Gula/ })).toHaveTextContent('No category');

    // Category buttons above the table; the Category column title is plain text
    expect(screen.queryByLabelText('Filter by category')).not.toBeInTheDocument();
    const filter = within(screen.getByRole('group', { name: 'Filter ingredients by category' }));
    expect(filter.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All4',
      'Base1',
      'Daily fresh1',
      'Packaging1',
      'No category1',
    ]);
    fireEvent.click(filter.getByRole('button', { name: /Packaging/ }));
    expect(filter.getByRole('button', { name: /Packaging/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Cup 16 oz')).toBeInTheDocument();
    expect(screen.queryByText('Arabica beans')).not.toBeInTheDocument();

    fireEvent.click(filter.getByRole('button', { name: /No category/ }));
    expect(screen.getByText('Gula')).toBeInTheDocument();
    expect(screen.queryByText('Cup 16 oz')).not.toBeInTheDocument();
  });

  it('filters the ingredients table by status from the Status column title', async () => {
    mockInventory([CUPS, { ...FRESH_MILK, currentStock: 0 }, { ...BEANS, currentStock: 500, minStock: 1000 }, SUGAR]);
    renderPage();
    await screen.findByText('Gula');

    const status = screen.getByLabelText('Filter by status');
    expect(Array.from(status.querySelectorAll('option')).map((o) => o.textContent)).toEqual([
      'All statuses (4)',
      'OK (2)',
      'Low (1)',
      'Out of stock (1)',
    ]);
    fireEvent.change(status, { target: { value: 'out' } });
    expect(screen.getByText('Susu Full Crem')).toBeInTheDocument();
    expect(screen.queryByText('Gula')).not.toBeInTheDocument();

    // Both filters together can match nothing; Clear filters brings every row back
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter ingredients by category' })).getByRole('button', {
        name: /Packaging/,
      }),
    );
    expect(screen.getByText('No ingredients match the filter.')).toBeInTheDocument();
    // The Status filter stays on screen, so it can be changed right there
    expect(screen.getByLabelText('Filter by status')).toHaveValue('out');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Gula')).toBeInTheDocument();
    expect(screen.getByLabelText('Filter by status')).toHaveValue('ALL');
  });

  it('groups the stock count sheet by category and saves counts hidden by the filter', async () => {
    const fetchMock = mockInventory([CUPS, FRESH_MILK, BEANS, MATCHA]);
    render(
      <MemoryRouter initialEntries={['/admin/inventory?tab=opname']}>
        <InventoryBatchPage />
      </MemoryRouter>,
    );
    await screen.findByRole('row', { name: /Arabica beans/ });

    const heads = screen.getAllByRole('columnheader').filter((th) => th.getAttribute('scope') === 'colgroup');
    expect(heads.map((th) => th.textContent)).toEqual([
      'Base · 2 ingredients',
      'Daily fresh · 1 ingredient',
      'Packaging · 1 ingredient',
    ]);
    // Rows follow the category order: Base first, Packaging last
    const names = screen
      .getAllByRole('rowheader')
      .map((th) => th.querySelector('p')?.textContent);
    expect(names).toEqual(['Arabica beans', 'Matcha powder', 'Susu Full Crem', 'Cup 16 oz']);

    fireEvent.change(screen.getByLabelText('Counted stock of Cup 16 oz in pcs'), {
      target: { value: '48' },
    });
    const chips = within(screen.getByRole('group', { name: 'Show ingredients of one category' }));
    fireEvent.click(chips.getByRole('button', { name: /Base/ }));
    expect(screen.queryByLabelText('Counted stock of Cup 16 oz in pcs')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Counted stock of Matcha powder in gram'), {
      target: { value: '280' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save stock count' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Stock count saved for 2 ingredients.');
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/inventory/opname'));
    expect(JSON.parse(String(call?.[1]?.body)).items).toEqual(
      expect.arrayContaining([
        { ingredientId: 'ing-cup', physicalStock: 48 },
        { ingredientId: 'ing-matcha', physicalStock: 280 },
      ]),
    );
  });

  const MANY = [
    BEANS,
    MATCHA,
    FRESH_MILK,
    CUPS,
    makeIngredient({ id: 'ing-lid', name: 'Cup lid 16 oz', sku: 'CUPLO', category: 'PACKAGING', baseUnit: 'pcs', purchaseUnit: 'pcs', purchaseConversion: 1 }),
    makeIngredient({ id: 'ing-straw', name: 'Straw', sku: 'STRAW', category: 'PACKAGING', baseUnit: 'pcs', purchaseUnit: 'pcs', purchaseConversion: 1 }),
    makeIngredient({ id: 'ing-hazel', name: 'Hazelnut syrup', sku: 'HAZES', category: 'SYRUP', baseUnit: 'ml', purchaseUnit: 'liter' }),
    makeIngredient({ id: 'ing-aren', name: 'Aren sugar syrup', sku: 'ARESS', category: 'SYRUP', baseUnit: 'ml', purchaseUnit: 'liter' }),
  ];

  function optionNames(select: HTMLElement) {
    return Array.from(select.querySelectorAll('option')).map((o) => o.textContent);
  }

  it.each([
    ['stock-in', 'Record stock in'],
    ['waste', 'Record waste'],
  ])('on %s, picks the category in one dropdown and the ingredient in the next', async (tab, heading) => {
    mockInventory(MANY);
    render(
      <MemoryRouter initialEntries={[`/admin/inventory?tab=${tab}`]}>
        <InventoryBatchPage />
      </MemoryRouter>,
    );
    const form = (await screen.findByRole('heading', { name: heading })).closest('form') as HTMLElement;
    // Only the two dropdowns: no category buttons and no search box
    expect(within(form).queryByRole('group', { name: 'Category' })).not.toBeInTheDocument();
    expect(within(form).queryByLabelText('Find ingredient')).not.toBeInTheDocument();

    // Wait for the ingredients to load before picking
    await within(form).findByRole('option', { name: 'Packaging (3)' });
    const category = within(form).getByLabelText('Category');
    const select = within(form).getByLabelText('Choose ingredient');
    expect(category.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(optionNames(category)).toEqual([
      'All categories (8)',
      'Base (2)',
      'Daily fresh (1)',
      'Syrups & sauces (2)',
      'Packaging (3)',
    ]);

    fireEvent.change(category, { target: { value: 'PACKAGING' } });
    expect(optionNames(select)).toEqual(['Cup 16 oz (CUPSX)', 'Cup lid 16 oz (CUPLO)', 'Straw (STRAW)']);
    expect(select).toHaveValue('ing-cup');
    fireEvent.change(select, { target: { value: 'ing-straw' } });
    expect(select).toHaveValue('ing-straw');

    fireEvent.change(category, { target: { value: 'SYRUP' } });
    expect(optionNames(select)).toEqual(['Hazelnut syrup (HAZES)', 'Aren sugar syrup (ARESS)']);
    expect(select).toHaveValue('ing-hazel');
  });

  it('groups the waste ingredient choices by category', async () => {
    mockInventory([CUPS, FRESH_MILK, BEANS]);
    render(
      <MemoryRouter initialEntries={['/admin/inventory?tab=waste']}>
        <InventoryBatchPage />
      </MemoryRouter>,
    );
    const select = await screen.findByLabelText('Choose ingredient');
    const groups = Array.from(select.querySelectorAll('optgroup')).map((g) => g.label);
    expect(groups).toEqual(['Base', 'Daily fresh', 'Packaging']);
    // The first choice is the first one in the list
    expect(select).toHaveValue('ing-coffee');
  });

  function renderOpname() {
    return render(
      <MemoryRouter initialEntries={['/admin/inventory?tab=opname']}>
        <InventoryBatchPage />
      </MemoryRouter>,
    );
  }

  function expectCompactChips(chips: HTMLElement) {
    expect(chips).toHaveAttribute('data-size', 'compact');
    const all = within(chips).getByRole('button', { name: /^All/ });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(all.className).toContain('min-h-[36px]');
    expect(all.className).toContain('rounded-[var(--radius-pill)]');
    // The solid brown is for the section tabs; a chosen chip is a tint with a ring
    expect(all.className).not.toContain('bg-[var(--color-ink)]');
  }

  it('draws the category chips on the Ingredients tab as compact pills', async () => {
    mockInventory(MANY);
    renderPage();
    await screen.findByText('Arabica beans');
    expectCompactChips(screen.getByRole('group', { name: 'Filter ingredients by category' }));
  });

  it('draws the category chips on the Stock count tab as compact pills', async () => {
    mockInventory(MANY);
    renderOpname();
    await screen.findByRole('row', { name: /Arabica beans/ });
    expectCompactChips(screen.getByRole('group', { name: 'Show ingredients of one category' }));
  });

  it('puts the Stock count search and the category chips on one row, under no heading', async () => {
    mockInventory(MANY);
    renderOpname();
    await screen.findByRole('row', { name: /Arabica beans/ });

    const panel = screen.getByRole('tabpanel', { name: 'Stock count' });
    // The tab already names the panel, so the card does not repeat it as a heading
    expect(screen.queryByRole('heading', { name: 'Stock count' })).not.toBeInTheDocument();
    const description = within(panel).getByText('Type what is on the shelf. Empty rows stay as they are.');
    expect(description.tagName).toBe('P');
    expect(description.parentElement?.tagName).toBe('FORM');
    expect(description.previousElementSibling).toBeNull();

    // The closed search is a magnifier button-sized field; it shares its row with the chips
    const search = within(panel).getByRole('searchbox', { name: 'Find ingredient' });
    const chips = within(panel).getByRole('group', { name: 'Show ingredients of one category' });
    const row = chips.parentElement?.parentElement as HTMLElement;
    expect(row).toContainElement(search);
    expect(row).toContainElement(chips);
    expect(row.className).toContain('flex-wrap');
    expect(row.className).toContain('items-center');
    // The row sits right under the description and right above the table
    expect(description.nextElementSibling).toBe(row);
    expect(row.nextElementSibling).toContainElement(within(panel).getByRole('table'));
  });

  it('keeps the Stock count chips alone on their row when there are too few ingredients to search', async () => {
    mockInventory([CUPS, FRESH_MILK, BEANS, MATCHA]);
    renderOpname();
    await screen.findByRole('row', { name: /Arabica beans/ });

    const panel = screen.getByRole('tabpanel', { name: 'Stock count' });
    expect(within(panel).queryByRole('searchbox')).not.toBeInTheDocument();
    const chips = within(panel).getByRole('group', { name: 'Show ingredients of one category' });
    const row = chips.parentElement?.parentElement as HTMLElement;
    // Nothing sits in front of the chips, so there is no gap to their left
    expect(row.className).toContain('flex-wrap');
    expect(row.children).toHaveLength(1);
    expect(row.firstElementChild).toContainElement(chips);
  });

  it('adds no empty row to the Stock count card when there is nothing to search or filter', async () => {
    mockInventory([SUGAR]);
    renderOpname();
    await screen.findByRole('row', { name: /Gula/ });

    const panel = screen.getByRole('tabpanel', { name: 'Stock count' });
    expect(within(panel).queryByRole('searchbox')).not.toBeInTheDocument();
    expect(within(panel).queryByRole('group')).not.toBeInTheDocument();
    const description = within(panel).getByText('Type what is on the shelf. Empty rows stay as they are.');
    expect(description.nextElementSibling).toContainElement(within(panel).getByRole('table'));
  });
});

describe('InventoryBatchPage add ingredient form', () => {
  it('fills an empty SKU from the name, previews the conversion, and offers Stock in after saving', async () => {
    const fetchMock = mockInventory([SUGAR]);
    renderPage();
    await screen.findByText('Gula');

    fireEvent.click(screen.getAllByRole('button', { name: 'Add ingredient' })[0]);
    fireEvent.change(screen.getByLabelText('Ingredient name'), {
      target: { value: 'Susu Full Crem' },
    });
    expect(screen.getByLabelText('SKU (5 letters)')).toHaveValue('SUSFC');
    expect(
      screen.getByText('Made from the name. Type your own 5 letters to change it.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Buy 1 kg = 1.000 gram')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Base unit'), { target: { value: 'ml' } });
    expect(screen.getByLabelText('Purchase unit')).toHaveValue('liter');
    expect(screen.getByText('Buy 1 liter = 1.000 ml')).toBeInTheDocument();

    // The category has to be picked before saving
    fireEvent.submit(screen.getByLabelText('Ingredient name').closest('form')!);
    expect(await screen.findByText('Choose a category.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'DAILY' } });
    expect(screen.getByText('Milk, cream, fruit, and other items bought fresh.')).toBeInTheDocument();

    fireEvent.submit(screen.getByLabelText('Ingredient name').closest('form')!);

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
      expect(post).toBeDefined();
      expect(JSON.parse(String(post![1]!.body))).toMatchObject({
        name: 'Susu Full Crem',
        sku: 'SUSFC',
        category: 'DAILY',
        baseUnit: 'ml',
        purchaseUnit: 'liter',
        purchaseConversion: 1000,
      });
    });

    const status = await screen.findByText(
      'Ingredient "Susu Full Crem" added. Record its first stock in to set its cost.',
    );
    fireEvent.click(
      within(status.closest('[role="status"]') as HTMLElement).getByRole('button', {
        name: 'Stock in',
      }),
    );
    expect(screen.getByRole('tab', { name: 'Stock in' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByLabelText('Choose ingredient')).toHaveValue('ing-new'));
  });

  it('stops filling the SKU once the owner types their own, and never changes a saved SKU', async () => {
    const fetchMock = mockInventory([{ ...SUGAR, sku: 'GULAX' }]);
    renderPage();
    await screen.findByText('Gula');

    fireEvent.click(screen.getAllByRole('button', { name: 'Add ingredient' })[0]);
    const name = screen.getByLabelText('Ingredient name');
    const sku = screen.getByLabelText('SKU (5 letters)');
    fireEvent.change(name, { target: { value: 'Gula' } });
    expect(sku).toHaveValue('GULAA');
    fireEvent.change(sku, { target: { value: 'sup-01' } });
    fireEvent.change(name, { target: { value: 'Gula aren' } });
    expect(sku).toHaveValue('SUP');
    expect(screen.getByText('Letters A-Z only, 3 of 5.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();

    fireEvent.submit(name.closest('form')!);
    expect(await screen.findByText('The SKU must be exactly 5 letters (A-Z).')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit Gula' }));
    fireEvent.change(screen.getByLabelText('Ingredient name'), { target: { value: 'Gula pasir' } });
    expect(screen.getByLabelText('SKU (5 letters)')).toHaveValue('GULAX');
  });

  it('takes the minimum stock in the purchase unit or the base unit and saves it in the base unit', async () => {
    const fetchMock = mockInventory([{ ...COFFEE, sku: 'ARABB', category: 'BASE' }]);
    renderPage();
    await screen.findByText('Arabica beans');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Arabica beans' }));
    const dialog = within(screen.getByRole('dialog'));
    const min = dialog.getByLabelText('Minimum stock alert');
    expect(min).toHaveValue(1);
    expect(dialog.getByRole('radio', { name: 'kg' })).toBeChecked();
    expect(dialog.getByText(/^That is 1\.000 gram\./)).toBeInTheDocument();

    fireEvent.change(min, { target: { value: '2.5' } });
    expect(dialog.getByText(/^That is 2\.500 gram\./)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('radio', { name: 'gram' }));
    expect(min).toHaveValue(2500);
    fireEvent.change(min, { target: { value: '1800' } });

    fireEvent.submit(min.closest('form')!);
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH');
      expect(JSON.parse(String(patch![1]!.body))).toMatchObject({ minStock: 1800 });
    });
  });

  it('shows the base unit next to the minimum when the units are the same', async () => {
    mockInventory([SYRUP]);
    renderPage();
    await screen.findByText('Brown sugar syrup');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Brown sugar syrup' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('radio', { name: 'ml' })).not.toBeInTheDocument();
    expect(dialog.getByLabelText('Minimum stock alert')).toHaveAccessibleDescription(
      expect.stringContaining('ml'),
    );
  });

  it('keeps a base unit typed by hand', async () => {
    mockInventory([
      makeIngredient({ id: 'ing-bread', name: 'Bread', sku: 'BREA', baseUnit: 'slice' }),
    ]);
    renderPage();
    await screen.findByText('Bread');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Bread' }));
    expect(screen.getByLabelText('Base unit')).toHaveValue('other');
    expect(screen.getByLabelText('Other base unit')).toHaveValue('slice');
  });
});

describe('InventoryBatchPage delete ingredient', () => {
  it('deletes an unused ingredient from the Edit form after confirming', async () => {
    const fetchMock = mockInventory([SUGAR, MILK]);
    renderPage();
    await screen.findByText('Susu Full Crem');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Susu Full Crem' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = screen.getByRole('dialog', { name: 'Delete ingredient?' });
    expect(within(dialog).getByText('Susu Full Crem')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, delete ingredient' }));

    expect(await screen.findByText('Ingredient "Susu Full Crem" deleted.')).toBeInTheDocument();
    expect(screen.queryByText('Susu Full Crem')).not.toBeInTheDocument();
    const del = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(String(del![0])).toContain('/api/inventory/ingredients/ing-milk');
  });

  it('explains why a used ingredient stays and offers to deactivate it', async () => {
    const reason =
      '"Susu Full Crem" can\'t be deleted because it has stock history. Deactivate it instead.';
    const fetchMock = mockInventory([SUGAR, MILK], { deleteInUse: reason });
    renderPage();
    await screen.findByText('Susu Full Crem');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Susu Full Crem' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete ingredient?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, delete ingredient' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(reason);
    expect(
      within(dialog).queryByRole('button', { name: 'Yes, delete ingredient' }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Deactivate instead' }));

    expect(
      await screen.findByText(
        'Ingredient "Susu Full Crem" deactivated. Its history and costs are kept.',
      ),
    ).toBeInTheDocument();
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(JSON.parse(String(patch![1]!.body))).toEqual({ isActive: false });
    expect(within(rowOf('Susu Full Crem')).getByText('Inactive')).toBeInTheDocument();
  });
});

describe('InventoryBatchPage stock in form', () => {
  function stockInCalls(fetchMock: ReturnType<typeof mockInventory>) {
    return fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/inventory/stock-in'));
  }

  function sentReceipt(fetchMock: ReturnType<typeof mockInventory>, index = 0) {
    const [url, init] = stockInCalls(fetchMock)[index];
    expect(String(url)).toBe('/api/inventory/stock-in/receipt');
    const form = init!.body as FormData;
    return { payload: JSON.parse(String(form.get('payload'))), photos: form.getAll('photos') };
  }

  it('shows a missing quantity next to the field, focuses it, and sends nothing', async () => {
    const fetchMock = mockInventory([COFFEE]);
    renderPage();
    await screen.findByText('Arabica beans');
    fireEvent.click(screen.getByRole('button', { name: 'Stock in Arabica beans' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save stock in' }));

    const qty = screen.getByLabelText('Quantity (kg)');
    expect(qty).toHaveAttribute('aria-invalid', 'true');
    expect(qty).toHaveFocus();
    expect(qty).toHaveAccessibleDescription('Enter how much you bought, more than 0.');
    expect(stockInCalls(fetchMock)).toHaveLength(0);
  });

  it('writes the cost as Rupiah, previews the new cost per unit, and confirms inside the card', async () => {
    const fetchMock = mockInventory([COFFEE]);
    renderPage();
    await screen.findByText('Arabica beans');
    fireEvent.click(screen.getByRole('button', { name: 'Stock in Arabica beans' }));
    expect(
      await within(screen.getByRole('region', { name: 'Stock in history' })).findByText(
        'Nothing recorded yet. Saved purchases show up here.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/In stock: 500 gram/)).toHaveTextContent(
      'In stock: 500 gram · Cost per unit: Rp250/gram',
    );

    fireEvent.change(screen.getByLabelText('Quantity (kg)'), { target: { value: '1' } });
    const cost = screen.getByLabelText('Total purchase cost in Rupiah');
    fireEvent.change(cost, { target: { value: 'Rp 0300000' } });
    expect(cost).toHaveValue('300.000');

    // 500 g at Rp250 plus 1.000 g for Rp300.000 averages to Rp283 per gram
    const summary = within(screen.getByRole('region', { name: 'Stock in summary' }));
    expect(summary.getByText('1.500 gram')).toBeInTheDocument();
    expect(summary.getByText('Rp300/gram')).toBeInTheDocument();
    expect(summary.getByText('Rp283/gram')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save stock in' }));

    expect(
      await screen.findByText(
        '+1.000 gram Arabica beans saved. Cost per unit: Rp283/gram.',
      ),
    ).toBeInTheDocument();
    expect(sentReceipt(fetchMock)).toEqual({
      payload: { lines: [{ ingredientId: 'ing-coffee', purchaseQty: 1, totalCostRp: 300000 }] },
      photos: [],
    });
    const recent = within(screen.getByRole('region', { name: 'Stock in history' }));
    expect(await recent.findByText('+1.000 gram')).toBeInTheDocument();
    expect(recent.getByText('Rp300.000')).toBeInTheDocument();
    expect(screen.getByLabelText('Total purchase cost in Rupiah')).toHaveValue('');
  });

  it('switches the quantity to the base unit with one tap', async () => {
    const fetchMock = mockInventory([COFFEE]);
    renderPage();
    await screen.findByText('Arabica beans');
    fireEvent.click(screen.getByRole('button', { name: 'Stock in Arabica beans' }));
    expect(screen.getByText('1 kg = 1.000 gram')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'gram' }));
    fireEvent.change(screen.getByLabelText('Quantity (gram)'), { target: { value: '250' } });
    fireEvent.change(screen.getByLabelText('Total purchase cost in Rupiah'), {
      target: { value: '75000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save stock in' }));

    await screen.findByText(/^\+250 gram Arabica beans saved/);
    expect(sentReceipt(fetchMock).payload).toEqual({
      lines: [{ ingredientId: 'ing-coffee', qtyBase: 250, totalCostRp: 75000 }],
    });
  });

  it('sends the proof photo with the purchase, clears it after saving, and saves once on a double tap', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:proof');
    URL.revokeObjectURL = vi.fn();
    const fetchMock = mockInventory([COFFEE]);
    renderPage();
    await screen.findByText('Arabica beans');
    fireEvent.click(screen.getByRole('button', { name: 'Stock in Arabica beans' }));

    fireEvent.change(screen.getByTestId('proof-photo-camera'), {
      target: { files: [new File(['x'], 'receipt.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByRole('img', { name: 'Proof photo 1' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity (kg)'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Nota 0412' } });
    // Two submits before the first answer arrives (a double tap on a slow phone)
    const form = screen.getByRole('button', { name: 'Save stock in' }).closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);

    await screen.findByText(/^\+1\.000 gram Arabica beans saved/);
    expect(stockInCalls(fetchMock)).toHaveLength(1);
    const sent = sentReceipt(fetchMock);
    expect(sent.payload).toEqual({
      lines: [{ ingredientId: 'ing-coffee', purchaseQty: 1, totalCostRp: 0 }],
      note: 'Nota 0412',
    });
    expect(sent.photos).toHaveLength(1);
    expect(screen.queryByRole('img', { name: 'Proof photo 1' })).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:proof');
  });

  it('warns about a price far from the usual cost and saves only with Save anyway', async () => {
    const fetchMock = mockInventory([COFFEE]);
    renderPage();
    await screen.findByText('Arabica beans');
    fireEvent.click(screen.getByRole('button', { name: 'Stock in Arabica beans' }));

    fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/Total purchase cost/), { target: { value: '2500000' } });

    expect(
      screen.getByText('Rp2.500/gram is more than 3 times the usual Rp250/gram. Check the total cost.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save stock in' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(stockInCalls(fetchMock)).toHaveLength(1));
  });

  it('deletes a stock in from Stock in history and keeps it in the stock card as Deleted', async () => {
    const fetchMock = mockInventory([COFFEE]);
    renderPage();
    await screen.findByText('Arabica beans');
    fireEvent.click(screen.getByRole('button', { name: 'Stock in Arabica beans' }));
    fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/Total purchase cost/), { target: { value: '300000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save stock in' }));

    const recent = within(screen.getByRole('region', { name: 'Stock in history' }));
    fireEvent.click(await recent.findByRole('button', { name: 'Delete stock in of Arabica beans' }));

    const dialog = within(screen.getByRole('dialog', { name: 'Delete this stock in?' }));
    expect(dialog.getByText(/\+1\.000 gram of Arabica beans/)).toBeInTheDocument();
    expect(dialog.getByText(/The record stays in the Stock card, marked Deleted\./)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete stock in' }));

    expect(
      await screen.findByText(
        'Stock in deleted: 1.000 gram of Arabica beans taken back out. Cost per unit is now Rp250/gram.',
      ),
    ).toBeInTheDocument();
    const deleteCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(String(deleteCall![0])).toBe('/api/inventory/stock-in/mov-1');
    await waitFor(() =>
      expect(recent.queryByRole('button', { name: /^Delete stock in/ })).not.toBeInTheDocument(),
    );
    expect(recent.getAllByText('Deleted').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('tab', { name: 'Stock card' }));
    expect(await screen.findByText('Stock in deleted')).toBeInTheDocument();
  });
});

describe('InventoryBatchPage proof photo viewer', () => {
  it('opens the photos of a stock in from Stock in history and the stock card', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:proof');
    URL.revokeObjectURL = vi.fn();
    mockInventory([COFFEE]);
    renderPage();
    await screen.findByText('Arabica beans');
    fireEvent.click(screen.getByRole('button', { name: 'Stock in Arabica beans' }));
    for (const name of ['a.jpg', 'b.jpg']) {
      fireEvent.change(screen.getByTestId('proof-photo-upload'), {
        target: { files: [new File(['x'], name, { type: 'image/jpeg' })] },
      });
      await screen.findByRole('img', { name: `Proof photo ${name === 'a.jpg' ? 1 : 2}` });
    }
    fireEvent.change(screen.getByLabelText('Quantity (kg)'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save stock in' }));

    const recent = within(screen.getByRole('region', { name: 'Stock in history' }));
    fireEvent.click(await recent.findByRole('button', { name: 'View 2 photos for Arabica beans' }));

    const viewer = screen.getByRole('dialog', { name: 'Proof photos for Arabica beans' });
    expect(within(viewer).getByRole('img')).toHaveAttribute(
      'src',
      '/api/inventory/stock-in/photos/photo-1-1',
    );
    expect(within(viewer).getByText('1 of 2')).toBeInTheDocument();
    fireEvent.click(within(viewer).getByRole('button', { name: 'Next' }));
    expect(within(viewer).getByRole('img')).toHaveAttribute(
      'alt',
      'Proof photo 2 of 2 for Arabica beans',
    );
    expect(within(viewer).getByRole('img')).toHaveAttribute(
      'src',
      '/api/inventory/stock-in/photos/photo-1-2',
    );
    fireEvent.keyDown(viewer, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Stock card' }));
    fireEvent.click(await screen.findByRole('button', { name: 'View 2 photos for Arabica beans' }));
    expect(screen.getByRole('dialog', { name: 'Proof photos for Arabica beans' })).toBeInTheDocument();
  });

  it('shows no photo button for a stock in without photos', async () => {
    mockInventory([COFFEE]);
    renderPage();
    await screen.findByText('Arabica beans');
    fireEvent.click(screen.getByRole('button', { name: 'Stock in Arabica beans' }));
    fireEvent.change(screen.getByLabelText('Quantity (kg)'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save stock in' }));

    const recent = within(screen.getByRole('region', { name: 'Stock in history' }));
    expect(await recent.findByText('+1.000 gram')).toBeInTheDocument();
    expect(recent.queryByRole('button', { name: /^View/ })).not.toBeInTheDocument();
  });
});
