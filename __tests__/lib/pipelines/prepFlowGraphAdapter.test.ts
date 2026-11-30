import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { Edge } from "@xyflow/react";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { PrepFlowNode } from "../../../lib/ml/preprocessing/graph/types";
import type { ExecuteContext } from "../../../lib/pipelines/types";
import type { PrepFlowGraphAdapterConfig } from "../../../lib/pipelines/adapters/prepFlowGraphAdapter";

/** A fake DuckDB-shaped EngineHandle: `registerFile` parses the (real, OPFS-stored) CSV bytes it's
 *  handed and remembers them by registered name; `query` finds whichever registered name is
 *  referenced in the SQL and returns its rows, COERCED TO NUMBERS (unlike recipeAdapter.test.ts's
 *  string-only fake engine) — assert-range's transform checks `typeof v === "number"`, so this
 *  fixture needs real numeric cell values, not strings, to exercise a real pass/fail assertion. */
function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: number[][] }>();
  function parse(text: string) {
    const lines = text.trim().split("\n");
    return { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",").map(Number)) };
  }
  function findTable(sql: string) {
    for (const [name, table] of tables) if (sql.includes(name)) return table;
    return null;
  }
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      const table = findTable(sql);
      if (!table) return { columns: [], rowCount: 0, rows: [] };
      return { columns: table.headers.map((n) => ({ name: n, type: "Float64" })), rowCount: table.rows.length, rows: table.rows };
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

function csv(headers: string[], rows: number[][]): string {
  return [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  // __tests__/setup.ts registers formats once, before this reset — vi.resetModules() gives the
  // next import() a fresh, empty registry, so re-run the registration side-effect import here too
  // (registerDatasetVersionTable's getFormat("csv") duckdbReader lookup needs it populated).
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { serializeGraph } = await import("../../../lib/ml/preprocessing/graph/graphSerialization");
  const { prepFlowGraphAdapter } = await import("../../../lib/pipelines/adapters/prepFlowGraphAdapter");
  return { projectStore, useDatasetStore, opfs, serializeGraph, prepFlowGraphAdapter };
}

type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addCsvVersion(env: Env, projectId: string, datasetId: string, csvText: string) {
  const stored = await env.opfs.putBlob(projectId, new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv",
    kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  return env.useDatasetStore.getState().addVersion(datasetId, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv",
    stats: { fileCount: 1, totalBytes: stored.size, rowCount: 1, columnCount: 2 },
  });
}

/** One source node -> one "assert-range" step node -> that step is the designated output. Mirrors
 *  the shape PrepFlowPanel's handleSave saves at a prepFlow asset's metadata.graph
 *  (serializeGraph's own output, plus outputNodeId). */
function buildQualityCheckGraph(datasetId: string) {
  const nodes: PrepFlowNode[] = [
    { id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId, datasetName: "orders" } },
    {
      id: "step1", type: "default", position: { x: 200, y: 0 },
      data: { kind: "step", transformId: "assert-range", enabled: true, status: "configured", params: { columns: ["amount"], min: 0, inclusive: true } },
    },
  ];
  const edges: Edge[] = [{ id: "e1", source: "src", target: "step1" }];
  return { nodes, edges };
}

function ctx(config: PrepFlowGraphAdapterConfig, engine: EngineHandle): ExecuteContext<PrepFlowGraphAdapterConfig> {
  return { projectId: config.projectId, definitionId: "def-1", runId: "run-1", nodeId: "n1", attemptId: "a1", config, inputs: {}, runtimeServices: { engine } };
}

async function readVersionCsv(env: Env, projectId: string, versionId: string): Promise<string> {
  const version = env.useDatasetStore.getState().versions[versionId];
  const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
  return (await env.opfs.getBlobByHash(projectId, asset!.blob!.hash))!.text();
}

async function setup() {
  const env = await freshEnv();
  await env.projectStore.initProjectStore();
  env.projectStore.setActiveProjectId("proj-1");
  await env.useDatasetStore.getState().load("proj-1");
  return env;
}

