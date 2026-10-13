// data.runSql through the real adapter, dataset store and blob store, with a fake DuckDB that records what it is asked: the connected datasets become views named for
// their ports, the engine counts the result, writes it out as a Parquet file itself, and the step stores that file as the next version of a dataset — the rows never
// become JavaScript values. (The SQL itself is checked against a real DuckDB by hand — it can't run in Vitest's Node environment.)

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { RunSqlAdapterConfig } from "../../../lib/pipelines/adapters/runSqlAdapter";

interface FakeEngine extends EngineHandle {
  statements: string[];
  registered: string[];
  /** How the query goes: the rows it returns and their columns, or the error it fails with. */
  answer: { rows: number; columns: string[] } | Error;
}

const PARQUET_BYTES = new Uint8Array([0x50, 0x41, 0x52, 0x31, 1, 2, 3, 0x50, 0x41, 0x52, 0x31]); // stands in for the file the engine wrote

function makeEngine(answer: FakeEngine["answer"]): FakeEngine {
  const engine: FakeEngine = {
    statements: [],
    registered: [],
    answer,
    query: async (sql: string): Promise<EngineQueryResult> => {
      engine.statements.push(sql);
      if (/^(CREATE OR REPLACE TEMP VIEW|DROP VIEW)/i.test(sql)) return { columns: [], rowCount: 0, rows: [] };
      if (engine.answer instanceof Error) throw engine.answer;
      const columns = engine.answer.columns.map((name) => ({ name, type: "VARCHAR" }));
      if (/^SELECT count\(\*\)/i.test(sql)) return { columns: [{ name: "n", type: "BIGINT" }], rowCount: 1, rows: [[engine.answer.rows]] };
      if (/^COPY /i.test(sql)) return { columns: [], rowCount: 0, rows: [] };
      return { columns, rowCount: 0, rows: [] }; // LIMIT 0 probes: the columns, no rows
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name) => void engine.registered.push(name),
    registerFileURL: async () => {},
    readFile: async () => PARQUET_BYTES,
    dropFile: async () => {},
    close: async () => {},
  };
  return engine;
}

const answer = (rows: number, columns = ["region", "total"]) => ({ rows, columns });

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { runSqlAdapter } = await import("../../../lib/pipelines/adapters/runSqlAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, runSqlAdapter };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, name: string): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File(["a,b\n1,2"], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 1, columnCount: 2 } });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

const config = (patch: Partial<RunSqlAdapterConfig> = {}): RunSqlAdapterConfig => ({ projectId: "proj-1", sql: "select region, sum(revenue) as total from data group by region", ...patch });

function ctxFor(c: RunSqlAdapterConfig, inputs: Record<string, ArtifactReference>, engine: EngineHandle, runId = "run-1"): ExecuteContext<RunSqlAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId, nodeId: "node-1", attemptId: "a1", config: c, inputs, runtimeServices: { engine } };
}

