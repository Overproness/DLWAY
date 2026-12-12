// Opt-in (DLWAY_LIVE_DUCKDB=wasm): the data file a code export carries for a table the data engine holds (lib/export/wholeTableFile.ts) on the real DuckDB: the rows in their order, the
// columns asked for and in the order asked for, a blank as a blank, a cell with a comma, a quote or a line break as one cell, and the ceiling that stops it before the engine writes
// anything. Then the scikit-learn script made from the stand-in is run in a real Python (`DLWAY_PYTHON`) on the Parquet file the engine wrote, and trains.
import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import Papa from "papaparse";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { DUCKDB_ENABLED, USING_WASM, realEngine } from "../helpers/duckdbNodeEngine";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import { buildKerasExport } from "../../lib/export/keras";
import { writeTableFile } from "../../lib/export/wholeTableFile";
import { wholeTableStandIn } from "../../lib/portable/data/exportFromEngine";
import { classificationHead } from "../portable/graphs";
import { fixtureDataset } from "../portable/projectOnDisk";
import type { BuilderNodeData, ModelGraph } from "../../components/studio/builder/types";
import { readFileSync } from "node:fs";

const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
const ROWS = 3000;
const NAMES = ['plain', 'with, comma', 'with "quote"', "with\nline break", ""];
const python = process.env.DLWAY_PYTHON;
/** A Python with TensorFlow in it (the Keras script is the one that needs it). */
const tfPython = process.env.DLWAY_TF_PYTHON;
const dir = join(process.cwd(), "node_modules/.cache/dlway-whole-table-file-test");

