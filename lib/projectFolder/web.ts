// The Web Studio's side of the folder records (./records.ts): written while a project has a folder, loaded when a folder
// that carries them is opened. The Desktop has its own side (it keeps its records in the folder already).
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { flushPendingProjectWrites, reloadProjectFromDb } from "@/lib/project-store";
import { browserBlobs, loadFolderRecords, writeFolderRecords, type LoadResult, type WriteResult } from "./records";

// One at a time: a write that overlapped a load could write half of what is being replaced.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

export function saveFolderRecords(root: FileSystemDirectoryHandle, projectId: string): Promise<WriteResult> {
  return inTurn(async () => {
    await flushPendingProjectWrites();
    return writeFolderRecords(root, projectId, "web", { appBlobs: browserBlobs });
  });
}

const QUIET_MS = 1000;
const LONGEST_MS = 10_000;
const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; since: number }>();

/** Saves a moment after the last change, so a burst of edits is written once; a burst that never pauses is still saved. */
export function scheduleFolderRecords(root: FileSystemDirectoryHandle, projectId: string, done: (result: WriteResult) => void, failed: (error: unknown) => void): void {
  const pending = waiting.get(projectId);
  clearTimeout(pending?.timer);
  const since = pending?.since ?? Date.now();
  const timer = setTimeout(
    () => {
      waiting.delete(projectId);
      saveFolderRecords(root, projectId).then(done, failed);
    },
    Math.max(0, Math.min(QUIET_MS, since + LONGEST_MS - Date.now())),
  );
  waiting.set(projectId, { timer, since });
}

export function openFolderRecords(root: FileSystemDirectoryHandle, options: { keepLocalChanges: boolean; only?: string }): Promise<LoadResult> {
  return inTurn(async () => {
    await flushPendingProjectWrites();
    const result = await loadFolderRecords(root, { appBlobs: browserBlobs, ...options });
    if (result.status === "loaded") {
      await reloadProjectFromDb(result.projectId);
      const datasets = useDatasetStore.getState();
      if (datasets.projectId === result.projectId) await datasets.load(result.projectId);
    }
    return result;
  });
}
