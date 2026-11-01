// "Browser → native warm start": a run trained in the browser, written in the portable layout, seeds a native run (`config.json` `startFrom`), which then
// starts from the browser's weights instead of random ones. Needs Python with torch (DLWAY_PYTHON); skipped without it.

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { afterAll, describe, expect, it } from "vitest";
import { getLossAndOptimizer } from "@/components/studio/builder/tfCodeGenerator";
import type { SharedDataset } from "@/components/studio/builder/types";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { buildBrowserRun } from "@/lib/portable/browserRun";
import { buildPortableProject } from "@/lib/portable/export";
import { irSchema, projectSchema, runSchema } from "@/lib/portable/schema";
import { weightsOfArtifact } from "@/lib/portable/weights/convert";
import { chain, classificationHead, withNode } from "./graphs";
import { build, randomize, rng } from "./oracle";
import { pythonCanRun, runPython, writeProject } from "./projectOnDisk";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe.skipIf(!pythonCanRun())("a native run started from a browser run's weights", () => {
  it("loads every tensor, and starts far below where a run from random weights starts", async () => {
    const next = rng(5);
    const classes = ["a", "b", "c"];
    const headers = [...Array.from({ length: 6 }, (_, i) => `f${i}`), "label", "split"];
    const records = Array.from({ length: 96 }, (_, r) => {
      const k = r % 3;
      const row: Record<string, string | number> = {};
      for (let i = 0; i < 6; i++) row[`f${i}`] = Math.fround((next() * 2 - 1) * 0.4 + (i % 3 === k ? 1.5 : 0));
      row.label = classes[k];
      row.split = r < 72 ? "train" : "val";
      return row;
    });
    const dataset: SharedDataset = { name: "table", headers, rows: records.map((r) => headers.map((h) => r[h])), records, datasetId: "ds_t", versionId: "dsv_t", versionNumber: 1 };
    const graph = withNode(withNode(chain(["input", { shape: "6" }], ["dense", { units: 12, activation: "relu" }], ["batch_norm", { momentum: 0.9 }], ["dense", { units: 3, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n3"]), { id: "opt", type: "adam", config: { lr: 0.02 } }, ["n3"]);
    const training = { epochs: 30, batchSize: 24, shuffle: true };
    const built = await buildPortableProject({ projectId: "p", projectName: "P", design: { id: "mg_w", name: "Warm", graph, training }, dataset, runId: "run_scratch", now: new Date("2026-11-01T00:00:00.000Z") });
    if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
    const dir = mkdtempSync(join(tmpdir(), "dlway-warm-"));
    dirs.push(dir);
    writeProject(dir, built.files);

    // The browser trains the design (its optimizer and loss, `model.fit`), and the run is kept in the portable layout.
    const { model, inputShape } = build(graph);
    randomize(model, rng(9));
    model.compile({ optimizer: new Function("tf", `return ${getLossAndOptimizer(graph.nodes).optimizerExpr};`)(tf), loss: "categoricalCrossentropy", metrics: ["accuracy"] });
    const x = tf.tensor(Float32Array.from(records.slice(0, 72).flatMap((r) => Array.from({ length: 6 }, (_, i) => r[`f${i}`] as number))), [72, ...inputShape]);
    const y = tf.oneHot(tf.tensor1d(records.slice(0, 72).map((r) => classes.indexOf(String(r.label))), "int32"), 3);
    const fit = await model.fit(x, y, { epochs: 30, batchSize: 24, shuffle: false, verbose: 0 });
    const artifact = await serializeModelArtifact(model, { modelName: "Warm", kind: "model" });
    const lossHistory = fit.history.loss as number[];
    expect(lossHistory.at(-1)).toBeLessThan(0.3);

    const index = projectSchema.parse(JSON.parse(readFileSync(join(dir, "dlway.json"), "utf8")));
    const ir = irSchema.parse(JSON.parse(readFileSync(join(dir, "dlway/designs/warm/ir.json"), "utf8")));
    const browser = await buildBrowserRun({
      index, ir, snapshot: { id: "mg_w", nodes: graph.nodes, connections: graph.connections, training }, datasetVersionId: "dsv_t", weights: weightsOfArtifact(artifact),
      epochs: lossHistory.map((loss, i) => ({ epoch: i + 1, totalEpochs: 30, loss })), startedAt: Date.parse("2026-11-01T00:00:00.000Z"), finishedAt: Date.parse("2026-11-01T00:01:00.000Z"),
    });
    if (!browser.ok) throw new Error(browser.reason);
    writeProject(dir, browser.files);
    expect(runSchema.parse(JSON.parse(readFileSync(join(dir, browser.path, "run.json"), "utf8"))).runtime).toBe("browser-tfjs");

    // A native run from random weights, and one that starts from the browser's. Same design, same data, same seed.
    const configPath = (id: string) => join(dir, "dlway/runs", id, "config.json");
    const config = JSON.parse(readFileSync(configPath("run_scratch"), "utf8"));
    mkdirSync(join(dir, "dlway/runs/run_warm"), { recursive: true });
    writeFileSync(configPath("run_warm"), JSON.stringify({ ...config, id: "run_warm", startFrom: `${browser.path}/weights.safetensors` }, null, 2));
    const train = (id: string) => runPython([join(dir, "dlway/designs/warm/pytorch/runner/train.py"), "--run", `dlway/runs/${id}`, "--device", "cpu"], dir);
    const [scratch, warm] = await Promise.all([train("run_scratch"), train("run_warm")]);
    expect(scratch.code, scratch.stderr).toBe(0);
    expect(warm.code, warm.stderr).toBe(0);

    const events = (id: string) => readFileSync(join(dir, "dlway/runs", id, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const note = events("run_warm").find((e) => e.kind === "warning" && /Started from/.test(e.message));
    expect(note, "the warm start is reported").toBeDefined();
    expect(note.message).toContain(`${browser.path}/weights.safetensors`);
    // Every tensor of the model was in the browser's file, and the file held no tensor the model lacks.
    expect(note.missing).toEqual([]);
    expect(note.unexpected).toEqual([]);

    const firstLoss = (id: string) => events(id).find((e) => e.kind === "epoch").loss as number;
    expect(firstLoss("run_scratch")).toBeGreaterThan(0.5);
    expect(firstLoss("run_warm")).toBeLessThan(0.3);
    expect(runSchema.parse(JSON.parse(readFileSync(join(dir, "dlway/runs/run_warm/run.json"), "utf8"))).status).toBe("completed");
  }, 400000);
});