describe.runIf(DUCKDB_ENABLED && USING_WASM)("the data file of a table the data engine holds, for a code export", () => {
  let engine: EngineHandle;
  beforeAll(async () => {
    engine = await realEngine();
    await engine.query(`CREATE TABLE wt (f0 DOUBLE, f1 BIGINT, name VARCHAR, day DATE, flag BOOLEAN, label VARCHAR)`);
    for (let at = 0; at < ROWS; at += 500) {
      const values = Array.from({ length: Math.min(500, ROWS - at) }, (_, k) => {
        const i = at + k;
        const name = NAMES[i % NAMES.length];
        return `(${i / 4}, ${i % 7 === 3 ? "NULL" : i}, ${name === "" ? "NULL" : `'${name.replace(/'/g, "''")}'`}, DATE '2024-01-01' + ${i % 365}, ${i % 2 === 0}, '${i % 3 === 0 ? "a" : "b"}')`;
      });
      await engine.query(`INSERT INTO wt VALUES ${values.join(", ")}`);
    }
  });
  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await engine?.close();
  });

  it("writes Parquet with every row in the table's order and only the columns asked for, in the order asked for", async () => {
    const stages: string[] = [];
    const file = await writeTableFile({ engine, reader: "wt" }, { name: "wt", columns: ["label", "f0", "f1", "name", "day", "flag"], format: "parquet", maxCells: 100_000, what: "file", onStage: (s) => stages.push(s) });
    expect(file.rows).toBe(ROWS);
    expect(stages).toEqual(["Writing the Parquet file in the engine", "Reading the data file"]);
    const rows = (await parquetReadObjects({ file: buffer(file.bytes), compressors })) as Record<string, unknown>[];
    expect(rows).toHaveLength(ROWS);
    expect(Object.keys(rows[0])).toEqual(["label", "f0", "f1", "name", "day", "flag"]);
    // the order of the table, nulls kept as nulls, a cell with a comma, a quote or a line break whole
    expect(rows.map((r) => r.f0)).toEqual(Array.from({ length: ROWS }, (_, i) => i / 4));
    expect(rows.slice(0, 8).map((r) => (r.f1 === null ? null : Number(r.f1)))).toEqual([0, 1, 2, null, 4, 5, 6, 7]);
    expect(rows.slice(0, 5).map((r) => r.name)).toEqual([...NAMES.slice(0, 4), null]);
    expect(rows.slice(0, 3).map((r) => r.label)).toEqual(["a", "b", "b"]);
    expect(rows[1].flag).toBe(false);
    // and a second table is not left behind in the engine's files
    expect((await engine.query(`SELECT count(*) FROM wt`)).rows[0][0]).toBe(ROWS);
  });

  /** The browser's disk, simulated: the engine writes the named file in its own file system and the Blob is read from there. */
  const diskEngine = (released: string[], names: string[] = []): EngineHandle => ({
    ...engine,
    readFile: async () => {
      throw new Error("the page read the file through the engine");
    },
    diskFile: async (extension) => {
      const name = `disk-${names.length}.${extension}`;
      names.push(name);
      return { sqlName: name, blob: async () => new Blob([(await engine.readFile(name)) as BlobPart]), release: async () => void released.push(name) };
    },
  });

  it("above the ceiling a Parquet file is written to the browser's disk and comes back as a Blob, the same rows as the file in the page's memory", async () => {
    const released: string[] = [];
    const columns = ["label", "f0", "f1", "name", "day", "flag"];
    const stages: string[] = [];
    // maxCells 100 is below the table's cells, so the page's own way would stop: here the disk is used
    const file = await writeTableFile({ engine: diskEngine(released), reader: "wt" }, { name: "wt", columns, format: "parquet", maxCells: 100, maxBytes: 10_000_000, what: "file", onStage: (stage) => stages.push(stage) });
    expect(file.rows).toBe(ROWS);
    expect(file.bytes.length).toBe(0);
    expect(file.blob).toBeInstanceOf(Blob);
    expect(stages).toEqual(["Writing the Parquet file to the browser's disk"]);
    const onDisk = (await parquetReadObjects({ file: buffer(new Uint8Array(await file.blob!.arrayBuffer())), compressors })) as Record<string, unknown>[];
    const inMemory = await writeTableFile({ engine, reader: "wt" }, { name: "wt", columns, format: "parquet", maxCells: 100_000, what: "file" });
    expect(onDisk).toEqual((await parquetReadObjects({ file: buffer(inMemory.bytes), compressors })) as Record<string, unknown>[]);
    expect(released, "kept until the zip has it").toEqual([]);
    await file.release!();
    expect(released).toHaveLength(1);
  });

  it("refuses a file on the disk that is more than the zip takes, gives it back, and keeps CSV and an engine with no disk to the old ceiling", async () => {
    const released: string[] = [];
    const columns = ["label", "f0", "f1"];
    await expect(writeTableFile({ engine: diskEngine(released), reader: "wt" }, { name: "wt", columns, format: "parquet", maxCells: 100, maxBytes: 1000, what: "file" })).rejects.toThrow(/data file is 0\.0 GB, more than the 0 GB a zip carries/);
    expect(released).toHaveLength(1);
    // a Node script's CSV is read whole by the script: the disk is no help, whatever the engine can do
    const asked: string[] = [];
    await expect(writeTableFile({ engine: diskEngine([], asked), reader: "wt" }, { name: "wt", columns, format: "csv", maxCells: 100, maxBytes: 10_000_000, what: "Node script's CSV" })).rejects.toThrow(/values, more than the 100 /);
    expect(asked).toEqual([]);
    // no maxBytes asked for: no disk file
    await expect(writeTableFile({ engine: diskEngine([], asked), reader: "wt" }, { name: "wt", columns, format: "parquet", maxCells: 100, what: "file" })).rejects.toThrow(/values, more than the 100 /);
    expect(asked).toEqual([]);
    // an engine whose disk is not there
    await expect(writeTableFile({ engine: { ...engine, diskFile: async () => null }, reader: "wt" }, { name: "wt", columns, format: "parquet", maxCells: 100, maxBytes: 10_000_000, what: "file" })).rejects.toThrow(/values, more than the 100 /);
  });

  it("writes CSV that reads back as the same cells, with a header", async () => {
    const file = await writeTableFile({ engine, reader: "wt" }, { name: "wt", columns: ["f0", "name", "label", "flag", "day"], format: "csv", maxCells: 100_000, what: "file" });
    const parsed = Papa.parse<string[]>(new TextDecoder().decode(file.bytes), { skipEmptyLines: false });
    const table = parsed.data.filter((row, i, all) => !(i === all.length - 1 && row.length === 1 && row[0] === ""));
    expect(table[0]).toEqual(["f0", "name", "label", "flag", "day"]);
    expect(table).toHaveLength(ROWS + 1);
    expect(table.slice(1, 6).map((r) => r[1])).toEqual(NAMES);
    expect(table[1]).toEqual(["0.0", "plain", "a", "true", "2024-01-01"]);
    expect(table[2]).toEqual(["0.25", "with, comma", "b", "false", "2024-01-02"]);
    expect(table[ROWS][0]).toBe(String((ROWS - 1) / 4));
  });

  it("stops before the engine writes anything when the file would be past the ceiling, and says so", async () => {
    const statements: string[] = [];
    const watched: EngineHandle = { ...engine, query: async (sql: string) => (statements.push(sql), engine.query(sql)) } as EngineHandle;
    await expect(writeTableFile({ engine: watched, reader: "wt" }, { name: "wt", columns: ["f0", "f1"], format: "csv", maxCells: 5000, what: "Node script's CSV" })).rejects.toThrow(
      "wt has 3,000 rows of 2 columns: 6,000 values, more than the 5,000 Node script's CSV can carry.",
    );
    expect(statements.some((s) => /^COPY/.test(s))).toBe(false);
  });

  it.runIf(!!python)("trains the scikit-learn script made from the stand-in on the Parquet file the engine wrote", async () => {
    // a table of numbers and a two-class target, written by the engine
    await engine.query(`CREATE TABLE iris AS SELECT CAST(i % 50 AS DOUBLE) / 10 + (i % 2) * 3 AS a, CAST((i * 7) % 40 AS DOUBLE) / 10 AS b, CASE WHEN i % 2 = 0 THEN 'low' ELSE 'high' END AS species FROM range(600) t(i)`);
    const nodes: BuilderNodeData[] = [
      { id: "rf", type: "random_forest", x: 0, y: 0, config: { n_estimators: 20 } },
      { id: "out", type: "output", x: 0, y: 0, config: classificationHead("species") },
    ];
    const headers = ["a", "b", "species"];
    const standIn = wholeTableStandIn({ name: "iris", headers, labelValues: { species: ["high", "low"] }, totalRows: 600 });
    const data = await writeTableFile({ engine, reader: "iris" }, { name: "iris", columns: headers, format: "parquet", maxCells: 100_000, what: "file" });
    const made = buildKerasExport({ nodes, connections: [], dataset: standIn, training: {}, name: "Whole table forest", data: { file: "data.parquet", bytes: data.bytes } });
    mkdirSync(dir, { recursive: true });
    for (const f of made.files) writeFileSync(join(dir, f.path), f.bytes);
    expect(existsSync(join(dir, "data.parquet"))).toBe(true);
    const ran = await new Promise<{ code: number; out: string }>((done) => execFile(python!, [join(dir, made.filename)], { cwd: dir, timeout: 120000, maxBuffer: 1 << 24 }, (error, stdout, stderr) => done({ code: error ? ((error as { code?: number }).code ?? 1) : 0, out: `${stdout}${stderr}` })));
    expect(ran.code, ran.out.slice(-2500)).toBe(0);
    expect(ran.out).toContain("600 rows");
  }, 150000);

  it.runIf(!!tfPython)("trains the Keras (TensorFlow) script made from the stand-in on the Parquet file the engine wrote, from the Iris MLP design", async () => {
    const graph = JSON.parse(readFileSync(join(process.cwd(), "__tests__/fixtures/portable/v1/iris-mlp/dlway/designs/iris-mlp/graph.json"), "utf8")) as ModelGraph;
    const iris = await fixtureDataset("iris-mlp", "iris");
    const features = iris.headers.filter((h) => h !== "species");
    const classes = ["setosa", "versicolor", "virginica"];
    // 6,000 rows the engine makes: each class has its own centre in every feature, a little spread
    const columns = features.map((name, f) => `CAST((i % 3) * ${f + 1} + ((i * ${7 + f}) % 10) / 10.0 AS DOUBLE) AS "${name}"`);
    await engine.query(`CREATE TABLE irisbig AS SELECT ${columns.join(", ")}, CASE i % 3 WHEN 0 THEN 'setosa' WHEN 1 THEN 'versicolor' ELSE 'virginica' END AS species FROM range(6000) t(i)`);
    const data = await writeTableFile({ engine, reader: "irisbig" }, { name: "irisbig", columns: iris.headers, format: "parquet", maxCells: 100_000, what: "file" });
    const standIn = wholeTableStandIn({ name: "irisbig", headers: iris.headers, labelValues: { species: classes }, totalRows: 6000 });
    const made = buildKerasExport({ nodes: graph.nodes, connections: graph.connections, dataset: standIn, training: { epochs: 6 }, name: "Whole table MLP", data: { file: "data.parquet", bytes: data.bytes } });
    const keras = join(dir, "keras-mlp");
    mkdirSync(keras, { recursive: true });
    for (const f of made.files) writeFileSync(join(keras, f.path), f.bytes);
    const ran = await new Promise<{ code: number; out: string }>((done) => execFile(tfPython!, [join(keras, made.filename)], { cwd: keras, timeout: 280000, maxBuffer: 1 << 24, env: { ...process.env, TF_CPP_MIN_LOG_LEVEL: "2", CUDA_VISIBLE_DEVICES: "" } }, (error, stdout, stderr) => done({ code: error ? ((error as { code?: number }).code ?? 1) : 0, out: `${stdout}${stderr}` })));
    if (process.env.DLWAY_TF_LOG) writeFileSync(process.env.DLWAY_TF_LOG, ran.out);
    expect(ran.code, ran.out.slice(-2500)).toBe(0);
    expect(ran.out).toMatch(/6[,]?000 rows|6000/);
  }, 300000);
});
