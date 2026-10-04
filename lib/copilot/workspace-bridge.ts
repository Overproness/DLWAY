import { applyFileChanges, subscribeWorkspace } from "@/lib/workspace-store";

const APPLY_TIMEOUT_MS = 5000;

/**
 * applyFileChanges() is fire-and-forget (a window event CodeEditor handles
 * asynchronously, including disk writes). Tool execution needs to know the
 * change actually landed in the shared workspace snapshot before the next
 * tool call reads it back — this waits for that via the existing pub/sub
 * rather than trusting a fixed delay.
 */
export function applyWorkspaceChangesAsync(files: Record<string, string>, deletions: string[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };

    const unsubscribe = subscribeWorkspace((snap) => {
      const applied =
        Object.entries(files).every(([p, c]) => snap.files[p] === c) &&
        deletions.every((p) => snap.files[p] === undefined);
      if (applied) finish();
    });

    const timer = setTimeout(() => { if (settled) return; settled = true; unsubscribe(); reject(new Error("Workspace changes were not acknowledged before timeout.")); }, APPLY_TIMEOUT_MS);
    applyFileChanges(files, deletions);
  });
}
