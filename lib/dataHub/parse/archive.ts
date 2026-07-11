import { unzip, Gunzip } from "fflate";

export interface ExtractedEntry {
  path: string;
  data: Uint8Array;
}

export const MAX_ARCHIVE_TOTAL_BYTES = 500 * 1024 * 1024; // 500MB cumulative decompressed
export const MAX_ARCHIVE_ENTRIES = 10_000;

export class ArchiveLimitError extends Error {}

/** Streams the ZIP central directory to enforce caps before fully decompressing any entry that would exceed them. */
export function extractZip(
  buffer: Uint8Array,
  maxEntries: number = MAX_ARCHIVE_ENTRIES,
  maxTotalBytes: number = MAX_ARCHIVE_TOTAL_BYTES,
): Promise<ExtractedEntry[]> {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    let entryCount = 0;
    let limitHit = false;

    unzip(
      buffer,
      {
        filter(file) {
          if (file.name.endsWith("/")) return false; // directory entries
          if (limitHit) return false;
          entryCount++;
          totalBytes += file.originalSize;
          if (entryCount > maxEntries || totalBytes > maxTotalBytes) {
            limitHit = true;
            return false;
          }
          return true;
        },
      },
      (err, unzipped) => {
        if (err) {
          reject(err);
          return;
        }
        if (limitHit) {
          reject(
            new ArchiveLimitError(
              `Archive exceeds the import limit (${maxEntries.toLocaleString()} entries / ${Math.round(maxTotalBytes / (1024 * 1024))}MB decompressed). Extract it locally and import the files you need.`,
            ),
          );
          return;
        }
        resolve(Object.entries(unzipped).map(([path, data]) => ({ path, data })));
      },
    );
  });
}

/**
 * Streams the gunzip output so a small crafted "bomb" (e.g. a few KB that
 * inflates to many GB) is rejected once it crosses the cap, instead of first
 * fully materializing the decompressed data in memory and checking after.
 */
export function extractGzip(
  buffer: Uint8Array,
  originalName: string,
  maxBytes: number = MAX_ARCHIVE_TOTAL_BYTES,
): ExtractedEntry {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const gunzip = new Gunzip((chunk) => {
    total += chunk.length;
    if (total > maxBytes) {
      throw new ArchiveLimitError(
        `Decompressed file exceeds the import limit (${Math.round(maxBytes / (1024 * 1024))}MB).`,
      );
    }
    chunks.push(chunk);
  });
  gunzip.push(buffer, true);

  const data = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  const path = originalName.replace(/\.gz$/i, "") || "file";
  return { path, data };
}
