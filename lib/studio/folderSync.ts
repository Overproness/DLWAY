// Keeps the Explorer in step with a project folder on disk. The browser tells a page nothing when another program adds, changes or
// deletes a file, so the folder is listed again (when the window gets focus, and every few seconds while it is in view) and the
// listing is compared with what the editor holds. Only names, sizes and times are read for the comparison; a file's text is read
// only when it is new or has changed. Nothing the person is editing is ever replaced or removed.

import { sortTreeItems, type FileContentsMap, type FileItem } from "@/components/studio/explorer/files";
import { guessLanguage } from "@/components/studio/explorer/files";

/** Names the Explorer never shows from a folder (the same as when the folder is opened). */
export function skippedName(name: string): boolean {
  return name.startsWith(".") || name === "node_modules" || name === "__pycache__";
}

export interface DiskFile {
  path: string;
  /** Changes whenever the file does: its size and the time it was last written. */
  stamp: string;
  file: File;
}

export interface DiskListing {
  files: DiskFile[];
  folders: string[];
}

export const stampOf = (file: { size: number; lastModified: number }): string => `${file.size}:${file.lastModified}`;

/** The most entries a listing reads, so a folder that holds a whole disk cannot stall the page. */
export const LISTING_CAP = 20_000;

interface DirectoryLike {
  entries(): AsyncIterable<[string, { kind: "file" | "directory"; getFile?: () => Promise<File> }]>;
}

/** Every file and folder under `dir`, with each file's stamp. Throws when the folder can no longer be read. */
export async function listFolder(dir: DirectoryLike, base = "", out: DiskListing = { files: [], folders: [] }): Promise<DiskListing> {
  for await (const [name, handle] of dir.entries()) {
    if (skippedName(name)) continue;
    if (out.files.length + out.folders.length >= LISTING_CAP) break;
    const path = base ? `${base}/${name}` : name;
    if (handle.kind === "file") {
      const file = await (handle as { getFile: () => Promise<File> }).getFile();
      out.files.push({ path, stamp: stampOf(file), file });
    } else {
      out.folders.push(path);
      await listFolder(handle as unknown as DirectoryLike, path, out);
    }
  }
  return out;
}

/** The Explorer's tree for a listing, folders first, as when a folder is opened. `notes` labels files the editor does not load. */
export function treeFromListing(listing: { files: { path: string }[]; folders: string[] }, notes: ReadonlyMap<string, string>): FileItem[] {
  const root: FileItem[] = [];
  const folders = new Map<string, FileItem>();
  const childrenOf = (folder: string): FileItem[] => (folder ? ensureFolder(folder).children! : root);
  function ensureFolder(path: string): FileItem {
    let item = folders.get(path);
    if (item) return item;
    item = { name: path, type: "folder", children: [] };
    folders.set(path, item);
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    childrenOf(parent).push(item);
    return item;
  }
  for (const folder of listing.folders) ensureFolder(folder);
  for (const { path } of listing.files) {
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const name = path.slice(parent ? parent.length + 1 : 0);
    const note = notes.get(path);
    childrenOf(parent).push({ name: path, type: "file", language: guessLanguage(name), ...(note ? { note } : null) });
  }
  const sortDeep = (items: FileItem[]): FileItem[] => sortTreeItems(items).map((item) => (item.children ? { ...item, children: sortDeep(item.children) } : item));
  return sortDeep(root);
}

export interface SyncPlan {
  /** Files to read: new on disk, or changed since they were last read. */
  read: string[];
  /** Files gone from disk that the editor holds without unsaved changes: they go. */
  removed: string[];
  /** Files gone from disk (or never written) that hold unsaved changes: they stay, as unsaved. */
  keep: string[];
  /** Folders added or removed on disk. */
  foldersChanged: boolean;
}

/** What a listing means for the editor. Pure, so it is tested without a disk. */
export function planFolderSync(input: {
  listing: { files: { path: string; stamp: string }[]; folders: string[] };
  /** The stamp of each file when it was last read. */
  stamps: ReadonlyMap<string, string>;
  contents: FileContentsMap;
  originals: FileContentsMap;
  /** Files in the tree that the editor does not load (binary or too large). */
  skipped: ReadonlySet<string>;
  /** Folders in the tree now. */
  folders: readonly string[];
}): SyncPlan {
  const { listing, stamps, contents, originals, skipped } = input;
  const onDisk = new Set(listing.files.map((f) => f.path));
  const read = listing.files.filter((f) => stamps.get(f.path) !== f.stamp).map((f) => f.path);
  const removed: string[] = [];
  const keep: string[] = [];
  for (const path of new Set([...Object.keys(contents), ...skipped])) {
    if (onDisk.has(path)) continue;
    if (path in contents && contents[path] !== originals[path]) keep.push(path);
    else removed.push(path);
  }
  const before = new Set(input.folders);
  const after = new Set(listing.folders);
  const foldersChanged = before.size !== after.size || [...after].some((f) => !before.has(f));
  return { read, removed, keep, foldersChanged };
}
