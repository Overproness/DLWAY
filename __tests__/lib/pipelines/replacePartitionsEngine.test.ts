// data.replacePartitions on a batch or a table too big to hold as JavaScript rows: the step hands the replacement to the engine (data/replacePartitionsSql.ts — its SQL is
// checked against the JavaScript version on a real DuckDB, by hand) and publishes the resulting SELECT as a Parquet file. Checked here: the routing, what is registered and
// dropped, the unchanged case, and the engine's refusals.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { ReplacePartitionsAdapterConfig } from "../../../lib/pipelines/adapters/replacePartitionsAdapter";
import type { ReplacePartitionsSqlResult } from "../../../lib/pipelines/data/replacePartitionsSql";

const replacer = { calls: [] as Record<string, unknown>[], cleanups: 0, answer: null as ReplacePartitionsSqlResult | null };
vi.mock("../../../lib/pipelines/data/replacePartitionsSql", () => ({
  replacePartitionsInEngine: async (input: Record<string, unknown>) => {
    replacer.calls.push(input);
    const answer = replacer.answer!;
    return answer.ok ? { ...answer, cleanup: async () => void replacer.cleanups++ } : answer;
  },
}));

const result = (patch: { unchanged?: boolean; rows?: number; existingRows?: number; replaced?: number; added?: number } = {}): ReplacePartitionsSqlResult => ({
  ok: true,
  selectSql: 'SELECT "part", "n" FROM replaced ORDER BY __pos, __sub',
  counts: { replaced: patch.replaced ?? 3, added: patch.added ?? 1, rowsRemoved: 90_000, rowsAdded: 30_000, rows: patch.rows ?? 940_000, existingRows: patch.existingRows ?? 1_000_000 },
  addedColumns: [],
  unchanged: patch.unchanged ?? false,
  columns: ["part", "n"],
  cleanup: async () => {},
});

function makeEngine(mergedRows: number): EngineHandle & { statements: string[]; registered: string[] } {
  const engine = {
    statements: [] as string[],
    registered: [] as string[],
    query: async (sql: string): Promise<EngineQueryResult> => {
      engine.statements.push(sql);
      if (/^SELECT count\(\*\)/i.test(sql)) return { columns: [{ name: "n", type: "BIGINT" }], rowCount: 1, rows: [[mergedRows]] };
      if (/LIMIT 0$/i.test(sql)) return { columns: [{ name: "part", type: "VARCHAR" }, { name: "n", type: "INTEGER" }], rowCount: 0, rows: [] };
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name: string) => void engine.registered.push(name),
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array([1, 2, 3]),
    dropFile: async () => {},
    close: async () => {},
  };
  return engine;
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  replacer.calls = [];
  replacer.cleanups = 0;
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { replacePartitionsAdapter } = await import("../../../lib/pipelines/adapters/replacePartitionsAdapter");
  const { resolveOutputDataset } = await import("../../../lib/pipelines/assets/outputDataset");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, replacePartitionsAdapter, resolveOutputDataset };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

let counter = 0;
async function addVersionTo(env: Env, datasetId: string, rowCount: number, format = "csv") {
  const stored = await env.opfs.putBlob("proj-1", new File([`part,n\n${++counter},x`], `data.${format}`, { type: "text/plain" }));
  const asset: DatasetAsset = {
    treeId: "", path: `data.${format}`, parentPath: "", name: `data.${format}`, nameLower: `data.${format}`, kind: "file", role: "primary", formatId: format,
    blob: { hash: stored.hash, size: stored.size, contentType: "text/plain" }, addedAt: Date.now(),
  };
  return env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "import", assets: [asset], primaryAssetPath: `data.${format}`, stats: { fileCount: 1, totalBytes: stored.size, rowCount, columnCount: 2 } });
}
async function addDataset(env: Env, name: string, rowCount: number): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const version = await addVersionTo(env, dataset.id, rowCount);
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id, completeness: "full" };
}

const config = (patch: Partial<ReplacePartitionsAdapterConfig> = {}): ReplacePartitionsAdapterConfig => ({ projectId: "proj-1", partitionColumn: "part", ...patch });
const ctxFor = (c: ReplacePartitionsAdapterConfig, data: ArtifactReference, engine: EngineHandle, runId = "run-1"): ExecuteContext<ReplacePartitionsAdapterConfig> => ({
  projectId: "proj-1", definitionId: "def-1", runId, nodeId: "node-1", attemptId: "a1", config: c, inputs: { data }, runtimeServices: { engine },
});