describe("data.runSql", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("makes each connected dataset a view named for its port, has the engine write the result as Parquet, and publishes that file as a dataset of its own", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "orders");
    const other = await addDataset(env, "regions");
    const engine = makeEngine(answer(2));

    const out = await env.runSqlAdapter.execute(ctxFor(config({ sql: "select * from data join other using (id)" }), { data, other }, engine));
    expect(out.ok, out.reason).toBe(true);

    expect(engine.registered).toEqual(expect.arrayContaining(["pipe-sql-run-1-node-1-data", "pipe-sql-run-1-node-1-other"]));
    const views = engine.statements.filter((s) => s.startsWith("CREATE OR REPLACE TEMP VIEW"));
    expect(views).toEqual([`CREATE OR REPLACE TEMP VIEW "data" AS SELECT * FROM read_csv_auto('pipe-sql-run-1-node-1-data')`, `CREATE OR REPLACE TEMP VIEW "other" AS SELECT * FROM read_csv_auto('pipe-sql-run-1-node-1-other')`]);
    // The engine counts, writes the file and reports the columns — the rows themselves are never asked for.
    expect(engine.statements.some((s) => /^SELECT count\(\*\) AS n FROM \(select \* from data join other using \(id\)/.test(s))).toBe(true);
    expect(engine.statements.some((s) => /^COPY \(select \* from data join other using \(id\)\n\) TO '[^']+\.parquet' \(FORMAT PARQUET, COMPRESSION ZSTD\)$/.test(s))).toBe(true);
    expect(engine.statements.some((s) => /LIMIT 0$/.test(s))).toBe(true);
    expect(engine.statements.filter((s) => s.startsWith("DROP VIEW"))).toEqual(['DROP VIEW IF EXISTS "data"', 'DROP VIEW IF EXISTS "other"']); // nothing left behind on the engine

    const published = out.outputs.output;
    expect(published.kind).toBe("Dataset");
    expect(published.label).toBe("2 rows · 2 columns");
    expect(env.useDatasetStore.getState().datasets[published.assetId!].name).toBe("orders (query)");
    expect(out.note).toMatch(/^The query returned 2 rows × 2 columns from data, other(?:, |: |\. | - )published as v\d+\.$/);
    // The version is a Parquet file, recorded like any other: its columns, its rows, its bytes.
    const version = env.useDatasetStore.getState().versions[published.versionId!];
    expect(version.stats).toMatchObject({ rowCount: 2, columnCount: 2, totalBytes: PARQUET_BYTES.length });
    const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
    expect(asset).toMatchObject({ formatId: "parquet", name: "data.parquet", headers: ["region", "total"], rowCount: 2 });
    expect(env.projectStore.getAsset(published.versionId!, "proj-1")?.inputs).toEqual(expect.arrayContaining([data.versionId!, other.versionId!]));
    expect(version.label).toBe("SQL: select * from data join other using (id)");
  });

  it("publishes the next version of the same dataset on the next run, and leaves its inputs alone", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "orders");
    const first = await env.runSqlAdapter.execute(ctxFor(config(), { data }, makeEngine(answer(1))));
    const second = await env.runSqlAdapter.execute(ctxFor(config(), { data }, makeEngine(answer(1)), "run-2")); // another run: one run commits a step's output once
    expect(second.outputs.output.assetId).toBe(first.outputs.output.assetId);
    expect(second.outputs.output.versionId).not.toBe(first.outputs.output.versionId);
    expect(env.useDatasetStore.getState().datasets[data.assetId!].versionCount).toBe(2); // the empty first version and the one added by the test
  });

  it("does the same thing once when the same step of the same run is executed again", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "orders");
    const first = await env.runSqlAdapter.execute(ctxFor(config(), { data }, makeEngine(answer(3))));
    const again = await env.runSqlAdapter.execute(ctxFor(config(), { data }, makeEngine(answer(3))));
    expect(again.outputs.output.versionId).toBe(first.outputs.output.versionId);
    expect(again.outputs.output.label).toBe("3 rows · 2 columns");
  });

  it("refuses a query that isn't a plain read before it touches the engine", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "orders");
    const engine = makeEngine(answer(1, ["n"]));
    const refused = await env.runSqlAdapter.execute(ctxFor(config({ sql: "drop table data" }), { data }, engine));
    expect(refused.ok).toBe(false);
    expect(refused.reason).toBe("The query has to read: start it with SELECT or WITH.");
    const sneaky = await env.runSqlAdapter.execute(ctxFor(config({ sql: "select * from read_csv('https://example.com/x.csv')" }), { data }, engine));
    expect(sneaky.reason).toMatch(/read_csv\(\) isn't allowed/);
    expect(engine.statements).toEqual([]);
    expect(engine.registered).toEqual([]);
  });

  it("explains an unconnected data input, an input that can't be queried, and the tables it can read when the query names another", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "orders");
    const none = await env.runSqlAdapter.execute(ctxFor(config(), {}, makeEngine(answer(1, ["n"]))));
    expect(none.reason).toMatch(/"data" input isn't connected/);

    const gone = await env.runSqlAdapter.execute(ctxFor(config(), { data: { ...data, versionId: "dsv_missing" } }, makeEngine(answer(1, ["n"]))));
    expect(gone.ok).toBe(false);
    expect(gone.reason).toMatch(/^The "data" input/);

    const wrongTable = await env.runSqlAdapter.execute(ctxFor(config({ sql: "select * from customers" }), { data }, makeEngine(new Error("Catalog Error: Table with name customers does not exist!"))));
    expect(wrongTable.ok).toBe(false);
    expect(wrongTable.reason).toContain("The query failed: Catalog Error: Table with name customers does not exist!");
    expect(wrongTable.reason).toContain("the tables it can read are data");
    expect(wrongTable.reason).toContain('connect a dataset to "other" or "third"');
    // and the view it made is dropped even though the query failed
    const engine = makeEngine(new Error("Binder Error: column nope not found"));
    await env.runSqlAdapter.execute(ctxFor(config(), { data }, engine));
    expect(engine.statements.at(-1)).toBe('DROP VIEW IF EXISTS "data"');
  });

  it("fails rather than clip a result over the limit, and rather than publish nothing, before a dataset is made or a file written", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "orders");
    const datasetsBefore = Object.keys(env.useDatasetStore.getState().datasets).length;
    const engine = makeEngine(answer(3));
    const tooMany = await env.runSqlAdapter.execute(ctxFor(config({ maxRows: 2 }), { data }, engine));
    expect(tooMany.ok).toBe(false);
    expect(tooMany.reason).toMatch(/returns 3 rows, more than the limit of 2, so it was not published/);
    expect(engine.statements.some((s) => s.startsWith("COPY"))).toBe(false);
    expect(Object.keys(env.useDatasetStore.getState().datasets)).toHaveLength(datasetsBefore);

    const fits = await env.runSqlAdapter.execute(ctxFor(config({ maxRows: 3 }), { data }, makeEngine(answer(3))));
    expect(fits.ok).toBe(true);

    const empty = await env.runSqlAdapter.execute(ctxFor(config(), { data }, makeEngine(answer(0))));
    expect(empty.ok).toBe(false);
    expect(empty.reason).toMatch(/returned no rows/);
    expect(Object.keys(env.useDatasetStore.getState().datasets)).toHaveLength(datasetsBefore + 1); // only the one that was published
  });

  it("takes a result of a million rows by default and ten million at most, since none of them become JavaScript values", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "orders");
    const big = await env.runSqlAdapter.execute(ctxFor(config(), { data }, makeEngine(answer(900_000))));
    expect(big.ok).toBe(true);
    expect(big.outputs.output.label).toBe("900000 rows · 2 columns");
    const over = await env.runSqlAdapter.execute(ctxFor(config(), { data }, makeEngine(answer(1_000_001))));
    expect(over.reason).toMatch(/more than the limit of 1,000,000/);
    const raised = await env.runSqlAdapter.execute(ctxFor(config({ maxRows: 10_000_000 }), { data }, makeEngine(answer(1_000_001)), "run-3"));
    expect(raised.ok).toBe(true);
  });

  it("is valid with a read-only query and nothing else", async () => {
    const env = await freshEnv();
    expect((await env.runSqlAdapter.validate(config())).ok).toBe(true);
    expect((await env.runSqlAdapter.validate(config({ sql: "   " }))).ok).toBe(false);
    const bad = await env.runSqlAdapter.validate(config({ sql: "select 1; select 2" }));
    expect(bad.ok).toBe(false);
    expect(bad.issues[0].message).toMatch(/Only one query/);
    expect((await env.runSqlAdapter.validate(config({ maxRows: 0 }))).ok).toBe(false);
    expect((await env.runSqlAdapter.validate(config({ maxRows: 10_000_001 }))).ok).toBe(false);
  });
});
