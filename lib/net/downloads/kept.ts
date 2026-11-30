// The downloads this browser is holding, for the Storage view.
//
// A download is fetched in pieces into the browser's private file storage (sink.ts) and the file is handed on from there; the pieces are removed when whoever asked for the file
// is done with it (`forgetDownload`), or a day after a finished download, or a week after a stopped one, the next time a download starts. Until then they take real space that
// the project's own numbers do not include (they are not in any project), which is how a 220 MB archive that had been unpacked and deleted could still be sitting in the browser.
// This lists them with their size and says what each was, so the person can see them and delete them.

import { forgetDownload } from "./fetchFile";
import { PARTS_DIR, safeId } from "./sink";
import { idbDownloadStore } from "./store";
import type { DownloadRecord, DownloadStatus, DownloadStore } from "./types";

export interface KeptDownload {
  /** What `forgetDownload` takes: the download's id, or the directory's name when no record of it is left. */
  id: string;
  /** What it was, in words ("Kaggle: owner/dataset"). */
  label: string;
  /** Bytes on disk. */
  bytes: number;
  /** How many pieces. */
  files: number;
  /** The whole file's size, when the server said. */
  total: number | null;
  /** Null when there is no record of the download (its pieces are left over). */
  status: DownloadStatus | null;
  /** Milliseconds since 1970 it last moved, or null with no record. */
  updatedAt: number | null;
  /** It is moving right now (in this tab or another): it cannot be deleted from here. */
  active: boolean;
}

/** A download that was written to in the last couple of minutes is a download that is running. */
const ACTIVE_WITHIN_MS = 2 * 60 * 1000;
const RUNNING: ReadonlySet<DownloadStatus> = new Set(["queued", "downloading", "verifying", "waiting-for-network", "waiting-for-schedule"]);

/** What a download was, from the address it was fetched from. */
export function describeDownload(url: string): string {
  try {
    const parsed = new URL(url, "http://localhost");
    const owner = parsed.searchParams.get("ownerSlug");
    const slug = parsed.searchParams.get("datasetSlug");
    if (owner && slug) return `Kaggle: ${owner}/${slug}`;
    const tail = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).slice(-2).join("/"));
    const host = parsed.hostname === "localhost" ? "" : parsed.hostname.replace(/^www\./, "");
    return [host, tail].filter(Boolean).join(" · ") || "A download";
  } catch {
    return "A download";
  }
}

export interface KeptDownloadDeps {
  store?: DownloadStore;
  /** The directory the pieces are under; tests give their own. Null when this browser has none. */
  parts?: () => Promise<FileSystemDirectoryHandle | null>;
  now?: number;
}

async function defaultParts(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (typeof navigator === "undefined" || typeof navigator.storage?.getDirectory !== "function") return null;
    return await (await navigator.storage.getDirectory()).getDirectoryHandle(PARTS_DIR, { create: false });
  } catch {
    return null; // nothing has ever been downloaded here
  }
}

async function folderSize(directory: FileSystemDirectoryHandle): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  for await (const [, handle] of directory as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    if (handle.kind !== "file") continue;
    try {
      bytes += (await (handle as FileSystemFileHandle).getFile()).size;
      files++;
    } catch {
      // a piece that went while this ran
    }
  }
  return { bytes, files };
}

/** The downloads whose pieces are in this browser, largest first. */
export async function listKeptDownloads(deps: KeptDownloadDeps = {}): Promise<KeptDownload[]> {
  const parts = await (deps.parts ?? defaultParts)();
  if (!parts) return [];
  const now = deps.now ?? Date.now();
  let records: DownloadRecord[] = [];
  try {
    records = await (deps.store ?? idbDownloadStore()).list();
  } catch {
    // no record store here: the pieces are still listed, as left over
  }
  const byDirectory = new Map<string, DownloadRecord>();
  // A record's directory is its id made safe; the id is what `forgetDownload` takes, and a safe name made safe again is itself.
  for (const record of records) byDirectory.set(safeId(record.id), record);

  const found: KeptDownload[] = [];
  for await (const [name, handle] of parts as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    if (handle.kind !== "directory") continue;
    const size = await folderSize(handle as FileSystemDirectoryHandle);
    if (size.files === 0) continue;
    const record = byDirectory.get(name) ?? null;
    found.push({
      id: record?.id ?? name,
      label: record ? describeDownload(record.url) : "A download that was left behind",
      bytes: size.bytes,
      files: size.files,
      total: record?.total ?? null,
      status: record?.status ?? null,
      updatedAt: record?.updatedAt ?? null,
      active: !!record && RUNNING.has(record.status) && record.updatedAt >= now - ACTIVE_WITHIN_MS,
    });
  }
  return found.sort((a, b) => b.bytes - a.bytes);
}

/** Deletes a kept download's pieces and its record. Returns the bytes given back. */
export async function deleteKeptDownload(download: KeptDownload, deps: Pick<KeptDownloadDeps, "store"> = {}): Promise<number> {
  await forgetDownload(download.id, { store: deps.store });
  return download.bytes;
}
