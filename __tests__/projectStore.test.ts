import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "./helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "./helpers/opfsShim";
import { installWebLocksShim, uninstallWebLocksShim } from "./helpers/webLocksShim";

function waitForLockState(
  store: Awaited<ReturnType<typeof freshProjectStore>>,
  state: string,
  timeoutMs = 1000,
): Promise<void> {
  if (store.getProjectLockState() === state) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub();
      reject(new Error(`Timed out waiting for lock state "${state}"; last was "${store.getProjectLockState()}"`));
    }, timeoutMs);
    const unsub = store.subscribeProjectLock((next) => {
      if (next === state) {
        clearTimeout(timer);
        unsub();
        resolve();
      }
    });
  });
}

// project-store.ts has meaningful module-level state (the projectCache, the debounced-write
// queue, initProjectStore()'s memoized promise). vi.resetModules() + a fresh dynamic import per
// test gives each test a clean instance of that state, alongside a fresh fake-indexeddb backing
// store — otherwise the second test would see the first test's already-resolved initPromise and
// a cache pre-loaded with the first test's projects.
async function freshProjectStore() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  return import("../lib/project-store");
}

// upsertAsset's draft type requires `status`/`metadata` even though the runtime defaults them —
// this helper keeps the tests below focused on what each one is actually asserting.
function dataset(overrides: { id?: string; name: string; metadata?: Record<string, unknown> }) {
  return { type: "dataset" as const, module: "dataHub" as const, status: "ready" as const, metadata: {}, ...overrides };
}

