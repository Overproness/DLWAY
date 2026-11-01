import { describe, expect, it, afterEach } from "vitest";
import { FakeDirectory } from "../helpers/fakeFolder";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import type { RunContext } from "@/lib/ml/runContext";
import { buildBrowserRun, designProblems } from "@/lib/portable/browserRun";
import { buildPortableProject } from "@/lib/portable/export";
import { sha256 } from "@/lib/portable/hash";
import { keepRunInPortableFolder } from "@/lib/portable/keepRun";
import { setProjectFolderAccessForTests } from "@/lib/pipelines/portability/projectFolder";
import { irSchema, projectConsistencyProblems, projectSchema, runSchema } from "@/lib/portable/schema";
import { readProjectIndex, writePortableProject } from "@/lib/portable/write";
import { tfjsToCanonical, weightsOfArtifact } from "@/lib/portable/weights/convert";
import { readSafetensors } from "@/lib/portable/weights/safetensors";
import { chain, classificationHead, configured, tabular, withNode } from "./graphs";
import { build, randomize, rng } from "./oracle";

const asDir = (fake: FakeDirectory) => fake as unknown as FileSystemDirectoryHandle;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
afterEach(() => setProjectFolderAccessForTests(null));

const graph = withNode(withNode(chain(["input", { shape: "3" }], ["dense", { units: 5 }], ["batch_norm"], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n3"]), { id: "opt", type: "adam", config: { lr: 0.01 } }, ["n3"]);
const training = { epochs: 3, batchSize: 8, shuffle: true };
const dataset = { ...tabular(3, ["a", "b", "a", "b", "a", "b", "a", "b"]), versionId: "dsv_test", datasetId: "ds_test", versionNumber: 1 };

async function exported() {
  const built = await buildPortableProject({ projectId: "proj", projectName: "P", design: { id: "mg_1", name: "Net", graph, training }, dataset, runId: "run_native_1", now: new Date("2026-11-01T10:00:00.000Z") });
  if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
  const folder = new FakeDirectory();
  await writePortableProject(asDir(folder), built, null);
  setProjectFolderAccessForTests(async () => ({ ok: true, root: asDir(folder) }));
  return { built, folder };
}

/** A browser run's model: the layers of the design with weights as if trained, saved as the Builder keeps it. */
async function browserModel(g = graph) {
  const { model } = build(g);
  randomize(model, rng(31));
  return { model, artifact: await serializeModelArtifact(model, { modelName: "Net", kind: "model" }) };
}

const context = (g = graph, extra: Partial<RunContext> = {}): RunContext => ({
  source: "builder", projectId: "proj", modelGraphId: "mg_1", design: { nodes: g.nodes, connections: g.connections, training }, datasetId: "ds_test", datasetName: "table", datasetVersionId: "dsv_test", datasetVersionNumber: 1, ...extra,
});
const epochs = [{ epoch: 1, totalEpochs: 3, loss: 0.9, accuracy: 0.5, valLoss: 1, valAccuracy: 0.4 }, { epoch: 2, totalEpochs: 3, loss: 0.7, accuracy: 0.7, valLoss: 0.8, valAccuracy: 0.6 }, { epoch: 3, totalEpochs: 3, loss: 0.5, accuracy: 0.8, valLoss: 0.7, valAccuracy: 0.7 }];
const NOW = Date.parse("2026-11-01T11:00:00.000Z");
const keep = (artifact: Awaited<ReturnType<typeof browserModel>>["artifact"], ctx: RunContext | null = context(), startedAt = NOW - 90_000) =>
  keepRunInPortableFolder({ projectId: "proj", context: ctx, artifact, epochs, startedAt, now: NOW });

describe("keeping a finished browser run in the portable layout", () => {
  it("writes the run's folder, with weights that are the model's, and lists it in dlway.json", async () => {
    const { folder, built } = await exported();
    const { artifact } = await browserModel();
    const result = await keep(artifact);
    expect(result).toMatchObject({ kind: "kept" });
    if (result.kind !== "kept") return;
    expect(result.path).toMatch(/^dlway\/runs\/run_20261101110000_[0-9a-f]{6}$/);

    const read = async (name: string) => {
      let dir = await folder.getDirectoryHandle("dlway");
      for (const part of ["runs", result.runId]) dir = await dir.getDirectoryHandle(part);
      const file = await (await dir.getFileHandle(name)).getFile();
      return new Uint8Array(await file.arrayBuffer());
    };
    const run = runSchema.parse(JSON.parse(text(await read("run.json"))));
    expect(run).toMatchObject({ id: result.runId, designId: "mg_1", runtime: "browser-tfjs", status: "completed", datasetVersionId: "dsv_test", durationMs: 90_000, irHash: built.irHash });
    expect(run.environment).toMatchObject({ runtime: "browser", seeded: "false" });
    expect(run.metrics).toEqual({ loss: 0.5, accuracy: 0.8, valLoss: 0.7, valAccuracy: 0.7 });
    expect(run.dataContentHash).toBe(built.project.datasets[0].versions[0].contentHash);
    expect(JSON.parse(text(await read("history.json"))).epochs).toHaveLength(3);
    expect(JSON.parse(text(await read("config.json")))).toMatchObject({ id: result.runId, startFrom: null });

    // The weights file is the model's weights, in canonical layout, named as the IR names them.
    const weights = await read("weights.safetensors");
    expect(run.artifacts.weights).toEqual({ path: `${result.path}/weights.safetensors`, sha256: `sha256:${await sha256(weights)}` });
    const ir = irSchema.parse(JSON.parse(text(new Uint8Array(await (await (await (await (await (await folder.getDirectoryHandle("dlway")).getDirectoryHandle("designs")).getDirectoryHandle("net")).getFileHandle("ir.json")).getFile()).arrayBuffer()))));
    const expected = tfjsToCanonical(weightsOfArtifact(artifact), ir);
    if (!expected.ok) throw new Error("setup");
    const { tensors } = readSafetensors(weights);
    expect([...tensors.keys()].sort()).toEqual([...expected.tensors.keys()].sort());
    for (const [name, tensor] of expected.tensors) {
      const got = tensors.get(name)!;
      expect([got.dtype, got.shape], name).toEqual([tensor.dtype, tensor.shape]);
      expect(Buffer.from(got.bytes).equals(Buffer.from(tensor.bytes)), name).toBe(true);
    }

    const index = (await readProjectIndex(asDir(folder)))!;
    expect(index.revision).toBe(2);
    expect(index.runs).toEqual([{ id: result.runId, path: result.path, designId: "mg_1", datasetVersionId: "dsv_test", runtime: "browser-tfjs", status: "completed" }]);
    expect(projectConsistencyProblems(index)).toEqual([]);
    expect(projectSchema.safeParse(index).success).toBe(true);
    for (const name of ["config.json", "history.json", "run.json", "weights.safetensors"]) expect(index.files[`${result.path}/${name}`]).toBe(`sha256:${await sha256(await read(name))}`);
    // The design's own files are as they were.
    expect(index.files["dlway/designs/net/ir.json"]).toBe(built.project.files["dlway/designs/net/ir.json"]);
  });

  it("says nothing when there is nothing to keep it in: no folder, no portable project, a design that was never exported, a run that is not the Builder's", async () => {
    const { artifact } = await browserModel();
    setProjectFolderAccessForTests(async () => ({ ok: false, reason: "No project folder is connected." }));
    expect(await keep(artifact)).toEqual({ kind: "none" });
    setProjectFolderAccessForTests(async () => ({ ok: true, root: asDir(new FakeDirectory()) }));
    expect(await keep(artifact)).toEqual({ kind: "none" });
    await exported();
    expect(await keep(artifact, context(graph, { modelGraphId: "mg_other" }))).toEqual({ kind: "none" });
    expect(await keep(artifact, null)).toEqual({ kind: "none" });
    expect(await keep(artifact, { ...context(), source: "editor" })).toEqual({ kind: "none" });
  });

  describe("says why a run is not kept, and writes nothing", () => {
    const skipped = async (result: Awaited<ReturnType<typeof keep>>) => {
      expect(result.kind).toBe("skipped");
      return result.kind === "skipped" ? result.reason : "";
    };
    const nothingWritten = async (folder: FakeDirectory) => {
      const index = (await readProjectIndex(asDir(folder)))!;
      expect(index.revision).toBe(1);
      expect(index.runs).toEqual([]);
    };

    it("the layers changed since the export", async () => {
      const { folder } = await exported();
      const changed = configured(graph, "n1", { units: 6 });
      const { artifact } = await browserModel(changed);
      expect(await skipped(await keep(artifact, context(changed)))).toMatch(/the layers changed since the project was exported. Export the project again/);
      await nothingWritten(folder);
    });

    it("the training settings, the optimizer or the head changed", async () => {
      const { folder } = await exported();
      const { artifact } = await browserModel();
      const more = { ...context(), design: { nodes: graph.nodes, connections: graph.connections, training: { ...training, epochs: 20 } } };
      expect(await skipped(await keep(artifact, more))).toMatch(/training settings changed since the project was exported \(the export has 3 epochs, batch 8\)/);
      const sgd = { ...graph, nodes: graph.nodes.map((n) => (n.id === "opt" ? { ...n, type: "sgd", config: { lr: 0.1, momentum: 0 } } : n)) };
      expect(await skipped(await keep(artifact, context(sgd)))).toMatch(/optimizer changed/);
      const retargeted = configured(graph, "out", { targetColumn: "f0" });
      expect(await skipped(await keep(artifact, context(retargeted)))).toMatch(/Output head changed/);
      await nothingWritten(folder);
    });

    it("the dataset version was not exported, or is not named and there are several", async () => {
      await exported();
      const { artifact } = await browserModel();
      expect(await skipped(await keep(artifact, context(graph, { datasetVersionId: "dsv_elsewhere" })))).toMatch(/dsv_elsewhere\) has not been exported/);
    });

    it("the model's weights are not the design's", async () => {
      const { folder } = await exported();
      const other = chain(["input", { shape: "3" }], ["dense", { units: 9 }], ["dense", { units: 2, activation: "softmax" }]);
      const { artifact } = await browserModel(other);
      expect(await skipped(await keep(artifact))).toMatch(/the model's weights are not the design's/);
      await nothingWritten(folder);
    });

    it("the model could not be read back", async () => {
      await exported();
      expect(await skipped(await keepRunInPortableFolder({ projectId: "proj", context: context(), artifact: null, artifactPath: "models/missing.json", epochs, startedAt: null, now: NOW }))).toMatch(/could not be read back/);
    });

    it("another app wrote the project while the run was ending", async () => {
      const first = await exported();
      const { artifact } = await browserModel();
      const folder = first.folder as FakeDirectory & { reads?: number };
      const original = folder.getFileHandle.bind(folder);
      let reads = 0;
      folder.getFileHandle = async (name: string, options?: { create?: boolean }) => {
        if (name === "dlway.json" && !options?.create && ++reads === 2) {
          const handle = await original("dlway.json");
          const index = JSON.parse(await handle.getFile().then((f) => f.text()));
          const writable = await handle.createWritable();
          await writable.write(JSON.stringify({ ...index, revision: index.revision + 1 }));
          await writable.close();
          return handle;
        }
        return original(name, options);
      };
      expect(await skipped(await keep(artifact))).toMatch(/dlway\.json changed while the run was ending/);
      expect((await readProjectIndex(asDir(folder)))!.runs).toEqual([]);
    });

    it("the folder will not take the write", async () => {
      const { folder } = await exported();
      const { artifact } = await browserModel();
      folder.failures.set("weights.safetensors", "throw");
      expect(await skipped(await keep(artifact))).toMatch(/disk is full/);
      // The index was not updated, so it does not list a run whose files are not all there.
      expect((await readProjectIndex(asDir(folder)))!.runs).toEqual([]);
    });
  });
});

describe("designProblems, and buildBrowserRun on its own", () => {
  it("finds nothing wrong with the design that was exported, and builds the same run twice", async () => {
    const { built } = await exported();
    const ir = irSchema.parse(JSON.parse(text(built.files.find((f) => f.path.endsWith("/ir.json"))!.bytes)));
    expect(designProblems({ id: "mg_1", nodes: graph.nodes, connections: graph.connections, training }, ir)).toEqual([]);
    const { artifact } = await browserModel();
    const input = { index: built.project, ir, snapshot: { id: "mg_1", nodes: graph.nodes, connections: graph.connections, training }, datasetVersionId: "dsv_test", weights: weightsOfArtifact(artifact), epochs, startedAt: NOW - 1000, finishedAt: NOW };
    const a = await buildBrowserRun(input);
    const b = await buildBrowserRun(input);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) for (const f of a.files) expect(Buffer.from(f.bytes).equals(Buffer.from(b.files.find((g) => g.path === f.path)!.bytes)), f.path).toBe(true);
  });

  it("uses the only dataset version when the run does not name one, and refuses when it cannot tell", async () => {
    const { built } = await exported();
    const ir = irSchema.parse(JSON.parse(text(built.files.find((f) => f.path.endsWith("/ir.json"))!.bytes)));
    const { artifact } = await browserModel();
    const input = { index: built.project, ir, snapshot: { id: "mg_1", nodes: graph.nodes, connections: graph.connections, training }, datasetVersionId: null, weights: weightsOfArtifact(artifact), epochs, startedAt: null, finishedAt: NOW };
    expect((await buildBrowserRun(input)).ok).toBe(true);
    const two = { ...built.project, datasets: [{ ...built.project.datasets[0], versions: [...built.project.datasets[0].versions, { ...built.project.datasets[0].versions[0], id: "dsv_2", number: 2 }] }] };
    expect(await buildBrowserRun({ ...input, index: two })).toMatchObject({ ok: false, reason: expect.stringMatching(/does not say which dataset version/) });
    // An index whose ir.json was edited outside the Studio is not trusted.
    expect(await buildBrowserRun({ ...input, ir: { ...ir, training: { ...ir.training, epochs: 99 } } })).toMatchObject({ ok: false, reason: expect.stringMatching(/edited outside the Studio/) });
  });
});
