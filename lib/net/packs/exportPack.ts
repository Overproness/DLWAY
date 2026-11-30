// Exporting a pack: the files this browser keeps for one kind of pack, as a zip with a manifest. See ./format.ts.

import type { CacheStorageLike } from "@/lib/storage/cacheStorage";
import { PACK_FORMAT, PACK_FORMAT_VERSION, PACK_KIND_INFO, PACK_LIMITS, PACK_MANIFEST, PackError, formatPackBytes, keyAllowed, sha256Hex, type PackFile, type PackKind, type PackManifest } from "./format";

/** What this browser keeps for a kind of pack, counted without reading the files (sizes are from what the cache says, which is each file's real size for a whole response). */
export interface PackContents {
  kind: PackKind;
  files: number;
  bytes: number;
  /** Files in the cache that the kind of pack may not hold, and so are left out. */
  skipped: number;
}

/** The Cache Storage to use: the browser's, unless a test gives another. */
const storageOf = (storage?: CacheStorageLike): CacheStorageLike | null => storage ?? (typeof caches !== "undefined" ? (caches as unknown as CacheStorageLike) : null);

export async function packContents(kind: PackKind, storage?: CacheStorageLike): Promise<PackContents> {
  const empty = { kind, files: 0, bytes: 0, skipped: 0 };
  const source = storageOf(storage);
  const name = PACK_KIND_INFO[kind].cacheName;
  if (!source || !(await source.has(name))) return empty;
  const cache = await source.open(name);
  let files = 0;
  let bytes = 0;
  let skipped = 0;
  for (const request of await cache.keys()) {
    if (!keyAllowed(kind, request.url)) {
      skipped++;
      continue;
    }
    const response = await cache.match(request.url);
    if (!response) continue;
    files++;
    bytes += (await response.clone().blob()).size;
  }
  return { kind, files, bytes, skipped };
}

export interface ExportOptions {
  storage?: CacheStorageLike;
  /** The name a person reading the pack sees. */
  createdBy?: string;
  now?: Date;
  onProgress?: (done: number, total: number) => void;
}

/** The pack for a kind, as the bytes of a zip. Throws a PackError when nothing is kept, or when what is kept is more than a pack may hold. */
export async function exportPack(kind: PackKind, options: ExportOptions = {}): Promise<Uint8Array> {
  const source = storageOf(options.storage);
  const info = PACK_KIND_INFO[kind];
  if (!source || !(await source.has(info.cacheName))) throw new PackError(`Nothing is kept on this device for a ${info.label} pack yet.`, "empty");
  const cache = await source.open(info.cacheName);
  const keys = (await cache.keys()).map((request) => request.url).filter((key) => keyAllowed(kind, key));
  if (keys.length === 0) throw new PackError(`Nothing is kept on this device for a ${info.label} pack yet.`, "empty");
  if (keys.length > PACK_LIMITS.files) throw new PackError(`${keys.length} files are kept, which is more than a pack holds (${PACK_LIMITS.files}).`, "too-big");

  const entries: PackFile[] = [];
  const zipEntries: Record<string, Uint8Array | [Uint8Array, { level: 0; mtime: Date }]> = {};
  const mtime = options.now ?? new Date();
  let total = 0;
  for (const [index, key] of keys.entries()) {
    const response = await cache.match(key);
    if (!response) continue;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > PACK_LIMITS.fileBytes) throw new PackError(`A kept file is ${formatPackBytes(bytes.byteLength)}, more than a pack holds in one file (${formatPackBytes(PACK_LIMITS.fileBytes)}).`, "too-big");
    total += bytes.byteLength;
    if (total > PACK_LIMITS.totalBytes) throw new PackError(`What is kept is more than a pack holds (${formatPackBytes(PACK_LIMITS.totalBytes)}). Remove what you do not need to share and try again.`, "too-big");
    const path = `files/${index}`;
    entries.push({ path, key, size: bytes.byteLength, sha256: await sha256Hex(bytes), contentType: response.headers.get("content-type") });
    // stored, not compressed: wheels and model weights are already dense, and a fast export is worth more than a few percent
    zipEntries[path] = [bytes, { level: 0, mtime }];
    options.onProgress?.(index + 1, keys.length);
  }
  const manifest: PackManifest = { format: PACK_FORMAT, formatVersion: PACK_FORMAT_VERSION, kind, createdAt: mtime.toISOString(), ...(options.createdBy ? { createdBy: options.createdBy } : null), files: entries };
  zipEntries[PACK_MANIFEST] = [new TextEncoder().encode(JSON.stringify(manifest, null, 2)), { level: 0, mtime }];
  const { zipSync } = await import("fflate");
  return zipSync(zipEntries as never);
}
