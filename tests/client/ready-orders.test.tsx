import 'fake-indexeddb/auto';
import { createRef, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PosPage, PosWorkspace } from '../../src/client/features/pos/PosPage';
import { ReadyOrdersDrawer } from '../../src/client/features/pos/ReadyOrdersDrawer';
import {
  busyStandNumbers,
  completeActionLabel,
  heldDraftStands,
  completeErrorMessage,
  readyAgoLabel,
  readyOrderWho,
  readyToastMessage,
} from '../../src/client/features/pos/activeOrders';
import {
  ApiError,
  catalogApi,
  ordersApi,
  posQrApi,
  shiftsApi,
  type ActiveOrderSummaryDto,
  type ActiveOrdersDto,
  type PublicUserDto,
} from '../../src/client/lib/api';
import { clearOfflineDb } from '../../src/client/lib/offlineDb';
import { expectNoBorderedControls } from './helpers/themeGuards';

const NOW_MS = Date.parse('2026-12-28T05:00:00.000Z');

function makeOrder(overrides: Partial<ActiveOrderSummaryDto> = {}): ActiveOrderSummaryDto {
  return {
    id: 'o-1',
    orderNumber: 'A012',
    orderType: 'TAKEAWAY',
    source: 'POS',
    customerName: '',
    queueNumber: null,
    tableCode: null,
    tableLabel: null,
    standNumber: null,
    deliveryChannel: null,
    externalOrderRef: null,
    locationLabel: 'Takeaway',
    status: 'READY',
    createdAt: '2026-12-28T04:40:00.000Z',
    readyAt: '2026-12-28T04:56:00.000Z',
    stations: [{ station: 'BAR', status: 'READY' }],
    ...overrides,
  };
}

describe('activeOrders helpers', () => {
  it('names the complete action by order type', () => {
    expect(completeActionLabel('DINE_IN')).toBe('Served');
    expect(completeActionLabel('TAKEAWAY')).toBe('Picked up');
    expect(completeActionLabel('DELIVERY')).toBe('Picked up');
  });

  it('words the complete error by order type', () => {
    expect(completeErrorMessage({ orderNumber: 'A012', orderType: 'TAKEAWAY' })).toBe(
      "Couldn't mark order A012 as picked up. Try again.",
    );
    expect(completeErrorMessage({ orderNumber: 'A014', orderType: 'DELIVERY' })).toBe(
      "Couldn't mark order A014 as picked up. Try again.",
    );
    expect(completeErrorMessage({ orderNumber: 'A015', orderType: 'DINE_IN' })).toBe(
      "Couldn't mark order A015 as served. Try again.",
    );
  });

  it('shows who an order is for: customer, then queue, then table, else nothing', () => {
    expect(readyOrderWho(makeOrder({ customerName: 'Budi', queueNumber: '7' }))).toBe('Budi');
    expect(readyOrderWho(makeOrder({ customerName: '  ', queueNumber: '7' }))).toBe('queue 7');
    expect(
      readyOrderWho(
        makeOrder({ orderType: 'DINE_IN', tableLabel: 'Table 4', locationLabel: 'Table 4' }),
      ),
    ).toBe('Table 4');
    expect(readyOrderWho(makeOrder())).toBeNull();
  });

  it('lists the stands still on an order in the kitchen or ready', () => {
    expect(busyStandNumbers(null)).toEqual(new Set());
    expect(busyStandNumbers({ ready: [], inKitchen: [] })).toEqual(new Set());
    expect(
      busyStandNumbers({
        ready: [makeOrder({ orderType: 'DINE_IN', standNumber: 7 })],
        inKitchen: [],
      }),
    ).toEqual(new Set([7]));
    // Orders without a stand are ignored, and an in-kitchen order counts as busy too.
    expect(
      busyStandNumbers({
        ready: [
          makeOrder({ id: 'o-1', orderType: 'DINE_IN', standNumber: 7 }),
          makeOrder({ id: 'o-2', standNumber: null }),
        ],
        inKitchen: [makeOrder({ id: 'o-3', orderType: 'DINE_IN', standNumber: 12 })],
      }),
    ).toEqual(new Set([7, 12]));
  });

  it('adds the stands held by drafts to the busy stands', () => {
    expect(
      busyStandNumbers(
        { ready: [makeOrder({ orderType: 'DINE_IN', standNumber: 7 })], inKitchen: [] },
        [4, 7],
      ),
    ).toEqual(new Set([7, 4]));
    expect(busyStandNumbers(null, [9])).toEqual(new Set([9]));
  });

  it('lists the stand numbers held by dine-in drafts', () => {
    expect(
      heldDraftStands([
        { id: 'd1', orderType: 'DINE_IN', standNumber: 4 },
        { id: 'd2', orderType: 'DINE_IN', standNumber: null },
        { id: 'd3', orderType: 'TAKEAWAY', standNumber: 6 },
      ]),
    ).toEqual([{ id: 'd1', standNumber: 4 }]);
  });

  it('uses the server location label for delivery orders', () => {
    expect(
      readyOrderWho(
        makeOrder({
          orderType: 'DELIVERY',
          customerName: 'Ojol driver',
          deliveryChannel: 'GOFOOD',
          externalOrderRef: '123',
          locationLabel: 'GoFood 123',
        }),
      ),
    ).toBe('GoFood 123');
    expect(
      readyOrderWho(
        makeOrder({
          orderType: 'DELIVERY',
          deliveryChannel: 'GRABFOOD',
          locationLabel: 'GrabFood',
        }),
      ),
    ).toBe('GrabFood');
  });

  it('words the ready toast for one order and for several', () => {
    expect(readyToastMessage([makeOrder({ customerName: 'Budi' })])).toBe(
      'Order A012 (Budi) is ready',
    );
    expect(readyToastMessage([makeOrder()])).toBe('Order A012 is ready');
    expect(
      readyToastMessage([
        makeOrder({ id: 'o-1' }),
        makeOrder({ id: 'o-2', orderNumber: 'A013' }),
        makeOrder({ id: 'o-3', orderNumber: 'A014' }),
      ]),
    ).toBe('3 orders are ready');
  });

  it('words how long an order has been ready', () => {
    const readyAt = '2026-12-28T04:55:50.000Z';
    expect(readyAgoLabel(readyAt, Date.parse(readyAt) + 30_000)).toBe('Ready just now');
    expect(readyAgoLabel(readyAt, Date.parse(readyAt) + 4 * 60_000 + 10_000)).toBe('Ready 4 min');
  });

  it('never shows a negative ready time when the clocks disagree', () => {
    const readyAt = '2026-12-28T05:00:30.000Z';
    expect(readyAgoLabel(readyAt, NOW_MS)).toBe('Ready just now');
  });
});

