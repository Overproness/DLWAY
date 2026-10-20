"use client";

import { getAllByIndex, bulkPut, del } from "@/lib/idb/db";
import { openStudioDb } from "@/lib/idb/schema";
import { useJobStore } from "./jobStore";
import { LIVE_WORK_KINDS, type Job } from "./types";

const PERSISTED_STATES = new Set<Job["state"]>(["queued", "running", "failed"]);
const DEBOUNCE_MS = 500;

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
const pendingIds = new Set<string>();
let writeChain: Promise<void> = Promise.resolve();

function scheduleFlush(): void {
  if (debounceTimer) return;
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void flush();
  }, DEBOUNCE_MS);
}

async function flush(): Promise<void> {
  const ids = [...pendingIds];
  pendingIds.clear();
  if (ids.length === 0) return;
  writeChain = writeChain.then(async () => {
    const db = await openStudioDb();
    const state = useJobStore.getState();
    const toPut: Job[] = [];
    const toDelete: string[] = [];
    for (const id of ids) {
      const job = state.jobs[id];
      // Agent recovery needs terminal receipts even if the tab closes before its next step save.
      if (job && (PERSISTED_STATES.has(job.state) || job.id.startsWith("studio-agent:"))) toPut.push(job);
      else toDelete.push(id);
    }
    if (toPut.length > 0) await bulkPut(db, "jobs", toPut);
    for (const id of toDelete) await del(db, "jobs", id).catch(() => {});
  });
  await writeChain;
}

/** Test/boot-flush hook — forces any pending debounced write to complete now. */
export async function flushPendingJobWrites(): Promise<void> {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  await flush();
}

/** Loads this project's persisted (queued/running/failed) jobs from IDB, demotes any that were
 *  "running" to "failed"+retryable (a mid-worker job can't be resumed — pretending otherwise is
 *  worse than an honest retry button), merges them into the store, then subscribes to persist
 *  future changes. Returns an unsubscribe function. */
export async function initJobPersistence(projectId: string): Promise<() => void> {
  const db = await openStudioDb();
  const range = IDBKeyRange.bound([projectId, ""], [projectId, "￿"]);
  const stored = await getAllByIndex<Job>(db, "jobs", "by_project_state", range);

  const now = Date.now();
  const recovered = stored.map((job) => {
    // A pipeline step is never resumed or re-run outside the run that scheduled it: that run is
    // marked interrupted at boot (pipelines/runtime/recovery.ts), and re-running the step alone
    // would publish outputs nothing accounts for.
    if (job.kind === "pipelineStep" && (job.state === "running" || job.state === "queued")) {
      return { ...job, state: "failed" as const, error: { message: "Interrupted by reload", retryable: false }, updatedAt: now };
    }
    // A search or an explanation lives in the page that started it: nothing is left to run again, so it is shown as interrupted and started afresh (a search is continued from its saved trials).
    if (LIVE_WORK_KINDS.has(job.kind) && (job.state === "running" || job.state === "queued")) {
      return { ...job, state: "failed" as const, pause: undefined, error: { message: "Interrupted by reload. Start it again from its screen; a search is continued from the trials it saved.", retryable: false }, updatedAt: now };
    }
    return job.state === "running"
      ? { ...job, state: "failed" as const, error: { message: "Interrupted by reload", retryable: true }, updatedAt: now }
      : job;
  });
  useJobStore.getState().hydrate(recovered);
  const recoveredIds = recovered.filter((j) => j.state === "failed").map((j) => j.id);
  if (recoveredIds.length > 0) {
    // The demotion itself is a state change that must be persisted, not just held in memory.
    for (const id of recoveredIds) pendingIds.add(id);
    scheduleFlush();
  }

  return useJobStore.subscribe((state, prevState) => {
    if (state.jobs === prevState.jobs) return;
    for (const id of state.jobOrder) {
      if (state.jobs[id] !== prevState.jobs[id]) pendingIds.add(id);
    }
    for (const id of prevState.jobOrder) {
      if (!(id in state.jobs)) pendingIds.add(id); // removed — needs a delete, not a put
    }
    if (pendingIds.size > 0) scheduleFlush();
  });
}
