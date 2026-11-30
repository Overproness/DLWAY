// Tables kept as partitions (lib/dataHub/partitions): Replace partitions with "keep each partition as its own file", on the real DuckDB-WASM (the engine the browser runs, driven from
// Node), through the real stores. What is checked: the first run cuts a table into partitions; a later run writes ONLY the partitions that arrive and every other one is the very
// same blob; the same rows again change nothing; a new column and a new partition; one file becomes partitions; the refusals; and that the readers other modules use (Transform's
// loader, the profile, the flat registry) read a partitioned version as one table.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { wasmEngine } from "../../helpers/duckdbWasmNodeEngine";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { ReplacePartitionsAdapterConfig } from "../../../lib/pipelines/adapters/replacePartitionsAdapter";

let engine: EngineHandle;

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { replacePartitionsAdapter } = await import("../../../lib/pipelines/adapters/replacePartitionsAdapter");
  const { registerDatasetVersionTable } = await import("../../../lib/pipelines/assets/registerDatasetVersionTable");
  const read = await import("../../../lib/dataHub/partitions/read");
  const manifestModule = await import("../../../lib/dataHub/partitions/manifest");
  const exporter = await import("../../../lib/dataHub/bundle/exportBundle");
  const importer = await import("../../../lib/dataHub/bundle/importBundle");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, replacePartitionsAdapter, registerDatasetVersionTable, read, manifestModule, exporter, importer };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** A dataset with one CSV version holding `csv`. */
async function feed(env: Env, name: string, csv: string): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([csv], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: csv.trim().split("\n").length - 1, columnCount: csv.split("\n")[0].split(",").length },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

let runCounter = 0;
async function run(env: Env, config: Partial<ReplacePartitionsAdapterConfig>, data: ArtifactReference) {
  runCounter++;
  const full: ReplacePartitionsAdapterConfig = { projectId: "proj-1", partitionColumn: "month", storage: "partitioned", ...config };
  const ctx: ExecuteContext<ReplacePartitionsAdapterConfig> = {
    projectId: "proj-1", definitionId: "def-1", runId: `run-${runCounter}`, nodeId: "node-1", attemptId: `a${runCounter}`, config: full, inputs: { data }, runtimeServices: { engine },
  };
  return env.replacePartitionsAdapter.execute(ctx);
}

/** The table a version holds, read back through the engine like a pipeline step would. */
async function rowsOf(env: Env, ref: ArtifactReference, order = "month, id") {
  const version = env.useDatasetStore.getState().versions[ref.versionId!] ?? (await env.useDatasetStore.getState().loadVersionHistory(ref.assetId!)).find((v) => v.id === ref.versionId)!;
  const sql = await env.registerDatasetVersionTable("proj-1", version, engine, `read-${Math.random().toString(36).slice(2)}`);
  const result = await engine.query(`SELECT * FROM ${sql} ORDER BY ${order}`);
  return { columns: result.columns.map((c) => c.name), rows: result.rows };
}

async function manifestOf(env: Env, ref: ArtifactReference) {
  const history = await env.useDatasetStore.getState().loadVersionHistory(ref.assetId!);
  const version = history.find((v) => v.id === ref.versionId)!;
  const primary = (await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!))!;
  return { version, primary, manifest: await env.read.readManifest("proj-1", primary) };
}

const JAN = "id,month,amount\n1,2026-01,10\n2,2026-01,20\n";
const FEB = "id,month,amount\n3,2026-02,30\n4,2026-02,40\n";
const MAR = "id,month,amount\n5,2026-03,50\n";

