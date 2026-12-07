// A portable project folder held in memory, with one finished run in it, for the tests that read runs back. The folder is what the exporter wrote
// (buildPortableProject), the run is what the browser keeps (buildBrowserRun) with the weights of a real TF.js model, so every file is the real thing.

import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { buildBrowserRun } from "@/lib/portable/browserRun";
import { buildPortableProject } from "@/lib/portable/export";
import type { ProjectFiles } from "@/lib/portable/read";
import { weightsOfArtifact } from "@/lib/portable/weights/convert";
import { chain, classificationHead, tabular, withNode } from "./graphs";
import { build, randomize, rng } from "./oracle";

export const encode = (text: string) => new TextEncoder().encode(text);
export const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
export const json = (value: unknown) => encode(JSON.stringify(value, null, 2) + "\n");

export const graph = withNode(withNode(chain(["input", { shape: "3" }], ["dense", { units: 5 }], ["batch_norm"], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n3"]), { id: "opt", type: "adam", config: { lr: 0.01 } }, ["n3"]);
export const training = { epochs: 3, batchSize: 8, shuffle: true, modelName: "net-model" };
export const dataset = { ...tabular(3, ["a", "b", "a", "b", "a", "b", "a", "b"]), versionId: "dsv_test", datasetId: "ds_test", versionNumber: 1 };
export const epochs = [1, 2, 3].map((epoch) => ({ epoch, totalEpochs: 3, loss: 1 / epoch, accuracy: 0.5 + epoch / 10, valLoss: 1.1 / epoch, valAccuracy: 0.4 + epoch / 10 }));
export const NOW = Date.parse("2026-11-01T11:00:00.000Z");

/** A project folder as a map of paths to bytes, with one run in it. */
export async function world(options: { exported?: typeof graph } = {}) {
  // The design the folder was exported from. A test of a design the browser cannot build (a layer without weights, so the browser's model has the same ones) gives its own.
  const exported = options.exported ?? graph;
  const built = await buildPortableProject({ projectId: "proj", projectName: "P", design: { id: "mg_1", name: "Net", graph: exported, training }, dataset, runId: "run_prepared", now: new Date("2026-11-01T10:00:00.000Z") });
  if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
  const files = new Map<string, Uint8Array>(built.files.map((f) => [f.path, f.bytes]));
  const original = build(graph);
  randomize(original.model, rng(11));
  const artifact = await serializeModelArtifact(original.model, { modelName: "src", kind: "model" });
  const made = await buildBrowserRun({
    index: built.project,
    ir: JSON.parse(decode(files.get("dlway/designs/net/ir.json")!)),
    snapshot: { id: "mg_1", nodes: exported.nodes, connections: exported.connections, training },
    datasetVersionId: "dsv_test",
    weights: weightsOfArtifact(artifact),
    epochs,
    startedAt: NOW - 60_000,
    finishedAt: NOW,
    runId: "run_done",
  });
  if (!made.ok) throw new Error(made.reason);
  for (const f of made.files) files.set(f.path, f.bytes);
  files.set("dlway.json", json(made.project));
  return { files, index: made.project, built, original, artifact };
}

export function reader(files: Map<string, Uint8Array>, times: Record<string, number> = {}): ProjectFiles {
  return {
    folders: async (dir) => [...new Set([...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)).filter((rest) => rest.includes("/")).map((rest) => rest.split("/")[0]))].sort(),
    bytes: async (path) => files.get(path) ?? null,
    modifiedAt: async (path) => (path in times ? times[path] : files.has(path) ? NOW : null),
  };
}

