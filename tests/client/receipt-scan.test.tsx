import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InventoryBatchPage } from '../../src/client/features/admin/InventoryBatchPage';
import type { IngredientDto } from '../../src/client/lib/api';
import { readReceiptText } from '../../src/client/features/admin/receiptOcr';

vi.mock('../../src/client/features/admin/photoCompress', async () => {
  const actual = await vi.importActual<typeof import('../../src/client/features/admin/photoCompress')>(
    '../../src/client/features/admin/photoCompress',
  );
  return { ...actual, compressPhoto: vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' })) };
});

vi.mock('../../src/client/features/admin/receiptOcr', () => ({
  readReceiptText: vi.fn(),
}));

const SAMPLE = `TOKO SUMBER SUSU
SUSU UHT FULL CREAM 1L
12 x 19.500        234.000
GULA PASIR 1KG  2X   34.000
KANTONG PLASTIK        500
SUBTOTAL           268.500
TUNAI              300.000
KEMBALI             31.500`;

function makeIngredient(overrides: Partial<IngredientDto>): IngredientDto {
  return {
    id: 'ing-x',
    outletId: 'outlet-1',
    sku: 'SKUXX',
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

const MILK = makeIngredient({
  id: 'ing-milk',
  name: 'Susu UHT Full Cream',
  sku: 'SUUFC',
  baseUnit: 'ml',
  purchaseUnit: 'liter',
});
const SUGAR = makeIngredient({ id: 'ing-sugar', name: 'Gula', sku: 'GULAX' });

const originalFetch = globalThis.fetch;

beforeEach(() => {
  vi.mocked(readReceiptText).mockReset();
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: vi.fn(() => 'blob:preview'),
    revokeObjectURL: vi.fn(),
  }));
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

function mockServer(ingredients: IngredientDto[] = [MILK, SUGAR]) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/inventory/stock-in/receipt') && init?.method === 'POST') {
      const form = init.body as FormData;
      const payload = JSON.parse(String(form.get('payload'))) as { lines: { ingredientId: string }[] };
      return Promise.resolve(
        jsonResponse(
          {
            receipt: {
              receiptId: 'receipt-1',
              photoIds: form.getAll('photos').map((_, i) => `photo-${i + 1}`),
              stockIns: payload.lines.map((line) => ({
                ingredientId: line.ingredientId,
                addedQtyBase: 1,
                newWacMicros: 1000,
              })),
            },
          },
          201,
        ),
      );
    }
    if (url.includes('/api/inventory/ledger')) return Promise.resolve(jsonResponse({ movements: [] }));
    if (url.includes('/api/inventory/ingredients')) {
      // A short delay like a real network, so the page renders its loading state between loads
      return new Promise<Response>((resolve) =>
        setTimeout(() => resolve(jsonResponse({ ingredients })), 20),
      );
    }
    return Promise.resolve(jsonResponse({}));
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function receiptCalls(fetchMock: ReturnType<typeof mockServer>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).includes('/stock-in/receipt'));
}

async function scanReceipt(text: string) {
  vi.mocked(readReceiptText).mockImplementation(async (_image, onProgress) => {
    onProgress(0.5);
    return text;
  });
  render(
    <MemoryRouter initialEntries={['/admin/inventory?tab=stock-in']}>
      <InventoryBatchPage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('radio', { name: 'Scan receipt' }));
  fireEvent.change(screen.getByTestId('receipt-photo-upload'), {
    target: { files: [new File(['raw'], 'struk.jpg', { type: 'image/jpeg' })] },
  });
}

function rowOf(rawName: string): HTMLElement {
  const row = screen.getByRole('checkbox', { name: `Include ${rawName}` }).closest('tr');
  if (!row) throw new Error(`No row for ${rawName}`);
  return row;
}

