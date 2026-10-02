// A minimal in-memory localStorage/window shim for the vitest "node" environment,
// which has no `window`/`localStorage` global at all (CustomEvent/EventTarget are
// already native in this Node version — only `window` and `localStorage` need
// shimming). Needed by anything that touches project-store.ts's
// canUseStorage()-gated paths, or the localStorage migration in
// lib/idb/migrateProjectsFromLocalStorage.ts.

class ShimStorage {
  private map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

let storage: ShimStorage | null = null;
let windowTarget: EventTarget | null = null;

/** Installs a fresh in-memory localStorage + an EventTarget-backed `window` at the global
 *  scope. Call in beforeEach (or once per test file if state reset isn't needed). */
export function installLocalStorageShim(): void {
  storage = new ShimStorage();
  if (typeof (globalThis as { window?: unknown }).window === "undefined") {
    windowTarget = new EventTarget();
    Object.defineProperty(globalThis, "window", { value: windowTarget, configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
  if (win !== globalThis) {
    Object.defineProperty(win, "localStorage", { value: storage, configurable: true, writable: true });
  }
}

/** Wipes stored keys without touching the localStorage binding. */
export function resetLocalStorageShim(): void {
  storage?.clear();
}

/** Removes the shim entirely — call in afterEach/afterAll to avoid leaking state across test files. */
export function uninstallLocalStorageShim(): void {
  storage = null;
  windowTarget = null;
  const g = globalThis as { window?: unknown; localStorage?: unknown };
  delete g.window;
  delete g.localStorage;
}
