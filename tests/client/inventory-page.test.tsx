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
          },
          ...ledger,
        ];
        return { ingredientId: ing.id, addedQtyBase: added, newWacMicros: newWac };
      });
      return Promise.resolve(
        jsonResponse({ receipt: { receiptId: `receipt-${receiptNo}`, photoIds, stockIns } }, 201),
      );
    }
    if (url.includes('/api/inventory/ledger')) {
      return Promise.resolve(jsonResponse({ movements: ledger }));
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
    // Sub-recipes get stock from batches, so they are not offered for stock in
    const optionValues = within(select)
      .getAllByRole('option')
      .map((o) => o.getAttribute('value'));
    expect(optionValues).toEqual(['ing-sugar', 'ing-milk']);
  });

  it('offers Make batch instead of Stock in on a sub-recipe row', async () => {
    mockInventory([SUGAR, SYRUP]);
    renderPage();
    await screen.findByText('Brown sugar syrup');

    const syrup = within(rowOf('Brown sugar syrup'));
    expect(syrup.queryByRole('button', { name: /^Stock in/ })).not.toBeInTheDocument();
    fireEvent.click(syrup.getByRole('button', { name: 'Make a batch of Brown sugar syrup' }));
    expect(screen.getByRole('tab', { name: 'Sub-recipes & batches' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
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

    fireEvent.submit(screen.getByLabelText('Ingredient name').closest('form')!);

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
      expect(post).toBeDefined();
      expect(JSON.parse(String(post![1]!.body))).toMatchObject({
        name: 'Susu Full Crem',
        sku: 'SUSFC',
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
      await within(screen.getByRole('region', { name: 'Recent stock in' })).findByText(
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
        'Saved: +1.000 gram of Arabica beans. Cost per unit is now Rp283/gram.',
      ),
    ).toBeInTheDocument();
    expect(sentReceipt(fetchMock)).toEqual({
      payload: { lines: [{ ingredientId: 'ing-coffee', purchaseQty: 1, totalCostRp: 300000 }] },
      photos: [],
    });
    const recent = within(screen.getByRole('region', { name: 'Recent stock in' }));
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

    await screen.findByText(/^Saved: \+250 gram of Arabica beans/);
    expect(sentReceipt(fetchMock).payload).toEqual({
      lines: [{ ingredientId: 'ing-coffee', qtyBase: 250, totalCostRp: 75000 }],
    });
  });

  it('offers a search box once there are many ingredients', async () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      makeIngredient({ id: `ing-${i}`, name: `Ingredient ${i}`, sku: `INGR${String.fromCharCode(65 + i)}` }),
    );
    mockInventory([...many, makeIngredient({ id: 'ing-oat', name: 'Oat milk', sku: 'OATMI' })]);
    renderPage();
    await screen.findByText('Oat milk');
    fireEvent.click(screen.getByRole('tab', { name: 'Stock in' }));

    fireEvent.change(screen.getByLabelText('Find ingredient'), { target: { value: 'oat' } });

    const select = screen.getByLabelText('Choose ingredient');
    expect(select).toHaveValue('ing-oat');
    expect(within(select).getAllByRole('option')).toHaveLength(1);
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

    await screen.findByText(/^Saved: \+1\.000 gram of Arabica beans/);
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
});

describe('InventoryBatchPage proof photo viewer', () => {
  it('opens the photos of a stock in from Recent stock in and the stock card', async () => {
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

    const recent = within(screen.getByRole('region', { name: 'Recent stock in' }));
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

    const recent = within(screen.getByRole('region', { name: 'Recent stock in' }));
    expect(await recent.findByText('+1.000 gram')).toBeInTheDocument();
    expect(recent.queryByRole('button', { name: /^View/ })).not.toBeInTheDocument();
  });
});