describe('Stock in: scan receipt', () => {
  it('fills one row per item and ticks only the matched ones', async () => {
    mockServer();
    await scanReceipt(SAMPLE);

    const table = await screen.findByRole('table', { name: 'Items found on the receipt' });
    expect(within(table).getAllByRole('checkbox')).toHaveLength(3);

    const milk = screen.getByRole('checkbox', { name: 'Include SUSU UHT FULL CREAM 1L' });
    const sugar = screen.getByRole('checkbox', { name: 'Include GULA PASIR 1KG' });
    const bag = screen.getByRole('checkbox', { name: 'Include KANTONG PLASTIK' });
    expect(milk).toBeChecked();
    expect(sugar).toBeChecked();
    expect(bag).not.toBeChecked();

    expect(within(rowOf('SUSU UHT FULL CREAM 1L')).getByRole('combobox')).toHaveValue('ing-milk');
    expect(within(rowOf('GULA PASIR 1KG')).getByRole('combobox')).toHaveValue('ing-sugar');
    expect(within(rowOf('KANTONG PLASTIK')).getByRole('combobox')).toHaveValue('');
    expect(screen.getByText('2 items, Rp268.000')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Proof photo 1' })).toBeInTheDocument();
  });

  it('saves the ticked rows in one request with the receipt photo', async () => {
    const fetchMock = mockServer();
    const ingredientLoads = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/inventory/ingredients')).length;
    await scanReceipt(SAMPLE);
    const save = await screen.findByRole('button', { name: 'Save 2 stock ins' });
    const loadsBeforeSave = ingredientLoads();
    fireEvent.click(save);

    expect(await screen.findByText('Saved 2 stock ins from the receipt.')).toBeInTheDocument();
    expect(receiptCalls(fetchMock)).toHaveLength(1);
    const form = receiptCalls(fetchMock)[0][1]!.body as FormData;
    expect(JSON.parse(String(form.get('payload')))).toEqual({
      lines: [
        { ingredientId: 'ing-milk', purchaseQty: 12, totalCostRp: 234000 },
        { ingredientId: 'ing-sugar', purchaseQty: 2, totalCostRp: 34000 },
      ],
    });
    expect(form.getAll('photos')).toHaveLength(1);
    expect(screen.queryByRole('table', { name: 'Items found on the receipt' })).not.toBeInTheDocument();

    // Stock reloads after the save; the message must survive it
    await waitFor(() => expect(ingredientLoads()).toBe(loadsBeforeSave + 1));
    await waitFor(() => expect(screen.queryByText('Loading ingredients...')).not.toBeInTheDocument());
    expect(screen.getByText('Saved 2 stock ins from the receipt.')).toBeInTheDocument();
  });

  it('asks for an ingredient on a ticked row without one and sends nothing', async () => {
    const fetchMock = mockServer();
    await scanReceipt(SAMPLE);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Include KANTONG PLASTIK' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 3 stock ins' }));

    const bagRow = within(rowOf('KANTONG PLASTIK'));
    expect(bagRow.getByText('Choose an ingredient or untick this line.')).toBeInTheDocument();
    expect(bagRow.getByRole('combobox')).toHaveFocus();
    expect(receiptCalls(fetchMock)).toHaveLength(0);
  });

  it('sends one request when Save is pressed twice quickly', async () => {
    const fetchMock = mockServer();
    await scanReceipt(SAMPLE);
    const save = await screen.findByRole('button', { name: 'Save 2 stock ins' });
    const form = save.closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);

    await screen.findByText('Saved 2 stock ins from the receipt.');
    expect(receiptCalls(fetchMock)).toHaveLength(1);
  });

  it('multiplies the count by the pack size in the item name', async () => {
    const fetchMock = mockServer();
    await scanReceipt(
      ['SUSU UHT FULL CREAM 200ML 24X 120.000', 'GULA CAIR 500ML 2X 30.000', 'BUBUK X 250GR 4X 60.000'].join(
        '\n',
      ),
    );

    const milk = within(await waitFor(() => rowOf('SUSU UHT FULL CREAM 200ML')));
    expect(milk.getByLabelText('Quantity (ml) for SUSU UHT FULL CREAM 200ML')).toHaveValue(4800);
    expect(milk.getByRole('radio', { name: 'ml' })).toBeChecked();
    expect(milk.getByText('From the receipt: 24 × 200 ml = 4.800 ml')).toBeInTheDocument();

    const sugar = within(rowOf('GULA CAIR 500ML'));
    expect(sugar.getByRole('radio', { name: 'kg' })).toBeChecked();
    expect(
      sugar.getByText('The receipt shows 500 ml per item, but Gula is counted in gram. Check the quantity.'),
    ).toBeInTheDocument();

    const powder = within(rowOf('BUBUK X 250GR'));
    fireEvent.change(powder.getByRole('combobox'), { target: { value: 'ing-sugar' } });
    expect(powder.getByLabelText('Quantity (gram) for BUBUK X 250GR')).toHaveValue(1000);
    expect(powder.getByRole('checkbox')).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Save 3 stock ins' }));
    await screen.findByText('Saved 3 stock ins from the receipt.');
    const form = receiptCalls(fetchMock)[0][1]!.body as FormData;
    expect(JSON.parse(String(form.get('payload'))).lines).toEqual([
      { ingredientId: 'ing-milk', qtyBase: 4800, totalCostRp: 120000 },
      { ingredientId: 'ing-sugar', purchaseQty: 2, totalCostRp: 30000 },
      { ingredientId: 'ing-sugar', qtyBase: 1000, totalCostRp: 60000 },
    ]);
  });

  it('warns on a line whose price is far from the usual cost and saves only with Save anyway', async () => {
    const fetchMock = mockServer([{ ...MILK, currentStock: 5000, wacCostMicros: 1950 }, SUGAR]);
    await scanReceipt(SAMPLE);

    const milk = within(await waitFor(() => rowOf('SUSU UHT FULL CREAM 1L')));
    expect(
      milk.getByText('Rp19,5/ml is more than 3 times the usual Rp1,95/ml. Check the total cost.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save 2 stock ins' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 stock ins anyway' }));
    await screen.findByText('Saved 2 stock ins from the receipt.');
    expect(receiptCalls(fetchMock)).toHaveLength(1);
  });

  it('offers manual entry when nothing was found and keeps the photo', async () => {
    mockServer();
    await scanReceipt('TERIMA KASIH');

    expect(
      await screen.findByText(
        "We couldn't find any items on this receipt. Check the photo or enter the purchase manually.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }));

    await waitFor(() => expect(screen.getByRole('radio', { name: 'Manual' })).toBeChecked());
    expect(screen.getByRole('button', { name: 'Save stock in' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Proof photo 1' })).toBeInTheDocument();
  });
});
