// The TensorFlow.js Node script (M6): the Studio's own training code, run with Node on a CSV beside it.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ModelGraph } from "../../components/studio/builder/types";
import { buildNodeExport } from "../../lib/export/node";
import { fixtureDataset } from "../portable/projectOnDisk";

const graph = JSON.parse(readFileSync(join(process.cwd(), "__tests__/fixtures/portable/v1/iris-mlp/dlway/designs/iris-mlp/graph.json"), "utf8")) as ModelGraph;
// inside the repository, so the script finds @tensorflow/tfjs where `npm install` would put it
const dir = join(process.cwd(), "node_modules/.cache/dlway-node-export-test");

describe("the Node script", () => {
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("refuses what only the Studio can read", async () => {
    const dataset = await fixtureDataset("iris-mlp", "iris");
    const pictures = { ...dataset, headers: [...dataset.headers, "media_ref"] };
    expect(buildNodeExport({ nodes: graph.nodes, connections: graph.connections, dataset: pictures, training: {}, name: "x" })).toMatchObject({ ok: false });
  });

  it("trains on the CSV beside it and writes the results", async () => {
    const dataset = await fixtureDataset("iris-mlp", "iris");
    const made = buildNodeExport({ nodes: graph.nodes, connections: graph.connections, dataset, training: { epochs: 2, batchSize: 16, shuffle: true, seed: 7 }, name: "Iris MLP" });
    if (!made.ok) throw new Error(made.reason);
    expect(made.files.map((f) => f.path)).toEqual(["train.mjs", "data.csv", "package.json", "README.md"]);
    mkdirSync(dir, { recursive: true });
    for (const file of made.files) writeFileSync(join(dir, file.path), file.bytes);
    const ran = await new Promise<{ code: number; out: string }>((done) => execFile(process.execPath, [join(dir, "train.mjs")], { cwd: dir, timeout: 200000, maxBuffer: 1 << 26 }, (error, stdout, stderr) => done({ code: error ? 1 : 0, out: `${stdout}\n${stderr}` })));
    expect(ran.code, ran.out.slice(-3000)).toBe(0);
    expect(ran.out).toMatch(/Epoch 2\/2: loss=/);
    const results = JSON.parse(readFileSync(join(dir, "out/results.json"), "utf8")) as { kind: string }[];
    expect(results.filter((r) => r.kind === "epoch")).toHaveLength(2);
  }, 240000);
});
