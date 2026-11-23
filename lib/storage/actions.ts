// What deleting from the storage manager does. The manager never deletes a file itself: it asks the module that owns the item to
// delete it through that module's own safe function, then lets go of the files that nothing in the project names any more, and
// reports what the project's file store gave back, measured before and after.
//
// Deleting is for the open project only. The dataset store, the research module and the pipelines all work on the project that is
// open (research also needs the write lock), so another project's storage can be looked at here and not changed.

import { clearBlobReferences, gcProject } from "@/lib/dataHub/storage/opfs";
import { getActiveProjectId, sweepOrphanedBlobs } from "@/lib/project-store";
import { getStorageProvider } from "./providers";
import { gatherItems, projectFileBytes } from "./scan";
import type { DeletionPlan, DeletionResult, StorageActionId, StorageItem } from "./types";

export async function describeDeletion(projectId: string, item: StorageItem, action: StorageActionId = "delete"): Promise<DeletionPlan> {
  const plan: DeletionPlan = { item, frees: item.frees, usedBy: [], refusal: null, note: null };
  if (item.viewOnly) return { ...plan, refusal: item.viewOnly };
  if (!item.actions.includes(action)) return { ...plan, refusal: "That cannot be done to this item." };
  if (getActiveProjectId() !== projectId) return { ...plan, refusal: "Open this project to delete from it. Another project's storage can be looked at here but not changed." };
  const provider = getStorageProvider(item.providerId);
  if (!provider) return { ...plan, refusal: "The module that owns this item is not available." };
  const extra = (await provider.describeDelete?.(projectId, item, action)) ?? {};
  return { ...plan, frees: extra.frees ?? item.frees, usedBy: extra.usedBy ?? [], refusal: extra.refusal ?? null, note: extra.note ?? null };
}

/** Lets go of the files `candidates` that no item in the project names now, and sweeps. Returns the bytes the flat store gave
 *  back (the project's own files are measured by the caller). */
async function reclaim(projectId: string, candidates: string[]): Promise<number> {
  const { items } = await gatherItems(projectId);
  const stillNamed = new Set<string>();
  for (const item of items) for (const hash of item.hashes) stillNamed.add(hash);
  const gone = candidates.filter((hash) => !stillNamed.has(hash));
  for (const hash of gone) await clearBlobReferences(projectId, hash).catch(() => {});
  if (gone.length > 0) await gcProject(projectId).catch(() => {});
  // A file under the flat store's key is shared by every project, so only its own sweep, which looks at all of them, may remove it.
  if (gone.some((hash) => hash.startsWith("legacy-"))) {
    const swept = await sweepOrphanedBlobs().catch(() => null);
    return swept?.freedBytes ?? 0;
  }
  return 0;
}

export async function deleteStorageItem(projectId: string, item: StorageItem, action: StorageActionId = "delete"): Promise<DeletionResult> {
  const plan = await describeDeletion(projectId, item, action);
  if (plan.refusal) return { ok: false, freedBytes: 0, message: plan.refusal };
  const provider = getStorageProvider(item.providerId)!;
  const before = await projectFileBytes(projectId);
  try {
    await provider.deleteItem(projectId, item, action);
  } catch (error) {
    return { ok: false, freedBytes: 0, message: error instanceof Error ? error.message : String(error) };
  }
  const flatFreed = await reclaim(projectId, item.hashes);
  const after = await projectFileBytes(projectId);
  return { ok: true, freedBytes: Math.max(0, before - after) + flatFreed };
}

export interface CleanUpResult {
  removed: number;
  freedBytes: number;
  failed: number;
}

/** Removes the files nothing names any more, by hand: the open project's own unreferenced files, then the old shared store's files that no dataset in
 *  any saved project references. A delete already does this for what it deleted; this is for the files a past fault left behind, which no delete can
 *  find because the reference to them was lost first. It never touches a file something still uses. */
export async function cleanUpUnusedFiles(projectId: string): Promise<CleanUpResult> {
  if (getActiveProjectId() !== projectId) throw new Error("Open this project to clean it up. Another project's storage can be looked at here but not changed.");
  const own = await gcProject(projectId);
  const shared = await sweepOrphanedBlobs();
  return { removed: own.deletedKeys.length + shared.deletedKeys.length, freedBytes: own.freedBytes + shared.freedBytes, failed: own.failedKeys.length + shared.failedKeys.length };
}

/** Deletes several items in turn, stopping at the first that cannot be, and adds up what was given back. */
export async function deleteStorageItems(projectId: string, items: StorageItem[], action: StorageActionId = "delete"): Promise<DeletionResult & { deleted: number }> {
  let freedBytes = 0;
  let deleted = 0;
  for (const item of items) {
    const result = await deleteStorageItem(projectId, item, action);
    if (!result.ok) return { ok: false, freedBytes, deleted, message: result.message };
    freedBytes += result.freedBytes;
    deleted++;
  }
  return { ok: true, freedBytes, deleted };
}