interface DrawerOverrides {
  open?: boolean;
  ready?: ActiveOrderSummaryDto[];
  inKitchen?: ActiveOrderSummaryDto[];
  offline?: boolean;
  completingIds?: ReadonlySet<string>;
  errorById?: ReadonlyMap<string, string>;
  onComplete?: (order: ActiveOrderSummaryDto) => void;
  onClose?: () => void;
}

function drawerElement(overrides: DrawerOverrides = {}) {
  return (
    <ReadyOrdersDrawer
      open={overrides.open ?? true}
      onClose={overrides.onClose ?? vi.fn()}
      triggerRef={createRef<HTMLButtonElement>()}
      ready={overrides.ready ?? []}
      inKitchen={overrides.inKitchen ?? []}
      offline={overrides.offline ?? false}
      completingIds={overrides.completingIds ?? new Set()}
      errorById={overrides.errorById ?? new Map()}
      onComplete={overrides.onComplete ?? vi.fn()}
    />
  );
}

describe('ReadyOrdersDrawer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is a dialog with both section headings and a close button', () => {
    render(drawerElement());
    expect(screen.getByRole('dialog', { name: 'Ready orders' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close ready orders' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'In the kitchen' })).toBeInTheDocument();
  });

  it('renders nothing while closed', () => {
    render(drawerElement({ open: false, ready: [makeOrder()] }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows both empty texts when nothing is active', () => {
    render(drawerElement());
    expect(
      screen.getByText('No orders are ready. They show up here when the kitchen and bar finish them.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Nothing is being made right now.')).toBeInTheDocument();
  });

  it('lists a ready order with its number, location, ready time and a Picked up button', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    render(
      drawerElement({
        ready: [
          makeOrder({
            customerName: 'Budi',
            locationLabel: 'Takeaway - Budi',
            readyAt: '2026-12-28T04:56:00.000Z',
          }),
        ],
      }),
    );
    expect(screen.getByText('A012')).toBeInTheDocument();
    expect(screen.getByText('Takeaway - Budi')).toBeInTheDocument();
    expect(screen.getByText('Ready 4 min')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Picked up' })).toBeEnabled();
    expect(
      screen.queryByText('No orders are ready. They show up here when the kitchen and bar finish them.'),
    ).not.toBeInTheDocument();
  });

  it('says Served for dine in and Picked up for takeaway and delivery', () => {
    render(
      drawerElement({
        ready: [
          makeOrder({ id: 'o-1', orderNumber: 'A012', orderType: 'TAKEAWAY' }),
          makeOrder({
            id: 'o-2',
            orderNumber: 'A013',
            orderType: 'DINE_IN',
            locationLabel: 'Table 4',
          }),
          makeOrder({
            id: 'o-3',
            orderNumber: 'A014',
            orderType: 'DELIVERY',
            locationLabel: 'GoFood 123',
          }),
        ],
      }),
    );
    expect(screen.getAllByRole('button', { name: 'Picked up' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Served' })).toHaveLength(1);
  });

  it('calls onComplete with the tapped order', () => {
    const onComplete = vi.fn();
    const first = makeOrder({ id: 'o-1', orderNumber: 'A012' });
    const second = makeOrder({
      id: 'o-2',
      orderNumber: 'A013',
      orderType: 'DINE_IN',
      locationLabel: 'Table 4',
    });
    render(drawerElement({ ready: [first, second], onComplete }));

    fireEvent.click(screen.getByRole('button', { name: 'Served' }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith(second);

    fireEvent.click(screen.getByRole('button', { name: 'Picked up' }));
    expect(onComplete).toHaveBeenCalledTimes(2);
    expect(onComplete).toHaveBeenLastCalledWith(first);
  });

  it('disables only the button of an order that is being completed', () => {
    render(
      drawerElement({
        ready: [
          makeOrder({ id: 'o-1', orderNumber: 'A012' }),
          makeOrder({ id: 'o-2', orderNumber: 'A013', orderType: 'DINE_IN' }),
        ],
        completingIds: new Set(['o-1']),
      }),
    );
    expect(screen.getByRole('button', { name: 'Picked up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Served' })).toBeEnabled();
  });

  it('disables the complete buttons and explains why when offline', () => {
    render(
      drawerElement({
        offline: true,
        ready: [makeOrder({ id: 'o-1' }), makeOrder({ id: 'o-2', orderNumber: 'A013' })],
      }),
    );
    expect(screen.getByText('Offline. Showing the last update.')).toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: 'Picked up' })) {
      expect(button).toBeDisabled();
    }
  });

  it('does not show the offline note while online', () => {
    render(drawerElement({ ready: [makeOrder()] }));
    expect(screen.queryByText('Offline. Showing the last update.')).not.toBeInTheDocument();
  });

  it('shows the error of an order in an alert under its row', () => {
    render(
      drawerElement({
        ready: [
          makeOrder({ id: 'o-1', orderNumber: 'A012' }),
          makeOrder({ id: 'o-2', orderNumber: 'A013' }),
        ],
        errorById: new Map([['o-1', "Couldn't mark order A012 as picked up. Try again."]]),
      }),
    );
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent("Couldn't mark order A012 as picked up. Try again.");
    const row = alerts[0].closest('article');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('A012')).toBeInTheDocument();
  });

  it('lists in-kitchen orders read only, one status line per station', () => {
    render(
      drawerElement({
        inKitchen: [
          makeOrder({
            id: 'o-9',
            orderNumber: 'A020',
            status: 'IN_PROGRESS',
            locationLabel: 'Table 7',
            orderType: 'DINE_IN',
            readyAt: null,
            stations: [
              { station: 'BAR', status: 'READY' },
              { station: 'KITCHEN', status: 'PREPARING' },
            ],
          }),
          makeOrder({
            id: 'o-10',
            orderNumber: 'A021',
            status: 'PAID',
            readyAt: null,
            stations: [{ station: 'KITCHEN', status: 'QUEUED' }],
          }),
        ],
      }),
    );
    expect(screen.getByText('A020')).toBeInTheDocument();
    expect(screen.getByText('Table 7')).toBeInTheDocument();
    expect(screen.getByText('Bar: Ready')).toBeInTheDocument();
    expect(screen.getByText('Kitchen: Making')).toBeInTheDocument();
    expect(screen.getByText('Kitchen: Waiting')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Picked up' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Served' })).not.toBeInTheDocument();
    expect(screen.queryByText('Nothing is being made right now.')).not.toBeInTheDocument();
  });

  it('calls onClose from the close button', () => {
    const onClose = vi.fn();
    render(drawerElement({ onClose }));
    fireEvent.click(screen.getByRole('button', { name: 'Close ready orders' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps every control at 48px and without borders', () => {
    render(drawerElement({ ready: [makeOrder()] }));
    const dialog = screen.getByRole('dialog', { name: 'Ready orders' });
    expectNoBorderedControls(dialog);
    expect(screen.getByRole('button', { name: 'Picked up' }).className).toContain('min-h-[48px]');
  });

  it('refreshes the ready time each minute while open and stops after closing', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const ready = [makeOrder({ readyAt: new Date(NOW_MS - 30_000).toISOString() })];
    const { rerender } = render(drawerElement({ ready }));
    expect(screen.getByText('Ready just now')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('Ready 1 min')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3 * 60_000);
    });
    expect(screen.getByText('Ready 4 min')).toBeInTheDocument();

    rerender(drawerElement({ open: false, ready }));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows a fresh ready time when it opens again after time passed while closed', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const ready = [makeOrder({ readyAt: new Date(NOW_MS - 30_000).toISOString() })];
    const { rerender } = render(drawerElement({ ready }));
    expect(screen.getByText('Ready just now')).toBeInTheDocument();

    rerender(drawerElement({ open: false, ready }));
    act(() => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(screen.queryByText(/^Ready /)).not.toBeInTheDocument();

    rerender(drawerElement({ open: true, ready }));
    expect(screen.getByText('Ready 5 min')).toBeInTheDocument();
  });
});

const makeUser = (): PublicUserDto => ({
  id: 'u-cashier',
  outlet_id: 'outlet-1',
  name: 'Sari',
  email: null,
  role: 'CASHIER',
  is_active: true,
  has_pin: true,
  created_at: '2026-12-23T00:00:00.000Z',
  updated_at: '2026-12-23T00:00:00.000Z',
});

const COMPLETE_ERROR_A012 = "Couldn't mark order A012 as picked up. Try again.";

const A012 = makeOrder({ id: 'o-1', orderNumber: 'A012' });
const A013 = makeOrder({
  id: 'o-2',
  orderNumber: 'A013',
  customerName: 'Sari',
  locationLabel: 'Takeaway - Sari',
});

function lists(
  ready: ActiveOrderSummaryDto[] = [],
  inKitchen: ActiveOrderSummaryDto[] = [],
): ActiveOrdersDto {
  return { ready, inKitchen };
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Matches the toast for ready orders (one named order, or a count), not the drawer's own text. */
const readyToast = () => screen.queryByText(/ is ready$| orders are ready$/);
const readyIcon = (name: string | RegExp = /^Ready orders/) =>
  screen.getByRole('button', { name });
const readyDialog = () => screen.getByRole('dialog', { name: 'Ready orders' });

function workspaceElement(props: Partial<ComponentProps<typeof PosWorkspace>> = {}) {
  return (
    <MemoryRouter>
      <PosWorkspace currentUser={makeUser()} isOnlineOverride {...props} />
    </MemoryRouter>
  );
}

describe('PosWorkspace ready orders', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('top bar icon', () => {
    it('turns into a brown "Ready 2" pill with the count in its name while orders wait', () => {
      render(workspaceElement({ activeOrders: lists([A012, A013]) }));
      const icon = readyIcon('Ready orders (2)');
      expect(icon).toHaveAttribute('title', 'Ready orders (2)');
      expect(icon).toHaveTextContent('Ready 2');
      expect(icon.className).toContain('bg-[var(--color-ink)]');
      expect(icon.className).toContain('min-h-[48px]');
    });

    it('has no badge at zero, and before the first load', () => {
      const { rerender } = render(workspaceElement({ activeOrders: null }));
      let icon = readyIcon('Ready orders');
      expect(icon.textContent).toBe('');

      rerender(workspaceElement({ activeOrders: lists([], [A012]) }));
      icon = readyIcon('Ready orders');
      expect(icon.textContent).toBe('');
    });

    it('sits right of the QR icon', () => {
      render(workspaceElement({ activeOrders: lists([A012]) }));
      const qr = screen.getByRole('button', { name: 'Incoming QR orders' });
      expect(
        qr.compareDocumentPosition(readyIcon()) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('opens the drawer on a tap, and Escape closes it with focus back on the icon', () => {
      render(workspaceElement({ activeOrders: lists([A012], [A013]) }));
      const icon = readyIcon();
      expect(icon).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('dialog', { name: 'Ready orders' })).not.toBeInTheDocument();

      fireEvent.click(icon);
      expect(readyIcon()).toHaveAttribute('aria-expanded', 'true');
      expect(within(readyDialog()).getByText('A012')).toBeInTheDocument();
      expect(within(readyDialog()).getByText('A013')).toBeInTheDocument();

      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(screen.queryByRole('dialog', { name: 'Ready orders' })).not.toBeInTheDocument();
      expect(readyIcon()).toHaveFocus();
    });
  });

  describe('toast', () => {
    it('stays quiet for the first list, even when it has ready orders', () => {
      const { rerender } = render(workspaceElement({ activeOrders: null }));
      rerender(workspaceElement({ activeOrders: lists([A012]) }));
      expect(readyToast()).not.toBeInTheDocument();
    });

    it('names a newly ready order and View opens the drawer', () => {
      const { rerender } = render(workspaceElement({ activeOrders: lists([A012]) }));
      rerender(workspaceElement({ activeOrders: lists([A012, A013]) }));

      expect(screen.getByText('Order A013 (Sari) is ready')).toBeInTheDocument();
      const view = screen.getByRole('button', { name: 'View' });
      expect(view.className).toContain('min-h-[48px]');

      fireEvent.click(view);
      expect(readyDialog()).toBeInTheDocument();
      expect(within(readyDialog()).getByText('A013')).toBeInTheDocument();
      expect(readyToast()).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
    });

    it('names a delivery order by its channel and reference', () => {
      const delivery = makeOrder({
        id: 'o-3',
        orderNumber: 'A014',
        orderType: 'DELIVERY',
        deliveryChannel: 'GOFOOD',
        externalOrderRef: '123',
        locationLabel: 'GoFood 123',
      });
      const { rerender } = render(workspaceElement({ activeOrders: lists([]) }));
      rerender(workspaceElement({ activeOrders: lists([delivery]) }));
      expect(screen.getByText('Order A014 (GoFood 123) is ready')).toBeInTheDocument();
    });

    it('drops the name when an order has no who', () => {
      const { rerender } = render(workspaceElement({ activeOrders: lists([]) }));
      rerender(workspaceElement({ activeOrders: lists([A012]) }));
      expect(screen.getByText('Order A012 is ready')).toBeInTheDocument();
    });

    it('counts the orders when several turn ready at once', () => {
      const { rerender } = render(workspaceElement({ activeOrders: lists([]) }));
      rerender(workspaceElement({ activeOrders: lists([A012, A013]) }));
      expect(screen.getByText('2 orders are ready')).toBeInTheDocument();
    });

    it('does not toast again when a refetch returns the same ready orders', () => {
      vi.useFakeTimers();
      const { rerender } = render(workspaceElement({ activeOrders: lists([A012]) }));
      rerender(workspaceElement({ activeOrders: lists([A012, A013]) }));
      expect(screen.getByText('Order A013 (Sari) is ready')).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(4500);
      });
      expect(readyToast()).not.toBeInTheDocument();

      rerender(workspaceElement({ activeOrders: lists([{ ...A012 }, { ...A013 }]) }));
      expect(readyToast()).not.toBeInTheDocument();

      // Leaving Ready and coming back is a new order turning ready: it does toast.
      rerender(workspaceElement({ activeOrders: lists([{ ...A012 }], [{ ...A013 }]) }));
      expect(readyToast()).not.toBeInTheDocument();
      rerender(workspaceElement({ activeOrders: lists([{ ...A012 }, { ...A013 }]) }));
      expect(screen.getByText('Order A013 (Sari) is ready')).toBeInTheDocument();
    });

    it('does not toast while the drawer is open, nor later for what turned ready meanwhile', () => {
      const { rerender } = render(workspaceElement({ activeOrders: lists([A012]) }));
      fireEvent.click(readyIcon());

      rerender(workspaceElement({ activeOrders: lists([A012, A013]) }));
      expect(readyToast()).not.toBeInTheDocument();
      // The new order is in the open drawer.
      expect(within(readyDialog()).getByText('A013')).toBeInTheDocument();

      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      rerender(workspaceElement({ activeOrders: lists([{ ...A012 }, { ...A013 }]) }));
      expect(readyToast()).not.toBeInTheDocument();

      // An order that turns ready after the drawer closed does toast.
      const A014 = makeOrder({ id: 'o-3', orderNumber: 'A014' });
      rerender(workspaceElement({ activeOrders: lists([A012, A013, A014]) }));
      expect(screen.getByText('Order A014 is ready')).toBeInTheDocument();
    });

    it('keeps a plain notice free of a button', () => {
      const { rerender } = render(workspaceElement({ activeOrders: lists([]), externalNotice: null }));
      rerender(
        workspaceElement({ activeOrders: lists([]), externalNotice: { id: 1, message: 'Hello' } }),
      );
      expect(screen.getByText('Hello')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
    });
  });

  describe('picked up', () => {
    it('calls onCompleteOrder, keeps the row disabled, and drops it with the next list', async () => {
      const pending = deferred();
      const onCompleteOrder = vi.fn(() => pending.promise);
      const { rerender } = render(
        workspaceElement({ activeOrders: lists([A012, A013]), onCompleteOrder }),
      );
      fireEvent.click(readyIcon());

      const row = (name: string) =>
        within(readyDialog()).getByText(name).closest('article') as HTMLElement;
      fireEvent.click(within(row('A012')).getByRole('button', { name: 'Picked up' }));
      expect(onCompleteOrder).toHaveBeenCalledTimes(1);
      expect(onCompleteOrder).toHaveBeenCalledWith('o-1');
      expect(within(row('A012')).getByRole('button', { name: 'Picked up' })).toBeDisabled();
      expect(within(row('A013')).getByRole('button', { name: 'Picked up' })).toBeEnabled();

      await act(async () => {
        pending.resolve();
      });
      // The row stays until the next list comes without it.
      expect(within(readyDialog()).getByText('A012')).toBeInTheDocument();
      expect(within(readyDialog()).queryByRole('alert')).not.toBeInTheDocument();

      rerender(workspaceElement({ activeOrders: lists([A013]), onCompleteOrder }));
      expect(within(readyDialog()).queryByText('A012')).not.toBeInTheDocument();
      expect(within(readyDialog()).getByText('A013')).toBeInTheDocument();
      expect(readyIcon('Ready orders (1)')).toBeInTheDocument();
    });

    it('takes the row away at once on a 409, loads the list again and shows no error', async () => {
      const onCompleteOrder = vi.fn(async () => {
        throw new ApiError(409, 'ORDER_ALREADY_COMPLETED', 'This order was already picked up.');
      });
      const onActiveOrdersChanged = vi.fn();
      render(
        workspaceElement({
          activeOrders: lists([A012, A013]),
          onCompleteOrder,
          onActiveOrdersChanged,
        }),
      );
      fireEvent.click(readyIcon());

      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: 'Picked up' })[0]);
      });

      expect(within(readyDialog()).queryByText('A012')).not.toBeInTheDocument();
      expect(within(readyDialog()).getByText('A013')).toBeInTheDocument();
      expect(onActiveOrdersChanged).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText(/Couldn't mark order/)).not.toBeInTheDocument();
      expect(screen.queryByText(/already picked up/)).not.toBeInTheDocument();
      expect(readyIcon('Ready orders (1)')).toBeInTheDocument();
    });

    it('shows the row again when an order hidden by a 409 turns ready later', async () => {
      const onCompleteOrder = vi.fn(async () => {
        throw new ApiError(409, 'ORDER_NOT_READY', "This order isn't ready yet.");
      });
      const { rerender } = render(
        workspaceElement({ activeOrders: lists([A012]), onCompleteOrder }),
      );
      fireEvent.click(readyIcon());
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Picked up' }));
      });
      expect(within(readyDialog()).queryByText('A012')).not.toBeInTheDocument();

      // The refetch says the order went back to the kitchen.
      rerender(workspaceElement({ activeOrders: lists([], [A012]), onCompleteOrder }));
      // And later it is ready again.
      rerender(workspaceElement({ activeOrders: lists([A012], []), onCompleteOrder }));
      expect(within(readyDialog()).getByRole('button', { name: 'Picked up' })).toBeEnabled();
    });

    it('keeps the row and says so when completing fails with a server error', async () => {
      const onCompleteOrder = vi.fn(async () => {
        throw new ApiError(500, 'INTERNAL', 'Something broke.');
      });
      const onActiveOrdersChanged = vi.fn();
      render(
        workspaceElement({
          activeOrders: lists([A012, A013]),
          onCompleteOrder,
          onActiveOrdersChanged,
        }),
      );
      fireEvent.click(readyIcon());

      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: 'Picked up' })[0]);
      });

      const alert = within(readyDialog()).getByRole('alert');
      expect(alert).toHaveTextContent(COMPLETE_ERROR_A012);
      expect(alert.closest('article')).toHaveTextContent('A012');
      expect(onActiveOrdersChanged).not.toHaveBeenCalled();
      const buttons = within(readyDialog()).getAllByRole('button', { name: 'Picked up' });
      expect(buttons).toHaveLength(2);
      for (const button of buttons) {
        expect(button).toBeEnabled();
      }
    });

    it('words a network failure on a dine in order as served', async () => {
      const dineIn = makeOrder({
        id: 'o-4',
        orderNumber: 'A015',
        orderType: 'DINE_IN',
        locationLabel: 'Table 4',
        tableLabel: 'Table 4',
      });
      const onCompleteOrder = vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      render(workspaceElement({ activeOrders: lists([dineIn]), onCompleteOrder }));
      fireEvent.click(readyIcon());

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Served' }));
      });
      expect(within(readyDialog()).getByRole('alert')).toHaveTextContent(
        "Couldn't mark order A015 as served. Try again.",
      );
    });

    it('clears the error when the user retries', async () => {
      const retry = deferred();
      const onCompleteOrder = vi
        .fn<(orderId: string) => Promise<void>>()
        .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something broke.'))
        .mockImplementationOnce(() => retry.promise);
      render(workspaceElement({ activeOrders: lists([A012]), onCompleteOrder }));
      fireEvent.click(readyIcon());

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Picked up' }));
      });
      expect(within(readyDialog()).getByRole('alert')).toHaveTextContent(COMPLETE_ERROR_A012);

      fireEvent.click(screen.getByRole('button', { name: 'Picked up' }));
      expect(onCompleteOrder).toHaveBeenCalledTimes(2);
      expect(within(readyDialog()).queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Picked up' })).toBeDisabled();

      await act(async () => {
        retry.resolve();
      });
    });

    it('forgets the error of an order that left Ready', async () => {
      const onCompleteOrder = vi.fn(async () => {
        throw new ApiError(500, 'INTERNAL', 'Something broke.');
      });
      const { rerender } = render(
        workspaceElement({ activeOrders: lists([A012]), onCompleteOrder }),
      );
      fireEvent.click(readyIcon());
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Picked up' }));
      });
      expect(within(readyDialog()).getByRole('alert')).toBeInTheDocument();

      rerender(workspaceElement({ activeOrders: lists([], [A012]), onCompleteOrder }));
      rerender(workspaceElement({ activeOrders: lists([A012], []), onCompleteOrder }));
      expect(within(readyDialog()).queryByRole('alert')).not.toBeInTheDocument();
      expect(within(readyDialog()).getByRole('button', { name: 'Picked up' })).toBeEnabled();
    });

    it('forgets the disabled state of an order that left Ready before the call finished', async () => {
      const pending = deferred();
      const onCompleteOrder = vi.fn(() => pending.promise);
      const { rerender } = render(
        workspaceElement({ activeOrders: lists([A012]), onCompleteOrder }),
      );
      fireEvent.click(readyIcon());
      fireEvent.click(screen.getByRole('button', { name: 'Picked up' }));
      expect(screen.getByRole('button', { name: 'Picked up' })).toBeDisabled();

      rerender(workspaceElement({ activeOrders: lists([], [A012]), onCompleteOrder }));
      rerender(workspaceElement({ activeOrders: lists([A012], []), onCompleteOrder }));
      expect(screen.getByRole('button', { name: 'Picked up' })).toBeEnabled();

      await act(async () => {
        pending.resolve();
      });
    });

    it('does nothing on a tap when the screen has no onCompleteOrder', () => {
      render(workspaceElement({ activeOrders: lists([A012]) }));
      fireEvent.click(readyIcon());
      fireEvent.click(screen.getByRole('button', { name: 'Picked up' }));
      expect(screen.getByRole('button', { name: 'Picked up' })).toBeEnabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('disables the complete buttons and shows the offline note while offline', () => {
    render(
      workspaceElement({
        activeOrders: lists([A012, A013]),
        activeOrdersOffline: true,
        onCompleteOrder: vi.fn(),
      }),
    );
    fireEvent.click(readyIcon());
    expect(within(readyDialog()).getByText('Offline. Showing the last update.')).toBeInTheDocument();
    for (const button of within(readyDialog()).getAllByRole('button', { name: 'Picked up' })) {
      expect(button).toBeDisabled();
    }
  });
});

