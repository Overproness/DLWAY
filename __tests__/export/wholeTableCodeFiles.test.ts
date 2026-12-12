// The Keras / scikit-learn and Node scripts of a table the data engine holds (more rows than the page does): the code is made from the table's columns and the classes the engine counted,
// with no rows, and the data file beside it is the engine's own (Parquet for Python, CSV for Node). The code is held to the code made from the same rows: it differs by the name of the data
// file and a comment, and the Node script is run on a CSV and trains.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ModelGraph } from "../../components/studio/builder/types";
import { buildKerasExport, datasetCsv } from "../../lib/export/keras";
import { buildNodeExport } from "../../lib/export/node";
import { wholeTableStandIn } from "../../lib/portable/data/exportFromEngine";
import { computeLabelValues } from "../../components/studio/builder/tfCodeGenerator";
import { fixtureDataset } from "../portable/projectOnDisk";

const graph = JSON.parse(readFileSync(join(process.cwd(), "__tests__/fixtures/portable/v1/iris-mlp/dlway/designs/iris-mlp/graph.json"), "utf8")) as ModelGraph;
const dir = join(process.cwd(), "node_modules/.cache/dlway-whole-table-code-test");
const encoder = new TextEncoder();

/** The dataset as the page holds it, and what stands for it when the engine holds the rows: its columns and the classes of each target. */
async function both() {
  const dataset = await fixtureDataset("iris-mlp", "iris");
  const targets = graph.nodes.filter((n) => n.type === "output").map((n) => String(n.config.targetColumn ?? ""));
  const labelValues = Object.fromEntries(targets.filter(Boolean).map((column) => [column, computeLabelValues(dataset, column)]));
  const standIn = wholeTableStandIn({ name: dataset.name, headers: dataset.headers, ...(dataset.mlSchema ? { mlSchema: dataset.mlSchema } : {}), labelValues, totalRows: 3_000_000 });
  return { dataset, standIn };
}

describe("the code files of a table the data engine holds", () => {
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("writes the Keras script from the stand-in as it writes it from the rows, reading data.parquet", async () => {
    const { dataset, standIn } = await both();
    const parquet = encoder.encode("PAR1 stand-in");
    const rows = buildKerasExport({ nodes: graph.nodes, connections: graph.connections, dataset, training: { epochs: 2 }, name: "Iris MLP" });
    const whole = buildKerasExport({ nodes: graph.nodes, connections: graph.connections, dataset: standIn, training: { epochs: 2 }, name: "Iris MLP", data: { file: "data.parquet", bytes: parquet } });
    expect(whole.script).toContain('"data.parquet")');
    expect(whole.script).not.toContain('"data.csv")');
    // the same script but for the file's name
    expect(whole.script.replaceAll("data.parquet", "data.csv")).toBe(rows.script);
    expect(whole.files.map((f) => f.path)).toEqual([whole.filename, "data.parquet", "requirements.txt", "README.md"]);
    expect(whole.files.find((f) => f.path === "data.parquet")?.bytes).toBe(parquet);
    expect(new TextDecoder().decode(whole.files.find((f) => f.path === "README.md")?.bytes)).toContain("`data.parquet` beside it");
  });

  it("writes the Node script from the stand-in as it writes it from the rows, counting the rows the table has", async () => {
    const { dataset, standIn } = await both();
    const csv = encoder.encode(datasetCsv(dataset));
    const rows = buildNodeExport({ nodes: graph.nodes, connections: graph.connections, dataset, training: { epochs: 2, seed: 7 }, name: "Iris MLP" });
    const whole = buildNodeExport({ nodes: graph.nodes, connections: graph.connections, dataset: standIn, training: { epochs: 2, seed: 7 }, name: "Iris MLP", data: { bytes: csv } });
    if (!rows.ok || !whole.ok) throw new Error("the export did not build");
    const script = (made: typeof rows) => new TextDecoder().decode(made.files.find((f) => f.path === "train.mjs")?.bytes);
    expect(script(whole)).toContain("(3000000 rows ×");
    // the same code but for the comment that says how many rows there are
    expect(script(whole).replace(/\(3000000 rows ×/, `(${dataset.records.length} rows ×`)).toBe(script(rows));
    expect(whole.files.find((f) => f.path === "data.csv")?.bytes).toBe(csv);
  });

  it("trains on the engine's CSV: the Node script written from the stand-in runs", async () => {
    const { dataset, standIn } = await both();
    const made = buildNodeExport({ nodes: graph.nodes, connections: graph.connections, dataset: standIn, training: { epochs: 2, batchSize: 16, shuffle: true, seed: 7 }, name: "Iris MLP", data: { bytes: encoder.encode(datasetCsv(dataset)) } });
    if (!made.ok) throw new Error(made.reason);
    mkdirSync(dir, { recursive: true });
    for (const file of made.files) writeFileSync(join(dir, file.path), file.bytes);
    const ran = await new Promise<{ code: number; out: string }>((done) => execFile(process.execPath, [join(dir, "train.mjs")], { cwd: dir, timeout: 200000, maxBuffer: 1 << 26 }, (error, stdout, stderr) => done({ code: error ? ((error as { code?: number }).code ?? 1) : 0, out: `${stdout}${stderr}` })));
    expect(ran.code, ran.out.slice(-3000)).toBe(0);
    expect(ran.out).toMatch(/Epoch 2\/2: loss=/);
  }, 240000);
});
