// Reading `dlway/runs/` back: what each folder is, and what a finished run becomes. Run on projects the exporter wrote and runs whose weights came from a
// real TF.js model, with the failures a folder that anyone can edit can have.

import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { deserializeModelArtifact, serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { canonicalJson, sha256 } from "@/lib/portable/hash";
import { RUNNING_WINDOW_MS, describeRunPlace, progressOf, readFinishedRun, scanRuns } from "@/lib/portable/read";
import { runSchema, type Project } from "@/lib/portable/schema";
import { tfjsToCanonical, weightsOfArtifact } from "@/lib/portable/weights/convert";
import { writeSafetensors } from "@/lib/portable/weights/safetensors";
import { chain } from "./graphs";
import { build, randomize, rng } from "./oracle";
import { NOW, decode, encode, graph, json, reader, world } from "./runWorld";

const tools = async () => ({ tf, serialize: serializeModelArtifact });
const run = async (w: Awaited<ReturnType<typeof world>>, id = "run_done", index: Project = w.index) => {
  const found = (await scanRuns(reader(w.files), NOW)).find((f) => f.id === id);
  if (!found || found.state !== "finished") throw new Error(`run ${id} is ${found?.state}`);
  return readFinishedRun({ files: reader(w.files), index, run: found.run, runPath: found.path, tools });
};

/** Rewrites a run's run.json (and nothing else). */
const editRun = (files: Map<string, Uint8Array>, change: (record: Record<string, unknown>) => void, id = "run_done") => {
  const record = JSON.parse(decode(files.get(`dlway/runs/${id}/run.json`)!));
  change(record);
  files.set(`dlway/runs/${id}/run.json`, json(record));
};

describe("what is in dlway/runs/", () => {
  it("tells a finished run, a prepared one, one still running, one that stopped halfway and a broken one apart", async () => {
    const w = await world();
    const f = w.files;
    f.set("dlway/runs/run_running/config.json", json({}));
    f.set("dlway/runs/run_running/events.jsonl", encode('{"kind":"started","t":1}\n{"kind":"epoch","t":2,"epoch":2,"totalEpochs":5,"loss":0.4}\n{"kind":"epoch","t":3,"epo'));
    f.set("dlway/runs/run_dead/events.jsonl", encode('{"kind":"epoch","t":2,"epoch":4,"totalEpochs":5,"loss":0.4}\n'));
    f.set("dlway/runs/run_dead/checkpoint.pt", new Uint8Array([1]));
    f.set("dlway/runs/run_bad_json/run.json", encode("{not json"));
    f.set("dlway/runs/run_bad_shape/run.json", json({ formatVersion: 1, id: "run_bad_shape" }));
    f.set("dlway/runs/run_renamed/run.json", f.get("dlway/runs/run_done/run.json")!);
    f.set("dlway/runs/run_empty/notes.txt", encode("hi"));
    const times = { "dlway/runs/run_running/events.jsonl": NOW - 30_000, "dlway/runs/run_dead/events.jsonl": NOW - RUNNING_WINDOW_MS - 1 };
    const found = Object.fromEntries((await scanRuns(reader(f, times), NOW)).map((r) => [r.id, r]));

    expect(found.run_done.state).toBe("finished");
    expect(found.run_prepared.state).toBe("prepared");
    expect(found.run_running).toMatchObject({ state: "running", progress: { epoch: 2, totalEpochs: 5, updatedAt: NOW - 30_000 } });
    expect(found.run_dead).toMatchObject({ state: "incomplete", hasCheckpoint: true, progress: { epoch: 4, totalEpochs: 5 } });
    expect(found.run_bad_json).toMatchObject({ state: "invalid", reason: "run.json is not valid JSON" });
    expect(found.run_bad_shape).toMatchObject({ state: "invalid" });
    expect((found.run_bad_shape as { reason: string }).reason).toMatch(/^run.json is not valid \(/);
    expect(found.run_renamed).toMatchObject({ state: "invalid", reason: expect.stringContaining("run_done") });
    expect(found.run_empty).toMatchObject({ state: "invalid", reason: expect.stringContaining("no config.json") });
  });

  it("finds nothing in a project that has no runs folder", async () => {
    expect(await scanRuns(reader(new Map()), NOW)).toEqual([]);
  });

  it("reads progress from an event log with a line cut short and ignores other events", () => {
    const log = ['{"kind":"started","t":1}', '{"kind":"epoch","t":2,"epoch":1,"totalEpochs":3,"loss":1}', '{"kind":"warning","t":3,"message":"epoch 9"}', '{"kind":"epoch","t":4,"epoch":2,"totalEpochs":3,"loss":0.5}', '{"kind":"epoch","t":5,"epo'].join("\n");
    expect(progressOf(log, 7)).toEqual({ epoch: 2, totalEpochs: 3, updatedAt: 7 });
    expect(progressOf("", null)).toEqual({ epoch: null, totalEpochs: null, updatedAt: null });
  });
});

describe("a finished run", () => {
  it("is recorded with what it ran with, and its model is the one the weights make", async () => {
    const w = await world();
    const { imported, model } = await run(w);
    expect(imported).toMatchObject({
      runId: "run_done", status: "completed", runtime: "browser-tfjs", designId: "mg_1", designSlug: "net", datasetVersionId: "dsv_test", datasetVersionNumber: 1,
      modelName: "net-model", epochsCompleted: 3, totalEpochs: 3, settings: { epochs: 3, batchSize: 8, shuffle: true, earlyStoppingEnabled: false }, startFrom: null, durationMs: 60_000,
    });
    expect(imported.history.map((e) => e.epoch)).toEqual([1, 2, 3]);
    expect(imported.metrics).toMatchObject({ loss: 1 / 3 });
    expect(imported.designSnapshot?.nodes).toHaveLength(graph.nodes.length);
    expect(imported.weightsPath).toBe("dlway/runs/run_done/weights.safetensors");
    if (!model.ok) throw new Error(model.note);
    expect(model.artifact).toMatchObject({ modelName: "net-model", classNames: ["a", "b"], featureNames: ["f0", "f1", "f2"], inputShape: [3] });

    // A model that predicts what the weights' own TF.js model predicted.
    const x = tf.tensor2d([[0.1, -0.4, 0.9], [1.2, 0.3, -0.7], [-1, 0.5, 0.25]]);
    const want = (w.original.model.predict(x) as tf.Tensor).dataSync();
    const got = ((await deserializeModelArtifact(model.artifact)).predict(x) as tf.Tensor).dataSync();
    for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(1e-6);
  });

  it("reads its epochs from the event log when there is no history.json", async () => {
    const w = await world();
    w.files.delete("dlway/runs/run_done/history.json");
    w.files.set("dlway/runs/run_done/events.jsonl", encode(['{"kind":"started","t":1}', ...[1, 2, 3].map((epoch) => JSON.stringify({ kind: "epoch", t: 1 + epoch, epoch, totalEpochs: 3, loss: 2 / epoch, accuracy: 0.6, valLoss: 2.5 / epoch, valAccuracy: 0.5 })), '{"kind":"completed","t":9}'].join("\n")));
    const { imported } = await run(w);
    expect(imported.history).toEqual([1, 2, 3].map((epoch) => ({ epoch, loss: 2 / epoch, accuracy: 0.6, valLoss: 2.5 / epoch, valAccuracy: 0.5 })));
    expect(imported.epochsCompleted).toBe(3);
  });

  it("keeps the record of a run that failed, without a model", async () => {
    const w = await world();
    editRun(w.files, (r) => {
      r.status = "failed";
      r.error = { code: "DATA_NOT_PRESENT", message: "the data is external" };
      (r.artifacts as Record<string, unknown>).weights = null;
    });
    const { imported, model } = await run(w);
    expect(imported).toMatchObject({ status: "failed", error: { code: "DATA_NOT_PRESENT" }, weightsPath: null });
    expect(model).toEqual({ ok: false, note: "the run failed (DATA_NOT_PRESENT)" });
  });

  it("describes a run that was stopped, and its model is the weights it stopped with", async () => {
    const w = await world();
    editRun(w.files, (r) => (r.status = "stopped"));
    const { imported, model } = await run(w);
    expect(imported.status).toBe("stopped");
    expect(model.ok).toBe(true);
  });

  it.each([
    ["weights that are not the file run.json hashed", (f: Map<string, Uint8Array>) => f.set("dlway/runs/run_done/weights.safetensors", new Uint8Array([...f.get("dlway/runs/run_done/weights.safetensors")!]).map((b, i, a) => (i === a.length - 1 ? b ^ 1 : b))), /changed or damaged/],
    ["no weights file", (f: Map<string, Uint8Array>) => f.delete("dlway/runs/run_done/weights.safetensors"), /is not in the folder/],
    ["an ir.json that was edited", (f: Map<string, Uint8Array>) => { const ir = JSON.parse(decode(f.get("dlway/designs/net/ir.json")!)); ir.training.epochs = 99; f.set("dlway/designs/net/ir.json", json(ir)); }, /not the model this run hashed/],
    ["an ir.json that is not a model", (f: Map<string, Uint8Array>) => f.set("dlway/designs/net/ir.json", json({ hello: 1 })), /not a valid model/],
    ["a graph.json that no longer describes the IR", (f: Map<string, Uint8Array>) => { const g = JSON.parse(decode(f.get("dlway/designs/net/graph.json")!)); g.nodes.find((n: { id: string }) => n.id === "n1").config.units = 9; f.set("dlway/designs/net/graph.json", json(g)); }, /no longer describes ir.json/],
    ["no graph.json", (f: Map<string, Uint8Array>) => f.delete("dlway/designs/net/graph.json"), /graph.json is not in the folder/],
  ])("keeps the record but not the model for %s", async (_what, damage, pattern) => {
    const w = await world();
    damage(w.files);
    const { imported, model } = await run(w);
    expect(imported.runId).toBe("run_done");
    expect(model.ok).toBe(false);
    if (!model.ok) expect(model.note).toMatch(pattern);
  });

  it("does not trust a weights file with a hash run.json agrees with but that is not a safetensors file", async () => {
    const w = await world();
    const junk = encode("this is not a weights file at all");
    w.files.set("dlway/runs/run_done/weights.safetensors", junk);
    editRun(w.files, (r) => ((r.artifacts as { weights: { sha256: string } }).weights.sha256 = ""));
    const record = JSON.parse(decode(w.files.get("dlway/runs/run_done/run.json")!));
    record.artifacts.weights.sha256 = `sha256:${await sha256(junk)}`;
    w.files.set("dlway/runs/run_done/run.json", json(record));
    const { model } = await run(w);
    expect(model.ok).toBe(false);
    if (!model.ok) expect(model.note).toMatch(/not a valid weights file/);
  });

  it("refuses weights that are another design's, even with a matching hash", async () => {
    const w = await world();
    // Weights of a different network, written the way the runner would write them.
    const other = build(chain(["input", { shape: "3" }], ["dense", { units: 4 }], ["dense", { units: 2, activation: "softmax" }]));
    randomize(other.model, rng(5));
    const canonical = tfjsToCanonical(weightsOfArtifact(await serializeModelArtifact(other.model, { modelName: "o", kind: "model" })), other.ir);
    if (!canonical.ok) throw new Error(canonical.problems.join("; "));
    const bytes = writeSafetensors(canonical.tensors);
    w.files.set("dlway/runs/run_done/weights.safetensors", bytes);
    editRun(w.files, (r) => ((r.artifacts as { weights: { sha256: string } }).weights.sha256 = `sha256:${"0".repeat(64)}`));
    const record = JSON.parse(decode(w.files.get("dlway/runs/run_done/run.json")!));
    record.artifacts.weights.sha256 = `sha256:${await sha256(bytes)}`;
    w.files.set("dlway/runs/run_done/run.json", json(record));
    const { model } = await run(w);
    expect(model.ok).toBe(false);
    if (!model.ok) expect(model.note).toMatch(/not the design's/);
  });

  it("says when the design was exported again after the run, and when the project does not list it", async () => {
    const w = await world();
    const exportedAgain = { ...w.index, designs: w.index.designs.map((d) => ({ ...d, irHash: `sha256:${"a".repeat(64)}` })) };
    const again = await run(w, "run_done", exportedAgain);
    expect(again.model.ok).toBe(false);
    if (!again.model.ok) expect(again.model.note).toMatch(/exported again after this run/);
    const unlisted = await run(w, "run_done", { ...w.index, designs: [] });
    expect(unlisted.model.ok).toBe(false);
    if (!unlisted.model.ok) expect(unlisted.model.note).toMatch(/does not list the design/);
    expect(unlisted.imported.designSlug).toBeNull();
  });

  it("refuses an artifact path that leaves the run's folder", async () => {
    const w = await world();
    editRun(w.files, (r) => ((r.artifacts as { weights: { path: string } }).weights.path = "dlway/designs/net/ir.json"));
    const { model } = await run(w);
    expect(model.ok).toBe(false);
    if (!model.ok) expect(model.note).toMatch(/outside the run's own folder/);
  });

  it("keeps a run.json that passes the run schema as the one it read", async () => {
    const w = await world();
    const parsed = runSchema.parse(JSON.parse(decode(w.files.get("dlway/runs/run_done/run.json")!)));
    expect(`sha256:${await sha256(canonicalJson((await run(w)).imported.ir))}`).toBe(parsed.irHash);
  });
});

describe("where a run was made", () => {
  it.each([
    [{ runtime: "browser-tfjs", hardware: { device: "browser" }, writerApp: "web-studio" }, "Browser"],
    [{ runtime: "native-pytorch", hardware: { device: "cuda", name: "NVIDIA GeForce RTX 3050 Laptop GPU" }, writerApp: "desktop" }, "RTX 3050 Laptop GPU · Desktop"],
    [{ runtime: "native-pytorch", hardware: { device: "cpu" }, writerApp: "runner" }, "CPU · Python runner"],
    [{ runtime: "native-pytorch", hardware: { device: "cpu", name: "Intel64 Family 6 Model 140 Stepping 1, GenuineIntel" }, writerApp: "runner" }, "CPU · Python runner"],
    [{ runtime: "native-pytorch", hardware: { device: "mps" }, writerApp: null }, "MPS"],
    [{ runtime: "native-pytorch", hardware: null, writerApp: null }, "native"],
  ])("%j is %s", (place, label) => {
    expect(describeRunPlace(place)).toBe(label);
  });
});
