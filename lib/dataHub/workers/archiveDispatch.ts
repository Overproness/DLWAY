import { extractZip, extractGzip } from "../parse/archive";
import { readTar } from "../parse/tar";
import type { ArchiveEntryResult } from "./protocol";

/** Pure dispatch table — the worker entry is just a thin postMessage wrapper around this. */
export async function dispatchArchiveExtract(
  formatId: string,
  buffer: Uint8Array,
  fileName: string,
): Promise<ArchiveEntryResult> {
  if (formatId === "zip") {
    const entries = await extractZip(buffer);
    return { kind: "archive", entries };
  }
  if (formatId === "gzip") {
    const entry = extractGzip(buffer, fileName);
    return { kind: "archive", entries: [entry] };
  }
  if (formatId === "tar") {
    const entries = readTar(buffer).map((e) => ({ path: e.name, data: e.data }));
    return { kind: "archive", entries };
  }
  throw new Error(`Unsupported format for archive worker: "${formatId}"`);
}
