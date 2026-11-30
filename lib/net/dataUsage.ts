// "Data used this session" (module plan M14 §3.4): how much this tab has downloaded, by what for, so a person on a metered connection can see where it went. It counts the
// size each response SAYS it has (Content-Length, which is what went over the wire after compression), so it is an estimate: a response that does not say is counted as a
// request whose size is not known, and the panel says so. Nothing is kept past the tab, and nothing is sent anywhere.

export type UsageCategory = "datasets" | "libraries" | "models" | "ai" | "other";

export const USAGE_LABELS: Record<UsageCategory, string> = {
  datasets: "Datasets (imports, Kaggle, Hugging Face)",
  libraries: "Libraries and runtimes (Python, TensorFlow.js, ONNX)",
  models: "Models",
  ai: "AI requests",
  other: "Everything else",
};

const LIBRARY_HOSTS = ["cdn.jsdelivr.net", "unpkg.com", "cdnjs.cloudflare.com", "files.pythonhosted.org", "pypi.org", "cdn.pyodide.org"];

/** What a request is for, from where it goes. `ownOrigin` is the Studio's own, whose routes are told apart by path. */
export function categoryOf(url: URL, ownOrigin: string): UsageCategory {
  if (url.origin === ownOrigin) {
    if (/^\/api\/studio\/(ai|copilot|research)\b/.test(url.pathname)) return "ai";
    if (/^\/api\/studio\/kaggle\/datasets\/download/.test(url.pathname)) return "datasets";
    return "other";
  }
  const host = url.hostname;
  if (host === "huggingface.co" || host.endsWith(".huggingface.co") || host === "hf.co" || host.endsWith(".hf.co")) return /\/datasets\//.test(url.pathname) ? "datasets" : "models";
  if (LIBRARY_HOSTS.includes(host) || host.endsWith(".pyodide.org")) return "libraries";
  return "other";
}

export interface UsageTotals {
  bytes: Record<UsageCategory, number>;
  /** Responses that did not say how big they were. */
  unsized: number;
  since: number;
}

const empty = (now: number): UsageTotals => ({ bytes: { datasets: 0, libraries: 0, models: 0, ai: 0, other: 0 }, unsized: 0, since: now });
let totals: UsageTotals = empty(Date.now());
const listeners = new Set<() => void>();
const KEY = "dlway:data-usage";

function remember(): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(totals));
  } catch {
    // Not kept across a reload this time.
  }
}
function restore(): void {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as UsageTotals;
    if (parsed?.bytes && typeof parsed.since === "number") totals = { ...empty(parsed.since), ...parsed, bytes: { ...empty(0).bytes, ...parsed.bytes } };
  } catch {
    // Start from nothing.
  }
}

export function getUsage(): UsageTotals {
  return totals;
}
export function subscribeUsage(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export function resetUsage(now = Date.now()): void {
  totals = empty(now);
  remember();
  for (const listener of listeners) listener();
}
/** Counts a response. A new object each time, so a screen reading it through useSyncExternalStore sees a change. */
export function recordUsage(category: UsageCategory, bytes: number | null): void {
  totals = bytes === null ? { ...totals, unsized: totals.unsized + 1 } : { ...totals, bytes: { ...totals.bytes, [category]: totals.bytes[category] + Math.max(0, bytes) } };
  remember();
  for (const listener of listeners) listener();
}

export function totalBytes(t: UsageTotals = totals): number {
  return Object.values(t.bytes).reduce((sum, n) => sum + n, 0);
}

/** An estimate of what the bytes cost at `pricePerGb` (whatever currency the person thinks in); null when no price is set. */
export function estimatedCost(bytes: number, pricePerGb: number | null): number | null {
  return pricePerGb !== null && Number.isFinite(pricePerGb) && pricePerGb > 0 ? (bytes / (1024 * 1024 * 1024)) * pricePerGb : null;
}

/** Wraps the page's fetch to count what comes back. Returns what puts it back. Install it AFTER anything else that wraps fetch, and remove it BEFORE. */
export function installDataMeter(): () => void {
  if (typeof window === "undefined" || typeof window.fetch !== "function") return () => {};
  restore();
  const wrapped = window.fetch;
  const metered: typeof fetch = async (input, init) => {
    const response = await wrapped.call(window, input, init);
    try {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, window.location.href);
      if (response.ok || response.status === 206) {
        const length = Number(response.headers.get("content-length"));
        recordUsage(categoryOf(url, window.location.origin), Number.isFinite(length) && response.headers.has("content-length") ? length : null);
      }
    } catch {
      // A response the meter cannot read is simply not counted.
    }
    return response;
  };
  window.fetch = metered;
  return () => {
    if (window.fetch === metered) window.fetch = wrapped;
  };
}