describe("Replace partitions, kept as partitions", () => {
  beforeEach(async () => {
    installLocalStorageShim();
    installOpfsShim();
    engine = await wasmEngine();
  });
  afterEach(async () => {
    await engine.close();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("cuts the first batch into one file per partition, and every reader sees one table", async () => {
    const env = await freshEnv();
    const incoming = await feed(env, "batch", "id,month,amount\n1,2026-01,10\n2,2026-01,20\n3,2026-02,30\n");
    const result = await run(env, {}, incoming);
    expect(result.ok).toBe(true);
    const out = result.outputs.output;
    const { version, manifest } = await manifestOf(env, out);
    expect(manifest.partitionColumn).toBe("month");
    expect(manifest.partitions.map((p) => [p.key, p.rowCount])).toEqual([["2026-01", 2], ["2026-02", 1]]);
    expect(version.stats).toMatchObject({ rowCount: 3, columnCount: 3, fileCount: 3 }); // the manifest and two partitions
    expect(await rowsOf(env, out)).toEqual({ columns: ["id", "month", "amount"], rows: [[1, "2026-01", 10], [2, "2026-01", 20], [3, "2026-02", 30]] });
    expect(result.diagnostics.join(" ")).toContain("2 partition files written, 0 kept as they were");
  });

  it("writes only the partitions that arrive; every other partition is the very same blob", async () => {
    const env = await freshEnv();
    const first = await run(env, {}, await feed(env, "jan-feb", JAN + FEB.split("\n").slice(1).join("\n")));
    const before = (await manifestOf(env, first.outputs.output)).manifest;
    expect(before.partitions.map((p) => p.key)).toEqual(["2026-01", "2026-02"]);

    // March arrives, and January again with a changed amount
    const second = await run(env, {}, await feed(env, "mar+jan", "id,month,amount\n5,2026-03,50\n1,2026-01,11\n2,2026-01,21\n"));
    expect(second.ok).toBe(true);
    const after = (await manifestOf(env, second.outputs.output)).manifest;
    expect(after.partitions.map((p) => p.key)).toEqual(["2026-01", "2026-02", "2026-03"]); // January kept its place, March went last
    expect(after.partitions[1]).toEqual(before.partitions[1]); // February: not one byte rewritten, not one field changed
    expect(after.partitions[0].hash).not.toBe(before.partitions[0].hash);
    expect(second.diagnostics.join(" ")).toContain("1 partition replaced (2 rows out), 1 added");
    expect(second.diagnostics.join(" ")).toContain("2 partition files written, 1 kept as they were");
    expect((await rowsOf(env, second.outputs.output)).rows).toEqual([[1, "2026-01", 11], [2, "2026-01", 21], [3, "2026-02", 30], [4, "2026-02", 40], [5, "2026-03", 50]]);
    // the earlier version still reads as it was
    expect((await rowsOf(env, first.outputs.output)).rows.map((r) => r[2])).toEqual([10, 20, 30, 40]);
  });

  it("adds no version when the same rows arrive again", async () => {
    const env = await freshEnv();
    const first = await run(env, {}, await feed(env, "a", JAN + FEB.split("\n").slice(1).join("\n")));
    const datasetId = first.outputs.output.assetId!;
    const count = () => env.useDatasetStore.getState().datasets[datasetId].versionCount;
    const before = count();
    const again = await run(env, {}, await feed(env, "b", FEB));
    expect(again.ok).toBe(true);
    expect(again.outputs.output.versionId).toBe(first.outputs.output.versionId);
    expect(count()).toBe(before);
    expect(again.diagnostics.join(" ")).toContain("Nothing to change");
  });

  it("adds a column: older partitions read it as empty, and the manifest says so", async () => {
    const env = await freshEnv();
    const first = await run(env, {}, await feed(env, "a", JAN));
    const second = await run(env, {}, await feed(env, "b", "id,month,amount,region\n3,2026-02,30,east\n"));
    expect(second.ok).toBe(true);
    expect(second.diagnostics.join(" ")).toContain("new column: region");
    const table = await rowsOf(env, second.outputs.output);
    expect(table.columns).toEqual(["id", "month", "amount", "region"]);
    expect(table.rows).toEqual([[1, "2026-01", 10, null], [2, "2026-01", 20, null], [3, "2026-02", 30, "east"]]);
    // the earlier version is untouched
    expect((await rowsOf(env, first.outputs.output)).columns).toEqual(["id", "month", "amount"]);
  });

  it("cuts a table that is one file into partitions the first time, in the order each partition first appears", async () => {
    const env = await freshEnv();
    const single = await run(env, { storage: "single" }, await feed(env, "a", "id,month,amount\n1,2026-02,10\n2,2026-01,20\n3,2026-02,30\n"));
    expect(single.ok).toBe(true);
    // the output dataset is the single-file table; make the next run write to it
    const output = { mode: "existing" as const, datasetId: single.outputs.output.assetId! };
    // another dataset to feed from: the single-file table must not be its own input
    const next = await run(env, { output }, await feed(env, "b", "id,month,amount\n4,2026-03,40\n"));
    expect(next.ok).toBe(true);
    expect(next.diagnostics.join(" ")).toContain("was one file and is now kept in partitions");
    const { manifest } = await manifestOf(env, next.outputs.output);
    expect(manifest.partitions.map((p) => [p.key, p.rowCount])).toEqual([["2026-02", 2], ["2026-01", 1], ["2026-03", 1]]);
    expect((await rowsOf(env, next.outputs.output, "id")).rows.map((r) => r[0])).toEqual([1, 2, 3, 4]);
  });

  it("refuses what it cannot keep exact, naming the problem", async () => {
    const env = await freshEnv();
    const noValue = await run(env, {}, await feed(env, "a", "id,month,amount\n1,,10\n"));
    expect(noValue.ok).toBe(false);
    expect(noValue.reason).toContain("no value in \"month\"");

    const noColumn = await run(env, { partitionColumn: "day" }, await feed(env, "b", JAN));
    expect(noColumn.ok).toBe(false);
    expect(noColumn.reason).toContain('The partition column "day" isn\'t in the rows coming in.');

    const first = await run(env, {}, await feed(env, "c", JAN));
    const output = { mode: "existing" as const, datasetId: first.outputs.output.assetId! };
    const otherColumn = await run(env, { output, partitionColumn: "id" }, await feed(env, "d", FEB));
    expect(otherColumn.ok).toBe(false);
    expect(otherColumn.reason).toContain('kept in partitions of "month", not "id"');

    const wrongKind = await run(env, { output }, await feed(env, "e", "id,month,amount\n9,2026-02,lots\n"));
    expect(wrongKind.ok).toBe(false);
    expect(wrongKind.reason).toContain('The column "amount" is');
    expect(wrongKind.reason).toContain("cast it to one kind first");
  });

  it("can go back to one file per version, and the data is the same", async () => {
    const env = await freshEnv();
    const first = await run(env, {}, await feed(env, "a", JAN + FEB.split("\n").slice(1).join("\n")));
    const output = { mode: "existing" as const, datasetId: first.outputs.output.assetId! };
    const back = await run(env, { storage: "single", output }, await feed(env, "b", MAR));
    expect(back.ok).toBe(true);
    const { primary } = await manifestOf(env, back.outputs.output).catch(async () => {
      const history = await env.useDatasetStore.getState().loadVersionHistory(back.outputs.output.assetId!);
      const version = history.find((v) => v.id === back.outputs.output.versionId)!;
      return { primary: (await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!))! };
    });
    expect(primary.formatId).not.toBe("partitioned-parquet");
    expect((await rowsOf(env, back.outputs.output, "id")).rows.map((r) => r[0])).toEqual([1, 2, 3, 4, 5]);
  });

  it("is read as one table by Transform's loader, the profile and the flat registry", async () => {
    const env = await freshEnv();
    const first = await run(env, {}, await feed(env, "a", JAN + FEB.split("\n").slice(1).join("\n")));
    const datasetId = first.outputs.output.assetId!;

    const { loadDatasetSource } = await import("../../../lib/dataHub/transform/loadDatasetSource");
    const source = await loadDatasetSource("proj-1", datasetId, engine, 100);
    expect(source).not.toBeNull();
    expect((await engine.query(`SELECT count(*), sum(amount) FROM ${source!.tableSql}`)).rows[0]).toEqual([4, 100]);

    const { toLegacyDataSource } = await import("../../../lib/dataHub/model/toLegacyDataSource").then((m) => ({ toLegacyDataSource: m.datasetToDataSource }));
    const state = env.useDatasetStore.getState();
    const legacy = await toLegacyDataSource(state.datasets[datasetId], state.versions[state.datasets[datasetId].currentVersionId], async () => engine);
    expect(legacy && legacy.access === "inline" ? legacy.rows.length : -1).toBe(4);

    vi.doMock("../../../lib/dataHub/engine", () => ({ createEngine: async () => engine }));
    const { openProfileSession } = await import("../../../lib/dataHub/profile/session");
    const session = await openProfileSession("proj-1", state.versions[state.datasets[datasetId].currentVersionId], true);
    expect(session.source?.kind).toBe("duckdb");
    expect(session.sampleDf.rowCount).toBe(4);
    await session.close();
    vi.doUnmock("../../../lib/dataHub/engine");
  });

  it("travels in a .dlway bundle: every partition goes in, and the copy reads as the same table", async () => {
    const env = await freshEnv();
    const first = await run(env, {}, await feed(env, "a", JAN + FEB.split("\n").slice(1).join("\n")));
    const datasetId = first.outputs.output.assetId!;
    const versions = await env.exporter.listExportableVersions(datasetId);
    const plan = await env.exporter.planExport([{ datasetId, versionIds: versions.map((v) => v.version.id) }]);
    const chunks: Uint8Array[] = [];
    await env.exporter.writeBundle("proj-1", plan, async (c) => void chunks.push(c.slice()));
    const bundle = new Blob(chunks as BlobPart[]);

    const imported = await env.importer.importBundle("proj-1", bundle, { mode: "copy" });
    const copyId = imported.datasetIds[0];
    expect(copyId).not.toBe(datasetId);
    const state = env.useDatasetStore.getState();
    const copyVersion = state.versions[state.datasets[copyId].currentVersionId];
    const primary = (await env.useDatasetStore.getState().getAsset(copyVersion.treeId, copyVersion.primaryAssetPath!))!;
    expect(primary.formatId).toBe("partitioned-parquet");
    const manifest = await env.read.readManifest("proj-1", primary);
    expect(manifest.partitions.map((p) => [p.key, p.rowCount])).toEqual([["2026-01", 2], ["2026-02", 2]]);
    const copy = await rowsOf(env, { kind: "Dataset", projectId: "proj-1", assetId: copyId, versionId: copyVersion.id });
    expect(copy.rows).toEqual([[1, "2026-01", 10], [2, "2026-01", 20], [3, "2026-02", 30], [4, "2026-02", 40]]);
  });

  it("can be written out as one Parquet file for the places that take a single file", async () => {
    const env = await freshEnv();
    const first = await run(env, {}, await feed(env, "a", JAN + FEB.split("\n").slice(1).join("\n")));
    const { primary } = await manifestOf(env, first.outputs.output);
    const file = await env.read.combinePartitions("proj-1", primary, engine);
    expect(file.name).toBe("data.parquet");
    await engine.registerFile("combined-check.parquet", file);
    expect((await engine.query(`SELECT count(*), sum(amount) FROM read_parquet('combined-check.parquet')`)).rows[0]).toEqual([4, 100]);
  });
});

describe("the manifest", () => {
  it("round-trips, and gives the same bytes for the same table", async () => {
    const m = await import("../../../lib/dataHub/partitions/manifest");
    const manifest = { kind: m.MANIFEST_KIND as "dlway-partitions", version: 1 as const, partitionColumn: "month", columns: [{ name: "id", type: "BIGINT" }], partitions: [{ key: "2026-01", path: m.partitionFilePath("2026-01"), rowCount: 2, bytes: 100, hash: "sha256-aa" }] };
    const text = m.serializeManifest(manifest);
    expect(m.parseManifest(text)).toEqual(manifest);
    expect(m.serializeManifest(JSON.parse(text))).toBe(text);
    expect(m.parseManifest("{}")).toBeNull();
    expect(m.parseManifest("not json")).toBeNull();
  });

  it("gives each key its own file name, even keys that read alike", async () => {
    const m = await import("../../../lib/dataHub/partitions/manifest");
    const paths = ["East", "east", "east!", "east/west", "", "2026-01"].map((k) => m.partitionFilePath(k));
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of paths) expect(p).toMatch(/^partitions\/[a-z0-9._-]+\.parquet$/);
  });
});
