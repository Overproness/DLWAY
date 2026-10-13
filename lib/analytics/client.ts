// The browser side of usage analytics, with everything it touches passed in so it can be tested:
// events are checked against the allowlist, held until the server says collection is on for this
// visitor, and sent in small batches.

import { normalizeEvent, type AnalyticsBatch, type AnalyticsEventName } from "./events";

type Props = Record<string, unknown>;

export interface AnalyticsClientDeps {
  send: (batch: AnalyticsBatch, options: { beacon: boolean }) => void;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  anonId: string;
  sessionId: string;
  /** Events waiting to be sent are dropped beyond this many. */
  maxQueued?: number;
  flushAfterMs?: number;
}

const BATCH_SIZE = 20;

export function createAnalyticsClient(deps: AnalyticsClientDeps) {
  const { send, now, setTimer, clearTimer, anonId, sessionId, maxQueued = 100, flushAfterMs = 4000 } = deps;
  /** null: the server has not said yet. Events wait. */
  let enabled: boolean | null = null;
  let queue: { name: string; props: Props; at: number }[] = [];
  let timer: unknown = null;

  const schedule = () => {
    if (timer !== null || enabled !== true || queue.length === 0) return;
    timer = setTimer(() => {
      timer = null;
      flush();
    }, flushAfterMs);
  };

  const flush = (beacon = false) => {
    if (enabled !== true) return;
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    while (queue.length > 0) {
      const events = queue.splice(0, BATCH_SIZE);
      send({ anonId, sessionId, events }, { beacon });
    }
  };

  return {
    track(name: AnalyticsEventName, props: Props = {}) {
      if (enabled === false) return;
      const event = normalizeEvent({ name, props, at: now() });
      if (!event) return;
      if (queue.length >= maxQueued) queue.shift();
      queue.push({ name: event.name, props: event.properties, at: event.at ?? now() });
      if (queue.length >= BATCH_SIZE) flush();
      else schedule();
    },
    /** The server's answer: collect from this visitor or not. Turning it off forgets what was waiting. */
    setEnabled(next: boolean) {
      enabled = next;
      if (!next) {
        queue = [];
        if (timer !== null) {
          clearTimer(timer);
          timer = null;
        }
      } else schedule();
    },
    /** Send what is waiting now. `beacon` is for a page that is closing. */
    flush,
    isEnabled: () => enabled,
    queued: () => queue.length,
  };
}

export type AnalyticsClient = ReturnType<typeof createAnalyticsClient>;
