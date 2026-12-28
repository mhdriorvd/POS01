import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ReadyOrdersDrawer } from '../../src/client/features/pos/ReadyOrdersDrawer';
import {
  completeActionLabel,
  readyAgoLabel,
  readyOrderWho,
  readyToastMessage,
} from '../../src/client/features/pos/activeOrders';
import type { ActiveOrderSummaryDto } from '../../src/client/lib/api';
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
});
