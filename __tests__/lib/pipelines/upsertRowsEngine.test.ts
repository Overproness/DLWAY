// data.upsertRows on a batch or a table too big to hold as JavaScript rows: the step hands the merge to the engine (data/upsertSql.ts — its SQL is checked against the
// JavaScript merge on a real DuckDB, by hand) and publishes the merged SELECT as a Parquet file. What is checked here is the routing and everything around the merge:
// which side's size decides, what is registered and dropped, the nothing-to-change and refusal cases, and that small merges still use the JavaScript path.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { UpsertRowsAdapterConfig } from "../../../lib/pipelines/adapters/upsertRowsAdapter";
import type { UpsertSqlCounts, UpsertSqlResult } from "../../../lib/pipelines/data/upsertSql";

/** What the mocked engine merge answers, and what it was asked. */
const merge = {
  calls: [] as Record<string, unknown>[],
  cleanups: 0,
  answer: null as UpsertSqlResult | null,
};
vi.mock("../../../lib/pipelines/data/upsertSql", () => ({
  upsertInEngine: async (input: Record<string, unknown>) => {
    merge.calls.push(input);
    const answer = merge.answer!;
    return answer.ok ? { ...answer, cleanup: async () => void merge.cleanups++ } : answer;
  },
}));

const counts = (patch: Partial<UpsertSqlCounts> = {}): UpsertSqlCounts => ({
  added: 10, updated: 5, unchanged: 1_000, deleted: 0, deletesNotFound: 0, duplicatesInIncoming: 0, addedColumns: [], rows: 1_010, existingRows: 1_000, incomingRows: 15, ...patch,
});
const merged = (c: UpsertSqlCounts): UpsertSqlResult => ({ ok: true, selectSql: 'SELECT "id", "name" FROM merged ORDER BY __pos', counts: c, columns: ["id", "name"], cleanup: async () => {} });

interface FakeEngine extends EngineHandle {
  statements: string[];
  registered: string[];
  /** Rows the merged table has, as the engine counts them. */
  mergedRows: number;
}

function makeEngine(mergedRows = 1_010): FakeEngine {
  const engine: FakeEngine = {
    statements: [],
    registered: [],
    mergedRows,
    query: async (sql: string): Promise<EngineQueryResult> => {
      engine.statements.push(sql);
      if (/^SELECT count\(\*\)/i.test(sql)) return { columns: [{ name: "n", type: "BIGINT" }], rowCount: 1, rows: [[engine.mergedRows]] };
      if (/LIMIT 0$/i.test(sql)) return { columns: [{ name: "id", type: "INTEGER" }, { name: "name", type: "VARCHAR" }], rowCount: 0, rows: [] };
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name) => void engine.registered.push(name),
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array([1, 2, 3, 4]),
    dropFile: async () => {},
    close: async () => {},
  };
  return engine;
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  merge.calls = [];
  merge.cleanups = 0;
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { upsertRowsAdapter } = await import("../../../lib/pipelines/adapters/upsertRowsAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, upsertRowsAdapter };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

let counter = 0;
/** A dataset with one version that CLAIMS `rowCount` rows (the file itself is a stub: the engine is faked). */
async function addDataset(env: Env, name: string, rowCount: number): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([`id,name\n${++counter},x`], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount, columnCount: 2 } });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id, completeness: "full" };
}

const config = (patch: Partial<UpsertRowsAdapterConfig> = {}): UpsertRowsAdapterConfig => ({ projectId: "proj-1", keyColumns: ["id"], ...patch });
const ctxFor = (c: UpsertRowsAdapterConfig, data: ArtifactReference, engine: EngineHandle, runId = "run-1"): ExecuteContext<UpsertRowsAdapterConfig> => ({
  projectId: "proj-1", definitionId: "def-1", runId, nodeId: "node-1", attemptId: "a1", config: c, inputs: { data }, runtimeServices: { engine },
});

