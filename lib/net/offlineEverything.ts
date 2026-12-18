// "Download everything for offline use" (Settings > Compute): keeps every file the Studio can load from this site in this browser at
// once, so the Studio and all its modules open and run with no connection, not only the screens visited since keeping was switched on.
// The list of files is written after each build (scripts/offline-files.mjs → /offline-files.json). Each file goes into the cache the
// site's worker serves it from (public/sw.js and public/dlway-python-cache-sw.js), so nothing in the worker changes:
//   - Next's build files, DuckDB, pdf.js, Tesseract and the other pinned copies: dlway-static-v1, used as they are;
//   - worker scripts and the few files with a fixed name: dlway-files-v1;
//   - TensorFlow.js, TypeScript and the code editor: dlway-runtime-v1 (the libraries pack);
//   - Python's runtime: dlway-python-v1, which also switches on keeping the Python packages a run downloads from then on.

import { PYTHON_CACHE, RUNTIME_CACHE } from "@/lib/pipelines/code/pythonOffline";

export const OFFLINE_LIST = "/offline-files.json";
const STATIC = "dlway-static-v1";
const FILES = "dlway-files-v1";

export interface OfflineList {
  build: string;
  bytes: number;
  files: { p: string; s: number }[];
}

export interface OfflineProgress {
  done: number;
  total: number;
  bytes: number;
  totalBytes: number;
}

// The same rules as the worker uses to decide where a file is served from (public/sw.js, public/dlway-python-cache-sw.js).
const PYTHON = /^\/runtime-assets\/cdn\.jsdelivr\.net\/pyodide\/v0\.26\.4\/full\//;
const RUNTIME = /^\/runtime-assets\/cdn\.jsdelivr\.net\/npm\/(@tensorflow\/tfjs(-backend-webgpu|-backend-wasm)?@4\.22\.0\/dist|typescript@5\.4\.5\/lib|monaco-editor@0\.55\.1\/min\/vs)\//;
const FIXED_NAMES = /^\/([a-z0-9-]+-worker\.js|papaparse\.min\.js|version\.json|icon\.svg|favicon\.ico|runtime-assets\/own-copies\.js(on)?|(brand|icon-packs|samples|schemas|deploy-runtime)\/.+)$/;
const IMMUTABLE = /^\/(_next\/static|duckdb|pdfjs|tesseract)\//;
const RUNTIME_COPIES = /^\/runtime-assets\/[^/]+\.[^/]+\/./;

/** The cache a file of this site is kept in, or null for one the worker does not serve from a cache. */
export function cacheFor(path: string): string | null {
  if (PYTHON.test(path)) return PYTHON_CACHE;
  if (RUNTIME.test(path)) return RUNTIME_CACHE;
  if (FIXED_NAMES.test(path)) return FILES;
  if (IMMUTABLE.test(path) || RUNTIME_COPIES.test(path)) return STATIC;
  return null;
}

/** The list of this build's files, or null when this server has none (a development server). */
export async function offlineList(): Promise<OfflineList | null> {
  try {
    const response = await fetch(OFFLINE_LIST, { cache: "no-store" });
    if (!response.ok) return null;
    const list = (await response.json()) as OfflineList;
    return Array.isArray(list.files) ? list : null;
  } catch {
    return null;
  }
}

/** How much of the list is kept in this browser already. */
export async function offlineKept(list: OfflineList): Promise<{ files: number; bytes: number }> {
  if (typeof caches === "undefined") return { files: 0, bytes: 0 };
  const origin = window.location.origin;
  const open = new Map<string, Cache>();
  let files = 0;
  let bytes = 0;
  for (const file of list.files) {
    const name = cacheFor(file.p);
    if (!name) continue;
    if (!(await caches.has(name))) continue;
    let cache = open.get(name);
    if (!cache) open.set(name, (cache = await caches.open(name)));
    if (await cache.match(origin + file.p)) {
      files++;
      bytes += file.s;
    }
  }
  return { files, bytes };
}

/** Downloads every file of the list not kept yet, a few at a time. Throws when a file cannot be downloaded, after trying the rest. */
export async function keepEverything(list: OfflineList, onProgress?: (progress: OfflineProgress) => void, signal?: AbortSignal): Promise<OfflineProgress> {
  const origin = window.location.origin;
  const wanted = list.files.filter((file) => cacheFor(file.p));
  const totalBytes = wanted.reduce((n, f) => n + f.s, 0);
  const progress: OfflineProgress = { done: 0, total: wanted.length, bytes: 0, totalBytes };
  const failed: string[] = [];
  let next = 0;
  const work = async () => {
    for (;;) {
      if (signal?.aborted) return;
      const file = wanted[next++];
      if (!file) return;
      const cache = await caches.open(cacheFor(file.p)!);
      const url = origin + file.p;
      try {
        // A file with a fixed name changes under that name with each release, so it is fetched again even when a copy is kept.
        if (cacheFor(file.p) === FILES || !(await cache.match(url))) {
          const response = await fetch(url, { credentials: "same-origin", signal });
          if (!response.ok || response.redirected) throw new Error(String(response.status));
          await cache.put(url, response);
        }
      } catch (error) {
        if (signal?.aborted) return;
        failed.push(`${file.p} (${error instanceof Error ? error.message : String(error)})`);
      }
      progress.done++;
      progress.bytes += file.s;
      onProgress?.({ ...progress });
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
  if (failed.length) throw new Error(`${failed.length} file(s) could not be downloaded, for example ${failed[0]}. Try again.`);
  return progress;
}

/** Removes everything kept for offline use by `keepEverything` (switching offline off removes the Studio's caches too). */
export async function removeEverything(): Promise<void> {
  if (typeof caches === "undefined") return;
  for (const name of [STATIC, FILES, RUNTIME_CACHE, PYTHON_CACHE]) await caches.delete(name);
}