describe("lib/pipelines/adapters/prepFlowGraphAdapter.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("succeeds and publishes into a dedicated output dataset, leaving its source untouched", async () => {
    const env = await setup();
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const vGood = await addCsvVersion(env, "proj-1", dataset.id, csv(["id", "amount"], [[1, 10], [2, 20]]));

    const { nodes, edges } = buildQualityCheckGraph(dataset.id);
    const asset = env.projectStore.upsertAsset({
      type: "prepFlow", name: "quality-check", module: "prepFlow", status: "ready",
      metadata: { graph: { ...env.serializeGraph(nodes, edges), outputNodeId: "step1" } },
    })!;

    const config: PrepFlowGraphAdapterConfig = {
      projectId: "proj-1", prepFlowAssetId: asset.id, sources: { src: { datasetId: dataset.id, policy: { policy: "pinned", versionId: vGood.id } } },
    };
    const validation = await env.prepFlowGraphAdapter.validate(config);
    expect(validation.ok).toBe(true);

    const result = await env.prepFlowGraphAdapter.execute(ctx(config, makeFakeEngine()));
    expect(result.ok).toBe(true);
    const output = result.outputs.output;
    expect(output.assetId).not.toBe(dataset.id);
    expect(output.versionId).not.toBe(vGood.id);
    expect(env.useDatasetStore.getState().datasets[output.assetId!].name).toBe("quality-check output");
    expect(env.useDatasetStore.getState().datasets[output.assetId!].origin).toBe("preprocessing_output");
    expect(env.useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(vGood.id);
    expect(env.projectStore.getAsset(output.versionId!, "proj-1")?.inputs).toContain(vGood.id);
  });

  it("fails when the graph's assertion fails, publishing no version and creating no output dataset", async () => {
    const env = await setup();
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const vBad = await addCsvVersion(env, "proj-1", dataset.id, csv(["id", "amount"], [[1, 10], [2, -5]]));
    const datasetCountBefore = env.useDatasetStore.getState().datasetOrder.length;
    const versionCountBefore = env.useDatasetStore.getState().datasets[dataset.id].versionCount;

    const { nodes, edges } = buildQualityCheckGraph(dataset.id);
    const asset = env.projectStore.upsertAsset({
      type: "prepFlow", name: "quality-check", module: "prepFlow", status: "ready",
      metadata: { graph: { ...env.serializeGraph(nodes, edges), outputNodeId: "step1" } },
    })!;

    const config: PrepFlowGraphAdapterConfig = {
      projectId: "proj-1", prepFlowAssetId: asset.id, sources: { src: { datasetId: dataset.id, policy: { policy: "pinned", versionId: vBad.id } } },
    };
    const result = await env.prepFlowGraphAdapter.execute(ctx(config, makeFakeEngine()));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("amount");

    expect(env.useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(versionCountBefore);
    expect(env.useDatasetStore.getState().datasetOrder.length).toBe(datasetCountBefore);
  });

  it("runs a multi-source graph: every source is bound to its own dataset and version", async () => {
    const env = await setup();
    const a = await env.useDatasetStore.getState().addDataset({ name: "orders-a", kind: "tabular", origin: "data_hub" });
    const aOld = await addCsvVersion(env, "proj-1", a.id, csv(["id", "amount"], [[1, 10]]));
    await addCsvVersion(env, "proj-1", a.id, csv(["id", "amount"], [[99, 990]])); // a newer version the pin must skip
    const b = await env.useDatasetStore.getState().addDataset({ name: "orders-b", kind: "tabular", origin: "data_hub" });
    const bLatest = await addCsvVersion(env, "proj-1", b.id, csv(["id", "amount"], [[2, 20], [3, 30]]));

    const nodes: PrepFlowNode[] = [
      { id: "srcA", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: a.id, datasetName: "orders-a" } },
      { id: "srcB", type: "default", position: { x: 0, y: 100 }, data: { kind: "source", datasetId: b.id, datasetName: "orders-b" } },
      {
        id: "union", type: "default", position: { x: 200, y: 50 },
        data: { kind: "step", transformId: "union", enabled: true, status: "configured", params: { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: {} } },
      },
    ];
    const edges: Edge[] = [
      { id: "e1", source: "srcA", target: "union", targetHandle: "in-0" },
      { id: "e2", source: "srcB", target: "union", targetHandle: "in-1" },
    ];
    const asset = env.projectStore.upsertAsset({
      type: "prepFlow", name: "stack", module: "prepFlow", status: "ready",
      metadata: { graph: { ...env.serializeGraph(nodes, edges), outputNodeId: "union" } },
    })!;

    const config: PrepFlowGraphAdapterConfig = {
      projectId: "proj-1",
      prepFlowAssetId: asset.id,
      sources: {
        srcA: { datasetId: a.id, policy: { policy: "pinned", versionId: aOld.id } },
        srcB: { datasetId: b.id, policy: { policy: "latestReady" } },
      },
    };
    expect((await env.prepFlowGraphAdapter.validate(config)).ok).toBe(true);

    const result = await env.prepFlowGraphAdapter.execute(ctx(config, makeFakeEngine()));
    expect(result.ok).toBe(true);
    const csvText = await readVersionCsv(env, "proj-1", result.outputs.output.versionId!);
    expect(csvText.trim().split("\n")).toEqual(["id,amount", "1,10", "2,20", "3,30"]); // a's pinned rows, then b's
    const lineage = env.projectStore.getAsset(result.outputs.output.versionId!, "proj-1")?.inputs ?? [];
    expect(lineage).toEqual(expect.arrayContaining([aOld.id, bLatest.id]));
    expect(env.useDatasetStore.getState().datasets[a.id].versionCount).toBe(3); // the sources gained nothing
    expect(env.useDatasetStore.getState().datasets[b.id].versionCount).toBe(2);
  });

  it("validate() rejects an unbound source and a binding to a node the graph doesn't have", async () => {
    const env = await setup();
    const a = await env.useDatasetStore.getState().addDataset({ name: "orders-a", kind: "tabular", origin: "data_hub" });
    await addCsvVersion(env, "proj-1", a.id, csv(["id", "amount"], [[1, 10]]));
    const b = await env.useDatasetStore.getState().addDataset({ name: "orders-b", kind: "tabular", origin: "data_hub" });
    await addCsvVersion(env, "proj-1", b.id, csv(["id", "amount"], [[2, 20]]));

    const nodes: PrepFlowNode[] = [
      { id: "srcA", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: a.id, datasetName: "orders-a" } },
      { id: "srcB", type: "default", position: { x: 0, y: 100 }, data: { kind: "source", datasetId: b.id, datasetName: "orders-b" } },
    ];
    const asset = env.projectStore.upsertAsset({
      type: "prepFlow", name: "two-sources", module: "prepFlow", status: "ready",
      metadata: { graph: { ...env.serializeGraph(nodes, []), outputNodeId: "srcA" } },
    })!;
    const latest = { policy: "latestReady" } as const;

    const unbound = await env.prepFlowGraphAdapter.validate({ projectId: "proj-1", prepFlowAssetId: asset.id, sources: { srcA: { datasetId: a.id, policy: latest } } });
    expect(unbound.ok).toBe(false);
    expect(unbound.issues.some((i) => i.message.includes('"srcB" has no dataset bound'))).toBe(true);

    const extra = await env.prepFlowGraphAdapter.validate({
      projectId: "proj-1", prepFlowAssetId: asset.id,
      sources: { srcA: { datasetId: a.id, policy: latest }, srcB: { datasetId: b.id, policy: latest }, ghost: { datasetId: b.id, policy: latest } },
    });
    expect(extra.ok).toBe(false);
    expect(extra.issues.some((i) => i.message.includes("ghost"))).toBe(true);

    // execute() refuses too: an unseeded source would make runGraph silently skip everything after it.
    const result = await env.prepFlowGraphAdapter.execute(
      ctx({ projectId: "proj-1", prepFlowAssetId: asset.id, sources: { srcA: { datasetId: a.id, policy: latest } } }, makeFakeEngine()),
    );
    expect(result.ok).toBe(false);
  });

  it("fails closed with a clear message when the prepFlow asset has no saved graph", async () => {
    const env = await setup();
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const v1 = await addCsvVersion(env, "proj-1", dataset.id, csv(["id", "amount"], [[1, 10]]));

    // An "old" prepFlow asset saved before metadata.graph existed — only the legacy artifact key.
    const asset = env.projectStore.upsertAsset({
      type: "prepFlow", name: "old-save", module: "prepFlow", status: "ready", metadata: { artifact: {} },
    })!;

    const config: PrepFlowGraphAdapterConfig = {
      projectId: "proj-1", prepFlowAssetId: asset.id, sources: { src: { datasetId: dataset.id, policy: { policy: "pinned", versionId: v1.id } } },
    };
    const result = await env.prepFlowGraphAdapter.execute(ctx(config, makeFakeEngine()));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("re-save it");
  });

  it("reads the version a step wired into its \"after\" input just made, not the latest one", async () => {
    const env = await setup();
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const vMade = await addCsvVersion(env, "proj-1", dataset.id, csv(["id", "amount"], [[1, 10], [2, 20]]));
    // Something else adds a later version while the run is under way: the step that followed the recording must still see the recording's.
    const vLater = await addCsvVersion(env, "proj-1", dataset.id, csv(["id", "amount"], [[1, -5]]));

    const { nodes, edges } = buildQualityCheckGraph(dataset.id);
    const asset = env.projectStore.upsertAsset({
      type: "prepFlow", name: "quality-check", module: "prepFlow", status: "ready",
      metadata: { graph: { ...env.serializeGraph(nodes, edges), outputNodeId: "step1" } },
    })!;
    const config: PrepFlowGraphAdapterConfig = { projectId: "proj-1", prepFlowAssetId: asset.id, sources: { src: { datasetId: dataset.id, policy: { policy: "latestReady" } } } };
    expect(env.prepFlowGraphAdapter.inputPorts).toEqual([{ name: "after", kind: "Dataset", required: false }]);

    // The latest version holds a negative amount, which assert-range refuses; the recording's version is fine.
    const latest = await env.prepFlowGraphAdapter.execute(ctx(config, makeFakeEngine()));
    expect(latest.ok).toBe(false);
    const after = await env.prepFlowGraphAdapter.execute({ ...ctx(config, makeFakeEngine()), inputs: { after: { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: vMade.id } } });
    expect(after.ok).toBe(true);
    expect(env.projectStore.getAsset(after.outputs.output.versionId!, "proj-1")?.inputs).toContain(vMade.id);
    expect(env.projectStore.getAsset(after.outputs.output.versionId!, "proj-1")?.inputs).not.toContain(vLater.id);

    // A version of some other dataset on the port changes nothing: the binding decides.
    const other = await env.prepFlowGraphAdapter.execute({ ...ctx(config, makeFakeEngine()), inputs: { after: { kind: "Dataset", projectId: "proj-1", assetId: "someone-else", versionId: vMade.id } } });
    expect(other.ok).toBe(false);
  });

  it("runs a flow that uses a step the project's people wrote, loaded from storage without the editor ever being opened", async () => {
    const env = await setup();
    const runtime = await import("../../../lib/ml/preprocessing/customSteps/runtime");
    runtime.setCustomSourceRunner((await import("../../helpers/customStepRunner")).realRunner);
    const custom = await import("../../../lib/ml/preprocessing/customSteps/store");
    await custom.useCustomSteps.getState().load("proj-1");
    expect(await custom.useCustomSteps.getState().save({ id: "user-double-amount", name: "Double amount", description: "", language: "python", code: "def transform(df):\n    return [{**r, 'twice': r['amount'] * 2} for r in df]\n", params: [], learns: false, twoInputs: false, trainingOnly: false })).toBeNull();
    // As after a reload of the page: nothing of theirs is in the registry yet.
    custom.registerCustomSteps([]);

    const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const version = await addCsvVersion(env, "proj-1", dataset.id, csv(["id", "amount"], [[1, 10], [2, 20]]));
    const nodes: PrepFlowNode[] = [
      { id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: dataset.id, datasetName: "orders" } },
      { id: "step1", type: "default", position: { x: 200, y: 0 }, data: { kind: "step", transformId: "user-double-amount", enabled: true, status: "configured", params: {} } },
    ];
    const asset = env.projectStore.upsertAsset({ type: "prepFlow", name: "uses-own-step", module: "prepFlow", status: "ready", metadata: { graph: { ...env.serializeGraph(nodes, [{ id: "e1", source: "src", target: "step1" }]), outputNodeId: "step1" } } })!;
    const config: PrepFlowGraphAdapterConfig = { projectId: "proj-1", prepFlowAssetId: asset.id, sources: { src: { datasetId: dataset.id, policy: { policy: "pinned", versionId: version.id } } } };
    const result = await env.prepFlowGraphAdapter.execute(ctx(config, makeFakeEngine()));
    expect(result.ok, result.reason).toBe(true);
    const lines = (await readVersionCsv(env, "proj-1", result.outputs.output.versionId!)).trim().split("\n");
    expect(lines[0].split(",")).toEqual(["id", "amount", "twice"]);
    expect(lines.slice(1).map((l) => Number(l.split(",")[2]))).toEqual([20, 40]);
    runtime.setCustomSourceRunner(null);
  });
});