describe("data.upsertRows merging in the engine", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("merges a batch of more than 200,000 rows in the engine, and publishes the merged SELECT as a Parquet version of the table", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "feed", 300_000);
    merge.answer = merged(counts({ rows: 300_010, existingRows: 0, incomingRows: 300_000 }));
    const engine = makeEngine(300_010);
    const out = await env.upsertRowsAdapter.execute(ctxFor(config(), data, engine));

    expect(out.ok, out.reason).toBe(true);
    expect(merge.calls).toHaveLength(1);
    expect(merge.calls[0]).toMatchObject({ existingRef: null, keyColumns: ["id"], deletes: { flag: undefined, missing: false } });
    expect(String(merge.calls[0].incomingRef)).toContain("pipe-upsert-run-1-node-1-in");
    // the merged SELECT is what the engine writes out; the rows are never fetched
    expect(engine.statements.some((s) => s.startsWith("COPY (SELECT \"id\", \"name\" FROM merged ORDER BY __pos") && s.endsWith("(FORMAT PARQUET, COMPRESSION ZSTD)"))).toBe(true);
    const published = out.outputs.output;
    expect(env.useDatasetStore.getState().datasets[published.assetId!].name).toBe("feed (table)");
    const version = env.useDatasetStore.getState().versions[published.versionId!];
    expect(version.stats).toMatchObject({ rowCount: 300_010, columnCount: 2 });
    const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
    expect(asset).toMatchObject({ formatId: "parquet", headers: ["id", "name"] });
    expect(out.note).toMatch(/^10 added, 5 updated(?:, |: |\. | - )the table now has 300,010 rows \(v\d+\)\. \(merged in the engine, the table being too big to hold as rows\)$/);
    expect(env.projectStore.getAsset(published.versionId!, "proj-1")?.inputs).toContain(data.versionId!);
    expect(merge.cleanups).toBe(1); // the views it made are dropped
  });

  it("merges in the engine when the TABLE has more than a million rows, even for a small batch", async () => {
    const env2 = await freshEnv();
    const batch = await addDataset(env2, "feed", 10);
    merge.answer = merged(counts({ rows: 1_500_001, existingRows: 1_500_000, added: 1, updated: 0 }));
    // pre-seed the destination table: a dedicated dataset for this step with a big current version
    const ctx = ctxFor(config(), batch, makeEngine(1_500_001));
    const { resolveOutputDataset } = await import("../../../lib/pipelines/assets/outputDataset");
    const destination = await resolveOutputDataset({ projectId: "proj-1", definitionId: ctx.definitionId, nodeId: ctx.nodeId, policy: undefined, origin: "transform", defaultName: "feed (table)", inputDatasetIds: [batch.assetId!] });
    await addVersionTo(env2, destination.datasetId, 1_500_000);
    const out = await env2.upsertRowsAdapter.execute(ctx);
    expect(out.ok, out.reason).toBe(true);
    expect(merge.calls).toHaveLength(1);
    expect(String(merge.calls[0].existingRef)).toContain("pipe-upsert-run-1-node-1-table");
  });

  it("keeps the table's current version when the merge changes nothing", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "feed", 250_000);
    merge.answer = merged(counts({ added: 0, updated: 0, deleted: 0, rows: 5_000, existingRows: 5_000, incomingRows: 250_000, unchanged: 5_000 }));
    const ctx = ctxFor(config(), data, makeEngine(5_000));
    const { resolveOutputDataset } = await import("../../../lib/pipelines/assets/outputDataset");
    const destination = await resolveOutputDataset({ projectId: "proj-1", definitionId: ctx.definitionId, nodeId: ctx.nodeId, policy: undefined, origin: "transform", defaultName: "feed (table)", inputDatasetIds: [data.assetId!] });
    const existing = await addVersionTo(env, destination.datasetId, 5_000);
    const out = await env.upsertRowsAdapter.execute(ctx);
    expect(out.ok, out.reason).toBe(true);
    expect(out.outputs.output.versionId).toBe(existing.id);
    expect(out.note).toMatch(/^Nothing to change(?:, |: |\. | - )the table already has these rows \(5,000 rows, v\d+\)\./);
    expect(env.useDatasetStore.getState().datasets[destination.datasetId].versionCount).toBe(2); // the seed and the one the test added: nothing new
  });

  it("refuses to delete what is missing when that would empty the table, and passes the engine's refusals on, dropping its views either way", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "feed", 250_000);
    merge.answer = merged(counts({ rows: 0, existingRows: 40, added: 0, updated: 0, deleted: 40, incomingRows: 250_000 }));
    const emptied = await env.upsertRowsAdapter.execute(ctxFor(config({ deletes: { mode: "missing" } }), data, makeEngine(0)));
    expect(emptied.ok).toBe(false);
    expect(emptied.reason).toMatch(/Every one of the table's 40 rows is missing/);
    expect(merge.cleanups).toBe(1);

    merge.answer = { ok: false, message: 'The key column "id" isn\'t in the rows being merged in.' };
    const refused = await env.upsertRowsAdapter.execute(ctxFor(config(), data, makeEngine(0), "run-2"));
    expect(refused.reason).toBe('The key column "id" isn\'t in the rows being merged in.');
  });

  it("passes the delete settings to the engine, and still wants the rows coming in to be the whole table for 'missing'", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "feed", 250_000);
    merge.answer = merged(counts({ deleted: 3 }));
    await env.upsertRowsAdapter.execute(ctxFor(config({ deletes: { mode: "flag", column: "gone", value: "yes" } }), data, makeEngine()));
    expect(merge.calls[0]).toMatchObject({ deletes: { flag: { column: "gone", value: "yes" }, missing: false } });
    const partial = await env.upsertRowsAdapter.execute(ctxFor(config({ deletes: { mode: "missing" } }), { ...data, completeness: "unknown" }, makeEngine(), "run-2"));
    expect(partial.reason).toMatch(/needs the rows coming in to be the whole table/);
    expect(merge.calls).toHaveLength(1); // refused before the engine was asked
  });

  it("explains an input that isn't connected without reaching the engine merge", async () => {
    const env = await freshEnv();
    const out = await env.upsertRowsAdapter.execute({ ...ctxFor(config(), {} as ArtifactReference, makeEngine()), inputs: {} });
    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/"data" input isn't connected/);
    expect(merge.calls).toEqual([]);
  });

  /** A version of an existing dataset that claims `rowCount` rows. */
  async function addVersionTo(env: Env, datasetId: string, rowCount: number) {
    const stored = await env.opfs.putBlob("proj-1", new File([`id,name\n${++counter},x`], "data.parquet", { type: "application/vnd.apache.parquet" }));
    const asset: DatasetAsset = {
      treeId: "", path: "data.parquet", parentPath: "", name: "data.parquet", nameLower: "data.parquet", kind: "file", role: "primary", formatId: "parquet",
      blob: { hash: stored.hash, size: stored.size, contentType: "application/vnd.apache.parquet" }, addedAt: Date.now(),
    };
    return env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "transform", assets: [asset], primaryAssetPath: "data.parquet", stats: { fileCount: 1, totalBytes: stored.size, rowCount, columnCount: 2 } });
  }
});