describe("data.replacePartitions in the engine", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("replaces partitions of a table past a million rows in the engine, even for a small batch, and publishes the result as Parquet", async () => {
    const env = await freshEnv();
    const batch = await addDataset(env, "feed", 30_000);
    const ctx = ctxFor(config(), batch, makeEngine(940_000));
    const destination = await env.resolveOutputDataset({ projectId: "proj-1", definitionId: ctx.definitionId, nodeId: ctx.nodeId, policy: undefined, origin: "transform", defaultName: "feed (partitioned)", inputDatasetIds: [batch.assetId!] });
    const existing = await addVersionTo(env, destination.datasetId, 1_000_001, "parquet");
    replacer.answer = result();
    const out = await env.replacePartitionsAdapter.execute(ctx);

    expect(out.ok, out.reason).toBe(true);
    expect(replacer.calls).toHaveLength(1);
    expect(replacer.calls[0]).toMatchObject({ partitionColumn: "part" });
    expect(String(replacer.calls[0].incomingRef)).toContain("pipe-partitions-run-1-node-1-in");
    expect(String(replacer.calls[0].existingRef)).toContain("pipe-partitions-run-1-node-1-table");
    const published = out.outputs.output;
    expect(published.label).toBe("940000 rows · 2 columns");
    const version = env.useDatasetStore.getState().versions[published.versionId!];
    expect(version.stats).toMatchObject({ rowCount: 940_000, columnCount: 2 });
    expect(await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!)).toMatchObject({ formatId: "parquet" });
    expect(out.note).toMatch(/^3 partitions replaced \(90,000 rows out\), 1 added(?:, |: |\. | - )30,000 rows in; the table now has 940,000 rows \(v\d+\)\. \(merged in the engine, the table being too big to hold as rows\)$/);
    expect(env.projectStore.getAsset(published.versionId!, "proj-1")?.inputs).toEqual(expect.arrayContaining([batch.versionId!, existing.id]));
    expect(replacer.cleanups).toBe(1);
  });

  it("merges a batch of more than 200,000 rows in the engine into a table it makes", async () => {
    const env = await freshEnv();
    const batch = await addDataset(env, "feed", 250_000);
    replacer.answer = result({ replaced: 0, added: 12, rows: 250_000, existingRows: 0 });
    const out = await env.replacePartitionsAdapter.execute(ctxFor(config(), batch, makeEngine(250_000)));
    expect(out.ok, out.reason).toBe(true);
    expect(replacer.calls[0].existingRef).toBeNull();
    expect(env.useDatasetStore.getState().datasets[out.outputs.output.assetId!].name).toBe("feed (partitioned)");
  });

  it("keeps the table's current version when the partitions already held exactly these rows", async () => {
    const env = await freshEnv();
    const batch = await addDataset(env, "feed", 250_000);
    const ctx = ctxFor(config(), batch, makeEngine(1));
    const destination = await env.resolveOutputDataset({ projectId: "proj-1", definitionId: ctx.definitionId, nodeId: ctx.nodeId, policy: undefined, origin: "transform", defaultName: "feed (partitioned)", inputDatasetIds: [batch.assetId!] });
    const existing = await addVersionTo(env, destination.datasetId, 5_000);
    replacer.answer = result({ unchanged: true, rows: 5_000, existingRows: 5_000, replaced: 2, added: 0 });
    const out = await env.replacePartitionsAdapter.execute(ctx);
    expect(out.ok, out.reason).toBe(true);
    expect(out.outputs.output.versionId).toBe(existing.id);
    expect(out.note).toMatch(/^Nothing to change(?:, |: |\. | - )2 partitions already held exactly these rows \(5,000 rows, v\d+\)\.$/);
    expect(env.useDatasetStore.getState().datasets[destination.datasetId].versionCount).toBe(2);
  });

  it("passes the engine's refusals on, dropping its views, and explains an input that isn't connected", async () => {
    const env = await freshEnv();
    const batch = await addDataset(env, "feed", 250_000);
    replacer.answer = { ok: false, message: '3 of the incoming rows have no value in "part", so they can\'t say which partition to replace.' };
    const refused = await env.replacePartitionsAdapter.execute(ctxFor(config(), batch, makeEngine(0)));
    expect(refused.ok).toBe(false);
    expect(refused.reason).toMatch(/no value in "part"/);
    const none = await env.replacePartitionsAdapter.execute({ ...ctxFor(config(), batch, makeEngine(0)), inputs: {} });
    expect(none.reason).toMatch(/"data" input isn't connected/);
  });
});
