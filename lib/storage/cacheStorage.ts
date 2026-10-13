// Encoder models the browser has downloaded. transformers.js keeps every file it fetches (a model's weights and config, and the
// runtime's WebAssembly files) in the browser's Cache Storage under one key, for the whole origin: not per project, and not in the
// project's blob store. So they get a section of their own, grouped by Hugging Face repository, with a delete for each.
//
// Deleting one is safe: the model is downloaded again the next time something needs it. Other projects' models may use the same
// encoder, which is why the screen says so.

export const ENCODER_CACHE_NAME = "transformers-cache";

/** What of the Cache API this uses, so a test can stand in for the browser's. */
export interface CacheLike {
  keys(): Promise<{ url: string }[]>;
  match(request: string): Promise<Response | undefined>;
  delete(request: string): Promise<boolean>;
}
export interface CacheStorageLike {
  has(name: string): Promise<boolean>;
  open(name: string): Promise<CacheLike>;
}

export interface CachedEncoder {
  /** "owner/name" for a model, or "runtime" for the WebAssembly files shared by every model. */
  id: string;
  kind: "model" | "runtime";
  files: number;
  bytes: number;
  urls: string[];
}

/** `https://huggingface.co/<repo>/resolve/<revision>/<file>`: the repository is everything before `/resolve/`. */
const MODEL_URL = /^https?:\/\/[^/]+\/(.+?)\/resolve\/[^/]+\/.+$/;

export function groupOfUrl(url: string): { id: string; kind: "model" | "runtime" } {
  const match = MODEL_URL.exec(url);
  return match ? { id: decodeURIComponent(match[1]), kind: "model" } : { id: "runtime", kind: "runtime" };
}

async function sizeOf(response: Response): Promise<number> {
  const header = Number(response.headers.get("content-length"));
  if (Number.isFinite(header) && header > 0) return header;
  try {
    return (await response.clone().blob()).size;
  } catch {
    return 0;
  }
}

function defaultStorage(): CacheStorageLike | null {
  return typeof caches === "undefined" ? null : (caches as unknown as CacheStorageLike);
}

/** The downloaded models, largest first; empty when there is no Cache Storage or nothing was downloaded. */
export async function listEncoderCache(storage: CacheStorageLike | null = defaultStorage()): Promise<CachedEncoder[]> {
  if (!storage) return [];
  try {
    if (!(await storage.has(ENCODER_CACHE_NAME))) return [];
    const cache = await storage.open(ENCODER_CACHE_NAME);
    const groups = new Map<string, CachedEncoder>();
    for (const request of await cache.keys()) {
      const response = await cache.match(request.url);
      if (!response) continue;
      const { id, kind } = groupOfUrl(request.url);
      const group = groups.get(id) ?? { id, kind, files: 0, bytes: 0, urls: [] };
      group.files++;
      group.bytes += await sizeOf(response);
      group.urls.push(request.url);
      groups.set(id, group);
    }
    return [...groups.values()].sort((a, b) => b.bytes - a.bytes);
  } catch {
    return []; // Cache Storage is visible but not usable here (a private window, an iframe)
  }
}

/** Deletes every cached file of one group. Returns the bytes given back. */
export async function deleteEncoderCache(group: CachedEncoder, storage: CacheStorageLike | null = defaultStorage()): Promise<number> {
  if (!storage) return 0;
  const cache = await storage.open(ENCODER_CACHE_NAME);
  let freed = 0;
  for (const url of group.urls) {
    const response = await cache.match(url);
    const size = response ? await sizeOf(response) : 0;
    if (await cache.delete(url)) freed += size;
  }
  return freed;
}
