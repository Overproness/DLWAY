// Keeping Python for offline use. A Python step downloads the Pyodide runtime (about 10 MB) and its packages from a CDN on the first
// run of every session. "Keep for offline use" registers a small service worker (public/dlway-python-cache-sw.js) that keeps a copy
// of those files — and of any PyPI wheel a pinned package needs — on this device, and answers for them from then on: the Python
// runtime and the packages the step lists then start with no network. Only what a run really fetched is kept, so the step is run
// once (online) to fill the copy.

export const PYTHON_SW_URL = "/dlway-python-cache-sw.js";
export const PYTHON_CACHE = "dlway-python-v1";

export interface SavedPython {
  files: number;
  bytes: number;
}

/** Whether this browser can keep an offline copy (it needs service workers and Cache Storage, which need a secure page). */
export function pythonOfflineSupported(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof caches !== "undefined";
}

/** What is kept on this device now. */
export async function savedPython(): Promise<SavedPython> {
  if (typeof caches === "undefined") return { files: 0, bytes: 0 };
  try {
    if (!(await caches.has(PYTHON_CACHE))) return { files: 0, bytes: 0 };
    const cache = await caches.open(PYTHON_CACHE);
    const keys = await cache.keys();
    let bytes = 0;
    for (const key of keys) {
      const response = await cache.match(key);
      bytes += response ? (await response.blob()).size : 0;
    }
    return { files: keys.length, bytes };
  } catch {
    return { files: 0, bytes: 0 };
  }
}

/** Whether the worker that keeps the copy is registered on this page. */
export async function pythonOfflineRegistered(): Promise<boolean> {
  if (!pythonOfflineSupported()) return false;
  try {
    return (await navigator.serviceWorker.getRegistrations()).some((r) => [r.active, r.waiting, r.installing].some((worker) => worker?.scriptURL.endsWith(PYTHON_SW_URL)));
  } catch {
    return false;
  }
}

/** Registers the keeping worker, waits until it answers for this page, then runs `warm` — a Python run that loads the runtime and the
 *  step's packages, which is what fills the copy. Resolves to what is kept afterwards. */
export async function keepPythonOffline(warm: () => Promise<void>): Promise<SavedPython> {
  if (!pythonOfflineSupported()) throw new Error("This browser can't keep an offline copy (it needs service workers, which only work on a secure page).");
  await navigator.serviceWorker.register(PYTHON_SW_URL);
  await navigator.serviceWorker.ready;
  // The worker takes over this page as soon as it is active; a page that opened before it existed hears about it a moment later.
  if (!navigator.serviceWorker.controller) {
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      navigator.serviceWorker.addEventListener("controllerchange", done, { once: true });
      setTimeout(done, 4000);
    });
  }
  await warm();
  return savedPython();
}

/** Stops keeping a copy: unregisters the worker and deletes what it kept. */
export async function removeOfflinePython(): Promise<void> {
  if (pythonOfflineSupported()) {
    for (const registration of await navigator.serviceWorker.getRegistrations()) {
      if ([registration.active, registration.waiting, registration.installing].some((worker) => worker?.scriptURL.endsWith(PYTHON_SW_URL))) await registration.unregister();
    }
  }
  if (typeof caches !== "undefined") await caches.delete(PYTHON_CACHE);
}
