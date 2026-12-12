// Opt-in (DLWAY_LIVE_DUCKDB=wasm): the portable export of a table the data engine holds (lib/portable/data/exportFromEngine.ts) gives the same data file, row for row, as the
// export of the same rows held by the page (exportVersion.ts): the features read as `Number(value) || 0`, the target as `String(value)` (or a number), and `__split` the
// very split the page makes (same seed, same stratification, with and without a `split` column). The engine's file is written by DuckDB, so its bytes are not the page's
// writer's: the two are compared by what they hold. Then the whole of buildPortableProject over an engine table, and the refusals.
import { createHash } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { parquetMetadata, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { DUCKDB_ENABLED, USING_WASM, realEngine } from "../helpers/duckdbNodeEngine";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import { exportDatasetVersion } from "../../lib/portable/data/exportVersion";
import { ENGINE_EXPORT_MAX_CELLS, ENGINE_EXPORT_MAX_ROWS, engineClasses, exportDatasetVersionFromEngine, numberExpression, textExpression } from "../../lib/portable/data/exportFromEngine";
import { buildPortableProject } from "../../lib/portable/export";
import { fromBuilderGraph } from "../../lib/portable/ir/fromBuilderGraph";
import { datasetManifestSchema, type Ir } from "../../lib/portable/schema";
import { writePortableProject } from "../../lib/portable/write";
import { FakeDirectory } from "../helpers/fakeFolder";
import { chain, classificationHead, withNode } from "../portable/graphs";

const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
const read = (bytes: Uint8Array) => parquetReadObjects({ file: buffer(bytes), compressors }) as Promise<Record<string, unknown>[]>;
const DIGEST = `sha256:${"0".repeat(64)}`;

const sqlValue = (value: unknown): string => (value === null || value === undefined ? "NULL" : typeof value === "number" ? String(value) : typeof value === "boolean" ? String(value) : `'${String(value).replace(/'/g, "''")}'`);

describe.runIf(DUCKDB_ENABLED && USING_WASM)("the portable export of a table the data engine holds", () => {
  let engine: EngineHandle;
  beforeAll(async () => {
    engine = await realEngine();
  });
  afterAll(async () => {
    await engine?.close();
  });

  /** A table in the engine and the same rows as the page holds them. Columns: numbers, text that is a number, a blank-ridden one, an integer, a boolean, a class and optionally `split`. */
  async function table(name: string, rows: number, opts: { split?: boolean; sorted?: boolean; classes?: string[]; floatClass?: boolean } = {}) {
    const classes = opts.classes ?? ["cat", "dog", "emu"];
    let s = 7;
    const next = () => (s = (Math.imul(1103515245, s) + 12345) & 0x7fffffff) / 0x7fffffff;
    const records = Array.from({ length: rows }, (_, i) => {
      const label = opts.floatClass ? [1, 2.5, 3][opts.sorted ? Math.floor((i * 3) / rows) : i % 3] : classes[opts.sorted ? Math.floor((i * classes.length) / rows) : Math.floor(next() * classes.length)];
      const row: Record<string, unknown> = {
        f0: Math.round(next() * 10000) / 100,
        f1: i % 17 === 3 ? null : Math.round((next() - 0.5) * 1000) / 10,
        // text holding numbers, with blanks and spaces: the page reads Number("12.5") and Number("") alike
        t: i % 11 === 4 ? "" : i % 13 === 6 ? " 7 " : String(Math.round(next() * 500) / 10),
        n: i % 9,
        flag: i % 4 === 0,
        label,
      };
      if (opts.split) row.split = ["train", "train", "train", "val", "test", "other"][i % 6];
      return row;
    });
    const headers = Object.keys(records[0]);
    const labelType = opts.floatClass ? "DOUBLE" : "VARCHAR";
    const types: Record<string, string> = { f0: "DOUBLE", f1: "DOUBLE", t: "VARCHAR", n: "BIGINT", flag: "BOOLEAN", label: labelType, split: "VARCHAR" };
    await engine.query(`CREATE TABLE ${name} (${headers.map((h) => `"${h}" ${types[h]}`).join(", ")})`);
    for (let at = 0; at < rows; at += 500) {
      await engine.query(`INSERT INTO ${name} VALUES ${records.slice(at, at + 500).map((r) => `(${headers.map((h) => sqlValue(r[h])).join(", ")})`).join(", ")}`);
    }
    // what the page holds: numbers and text as they are, a missing cell as null
    return { name, headers, records: records as Record<string, string | number>[], reader: name };
  }

  /** A one-hidden-layer classifier over the table's feature columns, compiled for `data` (the page's records, or the engine's classes). */
  function design(featureCount: number, dataset: { name: string; headers: string[]; records: Record<string, string | number>[]; labelValues?: Record<string, string[]> }, task: "classification" | "regression" = "classification"): { ir: Ir; graph: ReturnType<typeof chain> } {
    const head = task === "regression" ? { name: "label", targetColumn: "label", taskType: "regression", lossFn: "mse" } : classificationHead();
    const graph = withNode(chain(["input", { shape: String(featureCount) }], ["dense", { units: task === "regression" ? 1 : 3, activation: task === "regression" ? "linear" : "softmax" }]), { id: "out", type: "output", config: head }, ["n1"]);
    const result = fromBuilderGraph({ graph, designId: "mg_t", graphHash: DIGEST, dataset: { rows: [], ...dataset } });
    if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
    return { ir: result.ir, graph };
  }

  /** Both exports of one table, as the rows each file holds. */
  async function both(t: Awaited<ReturnType<typeof table>>, opts: { seed?: number; task?: "classification" | "regression" } = {}) {
    const classes = opts.task === "regression" ? [] : await engineClasses({ engine, reader: t.reader }, "label");
    const dataset = { name: t.name, headers: t.headers.filter((h) => h !== "split"), records: t.records };
    const withSplit = t.headers.includes("split");
    const pageDataset = { name: t.name, headers: t.headers, records: t.records.map((r) => ({ ...r, flag: (r.flag as unknown) === true ? 1 : 0 })) };
    const features = ["f0", "f1", "t", "n", "flag"];
    const { ir } = design(features.length, { ...dataset, headers: [...features, ...(withSplit ? ["split"] : []), "label"], records: [], labelValues: { label: classes } }, opts.task);
    const fromPage = await exportDatasetVersion({ ir, dataset: pageDataset, slug: "t", holdOutSeed: opts.seed });
    const fromEngine = await exportDatasetVersionFromEngine({ ir, dataset: { name: t.name, headers: pageDataset.headers, records: [] }, table: { engine, reader: t.reader }, slug: "t", holdOutSeed: opts.seed });
    return { ir, page: await read(fromPage.files[0].bytes), engine: await read(fromEngine.files[0].bytes), fromPage, fromEngine };
  }

  const same = (page: Record<string, unknown>[], eng: Record<string, unknown>[]) => {
    expect(eng).toHaveLength(page.length);
    for (let i = 0; i < page.length; i++) expect(eng[i], `row ${i}`).toEqual(page[i]);
  };

  it("holds the same rows as the page's export: a class column in file order, with the page's split", async () => {
    const t = await table("e_plain", 600);
    const { page, engine: eng, fromPage, fromEngine } = await both(t);
    same(page, eng);
    expect(fromEngine.splits).toEqual(fromPage.splits);
    expect(fromEngine.splits.validation).toBeGreaterThan(100);
  });

  it("holds the same rows when the file is sorted by class (the hold-out is drawn from every class)", async () => {
    const t = await table("e_sorted", 450, { sorted: true });
    const { page, engine: eng, fromEngine } = await both(t);
    same(page, eng);
    for (const label of ["cat", "dog", "emu"]) expect(eng.filter((r) => r.label === label && r.__split === "validation").length).toBeGreaterThan(20);
    expect(fromEngine.splits.test).toBe(0);
  });

  it("follows a split column the way the page does (train, val, test, the rest unused), and holds out nothing once there are val rows", async () => {
    const t = await table("e_split", 480, { split: true });
    const { page, engine: eng, fromEngine } = await both(t);
    same(page, eng);
    expect(new Set(eng.map((r) => r.__split))).toEqual(new Set(["train", "validation", "test", "excluded"]));
    expect(fromEngine.splits.validation).toBe(80);
  });

  it("a split column with no val rows: the engine holds out from the training rows as the page does", async () => {
    const t = await table("e_noval", 300, { split: true });
    await engine.query(`UPDATE e_noval SET split = 'train' WHERE split = 'val'`);
    const records = t.records.map((r) => (r.split === "val" ? { ...r, split: "train" } : r));
    const { page, engine: eng } = await both({ ...t, records });
    same(page, eng);
    expect(eng.filter((r) => r.__split === "validation").length).toBeGreaterThan(20);
  });

  it("uses the seed it is given, and the page's split for it", async () => {
    const t = await table("e_seed", 400);
    const a = await both(t, { seed: 7 });
    const b = await both(t, { seed: 8 });
    same(a.page, a.engine);
    same(b.page, b.engine);
    expect(a.engine.map((r) => r.__split)).not.toEqual(b.engine.map((r) => r.__split));
  });

  it("names a class the way the browser does: a whole-number float is 1, not 1.0", async () => {
    const t = await table("e_float", 300, { floatClass: true });
    expect(await engineClasses({ engine, reader: t.reader }, "label")).toEqual(["1", "2.5", "3"]);
    const { page, engine: eng } = await both(t);
    same(page, eng);
  });

  it("a regression target is a number, and the hold-out is one pool", async () => {
    const t = await table("e_reg", 350);
    const records = t.records.map((r) => ({ ...r, label: r.f0 })) as Record<string, string | number>[];
    await engine.query(`ALTER TABLE e_reg DROP COLUMN label`);
    await engine.query(`ALTER TABLE e_reg ADD COLUMN label DOUBLE`);
    await engine.query(`UPDATE e_reg SET label = f0`);
    const dataset = { name: "e_reg", headers: t.headers, records };
    const { ir } = design(5, { ...dataset, records: [], labelValues: {} }, "regression");
    const fromPage = await exportDatasetVersion({ ir, dataset: { ...dataset, records: records.map((r) => ({ ...r, flag: (r.flag as unknown) === true ? 1 : 0 })) }, slug: "t" });
    const fromEngine = await exportDatasetVersionFromEngine({ ir, dataset: { name: "e_reg", headers: t.headers, records: [] }, table: { engine, reader: "e_reg" }, slug: "t" });
    same(await read(fromPage.files[0].bytes), await read(fromEngine.files[0].bytes));
    expect(ir.data.task).toBe("regression");
  });

  it("writes the manifest the schema accepts and the file's own hash", async () => {
    const t = await table("e_manifest", 200);
    const { fromEngine } = await both(t);
    expect(datasetManifestSchema.safeParse(fromEngine.manifest).success).toBe(true);
    expect(fromEngine.manifest).toMatchObject({ rows: 200, classes: ["cat", "dog", "emu"], roles: { features: ["f0", "f1", "t", "n", "flag"], target: "label", split: "__split" } });
    expect(fromEngine.files.map((f) => f.path)).toEqual(["dlway/datasets/t/v1/data.parquet"]);
    expect(fromEngine.manifest.files[0].bytes).toBe(fromEngine.files[0].bytes.byteLength);
    expect(fromEngine.manifest.schema.map((c) => [c.name, c.type])).toEqual([["f0", "double"], ["f1", "double"], ["t", "double"], ["n", "double"], ["flag", "double"], ["label", "string"], ["__split", "string"]]);
  });

  it("is repeatable: the same table gives the same bytes", async () => {
    const t = await table("e_repeat", 250);
    const a = await both(t);
    const b = await both(t);
    expect(b.fromEngine.contentHash).toBe(a.fromEngine.contentHash);
  });

  it("stops, with the column named, for text among the features, a date, and a table that is too big", async () => {
    const t = await table("e_text", 120);
    await engine.query(`UPDATE e_text SET t = 'abc' WHERE n = 2`);
    const classes = ["cat", "dog", "emu"];
    const { ir } = design(5, { name: "e_text", headers: ["f0", "f1", "t", "n", "flag", "label"], records: [], labelValues: { label: classes } });
    const run = (reader: string, dataset = { name: "e_text", headers: t.headers, records: [] as Record<string, string | number>[] }) => exportDatasetVersionFromEngine({ ir, dataset, table: { engine, reader }, slug: "t" });
    await expect(run("e_text")).rejects.toThrow(/“t” is text \(it holds “abc”\)/);
    await engine.query(`CREATE TABLE e_date AS SELECT f0, f1, DATE '2024-01-01' AS t, n, flag, label FROM e_plain`);
    await expect(run("e_date")).rejects.toThrow(/“t” is a DATE column/);
    await engine.query(`CREATE TABLE e_nocol AS SELECT f0, f1, n, flag, label FROM e_plain`);
    await expect(run("e_nocol")).rejects.toThrow(/has no column “t”/);
    // the ceiling counts values, not bytes
    await engine.query(`CREATE TABLE e_big AS SELECT f0, f1, f0 AS t, n, flag, label FROM e_plain, range(${Math.ceil(ENGINE_EXPORT_MAX_CELLS / 600 / 7) + 1})`);
    await expect(run("e_big")).rejects.toThrow(/values, more than the 25,000,000/);
  });

  it("past the ceiling, a file the host can keep without the page (the desktop's native engine) is written as a reference, and one it cannot keep still stops", async () => {
    await table("e_plain2", 600);
    await engine.query(`CREATE TABLE e_wide AS SELECT f0, f1, f0 AS t, n, flag, label FROM e_plain2, range(${Math.ceil(ENGINE_EXPORT_MAX_CELLS / 600 / 7) + 1})`);
    const classes = ["cat", "dog", "emu"];
    const headers = ["f0", "f1", "t", "n", "flag", "label"];
    const { ir } = design(5, { name: "e_wide", headers, records: [], labelValues: { label: classes } });
    const read = vi.fn(engine.readFile.bind(engine));
    const spied: EngineHandle = { ...engine, readFile: read };
    const dataset = { name: "e_wide", headers, records: [] as Record<string, string | number>[] };
    // the host keeps the file: its bytes are never read by the page
    const asked: string[] = [];
    const kept = await exportDatasetVersionFromEngine({
      ir,
      dataset,
      table: {
        engine: spied,
        reader: "e_wide",
        keep: async (name) => {
          asked.push(name);
          return { sha256: "ab".repeat(32), size: 123_456_789, mediaRef: `engine-file:${"ab".repeat(32)}` };
        },
      },
      slug: "t",
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/^export-data-.*\.parquet$/);
    expect(read).not.toHaveBeenCalled();
    expect(kept.files).toEqual([]);
    expect(kept.references).toEqual([{ path: expect.stringMatching(/\/data\.parquet$/), sha256: "ab".repeat(32), size: 123_456_789, mediaRef: `engine-file:${"ab".repeat(32)}` }]);
    expect(kept.rows).toBeGreaterThan(3_500_000);
    expect(kept.splits.train + kept.splits.validation + kept.splits.test + kept.splits.excluded).toBe(kept.rows);
    expect(kept.manifest.files.some((file) => file.sha256 === `sha256:${"ab".repeat(32)}`), "the manifest records the kept file's hash").toBe(true);
    // a host that cannot keep it (the engine is not the native one): the page would have to read every value, so it stops as it did, after the engine wrote the file
    await expect(
      exportDatasetVersionFromEngine({ ir, dataset, table: { engine: spied, reader: "e_wide", keep: async () => null }, slug: "t" }),
    ).rejects.toThrow(/values, more than the 25,000,000/);
    expect(read).not.toHaveBeenCalled();
    // and the rows the page can decide are bounded: past 20,000,000 nothing is written
    await engine.query(`CREATE VIEW e_rows AS SELECT f0, f1, f0 AS t, n, flag, label FROM e_plain2, range(${Math.ceil(ENGINE_EXPORT_MAX_ROWS / 600) + 1})`);
    await expect(exportDatasetVersionFromEngine({ ir, dataset, table: { engine: spied, reader: "e_rows", keep: async () => null }, slug: "t" })).rejects.toThrow(/more than the 20,000,000 a project can be written from/);
  }, 600_000);

  it("past the ceiling, an engine that writes to the browser's disk gets the file there: a Blob reference hashed as a stream, kept until it is released, and released when the export fails", async () => {
    await table("e_plain3", 600);
    await engine.query(`CREATE TABLE e_wide3 AS SELECT f0, f1, f0 AS t, n, flag, label FROM e_plain3, range(${Math.ceil(ENGINE_EXPORT_MAX_CELLS / 600 / 7) + 1})`);
    const headers = ["f0", "f1", "t", "n", "flag", "label"];
    const { ir } = design(5, { name: "e_wide3", headers, records: [], labelValues: { label: ["cat", "dog", "emu"] } });
    const dataset = { name: "e_wide3", headers, records: [] as Record<string, string | number>[] };
    const wrote: string[] = [];
    const released: string[] = [];
    const read = vi.fn(engine.readFile.bind(engine));
    /** The disk, simulated: the engine writes the named file in its own file system, and the Blob is read from there the way a file on disk would be (not through the engine handle the export holds). */
    const withDisk = (blobFails = false): EngineHandle => ({
      ...engine,
      readFile: read,
      diskFile: async (extension) => {
        const name = `disk-${wrote.length}.${extension}`;
        wrote.push(name);
        return {
          sqlName: name,
          blob: async () => {
            if (blobFails) throw new Error("the disk file could not be read");
            return new Blob([(await engine.readFile(name)) as BlobPart]);
          },
          release: async () => void released.push(name),
        };
      },
    });
    const exported = await exportDatasetVersionFromEngine({ ir, dataset, table: { engine: withDisk(), reader: "e_wide3" }, slug: "t" });
    expect(exported.files).toEqual([]);
    expect(exported.references).toHaveLength(1);
    const [reference] = exported.references;
    expect(reference.path).toMatch(/\/data\.parquet$/);
    expect(reference.blob).toBeInstanceOf(Blob);
    expect(read, "the page did not read the file through the engine").not.toHaveBeenCalled();
    expect(released, "kept for the zip writer").toEqual([]);
    const bytes = new Uint8Array(await reference.blob!.arrayBuffer());
    expect(reference.size).toBe(bytes.length);
    expect(reference.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(exported.manifest.files.find((f) => f.path === reference.path)?.sha256).toBe(`sha256:${reference.sha256}`);
    expect(Number(parquetMetadata(buffer(bytes)).num_rows)).toBe(exported.rows);
    expect(exported.rows).toBeGreaterThan(3_500_000);
    expect(exported.splits.train + exported.splits.validation + exported.splits.test + exported.splits.excluded).toBe(exported.rows);
    await reference.release!();
    expect(released).toEqual([wrote[0]]);
    // an export that fails after the engine wrote the file gives the file back
    released.length = 0;
    await expect(exportDatasetVersionFromEngine({ ir, dataset, table: { engine: withDisk(true), reader: "e_wide3" }, slug: "t" })).rejects.toThrow(/could not be read/);
    expect(released).toEqual([wrote[1]]);
    // a browser with nothing to write to: it stops as before
    const none: EngineHandle = { ...engine, diskFile: async () => null };
    await expect(exportDatasetVersionFromEngine({ ir, dataset, table: { engine: none, reader: "e_wide3" }, slug: "t" })).rejects.toThrow(/values, more than the 25,000,000/);
    // a table under the ceiling still goes the old way, with no disk file asked for
    const asked = vi.fn(async () => null);
    await exportDatasetVersionFromEngine({ ir, dataset: { name: "e_plain3", headers, records: [] }, table: { engine: { ...engine, diskFile: asked }, reader: "e_plain3" }, slug: "t" });
    expect(asked).not.toHaveBeenCalled();
  }, 900_000);

  it("reads a number the way `Number(value) || 0` does, for each type it accepts", async () => {
    const expression = async (column: string, type: string, literal: string) => {
      const sql = numberExpression(column, type)!;
      return Number((await engine.query(`SELECT ${sql} FROM (SELECT ${literal} AS ${column})`)).rows[0][0]);
    };
    expect(await expression("v", "VARCHAR", "'  12.5 '")).toBe(12.5);
    expect(await expression("v", "VARCHAR", "''")).toBe(0);
    expect(await expression("v", "VARCHAR", "'1e3'")).toBe(1000);
    expect(await expression("v", "VARCHAR", "'abc'")).toBe(0);
    expect(await expression("v", "VARCHAR", "NULL::VARCHAR")).toBe(0);
    expect(await expression("v", "DOUBLE", "'NaN'::DOUBLE")).toBe(0);
    expect(await expression("v", "DOUBLE", "NULL::DOUBLE")).toBe(0);
    expect(await expression("v", "BOOLEAN", "true")).toBe(1);
    expect(await expression("v", "BOOLEAN", "NULL::BOOLEAN")).toBe(0);
    expect(await expression("v", "DECIMAL(9,2)", "12.34::DECIMAL(9,2)")).toBe(12.34);
    expect(numberExpression("v", "TIMESTAMP")).toBeNull();
    expect(numberExpression("v", "INTEGER[]")).toBeNull();
    const text = async (type: string, literal: string) => String((await engine.query(`SELECT ${textExpression("v", type)!} FROM (SELECT ${literal} AS v)`)).rows[0][0]);
    expect(await text("DOUBLE", "3.0::DOUBLE")).toBe("3");
    expect(await text("DOUBLE", "-0.0::DOUBLE")).toBe("0");
    expect(await text("DOUBLE", "2.5::DOUBLE")).toBe("2.5");
    expect(await text("DOUBLE", "0.30000000000000004::DOUBLE")).toBe("0.30000000000000004");
    expect(await text("BIGINT", "12::BIGINT")).toBe("12");
    expect(await text("BOOLEAN", "false")).toBe("false");
    expect(await text("VARCHAR", "NULL::VARCHAR")).toBe("null");
    expect(await text("VARCHAR", "''")).toBe("");
  });

  it("builds the whole project over an engine table: the IR's classes from the engine, the data file and manifest agreeing, nothing read into the page", async () => {
    const t = await table("e_project", 360, { sorted: true });
    const dataset = { name: "e_project", headers: t.headers, rows: [] as (string | number)[][], records: [] as Record<string, string | number>[] };
    const { graph } = design(5, { ...dataset, labelValues: { label: ["cat", "dog", "emu"] } });
    const stages: string[] = [];
    const built = await buildPortableProject({
      projectId: "p_1",
      projectName: "Project",
      design: { id: "mg_t", name: "Classifier", graph, training: { seed: 5 } },
      dataset: { ...dataset, headers: ["f0", "f1", "t", "n", "flag", "label"] },
      wholeTable: { engine, reader: "e_project" },
      onStage: (label) => stages.push(label),
      now: new Date("2026-12-10T10:00:00Z"),
    });
    if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
    const ir = JSON.parse(new TextDecoder().decode(built.files.find((f) => f.path.endsWith("/ir.json"))!.bytes)) as Ir;
    expect(ir.data.classes).toEqual(["cat", "dog", "emu"]);
    expect(ir.data.features).toEqual(["f0", "f1", "t", "n", "flag"]);
    const data = built.files.find((f) => f.path.endsWith("/data.parquet"))!;
    const rows = await read(data.bytes);
    expect(rows).toHaveLength(360);
    expect(Object.keys(rows[0])).toEqual(["f0", "f1", "t", "n", "flag", "label", "__split"]);
    const manifest = datasetManifestSchema.parse(JSON.parse(new TextDecoder().decode(built.files.find((f) => f.path.endsWith("/manifest.json"))!.bytes)));
    expect(manifest.rows).toBe(360);
    expect(built.project.datasets[0].versions[0].rows).toBe(360);
    expect(stages).toContain("Writing the data file in the engine");
    // written into a project folder, the file on disk is the engine's, byte for byte, and the folder checks out against the manifest
    const folder = new FakeDirectory();
    await writePortableProject(folder as unknown as FileSystemDirectoryHandle, built, null, {});
    let at = folder as unknown as FileSystemDirectoryHandle;
    for (const name of ["dlway", "datasets", "e_project", "v1"]) at = await at.getDirectoryHandle(name);
    const onDisk = new Uint8Array(await (await (await at.getFileHandle("data.parquet")).getFile()).arrayBuffer());
    expect(Buffer.from(onDisk).equals(Buffer.from(data.bytes))).toBe(true);
    expect(manifest.files[0].sha256).toBe(`sha256:${createHash("sha256").update(onDisk).digest("hex")}`);
    // the working files are gone from the engine
    expect((await engine.query(`SELECT count(*) FROM information_schema.tables WHERE table_name LIKE 'export-%'`)).rows[0][0]).toBe(0);
  });
});
