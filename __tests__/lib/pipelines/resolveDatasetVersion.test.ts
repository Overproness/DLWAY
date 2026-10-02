import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const { resolveDatasetVersion } = await import("../../../lib/pipelines/assets/resolveDatasetVersion");
  return { projectStore, useDatasetStore, resolveDatasetVersion };
}

describe("lib/pipelines/assets/resolveDatasetVersion.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("resolves a pinned older version even after a newer version becomes current", async () => {
    const { projectStore, useDatasetStore, resolveDatasetVersion } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const v1Id = dataset.currentVersionId;

    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "transform",
      assets: [],
      primaryAssetPath: null,
      stats: { fileCount: 0, totalBytes: 0, rowCount: 0, columnCount: 0 },
    });
    expect(v2.id).not.toBe(v1Id);
    const liveDataset = useDatasetStore.getState().datasets[dataset.id];
    expect(liveDataset.currentVersionId).toBe(v2.id); // now points at v2

    const pinned = await resolveDatasetVersion("proj-1", dataset.id, { policy: "pinned", versionId: v1Id });
    expect(pinned.ok).toBe(true);
    if (pinned.ok) expect(pinned.version.id).toBe(v1Id);

    const latest = await resolveDatasetVersion("proj-1", dataset.id, { policy: "latestReady" });
    expect(latest.ok).toBe(true);
    if (latest.ok) expect(latest.version.id).toBe(v2.id);
  });

  it("fails closed on an unknown dataset, unknown version, cross-project access, and a mismatched version/dataset pair", async () => {
    const { projectStore, useDatasetStore, resolveDatasetVersion } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const a = await useDatasetStore.getState().addDataset({ name: "a", kind: "tabular", origin: "data_hub" });

    projectStore.setActiveProjectId("proj-2");
    await useDatasetStore.getState().load("proj-2");
    const b = await useDatasetStore.getState().addDataset({ name: "b", kind: "tabular", origin: "data_hub" });

    const missingDataset = await resolveDatasetVersion("proj-1", "nope", { policy: "latestReady" });
    expect(missingDataset).toMatchObject({ ok: false, reason: "dataset-not-found" });

    const missingVersion = await resolveDatasetVersion("proj-1", a.id, { policy: "pinned", versionId: "nope" });
    expect(missingVersion).toMatchObject({ ok: false, reason: "version-not-found" });

    // b belongs to proj-2, not proj-1.
    const wrongProject = await resolveDatasetVersion("proj-1", b.id, { policy: "latestReady" });
    expect(wrongProject).toMatchObject({ ok: false, reason: "project-mismatch" });

    // b's current version does not belong to dataset a.
    const mismatch = await resolveDatasetVersion("proj-1", a.id, { policy: "pinned", versionId: b.currentVersionId });
    expect(mismatch).toMatchObject({ ok: false, reason: "version-dataset-mismatch" });
  });
});
