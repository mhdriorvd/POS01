import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRealtime } from '../../src/client/lib/useRealtime';

class FakeEventSource {
  static instances: FakeEventSource[] = [];

  readonly url: string;
  readyState = 0;
  onopen: ((evt: Event) => void) | null = null;
  onerror: ((evt: Event) => void) | null = null;
  closed = false;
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

  removeEventListener(
    type: string,
    listener: (evt: MessageEvent) => void,
  ): void {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  close(): void {
    this.closed = true;
    this.readyState = 2;
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  emitError(): void {
    this.readyState = 0;
    this.onerror?.(new Event('error'));
  }

  emitMessage(type: string, rawData: string): void {
    const evt = new MessageEvent(type, { data: rawData });
    for (const listener of this.listeners.get(type) ?? []) {
      listener(evt);
    }
  }
}

describe('useRealtime hook', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('stays idle when url is null and connects when url is provided', () => {
    const { result, rerender } = renderHook(
      ({ url }: { url: string | null }) => useRealtime(url, {}),
      { initialProps: { url: null as string | null } },
    );

    expect(FakeEventSource.instances).toHaveLength(0);
    expect(result.current.connected).toBe(false);

    rerender({ url: '/api/events?channel=kds' });
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe('/api/events?channel=kds');

    act(() => FakeEventSource.instances[0].emitOpen());
    expect(result.current.connected).toBe(true);

    rerender({ url: null });
    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(result.current.connected).toBe(false);
  });

  it('does not reconnect on unstable inline handler maps, parses JSON safely, and updates listeners cleanly', () => {
    const received: unknown[] = [];
    const { rerender } = renderHook(
      ({ handlers }: { handlers: Record<string, (data: unknown) => void> }) =>
        useRealtime('/api/events?channel=pos', handlers),
      {
        initialProps: {
          handlers: {
            'order.updated': (data: unknown) => received.push({ v: 1, data }),
          } as Record<string, (data: unknown) => void>,
        },
      },
    );

    const es = FakeEventSource.instances[0];
    act(() => es.emitOpen());

    rerender({
      handlers: {
        'order.updated': (data: unknown) => received.push({ v: 2, data }),
      },
    });
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(es.closed).toBe(false);

    act(() => {
      es.emitMessage('order.updated', 'not-json');
      es.emitMessage('order.updated', JSON.stringify({ orderId: 'o1' }));
    });
    expect(received).toEqual([{ v: 2, data: { orderId: 'o1' } }]);

    // Adding/removing event names updates listeners in-place without reconnecting
    const catalogFn = vi.fn();
    rerender({
      handlers: {
        'catalog.availability.updated': catalogFn,
      },
    });
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(es.listenerCount('order.updated')).toBe(0);
    expect(es.listenerCount('catalog.availability.updated')).toBe(1);

    act(() => {
      es.emitMessage(
        'catalog.availability.updated',
        JSON.stringify({ reason: 'STOCK_IN' }),
      );
    });
    expect(catalogFn).toHaveBeenCalledWith({ reason: 'STOCK_IN' });
  });

  it('reconnects with bounded exponential backoff, resets after open, and cleans up on unmount', () => {
    const { result, unmount } = renderHook(() =>
      useRealtime('/api/events?channel=kds', {
        'kds.ticket.created': vi.fn(),
      }),
    );

    expect(FakeEventSource.instances).toHaveLength(1);
    act(() => FakeEventSource.instances[0].emitOpen());
    expect(result.current.connected).toBe(true);

    // 1st error -> closes and retries after 1000ms
    act(() => FakeEventSource.instances[0].emitError());
    expect(result.current.connected).toBe(false);
    expect(FakeEventSource.instances[0].closed).toBe(true);

    act(() => vi.advanceTimersByTime(999));
    expect(FakeEventSource.instances).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeEventSource.instances).toHaveLength(2);

    // 2nd error -> retries after 2000ms
    act(() => FakeEventSource.instances[1].emitError());
    act(() => vi.advanceTimersByTime(1999));
    expect(FakeEventSource.instances).toHaveLength(2);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeEventSource.instances).toHaveLength(3);

    // Open resets backoff to 1000ms
    act(() => FakeEventSource.instances[2].emitOpen());
    expect(result.current.connected).toBe(true);
    act(() => FakeEventSource.instances[2].emitError());
    act(() => vi.advanceTimersByTime(1000));
    expect(FakeEventSource.instances).toHaveLength(4);

    // Unmount cancels scheduled reconnect and closes active source
    act(() => FakeEventSource.instances[3].emitError());
    unmount();
    act(() => vi.advanceTimersByTime(60_000));
    expect(FakeEventSource.instances).toHaveLength(4);
    expect(FakeEventSource.instances[3].closed).toBe(true);
  });

  it('ignores malformed JSON without swallowing errors thrown by consumer handlers', () => {
    const boom = new Error('handler failure');
    const handler = vi.fn(() => {
      throw boom;
    });

    renderHook(() =>
      useRealtime('/api/events?channel=pos', {
        'order.updated': handler,
      }),
    );

    const es = FakeEventSource.instances[0];
    act(() => es.emitOpen());

    expect(() => es.emitMessage('order.updated', '{bad-json')).not.toThrow();
    expect(handler).not.toHaveBeenCalled();

    expect(() =>
      es.emitMessage('order.updated', JSON.stringify({ orderId: 'o2' })),
    ).toThrow(boom);
    expect(handler).toHaveBeenCalledWith({ orderId: 'o2' });
  });
});