class FakeEventSource {
  static instances: FakeEventSource[] = [];

  readonly url: string;
  readyState = 0;
  onopen: ((evt: Event) => void) | null = null;
  onerror: ((evt: Event) => void) | null = null;
  private listeners = new Map<string, Set<(evt: MessageEvent) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (evt: MessageEvent) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (evt: MessageEvent) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.readyState = 2;
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  emitMessage(type: string, data: unknown): void {
    const evt = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) {
      listener(evt);
    }
  }
}

describe('PosPage ready orders', () => {
  beforeEach(async () => {
    await clearOfflineDb();
    FakeEventSource.instances = [];
    window.localStorage.clear();
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.spyOn(catalogApi, 'getCatalog').mockResolvedValue({
      categories: [],
      products: [],
      deliveryChannels: [],
      taxRules: [],
    });
    vi.spyOn(shiftsApi, 'getActive').mockResolvedValue({
      shift: null,
      summary: null,
      cashMovements: [],
    });
    vi.spyOn(catalogApi, 'listTables').mockResolvedValue({ tables: [] });
    vi.spyOn(catalogApi, 'listCoupons').mockResolvedValue({ coupons: [] });
    vi.spyOn(posQrApi, 'getQueue').mockResolvedValue({ pendingOrders: [] });
    vi.spyOn(ordersApi, 'listDrafts').mockResolvedValue({ drafts: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const renderPage = () =>
    render(
      <MemoryRouter initialEntries={['/pos']}>
        <PosPage currentUser={makeUser()} outletName="Kopi Nusantara" onLogout={vi.fn()} />
      </MemoryRouter>,
    );

  const connectedStream = async () => {
    await waitFor(() => {
      expect(FakeEventSource.instances).toHaveLength(1);
    });
    return FakeEventSource.instances[0];
  };

  it('loads the active orders on mount and shows the ready count', async () => {
    const listActive = vi.spyOn(ordersApi, 'listActive').mockResolvedValue(lists([A012, A013]));
    renderPage();

    expect(await screen.findByRole('button', { name: 'Ready orders (2)' })).toBeInTheDocument();
    expect(listActive).toHaveBeenCalled();
  });

  it('loads the list again after an order.updated and after a kds.ticket.updated event', async () => {
    const listActive = vi.spyOn(ordersApi, 'listActive').mockResolvedValue(lists([A012]));
    renderPage();
    const stream = await connectedStream();
    await screen.findByRole('button', { name: 'Ready orders (1)' });

    let before = listActive.mock.calls.length;
    act(() => {
      stream.emitMessage('order.updated', { orderId: 'o-1' });
    });
    await waitFor(() => {
      expect(listActive.mock.calls.length).toBe(before + 1);
    });

    before = listActive.mock.calls.length;
    act(() => {
      stream.emitMessage('kds.ticket.updated', { ticketId: 'kt-1' });
    });
    await waitFor(() => {
      expect(listActive.mock.calls.length).toBe(before + 1);
    });
  });

  it('merges a burst of events into one load 300 ms after the last', async () => {
    const listActive = vi.spyOn(ordersApi, 'listActive').mockResolvedValue(lists([A012]));
    renderPage();
    const stream = await connectedStream();
    await screen.findByRole('button', { name: 'Ready orders (1)' });
    const before = listActive.mock.calls.length;

    act(() => {
      stream.emitMessage('kds.ticket.updated', { ticketId: 'kt-1' });
      stream.emitMessage('kds.ticket.updated', { ticketId: 'kt-2' });
      stream.emitMessage('order.updated', { orderId: 'o-1' });
    });
    expect(listActive.mock.calls.length).toBe(before);

    await waitFor(() => {
      expect(listActive.mock.calls.length).toBe(before + 1);
    });
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(listActive.mock.calls.length).toBe(before + 1);
  });

  it('moves an order from Ready back to In the kitchen when the KDS undoes it', async () => {
    const listActive = vi
      .spyOn(ordersApi, 'listActive')
      .mockResolvedValueOnce(lists([A012]))
      .mockResolvedValue(
        lists(
          [],
          [
            makeOrder({
              status: 'IN_PROGRESS',
              readyAt: null,
              stations: [
                { station: 'BAR', status: 'READY' },
                { station: 'KITCHEN', status: 'PREPARING' },
              ],
            }),
          ],
        ),
      );
    renderPage();
    const stream = await connectedStream();
    fireEvent.click(await screen.findByRole('button', { name: 'Ready orders (1)' }));
    expect(within(readyDialog()).getByRole('button', { name: 'Picked up' })).toBeInTheDocument();

    act(() => {
      stream.emitMessage('kds.ticket.updated', { ticketId: 'kt-1' });
    });

    await waitFor(() => {
      expect(
        within(readyDialog()).queryByRole('button', { name: 'Picked up' }),
      ).not.toBeInTheDocument();
    });
    expect(within(readyDialog()).getByText('Bar: Ready')).toBeInTheDocument();
    expect(within(readyDialog()).getByText('Kitchen: Making')).toBeInTheDocument();
    expect(listActive).toHaveBeenCalledTimes(2);
  });

  it('loads the list again when the event stream reconnects', async () => {
    const listActive = vi.spyOn(ordersApi, 'listActive').mockResolvedValue(lists([]));
    renderPage();
    const stream = await connectedStream();
    await waitFor(() => {
      expect(listActive).toHaveBeenCalled();
    });
    const before = listActive.mock.calls.length;

    act(() => {
      stream.emitOpen();
    });
    await waitFor(() => {
      expect(listActive.mock.calls.length).toBeGreaterThan(before);
    });
  });

  it('completes through the API and shows the order leaving once the list loads again', async () => {
    const listActive = vi
      .spyOn(ordersApi, 'listActive')
      .mockResolvedValueOnce(lists([A012, A013]))
      .mockResolvedValue(lists([A013]));
    const complete = vi
      .spyOn(ordersApi, 'complete')
      .mockResolvedValue({ order: { ...A012, status: 'COMPLETED' } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Ready orders (2)' }));

    const row = within(readyDialog()).getByText('A012').closest('article') as HTMLElement;
    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: 'Picked up' }));
    });

    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith('o-1');
    await waitFor(() => {
      expect(within(readyDialog()).queryByText('A012')).not.toBeInTheDocument();
    });
    expect(within(readyDialog()).getByText('A013')).toBeInTheDocument();
    expect(listActive.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('button', { name: 'Ready orders (1)' })).toBeInTheDocument();
  });

  it('on a 409 from the API drops the row and loads the list again without an error', async () => {
    const listActive = vi
      .spyOn(ordersApi, 'listActive')
      .mockResolvedValueOnce(lists([A012, A013]))
      .mockResolvedValue(lists([A013]));
    vi.spyOn(ordersApi, 'complete').mockRejectedValue(
      new ApiError(409, 'ORDER_ALREADY_COMPLETED', 'This order was already picked up.'),
    );
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Ready orders (2)' }));
    const callsBefore = listActive.mock.calls.length;

    const row = within(readyDialog()).getByText('A012').closest('article') as HTMLElement;
    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: 'Picked up' }));
    });

    expect(within(readyDialog()).queryByText('A012')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(listActive.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it('keeps the last list and disables completing while the device is offline', async () => {
    vi.spyOn(ordersApi, 'listActive').mockResolvedValue(lists([A012]));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Ready orders (1)' }));
    expect(within(readyDialog()).getByRole('button', { name: 'Picked up' })).toBeEnabled();

    // Let the first catalog load finish: a load that ends after the offline event would put the
    // page back online.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await waitFor(() => {
      expect(
        within(readyDialog()).getByText('Offline. Showing the last update.'),
      ).toBeInTheDocument();
    });
    expect(within(readyDialog()).getByText('A012')).toBeInTheDocument();
    expect(within(readyDialog()).getByRole('button', { name: 'Picked up' })).toBeDisabled();
  });

  it('keeps the last list when a load fails', async () => {
    const listActive = vi
      .spyOn(ordersApi, 'listActive')
      .mockResolvedValueOnce(lists([A012]))
      .mockRejectedValue(new ApiError(500, 'INTERNAL', 'Something broke.'));
    renderPage();
    const stream = await connectedStream();
    await screen.findByRole('button', { name: 'Ready orders (1)' });
    const before = listActive.mock.calls.length;

    act(() => {
      stream.emitMessage('order.updated', { orderId: 'o-1' });
    });
    await waitFor(() => {
      expect(listActive.mock.calls.length).toBeGreaterThan(before);
    });
    expect(screen.getByRole('button', { name: 'Ready orders (1)' })).toBeInTheDocument();
  });

  it('does not load again after the page is gone, for an event still waiting out its 300 ms', async () => {
    const listActive = vi.spyOn(ordersApi, 'listActive').mockResolvedValue(lists([A012]));
    const { unmount } = renderPage();
    const stream = await connectedStream();
    await screen.findByRole('button', { name: 'Ready orders (1)' });
    const before = listActive.mock.calls.length;

    act(() => {
      stream.emitMessage('order.updated', { orderId: 'o-1' });
    });
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(listActive.mock.calls.length).toBe(before);
  });
});
