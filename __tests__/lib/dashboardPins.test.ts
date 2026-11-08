// A dashboard can be held on one version of a dataset. The pins live beside the saved document (so the dashboard's own autosave can't
// overwrite one a pipeline set), and the sources the dashboard draws from are the pinned versions' — never the newest one while a pin
// is still being read, and the newest again when a pin's version is gone.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import type { DataSource } from "../../lib/dataHub/types";
import { applyPins } from "../../components/studio/dashboard/datasetPins";

const source = (id: string, versionId: string, extra: Partial<DataSource> = {}): DataSource => ({ id, versionId, name: id, ...extra }) as DataSource;

describe("which sources the dashboard draws from", () => {
  const a = source("a", "a-v5");
  const b = source("b", "b-v2");

  it("leaves a dataset alone when it is not pinned or the pin is the newest version", () => {
    expect(applyPins([a, b], {}, {})).toEqual([a, b]);
    expect(applyPins([a, b], { a: "a-v5" }, {})).toEqual([a, b]);
  });

  it("swaps in the pinned version's source, keeping the dataset's id so widgets still find it", () => {
    const pinned = source("a", "a-v3", { name: "a (v3)" });
    const out = applyPins([a, b], { a: "a-v3" }, { a: { versionId: "a-v3", source: pinned } });
    expect(out).toEqual([pinned, b]);
    expect(out[0].id).toBe("a");
  });

  it("leaves the dataset out while its pinned version is still being read, rather than show the newest", () => {
    expect(applyPins([a, b], { a: "a-v3" }, {})).toEqual([b]);
    // a read for an older pin doesn't count for a newer one
    expect(applyPins([a, b], { a: "a-v4" }, { a: { versionId: "a-v3", source: source("a", "a-v3") } })).toEqual([b]);
  });

  it("keeps the chart unavailable when the pinned version no longer exists", () => {
    expect(applyPins([a, b], { a: "a-v3" }, { a: { versionId: "a-v3", source: null } })).toEqual([b]);
  });

  it("ignores a pin for a dataset that isn't in the registry", () => {
    expect(applyPins([b], { gone: "x" }, {})).toEqual([b]);
  });
});

describe("pins beside the saved dashboard", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function env() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.ensureProject("proj-1", "proj-1");
    projectStore.setActiveProjectId("proj-1");
    const store = await import("../../lib/dashboard-store");
    return { projectStore, store };
  }

  const document = (label: string) => ({
    pages: [{ id: "p1", name: label, widgets: [], filters: { segments: {}, regions: {}, dateRange: [0, 100] as [number, number] }, filterConditions: [], crossFilter: null }],
    activePageId: "p1", globalFilters: [], bookmarks: [], parameters: [], calculatedFields: [], fieldTypeOverrides: {},
  });

  it("pins, reads back, and follows the newest again", async () => {
    const { store } = await env();
    expect(store.loadDatasetPins()).toEqual({});
    expect(store.saveDatasetPin("ds-a", "v3")).toBe(true);
    expect(store.saveDatasetPin("ds-b", "v9")).toBe(true);
    expect(store.loadDatasetPins()).toEqual({ "ds-a": "v3", "ds-b": "v9" });
    expect(store.saveDatasetPin("ds-a", null)).toBe(true);
    expect(store.loadDatasetPins()).toEqual({ "ds-b": "v9" });
  });

  it("survives the dashboard saving its own document, and the document survives a pin", async () => {
    const { store } = await env();
    store.saveDashboardDocument(document("first") as never);
    store.saveDatasetPin("ds-a", "v3");
    // the dashboard autosaves later (from state that knows nothing about the pin)
    store.saveDashboardDocument(document("second") as never);
    expect(store.loadDatasetPins()).toEqual({ "ds-a": "v3" });
    expect(store.loadDashboardDocument()?.pages[0].name).toBe("second");
    // and a pin set after the document exists leaves the document alone
    store.saveDatasetPin("ds-b", "v1");
    expect(store.loadDashboardDocument()?.pages[0].name).toBe("second");
  });

  it("can be set before any dashboard was saved, without making a dashboard appear", async () => {
    const { store } = await env();
    store.saveDatasetPin("ds-a", "v3");
    expect(store.loadDashboardDocument()).toBeNull();
    expect(store.loadDatasetPins()).toEqual({ "ds-a": "v3" });
  });

  it("ignores pins that aren't plain strings, and pins in other projects", async () => {
    const { projectStore, store } = await env();
    projectStore.upsertAsset({ id: store.DASHBOARD_ASSET_ID, type: "visualReport", name: "Dashboard", module: "visuals", status: "ready", metadata: { datasetPins: { good: "v1", bad: 7, empty: "" } } }, "proj-1");
    expect(store.loadDatasetPins("proj-1")).toEqual({ good: "v1" });
    projectStore.ensureProject("proj-2", "proj-2");
    expect(store.loadDatasetPins("proj-2")).toEqual({});
  });
});
