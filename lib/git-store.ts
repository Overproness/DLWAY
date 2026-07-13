// Reactive git state — a tiny module-level pub/sub store, mirroring the
// Set<Listener> shape used by lib/workspace-store.ts.
//
// lib/git-service.ts is pull-only (repoExists/getBranches/getStatuses are
// plain async functions with no change notification). This wraps them so
// StatusBar and SourceControlView can share one polling/refresh cycle
// instead of each running its own independent one against the same
// IndexedDB-backed repo.

import {
  repoExists,
  getBranches,
  getStatuses,
  type GitBranchInfo,
  type GitFileStatus,
} from "@/lib/git-service";
import { subscribeWorkspace } from "@/lib/workspace-store";

export interface GitSnapshot {
  hasRepo: boolean | null;
  branch: GitBranchInfo;
  statuses: GitFileStatus[];
}

type Listener = (snap: GitSnapshot) => void;

let snapshot: GitSnapshot = {
  hasRepo: null,
  branch: { current: "main", local: [], remote: [] },
  statuses: [],
};

const listeners = new Set<Listener>();

export function getGitState(): GitSnapshot {
  return snapshot;
}

export function subscribeGitState(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function publish(next: GitSnapshot) {
  snapshot = next;
  listeners.forEach((l) => l(snapshot));
}

/** Immediate (non-debounced) refresh — call after a user action (stage/commit/
 * checkout/push/pull) so feedback doesn't wait on the debounced workspace signal. */
export async function refreshGitState(): Promise<void> {
  try {
    const exists = await repoExists();
    if (!exists) {
      publish({ ...snapshot, hasRepo: false });
      return;
    }
    const [branch, statuses] = await Promise.all([getBranches(), getStatuses()]);
    publish({ hasRepo: true, branch, statuses });
  } catch (e) {
    console.error("git state refresh failed:", e);
  }
}

let started = false;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void refreshGitState();
  }, 1200);
}

/**
 * Lazily starts the store: an immediate refresh plus a debounced re-refresh
 * on every workspace change (same 1200ms debounce SourceControlView used to
 * run locally). Must only be called from a mounted consumer's effect, never
 * at module-import time — isomorphic-git touches IndexedDB on first use,
 * which doesn't exist during SSR.
 */
export function ensureGitStoreStarted(): void {
  if (started) return;
  started = true;
  void refreshGitState();
  subscribeWorkspace(() => scheduleRefresh());
}
