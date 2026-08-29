// Persists a project's FileSystemDirectoryHandle (from window.showDirectoryPicker()) across
// reloads. FileSystemHandle subclasses are structured-cloneable and IndexedDB-storable per
// spec — stored in the shared `kv` store rather than a dedicated object store since this is
// a single key/value pair per project, not something ever queried by anything but its id.
//
// Persisting the handle does NOT imply silent write access after a reload: the File System
// Access API generally requires a user gesture to re-grant permission once a page reloads.
// Callers must query/request permission themselves — see CodeEditor.tsx's reconnect flow.

import { get as idbGet, put as idbPut, del as idbDel } from "./db";
import { openStudioDb } from "./schema";

// TypeScript's bundled lib.dom.d.ts doesn't include the File System Access API's permission
// methods at all (still a WICG proposal, not yet folded into the DOM spec types) — every
// browser that implements showDirectoryPicker() has them, so a targeted type augmentation
// here is more precise than the `any` casts the rest of CodeEditor.tsx uses for FSA calls.
export type FileSystemPermissionState = "granted" | "denied" | "prompt";

export interface FileSystemHandlePermissions {
  queryPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<FileSystemPermissionState>;
  requestPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<FileSystemPermissionState>;
}

export type PermissionedDirectoryHandle = FileSystemDirectoryHandle & FileSystemHandlePermissions;

function kvKey(projectId: string): string {
  return `diskHandle:${projectId}`;
}

export async function putDiskHandle(projectId: string, handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openStudioDb();
  await idbPut(db, "kv", { key: kvKey(projectId), value: handle });
}

export async function getDiskHandle(projectId: string): Promise<FileSystemDirectoryHandle | null> {
  const db = await openStudioDb();
  const row = await idbGet<{ key: string; value: FileSystemDirectoryHandle }>(db, "kv", kvKey(projectId));
  return row?.value ?? null;
}

export async function deleteDiskHandle(projectId: string): Promise<void> {
  const db = await openStudioDb();
  await idbDel(db, "kv", kvKey(projectId));
}
