// What the rest of this browser's storage is made of, so "everything else" is not one lump the person has to take on trust.
//
// The browser reports one number for the whole site. A project's own report (scan.ts) accounts for what the project holds; this adds what lives outside any project:
//   • downloads kept in pieces for resuming (the zip of a dataset that was imported is one of these until it is cleared),
//   • training checkpoints kept in this browser,
//   • the files of the other projects in this browser.
// Whatever is left of the browser's number after all of those, and the downloaded models, is the app's own files and databases.

import { getAll as idbGetAll } from "@/lib/idb/db";
import { openStudioDb } from "@/lib/idb/schema";
import { BROWSER_CHECKPOINT_DIR } from "@/lib/ml/browserCheckpoints";
import { listKeptDownloads, type KeptDownload, type KeptDownloadDeps } from "@/lib/net/downloads/kept";

export interface BrowserBreakdown {
  downloads: KeptDownload[];
  downloadBytes: number;
  /** Training checkpoints kept in this browser, all projects. */
  checkpointBytes: number;
  /** The files of every project other than the one on screen. */
  otherProjectBytes: number;
}

async function directoryBytes(directory: FileSystemDirectoryHandle, depth = 0): Promise<number> {
  let bytes = 0;
  for await (const [, handle] of directory as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    try {
      if (handle.kind === "file") bytes += (await (handle as FileSystemFileHandle).getFile()).size;
      else if (depth < 4) bytes += await directoryBytes(handle as FileSystemDirectoryHandle, depth + 1);
    } catch {
      // something that went while this ran
    }
  }
  return bytes;
}

async function checkpointBytes(): Promise<number> {
  try {
    if (typeof navigator === "undefined" || typeof navigator.storage?.getDirectory !== "function") return 0;
    const root = await navigator.storage.getDirectory();
    return await directoryBytes(await root.getDirectoryHandle(BROWSER_CHECKPOINT_DIR, { create: false }));
  } catch {
    return 0; // none were ever kept
  }
}

async function otherProjectBytes(projectId: string): Promise<number> {
  try {
    const db = await openStudioDb();
    const rows = await idbGetAll<{ projectId?: string; size?: number; legacy?: boolean }>(db, "blobs");
    return rows.filter((row) => row.projectId !== projectId && !row.legacy).reduce((sum, row) => sum + (row.size ?? 0), 0);
  } catch {
    return 0;
  }
}

export async function scanBrowserBreakdown(projectId: string, deps: KeptDownloadDeps = {}): Promise<BrowserBreakdown> {
  const [downloads, checkpoints, others] = await Promise.all([listKeptDownloads(deps).catch(() => [] as KeptDownload[]), checkpointBytes(), otherProjectBytes(projectId)]);
  return { downloads, downloadBytes: downloads.reduce((sum, d) => sum + d.bytes, 0), checkpointBytes: checkpoints, otherProjectBytes: others };
}

export interface BrowserPart {
  id: "project" | "otherProjects" | "downloads" | "checkpoints" | "models" | "app";
  label: string;
  bytes: number;
  /** A line saying what it is, or what to do about it. */
  note: string;
}

/** The parts the browser's number is made of, largest first, and the remainder as "the app itself". */
export function browserParts(input: { usageBytes: number; projectBytes: number; modelBytes: number; breakdown: BrowserBreakdown | null }): BrowserPart[] {
  const { breakdown } = input;
  const known = input.projectBytes + input.modelBytes + (breakdown ? breakdown.downloadBytes + breakdown.checkpointBytes + breakdown.otherProjectBytes : 0);
  const parts: BrowserPart[] = [
    { id: "project", label: "This project", bytes: input.projectBytes, note: "Its datasets, models and runs, listed below." },
    { id: "models", label: "Downloaded models", bytes: input.modelBytes, note: "Kept for the whole browser; listed further down." },
  ];
  if (breakdown) {
    parts.push(
      { id: "downloads", label: "Downloads kept in pieces", bytes: breakdown.downloadBytes, note: "What was downloaded before it was imported, for carrying on after a drop. Delete what you do not need." },
      { id: "checkpoints", label: "Training checkpoints", bytes: breakdown.checkpointBytes, note: "Saved by training runs in this browser so a closed tab costs one epoch. Managed in Training." },
      { id: "otherProjects", label: "Other projects", bytes: breakdown.otherProjectBytes, note: "Their files. Pick one in the project list above to see and delete them." },
    );
  }
  parts.push({ id: "app", label: "The app, its databases and caches", bytes: Math.max(0, input.usageBytes - known), note: "What is left of the browser's total after the rest: the app's own files, and the records of every project." });
  return parts.sort((a, b) => b.bytes - a.bytes);
}
