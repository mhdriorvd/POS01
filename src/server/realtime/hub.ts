import type { DatabaseSync } from 'node:sqlite';

export interface RealtimeEvent {
  event: string;
  data: unknown;
}

export type RealtimeListener = (message: RealtimeEvent) => void;

export interface RealtimeHub {
  publish(
    outletId: string,
    channel: string,
    eventName: string,
    payload: unknown,
  ): void;
  subscribe(
    outletId: string,
    channel: string,
    listener: RealtimeListener,
  ): () => void;
  listenerCount(outletId?: string, channel?: string): number;
}

const dbHubs = new WeakMap<DatabaseSync, RealtimeHub>();

function topicKey(outletId: string, channel: string): string {
  return `${outletId}\0${channel}`;
}

export function createRealtimeHub(): RealtimeHub {
  const topics = new Map<string, Set<RealtimeListener>>();

  return {
    publish(outletId, channel, eventName, payload) {
      const listeners = topics.get(topicKey(outletId, channel));
      if (!listeners || listeners.size === 0) {
        return;
      }
      const message: RealtimeEvent = { event: eventName, data: payload };
      for (const listener of [...listeners]) {
        try {
          listener(message);
        } catch {
          // Isolate subscriber errors so one broken stream cannot block others.
        }
      }
    },

    subscribe(outletId, channel, listener) {
      const key = topicKey(outletId, channel);
      let listeners = topics.get(key);
      if (!listeners) {
        listeners = new Set<RealtimeListener>();
        topics.set(key, listeners);
      }
      listeners.add(listener);

      let unsubscribed = false;
      return () => {
        if (unsubscribed) {
          return;
        }
        unsubscribed = true;
        const current = topics.get(key);
        if (!current) {
          return;
        }
        current.delete(listener);
        if (current.size === 0) {
          topics.delete(key);
        }
      };
    },

    listenerCount(outletId, channel) {
      if (outletId !== undefined && channel !== undefined) {
        return topics.get(topicKey(outletId, channel))?.size ?? 0;
      }
      if (outletId !== undefined) {
        const prefix = `${outletId}\0`;
        let total = 0;
        for (const [key, set] of topics) {
          if (key.startsWith(prefix)) {
            total += set.size;
          }
        }
        return total;
      }
      let total = 0;
      for (const set of topics.values()) {
        total += set.size;
      }
      return total;
    },
  };
}

export function attachRealtimeHub(
  db: DatabaseSync,
  hub: RealtimeHub,
): RealtimeHub {
  dbHubs.set(db, hub);
  return hub;
}

export function getRealtimeHub(db: DatabaseSync): RealtimeHub | undefined {
  return dbHubs.get(db);
}
