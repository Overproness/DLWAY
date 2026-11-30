// "Connections this session" (Settings > Privacy; trust_and_gpu_plan.md, W5): the other sites this page has contacted since it opened,
// matched to the features in the network inventory. It reads the browser's own record of what the page loaded (Resource Timing), so it
// sees fetches, scripts, images and styles made by the page, but not requests made inside workers or frames, which keep their own record.
// A page could misreport itself, so the panel says that the browser's developer tools are the real check; this is a convenience.

import { entryForHost, type HostEntry } from "./networkInventory";

export interface Connection {
  host: string;
  count: number;
  lastAt: number;
  entry: HostEntry | null;
}

const connections = new Map<string, Connection>();
const listeners = new Set<() => void>();
let snapshot: Connection[] = [];
let started = false;

function record(url: string, at: number, ownOrigin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.origin === ownOrigin || !/^(https?|wss?):$/.test(parsed.protocol)) return false;
  const host = parsed.hostname;
  const existing = connections.get(host);
  if (existing) {
    existing.count += 1;
    existing.lastAt = Math.max(existing.lastAt, at);
  } else connections.set(host, { host, count: 1, lastAt: at, entry: entryForHost(host) });
  return true;
}

function publish(): void {
  snapshot = [...connections.values()].map((c) => ({ ...c })).sort((a, b) => b.lastAt - a.lastAt);
  for (const listener of listeners) listener();
}

/** Adds what the page has already loaded and watches for more. Safe to call more than once. */
export function startConnectionLog(): void {
  if (started || typeof window === "undefined" || typeof performance === "undefined") return;
  started = true;
  const origin = window.location.origin;
  const now = () => Date.now();
  try {
    // The browser keeps 250 entries by default; a long session in the Studio makes more.
    performance.setResourceTimingBufferSize?.(5000);
  } catch {
    // Not adjustable here.
  }
  let changed = false;
  for (const e of performance.getEntriesByType("resource")) changed = record(e.name, now(), origin) || changed;
  if (changed) publish();
  if (typeof PerformanceObserver === "undefined") return;
  try {
    new PerformanceObserver((list) => {
      let any = false;
      for (const e of list.getEntries()) any = record(e.name, now(), origin) || any;
      if (any) publish();
    }).observe({ type: "resource", buffered: false });
  } catch {
    // An old browser: the list shows what was there when it opened.
  }
}

export function getConnections(): Connection[] {
  return snapshot;
}

export function subscribeConnections(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** For tests: forget everything and record these addresses. */
export function recordForTest(urls: string[], ownOrigin: string, at = 0): Connection[] {
  connections.clear();
  for (const url of urls) record(url, at, ownOrigin);
  publish();
  return snapshot;
}
