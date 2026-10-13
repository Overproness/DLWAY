// Opt-in: Run SQL publishing a Parquet version, including a three-million-row result that must not become JavaScript rows, on a REAL DuckDB (its Node build). Skipped unless DLWAY_LIVE_DUCKDB points at @duckdb/node-api's entry point — see __tests__/helpers/duckdbNodeEngine.ts.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { installLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim } from "../helpers/opfsShim";
import { describe, it, expect, vi } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";

async function setup() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  installLocalStorageShim();
  installOpfsShim();
  await import("../../lib/dataHub/formats/index");
  const projectStore = await import("../../lib/project-store");
  const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../lib/dataHub/storage/opfs");
  const { runSqlAdapter } = await import("../../lib/pipelines/adapters/runSqlAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  const add = async (name: string, csv: string) => {
    const dataset = await useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
    const stored = await opfs.putBlob("proj-1", new File([csv], "data.csv", { type: "text/csv" }));
    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [{ treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now() }],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: stored.size, rowCount: csv.trim().split("\n").length - 1, columnCount: csv.split("\n")[0].split(",").length },
    });
    return { kind: "Dataset" as const, projectId: "proj-1", assetId: dataset.id, versionId: version.id };
  };
  /** The published version's file, read back through the engine like Data Hub would. */
  const readBack = async (engine: Awaited<ReturnType<typeof realEngine>>, versionId: string, sql: (table: string) => string) => {
    const version = useDatasetStore.getState().versions[versionId];
    const asset = await useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
    const blob = await opfs.getBlobByHash("proj-1", asset!.blob!.hash);
    await engine.registerFile("readback.parquet", blob!);
    const result = await engine.query(sql("read_parquet('readback.parquet')"));
    await engine.dropFile("readback.parquet");
    return { result, asset: asset!, version };
  };
  return { add, readBack, runSqlAdapter, useDatasetStore };
}

describe.skipIf(!DUCKDB_ENABLED)("data.runSql publishing Parquet from a real DuckDB", { timeout: 180_000 }, () => {
  it("publishes an aggregate as a Parquet version whose rows read back as the query made them", async () => {
    const { add, readBack, runSqlAdapter } = await setup();
    const orders = await add("orders", "id,region,revenue\n1,east,10\n2,west,20\n3,east,5\n4,north,7");
    const engine = await realEngine();
    const out = await runSqlAdapter.execute({ projectId: "proj-1", definitionId: "d", runId: "r1", nodeId: "n1", attemptId: "a", config: { projectId: "proj-1", sql: "select region, sum(revenue) as total from data group by region order by region" }, inputs: { data: orders }, runtimeServices: { engine } } as never);
    expect(out.ok, out.reason).toBe(true);
    const { result, asset, version } = await readBack(engine, out.outputs.output.versionId!, (t) => `select * from ${t} order by region`);
    expect(result.rows).toEqual([["east", 15], ["north", 7], ["west", 20]]);
    expect(asset).toMatchObject({ formatId: "parquet", headers: ["region", "total"], rowCount: 3 });
    expect(version.stats).toMatchObject({ rowCount: 3, columnCount: 2 });
    expect(out.outputs.output.label).toBe("3 rows · 2 columns");
  });

  it("keeps real types: numbers stay numbers and text stays text in the file, unlike a CSV that is re-read", async () => {
    const { add, readBack, runSqlAdapter } = await setup();
    const t = await add("t", "id,code\n1,007\n2,0042");
    const engine = await realEngine();
    const out = await runSqlAdapter.execute({ projectId: "proj-1", definitionId: "d", runId: "r1", nodeId: "n1", attemptId: "a", config: { projectId: "proj-1", sql: "select id, cast(code as varchar) as code, id * 1.5 as scaled, true as flag from data" }, inputs: { data: t }, runtimeServices: { engine } } as never);
    expect(out.ok, out.reason).toBe(true);
    const { result } = await readBack(engine, out.outputs.output.versionId!, (tbl) => `select typeof(id), typeof(code), typeof(scaled), typeof(flag) from ${tbl} limit 1`);
    expect(result.rows[0]).toEqual(["BIGINT", "VARCHAR", expect.stringMatching(/^DECIMAL/), "BOOLEAN"]); // DuckDB typed id * 1.5 as a decimal, and the file keeps that
  });

  it("publishes a three-million-row result, fifteen times what the DataFrame steps accept, without the rows becoming JavaScript values", async () => {
    const { add, readBack, runSqlAdapter } = await setup();
    const t = await add("seed", "a\n1");
    const engine = await realEngine();
    const before = process.memoryUsage().heapUsed;
    const started = Date.now();
    const out = await runSqlAdapter.execute({
      projectId: "proj-1", definitionId: "d", runId: "r1", nodeId: "n1", attemptId: "a",
      config: { projectId: "proj-1", sql: "select i as id, i % 1000 as bucket, 'name-' || (i % 50000) as name, i * 0.5 as amount from range(0, 3000000) t(i)", maxRows: 5_000_000 },
      inputs: { data: t }, runtimeServices: { engine },
    } as never);
    const elapsed = Date.now() - started;
    expect(out.ok, out.reason).toBe(true);
    const heapGrowthMb = (process.memoryUsage().heapUsed - before) / 1024 / 1024;
    const { result, version } = await readBack(engine, out.outputs.output.versionId!, (tbl) => `select count(*), count(distinct bucket), max(id), sum(amount) from ${tbl}`);
    expect(result.rows[0].map(Number)).toEqual([3_000_000, 1000, 2_999_999, 2_249_999_250_000]);
    // 3M rows × 4 columns as JS values would be tens of millions of objects; the heap grew by a small fraction of that (the Parquet bytes and bookkeeping).
    console.log(`3M rows: ${elapsed} ms, JS heap grew ${heapGrowthMb.toFixed(1)} MB, parquet ${(version.stats.totalBytes / 1024 / 1024).toFixed(1)} MB`);
    expect(heapGrowthMb).toBeLessThan(400);
    expect(version.stats.rowCount).toBe(3_000_000);
  });

  it("refuses a result over the limit and an empty one without writing a file", async () => {
    const { add, runSqlAdapter, useDatasetStore } = await setup();
    const t = await add("seed", "a\n1");
    const engine = await realEngine();
    const base = { projectId: "proj-1", definitionId: "d", attemptId: "a", inputs: { data: t }, runtimeServices: { engine } };
    const over = await runSqlAdapter.execute({ ...base, runId: "r1", nodeId: "n1", config: { projectId: "proj-1", sql: "select * from range(0, 1000) t(i)", maxRows: 999 } } as never);
    expect(over.reason).toMatch(/returns 1,000 rows, more than the limit of 999/);
    const none = await runSqlAdapter.execute({ ...base, runId: "r2", nodeId: "n2", config: { projectId: "proj-1", sql: "select * from range(0, 10) t(i) where i > 100" } } as never);
    expect(none.reason).toMatch(/returned no rows/);
    expect(Object.values(useDatasetStore.getState().datasets).filter((d) => d.name.endsWith("(query)"))).toHaveLength(0);
  });
});
