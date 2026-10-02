import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { ExecuteContext } from "../../../lib/pipelines/types";
import type { ReadDatasetAdapterConfig } from "../../../lib/pipelines/adapters/readDatasetAdapter";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const { readDatasetAdapter } = await import("../../../lib/pipelines/adapters/readDatasetAdapter");
  return { projectStore, useDatasetStore, readDatasetAdapter };
}

function ctx(config: ReadDatasetAdapterConfig): ExecuteContext<ReadDatasetAdapterConfig> {
  return { projectId: config.projectId, definitionId: "def-1", runId: "run-1", nodeId: "n1", attemptId: "a1", config, inputs: {} };
}

describe("lib/pipelines/adapters/readDatasetAdapter.ts", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("resolves a pinned older version even after a newer one becomes current", async () => {
    const { projectStore, useDatasetStore, readDatasetAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const vOld = dataset.currentVersionId;
    const vNew = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import", assets: [], primaryAssetPath: null, stats: { fileCount: 0, totalBytes: 0, rowCount: 0, columnCount: 0 },
    });
    expect(useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(vNew.id);

    const config: ReadDatasetAdapterConfig = { projectId: "proj-1", datasetId: dataset.id, policy: { policy: "pinned", versionId: vOld } };
    const validation = await readDatasetAdapter.validate(config);
    expect(validation.ok).toBe(true);

    const result = await readDatasetAdapter.execute(ctx(config));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.outputs.output?.versionId).toBe(vOld);
  });

  it("latestReady resolves the current version", async () => {
    const { projectStore, useDatasetStore, readDatasetAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import", assets: [], primaryAssetPath: null, stats: { fileCount: 0, totalBytes: 0, rowCount: 0, columnCount: 0 },
    });

    const config: ReadDatasetAdapterConfig = { projectId: "proj-1", datasetId: dataset.id, policy: { policy: "latestReady" } };
    const result = await readDatasetAdapter.execute(ctx(config));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.outputs.output?.versionId).toBe(v2.id);
  });

  it("fails closed for an unknown dataset, both in validate() and execute()", async () => {
    const { projectStore, readDatasetAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");

    const config: ReadDatasetAdapterConfig = { projectId: "proj-1", datasetId: "nope", policy: { policy: "latestReady" } };
    const validation = await readDatasetAdapter.validate(config);
    expect(validation.ok).toBe(false);
    const result = await readDatasetAdapter.execute(ctx(config));
    expect(result.ok).toBe(false);
  });
});
