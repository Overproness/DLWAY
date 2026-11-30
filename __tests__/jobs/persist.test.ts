import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, vi } from "vitest";
import { resetStudioDbHandle } from "../../lib/idb/schema";
import type { Job } from "../../lib/jobs/types";

/** vi.resetModules() forks every module's instance, including jobStore.ts's own Zustand store —
 *  so the test must use the SAME freshly-imported useJobStore that persist.ts subscribes to
 *  internally, not the outer file's top-level import (a different store object after reset). */
async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  resetStudioDbHandle();
  vi.resetModules();
  const persist = await import("../../lib/jobs/persist");
  const { useJobStore } = await import("../../lib/jobs/jobStore");
  const { openStudioDb } = await import("../../lib/idb/schema");
  const idb = await import("../../lib/idb/db");
  useJobStore.setState({ jobs: {}, jobOrder: [] });
  return { ...persist, useJobStore, openStudioDb, idb };
}

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "j1",
    projectId: "p1",
    kind: "import",
    title: "a",
    state: "queued",
    priority: 0,
    progress: { unit: "steps", done: 0 },
    attempts: 0,
    logs: [],
    input: {},
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe("job persistence", () => {
  it("persists a new queued job to IDB after the debounce window", async () => {
    const { initJobPersistence, flushPendingJobWrites, useJobStore, openStudioDb, idb } = await fresh();
    const stop = await initJobPersistence("p1");

    useJobStore.getState().enqueue({ id: "j1", projectId: "p1", kind: "import", title: "a", input: {} });
    await flushPendingJobWrites();

    const db = await openStudioDb();
    const stored = await idb.get<Job>(db, "jobs", "j1");
    expect(stored?.title).toBe("a");
    expect(stored?.state).toBe("queued");
    stop();
  });

  it("does not persist a done job, removes it from IDB if it was there", async () => {
    const { initJobPersistence, flushPendingJobWrites, useJobStore, openStudioDb, idb } = await fresh();
    const stop = await initJobPersistence("p1");

    useJobStore.getState().enqueue({ id: "j1", projectId: "p1", kind: "import", title: "a", input: {} });
    await flushPendingJobWrites();
    useJobStore.getState().updateJob("j1", { state: "done" });
    await flushPendingJobWrites();

    const db = await openStudioDb();
    const stored = await idb.get<Job>(db, "jobs", "j1");
    expect(stored).toBeUndefined();
    stop();
  });

  it("persists a failed job (so a reload can offer retry)", async () => {
    const { initJobPersistence, flushPendingJobWrites, useJobStore, openStudioDb, idb } = await fresh();
    const stop = await initJobPersistence("p1");

    useJobStore.getState().enqueue({ id: "j1", projectId: "p1", kind: "import", title: "a", input: {} });
    useJobStore.getState().updateJob("j1", { state: "failed", error: { message: "boom", retryable: true } });
    await flushPendingJobWrites();

    const db = await openStudioDb();
    const stored = await idb.get<Job>(db, "jobs", "j1");
    expect(stored?.state).toBe("failed");
    stop();
  });

  it("on boot, demotes a job that was left 'running' to 'failed'+retryable and persists that demotion", async () => {
    const { initJobPersistence, flushPendingJobWrites, useJobStore, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    await idb.bulkPut(db, "jobs", [makeJob({ id: "j1", state: "running", attempts: 1 })]);

    const stop = await initJobPersistence("p1");
    const inMemory = useJobStore.getState().jobs["j1"];
    expect(inMemory.state).toBe("failed");
    expect(inMemory.error).toEqual({ message: "Interrupted by reload", retryable: true });

    await flushPendingJobWrites();
    const restored = await idb.get<Job>(db, "jobs", "j1");
    expect(restored?.state).toBe("failed");
    stop();
  });

  it("on boot, fails a queued or running pipeline step for good instead of re-running it outside its run", async () => {
    const { initJobPersistence, useJobStore, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    await idb.bulkPut(db, "jobs", [
      makeJob({ id: "step-queued", kind: "pipelineStep", state: "queued" }),
      makeJob({ id: "step-running", kind: "pipelineStep", state: "running", attempts: 1 }),
      makeJob({ id: "import-queued", kind: "import", state: "queued" }),
    ]);

    const stop = await initJobPersistence("p1");
    const jobs = useJobStore.getState().jobs;
    for (const id of ["step-queued", "step-running"]) {
      expect(jobs[id].state).toBe("failed");
      expect(jobs[id].error).toEqual({ message: "Interrupted by reload", retryable: false });
    }
    expect(jobs["import-queued"].state).toBe("queued"); // other kinds still resume
    stop();
  });

  it("on boot, an explanation or search that was running is interrupted for good: its rows were in the page that closed", async () => {
    const { initJobPersistence, useJobStore, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    await idb.bulkPut(db, "jobs", [
      makeJob({ id: "tune-running", kind: "tune", state: "running", attempts: 1, pausable: true, pause: "paused" }),
      makeJob({ id: "explain-queued", kind: "explain", state: "queued" }),
    ]);

    const stop = await initJobPersistence("p1");
    const jobs = useJobStore.getState().jobs;
    for (const id of ["tune-running", "explain-queued"]) {
      expect(jobs[id].state).toBe("failed");
      expect(jobs[id].error?.retryable).toBe(false);
      expect(jobs[id].error?.message).toMatch(/Interrupted by reload/);
      expect(jobs[id].pause).toBeUndefined();
    }
    stop();
  });

  it("only loads jobs for the requested project", async () => {
    const { initJobPersistence, useJobStore, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    await idb.bulkPut(db, "jobs", [
      makeJob({ id: "mine", projectId: "p1" }),
      makeJob({ id: "other", projectId: "p2" }),
    ]);

    const stop = await initJobPersistence("p1");
    expect(useJobStore.getState().jobs["mine"]).toBeDefined();
    expect(useJobStore.getState().jobs["other"]).toBeUndefined();
    stop();
  });

  it("in-memory jobs from the current session are not clobbered by hydration", async () => {
    const { initJobPersistence, useJobStore, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    await idb.bulkPut(db, "jobs", [makeJob({ id: "j1", title: "stale from idb" })]);

    useJobStore.getState().enqueue({ id: "j1", projectId: "p1", kind: "import", title: "fresh in memory", input: {} });
    const stop = await initJobPersistence("p1");
    expect(useJobStore.getState().jobs["j1"].title).toBe("fresh in memory");
    stop();
  });

  it("stop() from initJobPersistence unsubscribes, further store changes are not persisted", async () => {
    const { initJobPersistence, flushPendingJobWrites, useJobStore, openStudioDb, idb } = await fresh();
    const stop = await initJobPersistence("p1");
    stop();

    useJobStore.getState().enqueue({ id: "j1", projectId: "p1", kind: "import", title: "a", input: {} });
    await flushPendingJobWrites();

    const db = await openStudioDb();
    const stored = await idb.get<Job>(db, "jobs", "j1");
    expect(stored).toBeUndefined();
  });

  it("getAllByIndex by_project_state range covers every state for the project", async () => {
    const { initJobPersistence, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    await idb.bulkPut(db, "jobs", [
      makeJob({ id: "q", state: "queued" }),
      makeJob({ id: "f", state: "failed" }),
    ]);
    const stop = await initJobPersistence("p1");
    const all = await idb.getAllByIndex<Job>(db, "jobs", "by_project_state", IDBKeyRange.bound(["p1", ""], ["p1", "￿"]));
    expect(all.map((j) => j.id).sort()).toEqual(["f", "q"]);
    stop();
  });
});

describe("a download after a reload", () => {
  const kaggle = { kaggleImport: true, ownerSlug: "tongpython", datasetSlug: "cat-and-dog" };

  it("is held, not failed, and says that Resume carries on from the last whole part", async () => {
    const { initJobPersistence, flushPendingJobWrites, useJobStore, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    await idb.put(db, "jobs", makeJob({ id: "k", state: "running", input: kaggle, progress: { unit: "bytes", done: 70, total: 100 } }));
    await idb.put(db, "jobs", makeJob({ id: "h", state: "queued", input: { hfImport: true, mode: "import" } }));
    await idb.put(db, "jobs", makeJob({ id: "f", state: "running", input: { file: "x" } }));
    const stop = await initJobPersistence("p1");
    const jobs = useJobStore.getState().jobs;
    expect(jobs.k).toMatchObject({ state: "queued", pause: "paused", error: undefined });
    expect(jobs.k.logs.at(-1)?.message).toMatch(/Resume carries on from the last whole part/);
    expect(jobs.h).toMatchObject({ state: "queued", pause: "paused" });
    // Anything else that was running is still failed with a Retry, as before.
    expect(jobs.f).toMatchObject({ state: "failed", error: { message: "Interrupted by reload", retryable: true } });
    await flushPendingJobWrites();
    expect((await idb.get<Job>(db, "jobs", "k"))?.pause).toBe("paused");
    stop();
  });

  it("stays held across another reload without a second note", async () => {
    const { initJobPersistence, useJobStore, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    const note = { timestamp: 1, level: "info" as const, message: "Held when the page was reloaded." };
    await idb.put(db, "jobs", makeJob({ id: "k", state: "queued", pause: "paused", input: kaggle, logs: [note] }));
    const stop = await initJobPersistence("p1");
    expect(useJobStore.getState().jobs.k.logs).toHaveLength(1);
    stop();
  });

  it("does not hold a Hugging Face link that reads in place, which downloads nothing", async () => {
    const { initJobPersistence, useJobStore, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    await idb.put(db, "jobs", makeJob({ id: "live", state: "running", input: { hfImport: true, mode: "live" } }));
    const stop = await initJobPersistence("p1");
    expect(useJobStore.getState().jobs.live.state).toBe("failed");
    stop();
  });
});

describe("what is kept", () => {
  it("keeps a job whose input is plain data, and not one that holds a file or a function", async () => {
    const { isPersistableJob } = await fresh();
    expect(isPersistableJob({ input: { hfImport: true, files: [{ path: "a.parquet", size: 3 }] } })).toBe(true);
    expect(isPersistableJob({ input: { file: new Blob(["x"]) } })).toBe(false);
    expect(isPersistableJob({ input: { mediaBatch: true, sources: [{ read: () => null }] } })).toBe(false);
    expect(isPersistableJob({ input: { text: "x".repeat(600 * 1024) } })).toBe(false);
  });

  it("does not write a job it cannot keep, and keeps the others written with it", async () => {
    const { initJobPersistence, flushPendingJobWrites, useJobStore, openStudioDb, idb } = await fresh();
    const stop = await initJobPersistence("p1");
    useJobStore.getState().enqueue({ id: "plain", projectId: "p1", kind: "profile", title: "a", input: { datasetId: "d" } });
    useJobStore.getState().enqueue({ id: "with-file", projectId: "p1", kind: "import", title: "b", input: { file: new Blob(["x"]) } });
    await flushPendingJobWrites();
    const db = await openStudioDb();
    expect((await idb.get<Job>(db, "jobs", "plain"))?.state).toBe("queued");
    expect(await idb.get<Job>(db, "jobs", "with-file")).toBeUndefined();
    stop();
  });

  it("holds a queued job whose screen has not registered what runs it, instead of letting it fail for want of it", async () => {
    const { initJobPersistence, useJobStore, openStudioDb, idb } = await fresh();
    const db = await openStudioDb();
    await idb.bulkPut(db, "jobs", [makeJob({ id: "q", kind: "import", state: "queued", input: { bucketImport: true, mode: "import" } })]);
    const stop = await initJobPersistence("p1");
    expect(useJobStore.getState().jobs.q).toMatchObject({ state: "queued", pause: "paused" });
    stop();
  });
});
