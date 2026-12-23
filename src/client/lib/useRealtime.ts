import { useEffect, useRef, useState } from 'react';

export type RealtimeHandlers = Record<string, (data: unknown) => void>;

const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

export function useRealtime(
  url: string | null,
  handlers: RealtimeHandlers,
): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const handlersRef = useRef<RealtimeHandlers>(handlers);
  handlersRef.current = handlers;

  const sourceRef = useRef<EventSource | null>(null);
  const registeredListenersRef = useRef<Map<string, (evt: MessageEvent) => void>>(
    new Map(),
  );

  const eventNamesKey = Object.keys(handlers).sort().join('\0');

  const syncListeners = (source: EventSource, names: string[]) => {
    const desired = new Set(names);
    const current = registeredListenersRef.current;

    for (const [name, listener] of current) {
      if (!desired.has(name)) {
        source.removeEventListener(name, listener as EventListener);
        current.delete(name);
      }
    }

    for (const name of desired) {
      if (current.has(name)) {
        continue;
      }
      const listener = (evt: MessageEvent) => {
        const handler = handlersRef.current[name];
        if (!handler) {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(evt.data);
        } catch {
          return; // Ignore malformed JSON payloads so the stream stays alive.
        }
        handler(parsed);
      };
      source.addEventListener(name, listener as EventListener);
      current.set(name, listener);
    }
  };

  useEffect(() => {
    const source = sourceRef.current;
    if (!source) {
      return;
    }
    const names = eventNamesKey ? eventNamesKey.split('\0') : [];
    syncListeners(source, names);
  }, [eventNamesKey]);

  useEffect(() => {
    if (!url || typeof EventSource === 'undefined') {
      setConnected(false);
      return;
    }

    let disposed = false;
    let attempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const detachAllListeners = (source: EventSource) => {
      for (const [name, listener] of registeredListenersRef.current) {
        source.removeEventListener(name, listener as EventListener);
      }
      registeredListenersRef.current.clear();
    };

    const closeActiveSource = () => {
      const active = sourceRef.current;
      if (!active) {
        return;
      }
      sourceRef.current = null;
      active.onopen = null;
      active.onerror = null;
      detachAllListeners(active);
      active.close();
    };

    const connect = () => {
      if (disposed) {
        return;
      }
      closeActiveSource();

      const source = new EventSource(url);
      sourceRef.current = source;

      const names = Object.keys(handlersRef.current);
      syncListeners(source, names);

      source.onopen = () => {
        if (disposed || sourceRef.current !== source) {
          return;
        }
        attempt = 0;
        setConnected(true);
      };

      source.onerror = () => {
        if (disposed || sourceRef.current !== source) {
          return;
        }
        setConnected(false);
        closeActiveSource();
        const delayMs = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt);
        attempt += 1;
        reconnectTimer = setTimeout(connect, delayMs);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== undefined) {
        clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
      closeActiveSource();
      setConnected(false);
    };
  }, [url]);

  return { connected };
}
