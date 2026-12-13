// Heavy-import-free entry point — safe to import from anywhere. The actual @duckdb/duckdb-wasm
// dependency is only pulled in once createEngine() is actually called, via a dynamic import.
export type { DiskFile, EngineColumn, EngineHandle, EngineQueryResult } from "./types";
import type { EngineHandle } from "./types";

export async function createEngine(): Promise<EngineHandle> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mod = await Promise.race([
    import("./duckdb"),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Loading the data engine timed out. Please retry.")), 30_000); }),
  ]).finally(() => clearTimeout(timer));
  return mod.createEngine();
}

/** How many queries a view may usefully have run at once, each on a connection of its own (the dashboard's charts). One here: the browser's
 *  engine runs one query at a time. The desktop's native engine runs several, sharing the machine's cores. */
export function engineLanes(): number {
  return 1;
}

/** From how many rows a dataset whose rows the page holds anyway (an inline one) has its dashboard charts worked out by the engine rather than by the page's own
 *  arithmetic; null: never. The website keeps the page's arithmetic for these (its engine runs one query at a time, on the page's thread pool of one). The desktop's native
 *  engine takes the larger ones (decision D-46). */
export function inlineEngineMinRows(): number | null {
  return null;
}

/** The setting that turns on `inlineFlowEngineMinRows`: a number of rows, kept in the browser's local storage. */
export const INLINE_FLOW_ENGINE_KEY = "dlway.prepflow.inlineEngineMinRows";

/**
 * From how many rows a PrepFlow flow whose Source the page holds in full (an inline dataset of a Data Hub version, at most `LEGACY_INLINE_MAX_ROWS`) is read by the data engine and run there as
 * one query, as a flow over a larger table is (decision D-64); null: never, which is what it is until a person asks. Off by default because it is slower: the same ten-step flow over 20,000 to
 * 50,000 rows took 150-220 ms in the page and 480-740 ms through the engine (DuckDB-WASM and DuckDB's own Node build alike; every step's first rows and count are one more query), so below the
 * page's limit the page's own steps are the faster way, and the engine's only gain is that a flow behaves the same at every size. A person turns it on with the number of rows in
 * `localStorage["dlway.prepflow.inlineEngineMinRows"]`.
 */
export function inlineFlowEngineMinRows(): number | null {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(INLINE_FLOW_ENGINE_KEY);
    const rows = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(rows) && rows >= 1 ? Math.floor(rows) : null;
  } catch {
    return null;
  }
}

/** Downloads and starts the engine ahead of its first use, so profiling, Transform and dashboards do not wait on the ~36MB engine
 *  when someone clicks. The database instance is shared, so every later createEngine() reuses it. Safe to call repeatedly. */
let warming: Promise<void> | null = null;
export function warmEngine(): Promise<void> {
  if (!warming) warming = createEngine().then((engine) => engine.close()).catch((error) => { warming = null; throw error; });
  return warming;
}

/** True when the browser asks pages to save data (Data Saver) or is on a slow connection, where a download nobody asked for is unwelcome. */
function connectionIsConstrained(): boolean {
  const connection = (typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection : undefined);
  return !!connection && (connection.saveData === true || connection.effectiveType === "slow-2g" || connection.effectiveType === "2g");
}

/** Starts warming the engine once the page is idle, without ever blocking first paint or surfacing an error: a failed warm-up just
 *  means the engine loads on first use, as before. Returns a function that cancels it if it has not started yet. */
export function warmEngineInBackground(): () => void {
  if (typeof window === "undefined" || connectionIsConstrained()) return () => {};
  const start = () => void warmEngine().catch(() => {});
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (handle: number) => void });
  if (idle.requestIdleCallback) {
    const handle = idle.requestIdleCallback(start, { timeout: 4000 });
    return () => idle.cancelIdleCallback?.(handle);
  }
  const timer = setTimeout(start, 1500);
  return () => clearTimeout(timer);
}
