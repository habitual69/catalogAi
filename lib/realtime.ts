/**
 * In-process pub/sub bus for real-time SSE updates across dashboard, AI worker,
 * classifications, and profiles. Stored on globalThis so Next.js route bundles
 * share the same listener set.
 */

export type LiveTopic = 'overview' | 'classifications' | 'profiles' | 'ai';

export interface LiveEvent {
  topic: LiveTopic;
  ts: number;
}

type Listener = (event: LiveEvent) => void;

const BUS_KEY = Symbol.for('catalogai.realtimeBus.v1');
type Holder = { [BUS_KEY]?: Set<Listener> };

function getListeners(): Set<Listener> {
  const holder = globalThis as Holder;
  if (!holder[BUS_KEY]) holder[BUS_KEY] = new Set();
  return holder[BUS_KEY]!;
}

export function emitLiveEvent(topic: LiveTopic): void {
  const event: LiveEvent = { topic, ts: Date.now() };
  for (const listener of getListeners()) {
    try {
      listener(event);
    } catch {
      // Never let a disconnected subscriber break callers.
    }
  }
}

export function subscribeLiveEvents(listener: Listener): () => void {
  const listeners = getListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