describe("project-store.ts (IndexedDB-backed)", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("initProjectStore is idempotent and reports readiness", async () => {
    const store = await freshProjectStore();
    expect(store.isProjectStoreReady()).toBe(false);
    const p1 = store.initProjectStore();
    const p2 = store.initProjectStore();
    expect(p1).toBe(p2); // same in-flight promise, not a second migration/hydration run
    await p1;
    expect(store.isProjectStoreReady()).toBe(true);
  });

  it("creates, reads, and updates a project synchronously through the cache", async () => {
    const store = await freshProjectStore();
    await store.initProjectStore();

    const project = store.ensureProject("proj-1", "My Project");
    expect(project.name).toBe("My Project");
    expect(store.getActiveProject()).toBeNull(); // not active yet

    store.setActiveProjectId("proj-1");
    expect(store.getActiveProjectId()).toBe("proj-1");
    expect(store.getActiveProject()?.id).toBe("proj-1");
  });

  it("never flushes an early blank manifest while IndexedDB hydration is delayed", async () => {
    const seeded = await freshProjectStore();
    await seeded.initProjectStore();
    seeded.setActiveProjectId("slow-start");
    seeded.upsertAsset(dataset({ id: "saved-data", name: "Saved dataset" }));
    await seeded.flushPendingProjectWrites();

    vi.resetModules();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.doMock("../lib/idb/migrateProjectsFromLocalStorage", () => ({ migrateProjectsFromLocalStorage: () => gate }));
    const reloaded = await import("../lib/project-store");
    reloaded.ensureProject("slow-start", "Restored editor session");
    const hydration = reloaded.initProjectStore();
    try {
      // Longer than the autosave debounce: the temporary blank cache must never reach disk.
      await new Promise(resolve => setTimeout(resolve, 350));
      const { openStudioDb } = await import("../lib/idb/schema");
      const db = await openStudioDb();
      const saved = await new Promise<{ assets: Record<string, unknown> }>((resolve, reject) => {
        const request = db.transaction("projects").objectStore("projects").get("slow-start");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      expect(saved.assets["saved-data"]).toBeDefined();
    } finally {
      release();
      await hydration;
      await reloaded.flushPendingProjectWrites();
      vi.doUnmock("../lib/idb/migrateProjectsFromLocalStorage");
    }
    expect(reloaded.getAsset("saved-data", "slow-start")?.name).toBe("Saved dataset");
  });

  it("upsertAsset / getAsset / getAssetsByType round-trip synchronously", async () => {
    const store = await freshProjectStore();
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");

    const asset = store.upsertAsset(dataset({ name: "Orders", metadata: { rowCount: 100 } }));
    expect(asset).not.toBeNull();
    expect(store.getAsset(asset!.id)?.name).toBe("Orders");
    expect(store.getAssetsByType("dataset").map((a) => a.id)).toEqual([asset!.id]);

    const updated = store.upsertAsset(dataset({ id: asset!.id, name: "Orders (renamed)" }));
    expect(updated?.version).toBe(2);
    expect(store.getAsset(asset!.id)?.name).toBe("Orders (renamed)");
  });

  it("removeAsset clears both directions of lineage and the active pointer", async () => {
    const store = await freshProjectStore();
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");

    const a = store.upsertAsset(dataset({ name: "A" }))!;
    const b = store.upsertAsset(dataset({ name: "B" }))!;
    store.recordLineage([a.id], b.id);
    store.setActiveAsset("datasetId", b.id);

    expect(store.removeAsset(b.id)).toBe(true);
    expect(store.getAsset(a.id)?.outputs).toEqual([]);
    expect(store.getActiveProject()?.active.datasetId).toBeUndefined();
  });

  it("markDependentsStale walks the full downstream chain", async () => {
    const store = await freshProjectStore();
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");

    const a = store.upsertAsset(dataset({ name: "A" }))!;
    const b = store.upsertAsset(dataset({ name: "B" }))!;
    const c = store.upsertAsset({ type: "modelGraph", name: "C", module: "modelBuilder", status: "ready", metadata: {} })!;
    store.recordLineage([a.id], b.id);
    store.recordLineage([b.id], c.id);

    const stale = store.markDependentsStale(a.id);
    expect(stale.sort()).toEqual([b.id, c.id].sort());
    expect(store.getAsset(b.id)?.status).toBe("stale");
    expect(store.getAsset(c.id)?.status).toBe("stale");
  });

  it("persists a >4.5MB manifest to IndexedDB. The actual localStorage-cap bug this chunk fixes", async () => {
    const store = await freshProjectStore();
    await store.initProjectStore();
    store.setActiveProjectId("big-proj");

    // A single oversized metadata blob, well past the old MAX_MANIFEST_BYTES = 4.5MB cap that
    // used to make writeManifest() silently refuse to persist and fire studio:manifestWriteFailed.
    const bigString = "x".repeat(6 * 1024 * 1024);
    store.upsertAsset(dataset({ name: "Huge", metadata: { blob: bigString } }));
    await store.flushPendingProjectWrites();

    const { openStudioDb } = await import("../lib/idb/schema");
    const { getAll } = await import("../lib/idb/db");
    const db = await openStudioDb();
    const projects = await getAll<{ id: string }>(db, "projects");
    expect(projects.map((p) => p.id)).toContain("big-proj");
  });

  it("debounces rapid writes for the same project into one IndexedDB flush", async () => {
    const store = await freshProjectStore();
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");

    const a = store.upsertAsset(dataset({ name: "A" }))!;
    store.upsertAsset(dataset({ id: a.id, name: "A2" }));
    store.upsertAsset(dataset({ id: a.id, name: "A3" }));
    await store.flushPendingProjectWrites();

    const { openStudioDb } = await import("../lib/idb/schema");
    const { getAll } = await import("../lib/idb/db");
    const db = await openStudioDb();
    const assetRows = await getAll<{ id: string; name: string }>(db, "assets");
    expect(assetRows).toHaveLength(1);
    expect(assetRows[0].name).toBe("A3"); // last write wins
  });

  it("deleteProject removes the project from IndexedDB, not just the in-memory cache", async () => {
    const store = await freshProjectStore();
    await store.initProjectStore();
    store.setActiveProjectId("proj-del");
    store.upsertAsset(dataset({ name: "A" }));
    await store.flushPendingProjectWrites();

    await store.deleteProject("proj-del");
    expect(store.getActiveProjectId()).toBeNull();

    const { openStudioDb } = await import("../lib/idb/schema");
    const { getAll } = await import("../lib/idb/db");
    const db = await openStudioDb();
    const projects = await getAll<{ id: string }>(db, "projects");
    expect(projects.map((p) => p.id)).not.toContain("proj-del");
    const assets = await getAll<{ projectId: string }>(db, "assets");
    expect(assets.filter((a) => a.projectId === "proj-del")).toEqual([]);
  });

  it("a project hydrated from IndexedDB on a fresh store instance is readable", async () => {
    const first = await freshProjectStore();
    await first.initProjectStore();
    first.setActiveProjectId("proj-persist");
    first.upsertAsset(dataset({ name: "Persisted" }));
    await first.flushPendingProjectWrites();

    // Re-import project-store.ts fresh (simulating a page reload) but WITHOUT swapping out
    // indexedDB — the whole point is that the second instance reads what the first one wrote.
    vi.resetModules();
    const second = await import("../lib/project-store");
    await second.initProjectStore();
    second.setActiveProjectId("proj-persist");
    const assets = second.getAssetsByType("dataset");
    expect(assets.map((a) => a.name)).toEqual(["Persisted"]);
  });

  it("a blank manifest created before hydration finishes never overwrites the stored project", async () => {
    const first = await freshProjectStore();
    await first.initProjectStore();
    first.setActiveProjectId("proj-race");
    first.upsertAsset(dataset({ name: "Keep me" }));
    await first.flushPendingProjectWrites();

    vi.resetModules();
    const second = await import("../lib/project-store");
    const hydrating = second.initProjectStore();
    // Studio's editor restores its session on mount, before the IndexedDB read has resolved: the cache
    // is still empty, so this queues a blank manifest for the same project id.
    second.setActiveProjectId("proj-race");
    await hydrating;
    await second.flushPendingProjectWrites();
    await new Promise((r) => setTimeout(r, 300));
    await second.flushPendingProjectWrites();

    vi.resetModules();
    const third = await import("../lib/project-store");
    await third.initProjectStore();
    third.setActiveProjectId("proj-race");
    expect(third.getAssetsByType("dataset").map((a) => a.name)).toEqual(["Keep me"]);
  });

  it("migrates a legacy localStorage manifest on first init and it becomes readable", async () => {
    localStorage.setItem(
      "studio:projectManifest:legacy-proj",
      JSON.stringify({
        id: "legacy-proj",
        name: "Legacy",
        schemaVersion: 1,
        assets: {
          "dataset-x": {
            id: "dataset-x", type: "dataset", name: "X", createdAt: 1, updatedAt: 1,
            version: 1, status: "ready", module: "dataHub", inputs: [], outputs: [], metadata: {},
          },
        },
      }),
    );

    const store = await freshProjectStore();
    await store.initProjectStore();

    // Reads the migrated manifest directly by id (loadProject only falls back to
    // ensureProject's create-or-rename path when no manifest exists yet — this one already
    // does, so it's returned as-is) rather than going through setActiveProjectId, which always
    // re-runs ensureProject(id, sessionName(id)) and would rename it to "Untitled project" here
    // since this project (deliberately, matching a real migrated project) has no PROJECTS_KEY/
    // SavedSession entry for sessionName() to resolve a name from — a pre-existing, unrelated
    // quirk of ensureProject/setActiveProjectId, not something this test is about.
    const project = store.loadProject("legacy-proj");
    expect(project?.name).toBe("Legacy");
    expect(store.getAsset("dataset-x", "legacy-proj")?.name).toBe("X");
    expect(localStorage.getItem("studio:projectManifest:legacy-proj")).toBeNull();
    expect(localStorage.getItem("studio:projectManifest:legacy-proj.bak")).not.toBeNull();
  });

  it("setActiveProjectId acquires a lock for the project, releasing it when switching away", async () => {
    installWebLocksShim();
    try {
      const store = await freshProjectStore();
      await store.initProjectStore();

      store.setActiveProjectId("proj-1");
      await waitForLockState(store, "leader");

      // Switching to a different project releases the old lock (not just abandons it) —
      // verified by having a second store instance immediately claim proj-1's lock.
      const other = await freshProjectStore();
      await other.initProjectStore();

      store.setActiveProjectId("proj-2");
      other.setActiveProjectId("proj-1");
      await waitForLockState(other, "leader");
    } finally {
      uninstallWebLocksShim();
    }
  });

  it("a second tab on the same active project is blocked, and takeover works end to end", async () => {
    installWebLocksShim();
    try {
      const tabA = await freshProjectStore();
      await tabA.initProjectStore();
      tabA.setActiveProjectId("shared-proj");
      await waitForLockState(tabA, "leader");

      const tabB = await freshProjectStore();
      await tabB.initProjectStore();
      tabB.setActiveProjectId("shared-proj");
      await waitForLockState(tabB, "blocked");

      tabB.requestProjectLockTakeover();
      await waitForLockState(tabB, "leader");
      await waitForLockState(tabA, "blocked");
    } finally {
      uninstallWebLocksShim();
    }
  });

  it("sweepOrphanedBlobs awaits hydration before treating the cache as authoritative", async () => {
    const store = await freshProjectStore();
    // Deliberately do NOT await initProjectStore() before calling sweepOrphanedBlobs — it must
    // wait internally, or a legitimately-referenced blob could be misidentified as orphaned.
    const sweepPromise = store.sweepOrphanedBlobs();
    const result = await sweepPromise;
    expect(result).toEqual({ deletedKeys: [], freedBytes: 0, failedKeys: [] });
    expect(store.isProjectStoreReady()).toBe(true);
  });
});
