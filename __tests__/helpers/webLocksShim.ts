// A minimal in-memory shim for the Web Locks API (navigator.locks), which Node doesn't
// implement at all. Only supports what lib/tabLock.ts actually uses: exclusive-mode
// requests, `ifAvailable`, `signal`-based cancellation of a queued (not-yet-granted) request,
// and FIFO queueing behind the current holder. Shared mode is not modeled (unused here).
// Multiple LockManager instances are NOT modeled either (real browsers share one per origin
// across tabs) — tests simulate "two tabs" by calling acquireProjectLock() twice against this
// single shared shim instance, same as two BroadcastChannel instances in the same process
// can still talk to each other.

type LockCallback = (lock: { name: string; mode: string } | null) => unknown;

interface LockOptions {
  mode?: "exclusive" | "shared";
  ifAvailable?: boolean;
  signal?: AbortSignal;
}

interface QueueEntry {
  resolve: () => void;
  reject: (err: unknown) => void;
  onAbort: () => void;
  signal?: AbortSignal;
}

function abortError(): DOMException {
  return new DOMException("The request was aborted.", "AbortError");
}

class ShimLockManager {
  private held = new Set<string>();
  private queues = new Map<string, QueueEntry[]>();

  async request(name: string, optionsOrCallback: LockOptions | LockCallback, maybeCallback?: LockCallback): Promise<unknown> {
    const isOptionsFirst = typeof optionsOrCallback !== "function";
    const options: LockOptions = isOptionsFirst ? (optionsOrCallback as LockOptions) : {};
    const callback = (isOptionsFirst ? maybeCallback : optionsOrCallback) as LockCallback;

    if (options.signal?.aborted) throw abortError();

    if (options.ifAvailable) {
      if (this.held.has(name)) return callback(null);
      return this.runExclusive(name, callback);
    }

    if (this.held.has(name)) {
      await new Promise<void>((resolve, reject) => {
        const queue = this.queues.get(name) ?? [];
        const entry: QueueEntry = {
          resolve,
          reject,
          signal: options.signal,
          onAbort: () => {},
        };
        entry.onAbort = () => {
          const idx = queue.indexOf(entry);
          if (idx >= 0) queue.splice(idx, 1);
          reject(abortError());
        };
        options.signal?.addEventListener("abort", entry.onAbort);
        queue.push(entry);
        this.queues.set(name, queue);
      });
    }
    return this.runExclusive(name, callback);
  }

  private async runExclusive(name: string, callback: LockCallback): Promise<unknown> {
    this.held.add(name);
    try {
      return await callback({ name, mode: "exclusive" });
    } finally {
      this.held.delete(name);
      const queue = this.queues.get(name);
      const next = queue?.shift();
      if (next) {
        next.signal?.removeEventListener("abort", next.onAbort);
        next.resolve();
      }
    }
  }
}

let installed = false;

export function installWebLocksShim(): void {
  const nav = navigator as unknown as { locks?: unknown };
  nav.locks = new ShimLockManager();
  installed = true;
}

export function uninstallWebLocksShim(): void {
  if (!installed) return;
  const nav = navigator as unknown as { locks?: unknown };
  delete nav.locks;
  installed = false;
}
