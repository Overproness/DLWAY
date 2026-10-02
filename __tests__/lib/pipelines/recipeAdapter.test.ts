import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { PipelineStep, PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";
import type { ExecuteContext } from "../../../lib/pipelines/types";
import type { RecipeAdapterConfig } from "../../../lib/pipelines/adapters/recipeAdapter";

type DatasetStoreModule = typeof import("../../../lib/dataHub/store/datasetStore");
type OpfsModule = typeof import("../../../lib/dataHub/storage/opfs");

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  // __tests__/setup.ts registers transforms/formats once, before this reset — vi.resetModules()
  // gives every subsequent import() a fresh, empty registry instance, so re-run the same
  // registration side-effect imports here for the modules this test's code path actually needs
  // (recipeAdapter's getTransform("join") / applyRecipe's getFormat("csv") duckdbReader lookup).
  await import("../../../lib/ml/preprocessing/transforms/index");
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const recipeStore = await import("../../../lib/dataHub/transform/recipeStore");
  const opfs: OpfsModule = await import("../../../lib/dataHub/storage/opfs");
  const { recipeAdapter } = await import("../../../lib/pipelines/adapters/recipeAdapter");
  return { projectStore, useDatasetStore, recipeStore, opfs, recipeAdapter };
}

function csv(headers: string[], rows: (string | number)[][]): string {
  return [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
}

/** A fake DuckDB-shaped EngineHandle: `registerFile` parses the (real, OPFS-stored) CSV bytes it's
 *  handed and remembers them by registered name; `query` finds whichever registered name is
 *  referenced in the SQL (every format's duckdbReader embeds it as a quoted literal, e.g.
 *  read_csv_auto('name')) and returns its rows. DuckDB-WASM itself cannot run in Vitest's Node
 *  environment (confirmed: no Worker/DOM), so only SQL execution is faked here — blob storage and
 *  retrieval (putBlob/getBlobByHash) and dataset/version resolution run for real. */
function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: string[][] }>();

  function parse(text: string): { headers: string[]; rows: string[][] } {
    const lines = text.trim().split("\n");
    return { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",")) };
  }

  function findTable(sql: string) {
    for (const [name, table] of tables) if (sql.includes(name)) return table;
    return null;
  }

  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      const table = findTable(sql);
      if (!table) return { columns: [], rowCount: 0, rows: [] };
      return { columns: table.headers.map((name) => ({ name, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name, file) => {
      tables.set(name, parse(await file.text()));
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

async function addCsvVersion(
  useDatasetStore: DatasetStoreModule["useDatasetStore"],
  opfs: OpfsModule,
  projectId: string,
  datasetId: string,
  csvText: string,
) {
  const stored = await opfs.putBlob(projectId, new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "",
    path: "data.csv",
    parentPath: "",
    name: "data.csv",
    nameLower: "data.csv",
    kind: "file",
    role: "primary",
    formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" },
    addedAt: Date.now(),
  };
  return useDatasetStore.getState().addVersion(datasetId, {
    createdBy: "import",
    assets: [asset],
    primaryAssetPath: "data.csv",
    stats: { fileCount: 1, totalBytes: stored.size, rowCount: 1, columnCount: 2 },
  });
}

async function readOutputCsv(
  useDatasetStore: DatasetStoreModule["useDatasetStore"],
  opfs: OpfsModule,
  projectId: string,
  versionId: string,
): Promise<string> {
  const version = useDatasetStore.getState().versions[versionId];
  const asset = await useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
  const file = await opfs.getBlobByHash(projectId, asset!.blob!.hash);
  return file!.text();
}

function makeCtx(config: RecipeAdapterConfig, overrides: Partial<ExecuteContext<RecipeAdapterConfig>> = {}): ExecuteContext<RecipeAdapterConfig> {
  return {
    projectId: "proj-1",
    definitionId: "def-1",
    runId: "run-1",
    nodeId: "node-1",
    attemptId: "attempt-1",
    config,
    inputs: {},
    runtimeServices: { engine: makeFakeEngine() },
    ...overrides,
  };
}

const emptyPipeline = (id: string): PreprocessingPipeline => ({
  id,
  name: id,
  steps: [],
  fittedStates: {},
  version: 1,
  createdAt: 0,
  updatedAt: 0,
});

describe("lib/pipelines/adapters/recipeAdapter.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("executes headlessly against an explicitly pinned dataset version, not the current one", async () => {
    const { projectStore, useDatasetStore, recipeStore, opfs, recipeAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const vA = await addCsvVersion(useDatasetStore, opfs, "proj-1", dataset.id, csv(["id", "name"], [[1, "widget-A"]]));
    const vB = await addCsvVersion(useDatasetStore, opfs, "proj-1", dataset.id, csv(["id", "name"], [[1, "widget-B"]]));
    // Sanity check on the fixture itself: the dataset now points at vB, not vA.
    expect(useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(vB.id);

    const { assetId: recipeAssetId } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: dataset.id,
      baseVersionId: vA.id,
      pipeline: emptyPipeline("recipe-1"),
    });

    const config: RecipeAdapterConfig = {
      projectId: "proj-1",
      datasetId: dataset.id,
      primary: { policy: "pinned", versionId: vA.id },
      recipeAssetId,
    };
    const ctx = makeCtx(config);

    const result = await recipeAdapter.execute(ctx);
    expect(result.ok).toBe(true);
    const outputVersionId = result.outputs.output?.versionId;
    expect(outputVersionId).toBeTruthy();

    const outputCsv = await readOutputCsv(useDatasetStore, opfs, "proj-1", outputVersionId!);
    expect(outputCsv).toContain("widget-A");
    expect(outputCsv).not.toContain("widget-B");
  });

  it("publishes into a dedicated output dataset that later runs reuse, and never adds a version to its input", async () => {
    const { projectStore, useDatasetStore, recipeStore, opfs, recipeAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const v1 = await addCsvVersion(useDatasetStore, opfs, "proj-1", dataset.id, csv(["id", "name"], [[1, "widget"]]));
    const { assetId: recipeAssetId } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: dataset.id,
      baseVersionId: v1.id,
      pipeline: emptyPipeline("recipe-dedicated"),
    });
    const config: RecipeAdapterConfig = { projectId: "proj-1", datasetId: dataset.id, primary: { policy: "latestReady" }, recipeAssetId };

    const first = await recipeAdapter.execute(makeCtx(config, { runId: "run-a" }));
    const second = await recipeAdapter.execute(makeCtx(config, { runId: "run-b" }));
    expect(first.ok && second.ok).toBe(true);

    const outputDatasetId = first.outputs.output.assetId!;
    expect(outputDatasetId).not.toBe(dataset.id);
    expect(second.outputs.output.assetId).toBe(outputDatasetId); // the second run reused it

    // Input untouched: still the same version (a "latest" input re-reading its own output was the bug).
    expect(useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(v1.id);
    expect(useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(2);

    const output = useDatasetStore.getState().datasets[outputDatasetId];
    expect(output.name).toBe("orders (transformed)");
    expect(output.origin).toBe("transform");
    expect(output.versionCount).toBe(3); // empty v1 + one version per run
    expect(projectStore.getAsset(outputDatasetId, "proj-1")?.metadata?.pipelineOutput).toEqual({ definitionId: "def-1", nodeId: "node-1" });

    // Lineage: the produced version descends from the exact input version it read.
    expect(projectStore.getAsset(first.outputs.output.versionId!, "proj-1")?.inputs).toContain(v1.id);
  });

  it("recreates its dedicated output dataset after it was deleted", async () => {
    const { projectStore, useDatasetStore, recipeStore, opfs, recipeAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const v1 = await addCsvVersion(useDatasetStore, opfs, "proj-1", dataset.id, csv(["id"], [[1]]));
    const { assetId: recipeAssetId } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: dataset.id,
      baseVersionId: v1.id,
      pipeline: emptyPipeline("recipe-recreate"),
    });
    const config: RecipeAdapterConfig = { projectId: "proj-1", datasetId: dataset.id, primary: { policy: "latestReady" }, recipeAssetId };

    const first = await recipeAdapter.execute(makeCtx(config, { runId: "run-a" }));
    await useDatasetStore.getState().removeDataset(first.outputs.output.assetId!);
    const second = await recipeAdapter.execute(makeCtx(config, { runId: "run-b" }));

    expect(second.ok).toBe(true);
    expect(second.outputs.output.assetId).not.toBe(first.outputs.output.assetId);
  });

  it("transforms its connected upstream dataset version instead of its configured dataset", async () => {
    const { projectStore, useDatasetStore, recipeStore, opfs, recipeAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const configured = await useDatasetStore.getState().addDataset({ name: "configured", kind: "tabular", origin: "data_hub" });
    const cv = await addCsvVersion(useDatasetStore, opfs, "proj-1", configured.id, csv(["id", "name"], [[1, "from-configured"]]));
    const upstream = await useDatasetStore.getState().addDataset({ name: "upstream", kind: "tabular", origin: "data_hub" });
    const uv = await addCsvVersion(useDatasetStore, opfs, "proj-1", upstream.id, csv(["id", "name"], [[1, "from-upstream"]]));
    const { assetId: recipeAssetId } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: configured.id,
      baseVersionId: cv.id,
      pipeline: emptyPipeline("recipe-connected"),
    });
    const config: RecipeAdapterConfig = { projectId: "proj-1", datasetId: configured.id, primary: { policy: "latestReady" }, recipeAssetId };

    const result = await recipeAdapter.execute(
      makeCtx(config, {
        inputs: { primary: { kind: "Dataset", projectId: "proj-1", assetId: upstream.id, versionId: uv.id } },
      }),
    );
    expect(result.ok).toBe(true);
    const csvText = await readOutputCsv(useDatasetStore, opfs, "proj-1", result.outputs.output.versionId!);
    expect(csvText).toContain("from-upstream");
    expect(csvText).not.toContain("from-configured");
    expect(useDatasetStore.getState().datasets[result.outputs.output.assetId!].name).toBe("upstream (transformed)");
  });

  it("appends to a chosen existing dataset, and refuses one of its own inputs", async () => {
    const { projectStore, useDatasetStore, recipeStore, opfs, recipeAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const v1 = await addCsvVersion(useDatasetStore, opfs, "proj-1", dataset.id, csv(["id"], [[1]]));
    const target = await useDatasetStore.getState().addDataset({ name: "target", kind: "tabular", origin: "data_hub" });
    const { assetId: recipeAssetId } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: dataset.id,
      baseVersionId: v1.id,
      pipeline: emptyPipeline("recipe-existing"),
    });
    const base: RecipeAdapterConfig = { projectId: "proj-1", datasetId: dataset.id, primary: { policy: "latestReady" }, recipeAssetId };

    const appended = await recipeAdapter.execute(makeCtx({ ...base, output: { mode: "existing", datasetId: target.id } }));
    expect(appended.ok).toBe(true);
    expect(appended.outputs.output.assetId).toBe(target.id);
    expect(useDatasetStore.getState().datasets[target.id].versionCount).toBe(2);

    const refused = await recipeAdapter.execute(makeCtx({ ...base, output: { mode: "existing", datasetId: dataset.id } }));
    expect(refused.ok).toBe(false);
    expect(refused.reason).toMatch(/one of its own inputs/);
    expect(useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(2);
  });

  it("re-applies the saved recipe (no duplicate recipe asset), even when the dataset store has been emptied", async () => {
    const { projectStore, useDatasetStore, recipeStore, opfs, recipeAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const v1 = await addCsvVersion(useDatasetStore, opfs, "proj-1", dataset.id, csv(["id", "name"], [[1, "widget"]]));
    const { assetId: recipeAssetId } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: dataset.id,
      baseVersionId: v1.id,
      pipeline: emptyPipeline("recipe-reuse"),
    });
    const recipeAssetsBefore = projectStore.getAssetsByType("transformRecipe", "proj-1").length;

    // What the studio's project sync does on every project change: load() clears the store
    // synchronously, then repopulates it from IndexedDB. A run can land in that window (this was a
    // live failure: "datasetStore.addVersion: unknown dataset").
    useDatasetStore.setState({ datasets: {}, datasetOrder: [], versions: {}, versionIdsByDataset: {} });

    const config: RecipeAdapterConfig = {
      projectId: "proj-1",
      datasetId: dataset.id,
      primary: { policy: "pinned", versionId: v1.id },
      recipeAssetId,
    };
    const result = await recipeAdapter.execute(makeCtx(config, { runId: "run-3", nodeId: "node-3" }));

    expect(result.ok).toBe(true);
    // The run re-applied THIS recipe: its new version points at it, and no duplicate was minted.
    expect(projectStore.getAssetsByType("transformRecipe", "proj-1").length).toBe(recipeAssetsBefore);
    const outputVersion = useDatasetStore.getState().versions[result.outputs.output!.versionId!];
    expect(outputVersion.recipeRef?.assetId).toBe(recipeAssetId);
  });

  it("resolves a join's secondary input against an explicitly pinned version, not that dataset's current one", async () => {
    const { projectStore, useDatasetStore, recipeStore, opfs, recipeAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const orders = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const ordersV = await addCsvVersion(useDatasetStore, opfs, "proj-1", orders.id, csv(["id", "amount"], [[1, 9.99]]));

    const customers = await useDatasetStore.getState().addDataset({ name: "customers", kind: "tabular", origin: "data_hub" });
    const custA = await addCsvVersion(useDatasetStore, opfs, "proj-1", customers.id, csv(["id", "cname"], [[1, "Alice-A"]]));
    const custB = await addCsvVersion(useDatasetStore, opfs, "proj-1", customers.id, csv(["id", "cname"], [[1, "Alice-B"]]));
    expect(useDatasetStore.getState().datasets[customers.id].currentVersionId).toBe(custB.id);

    const joinStep: PipelineStep = {
      id: "join1",
      transformId: "join",
      enabled: true,
      params: {
        keyPairs: [{ left: "id", right: "id" }],
        joinType: "inner",
        fuzzyMatch: false,
        fuzzyThreshold: 0,
        fuzzyMethod: "levenshtein",
        columnConflictResolution: "suffix_both",
        manualRenames: {},
        // Resolution-time hint (compileMultiInputSql.ts), not part of join.ts's own Params — the
        // adapter strips this before calling applyRecipe and resolves the secondary itself.
        secondaryDatasetId: customers.id,
      },
    };
    const pipeline: PreprocessingPipeline = {
      id: "recipe-join",
      name: "recipe-join",
      steps: [joinStep],
      fittedStates: {},
      version: 1,
      createdAt: 0,
      updatedAt: 0,
    };
    const { assetId: recipeAssetId } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: orders.id,
      baseVersionId: ordersV.id,
      pipeline,
    });

    const config: RecipeAdapterConfig = {
      projectId: "proj-1",
      datasetId: orders.id,
      primary: { policy: "pinned", versionId: ordersV.id },
      recipeAssetId,
      secondary: { join1: { policy: "pinned", versionId: custA.id } },
    };
    const ctx = makeCtx(config, { runId: "run-2", nodeId: "node-2" });

    const result = await recipeAdapter.execute(ctx);
    expect(result.ok).toBe(true);
    const outputVersionId = result.outputs.output?.versionId;
    expect(outputVersionId).toBeTruthy();

    const outputCsv = await readOutputCsv(useDatasetStore, opfs, "proj-1", outputVersionId!);
    expect(outputCsv).toContain("Alice-A");
    expect(outputCsv).not.toContain("Alice-B");
  });

  it("validate() rejects a malformed config and accepts a resolvable one, without executing anything", async () => {
    const { projectStore, useDatasetStore, recipeStore, opfs, recipeAdapter } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const bad = await recipeAdapter.validate({ projectId: "", datasetId: "", primary: { policy: "latestReady" }, recipeAssetId: "" } as RecipeAdapterConfig);
    expect(bad.ok).toBe(false);
    expect(bad.issues.length).toBeGreaterThan(0);

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const v1 = await addCsvVersion(useDatasetStore, opfs, "proj-1", dataset.id, csv(["id"], [[1]]));
    const { assetId: recipeAssetId } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: dataset.id,
      baseVersionId: v1.id,
      pipeline: emptyPipeline("recipe-ok"),
    });

    const good = await recipeAdapter.validate({
      projectId: "proj-1",
      datasetId: dataset.id,
      primary: { policy: "pinned", versionId: v1.id },
      recipeAssetId,
    });
    expect(good.ok).toBe(true);
    expect(good.issues).toEqual([]);
  });
});
