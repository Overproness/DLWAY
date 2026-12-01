// Importing a pack: read it, check it, and put its files in the cache they came from. See ./format.ts.
//
// Nothing is written until everything has been checked: the zip's declared sizes before a byte is unpacked, the manifest, every key against what the kind of pack may hold, and the SHA-256
// of every file. A pack that fails any of it changes nothing.

import type { CacheStorageLike } from "@/lib/storage/cacheStorage";
import { PACK_FORMAT_VERSION, PACK_KIND_INFO, PACK_LIMITS, PACK_MANIFEST, PackError, formatPackBytes, keyAllowed, packManifestSchema, sha256Hex, type PackKind, type PackManifest } from "./format";

/** The manifest lists every file with a key of up to 2,000 characters: 5,000 of them is a few megabytes at most. */
const MANIFEST_MAX_BYTES = 4 * 1024 * 1024;

/** A cache that can be written to: the Cache API's `put`, as far as a pack needs it. */
export interface WritableCache {
  put(request: string, response: Response): Promise<void>;
  keys(): Promise<{ url: string }[]>;
  match(request: string): Promise<Response | undefined>;
  delete(request: string): Promise<boolean>;
}
export interface WritableCacheStorage extends Omit<CacheStorageLike, "open"> {
  open(name: string): Promise<WritableCache>;
}

export interface ReadPack {
  manifest: PackManifest;
  /** The checked bytes of each file, by the key it is put under. */
  files: Map<string, { bytes: Uint8Array; contentType: string | null }>;
  bytes: number;
}

/** Reads and checks a pack. Throws a PackError with a sentence for whatever is wrong with it. */
export async function readPack(zip: Uint8Array, options: { expectKind?: PackKind } = {}): Promise<ReadPack> {
  const { unzipSync } = await import("fflate");
  // The sizes the zip declares are looked at before any entry is inflated, so a zip that claims more than a pack may hold is refused before it can use the memory.
  let declared = 0;
  let count = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip, {
      filter: (file) => {
        count++;
        if (count > PACK_LIMITS.files + 1) throw new PackError(`The file holds more than ${PACK_LIMITS.files} files, so it is not a pack this Studio wrote.`, "too-big");
        if (file.name === PACK_MANIFEST) {
          if (file.originalSize > MANIFEST_MAX_BYTES) throw new PackError("Its pack.json is far larger than a pack's can be.", "too-big");
          return true;
        }
        declared += file.originalSize;
        if (file.originalSize > PACK_LIMITS.fileBytes) throw new PackError(`A file in it is ${formatPackBytes(file.originalSize)}, more than a pack holds in one file.`, "too-big");
        if (declared > PACK_LIMITS.totalBytes) throw new PackError(`It unpacks to more than ${formatPackBytes(PACK_LIMITS.totalBytes)}, more than a pack holds.`, "too-big");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof PackError) throw error;
    throw new PackError("That is not a zip file this Studio can read.", "not-a-pack");
  }

  const manifestBytes = entries[PACK_MANIFEST];
  if (!manifestBytes) throw new PackError("That zip has no pack.json, so it is not a DLWAY pack.", "not-a-pack");
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(manifestBytes));
  } catch {
    throw new PackError("pack.json is not valid JSON.", "not-a-pack");
  }
  const header = json as { format?: unknown; formatVersion?: unknown };
  if (header?.format !== "dlway-pack") throw new PackError("That zip is not a DLWAY pack (its pack.json does not say it is one).", "not-a-pack");
  if (typeof header.formatVersion === "number" && header.formatVersion > PACK_FORMAT_VERSION) throw new PackError(`That pack was written by a newer version of DLWAY (format ${header.formatVersion}; this one reads ${PACK_FORMAT_VERSION}). Update the Studio to import it.`, "too-new");
  const parsed = packManifestSchema.safeParse(json);
  if (!parsed.success) throw new PackError(`pack.json is not valid: ${parsed.error.issues[0]?.message ?? "unknown problem"}.`, "not-a-pack");
  const manifest = parsed.data;
  if (options.expectKind && manifest.kind !== options.expectKind) throw new PackError(`That is a ${PACK_KIND_INFO[manifest.kind].label} pack, not a ${PACK_KIND_INFO[options.expectKind].label} pack.`, "wrong-kind");

  const files = new Map<string, { bytes: Uint8Array; contentType: string | null }>();
  let total = 0;
  for (const entry of manifest.files) {
    if (!keyAllowed(manifest.kind, entry.key)) throw new PackError(`The pack holds a file for ${entry.key.slice(0, 120)}, which a ${PACK_KIND_INFO[manifest.kind].label} pack may not hold. Nothing was imported.`, "unsafe");
    if (files.has(entry.key)) throw new PackError(`The pack lists ${entry.key.slice(0, 120)} twice.`, "unsafe");
    const bytes = entries[entry.path];
    if (!bytes) throw new PackError(`The pack lists ${entry.path} but does not contain it.`, "tampered");
    if (bytes.byteLength !== entry.size) throw new PackError(`${entry.path} is ${bytes.byteLength} bytes and the pack says ${entry.size}: the file was cut short or changed.`, "tampered");
    if ((await sha256Hex(bytes)) !== entry.sha256) throw new PackError(`${entry.path} (for ${entry.key.slice(0, 100)}) is not what the pack's author packed: its SHA-256 does not match. Nothing was imported.`, "tampered");
    total += bytes.byteLength;
    files.set(entry.key, { bytes, contentType: entry.contentType });
  }
  return { manifest, files, bytes: total };
}

export interface ImportResult {
  kind: PackKind;
  files: number;
  bytes: number;
  /** Files that were already kept with the same bytes, and were left as they were. */
  unchanged: number;
}

/** Checks a pack and puts its files in the cache for its kind. A file already kept with other bytes is replaced: the pack's author hashed what they kept, and a lock made from this cache after the import covers it. */
export async function importPack(zip: Uint8Array, options: { storage?: WritableCacheStorage; expectKind?: PackKind; onProgress?: (done: number, total: number) => void } = {}): Promise<ImportResult> {
  const pack = await readPack(zip, { expectKind: options.expectKind });
  const storage = options.storage ?? (typeof caches !== "undefined" ? (caches as unknown as WritableCacheStorage) : null);
  if (!storage) throw new PackError("This browser has no Cache Storage to put a pack in (it needs a secure page).", "storage");
  const cache = await storage.open(PACK_KIND_INFO[pack.manifest.kind].cacheName);
  let unchanged = 0;
  let done = 0;
  try {
    for (const [key, file] of pack.files) {
      const kept = await cache.match(key);
      if (kept && (await sha256Hex(new Uint8Array(await kept.arrayBuffer()))) === (await sha256Hex(file.bytes))) unchanged++;
      else await cache.put(key, new Response(file.bytes as unknown as BodyInit, { status: 200, headers: file.contentType ? { "content-type": file.contentType } : undefined }));
      options.onProgress?.(++done, pack.files.size);
    }
  } catch (error) {
    throw new PackError(`The browser would not keep the files (${error instanceof Error ? error.message : String(error)}). Some of the pack may have been put in.`, "storage");
  }
  return { kind: pack.manifest.kind, files: pack.files.size, bytes: pack.bytes, unchanged };
}
