// The capsule file (M4, Phase 3): a run packed into a zip, read back, and refused when anything in it was changed; and the same through a project: exported from one, imported into another,
// verifiable there. Real training and the real stores (with fake storage under them).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ZipWriter } from "../../lib/dataHub/bundle/zip";
import { memoryBlobs } from "../../lib/repro/capsule/blobs";
import { finishFor, startFor } from "../../lib/repro/capsule/builder";
import { hashOf } from "../../lib/repro/capsule/hash";
import { ARCHIVE_LIMITS, PATHS, archiveName, capsuleZipBlob, packCapsule, readCapsuleZip, unpackCapsule, type CapsuleBundle } from "../../lib/repro/archive/capsuleArchive";
import { capsuleCard } from "../../lib/repro/card";
import { methodsOf } from "../../lib/repro/methods";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { connections, headers, nodes, rows, scriptFor, trainScript } from "./fixture";
import { rowMatrix } from "../../lib/repro/capsule/capture";

const dec = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const enc = (text: string) => new TextEncoder().encode(text);

async function bundleOf(seed = 321, extra: { data?: boolean; model?: boolean } = {}): Promise<CapsuleBundle> {
  const code = scriptFor(seed);
  const trained = await trainScript(code);
  const training = { epochs: 3, batchSize: 8, shuffle: true, modelName: "toy-net", runSeed: seed };
  const start = await startFor({ code, filename: "generated_model.js", modelGraphId: "mg_1", nodes, connections, training, dataset: { datasetId: "ds_1", versionId: "dsv_1", versionNumber: 2, name: "toy", headers, records: rows } });
  const capsule = await finishFor({ start, runId: "run_1", projectId: "p", startedAt: 1, finishedAt: 2, epochs: trained.epochs, runInfo: trained.runInfo, browser: null, model: { assetId: "m", path: "browser:m", artifact: trained.artifact }, blobs: memoryBlobs() });
  const design = { nodes, connections, training };
  const model = { formatVersion: 1, kind: "model", modelName: "toy-net", savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs", modality: { input: "tabular", output: "classification" }, inputShape: [2], topology: {}, weightSpecs: trained.artifact.weightSpecs, weightDataBase64: trained.artifact.weightDataBase64 } as unknown as CapsuleBundle["model"];
  const methodsDesign = { nodes, training };
  return { capsule, code, design, rows: extra.data === false ? null : { columns: headers, rows: rowMatrix(headers, rows) }, model: extra.model === false ? null : model, methods: methodsOf(capsule, methodsDesign), card: capsuleCard(capsule, methodsDesign, { name: "toy-net" }) };
}

async function filesOf(bundle: CapsuleBundle, options = { includeData: true, includeModel: true }) {
  const packed = await packCapsule(bundle, options);
  const read = await readCapsuleZip(await capsuleZipBlob(packed));
  if (!read.ok) throw new Error(read.reason);
  return { packed, files: read.files };
}

/** The archive with one file changed and the manifest made to agree with the change: what a person editing a capsule by hand would have to do to get past the first check. */
async function withChange(files: Map<string, Uint8Array>, path: string, bytes: Uint8Array) {
  const changed = new Map(files);
  changed.set(path, bytes);
  const manifest = JSON.parse(dec(files.get(PATHS.manifest)!)) as { files: Record<string, string> };
  manifest.files[path] = await hashOf(bytes);
  changed.set(PATHS.manifest, enc(JSON.stringify(manifest)));
  return changed;
}

describe("a capsule file", () => {
  it("is read back as it was written: the capsule, the script, the design, the rows, the model, the methods and the card", async () => {
    const bundle = await bundleOf();
    const { packed, files } = await filesOf(bundle);
    expect(packed.leftOut).toEqual([]);
    expect([...files.keys()].sort()).toEqual([...Object.values(PATHS)].sort());
    const unpacked = await unpackCapsule(files);
    expect(unpacked.ok, unpacked.ok ? "" : unpacked.reason).toBe(true);
    if (!unpacked.ok) return;
    expect(unpacked.bundle.capsule).toEqual(bundle.capsule);
    expect(unpacked.bundle.code).toBe(bundle.code);
    expect(unpacked.bundle.rows).toEqual(bundle.rows);
    expect(unpacked.bundle.model!.weightDataBase64).toBe(bundle.model!.weightDataBase64);
    expect(unpacked.bundle.design!.nodes).toEqual(nodes);
    expect(unpacked.bundle.methods!.markdown).toContain("Training used");
    expect(unpacked.bundle.card).toContain("# toy-net: model card");
    expect(dec(files.get(PATHS.readme)!)).toContain(bundle.capsule.hash);
  }, 60000);

  it("says what it left out and why, in its manifest and its README", async () => {
    const { packed, files } = await filesOf(await bundleOf(7, { data: false, model: false }), { includeData: false, includeModel: false });
    expect(packed.leftOut.map((entry) => entry.path).sort()).toEqual([PATHS.model, PATHS.rows].sort());
    expect(files.has(PATHS.rows)).toBe(false);
    expect(dec(files.get(PATHS.readme)!)).toContain("Left out:");
    const unpacked = await unpackCapsule(files);
    expect(unpacked.ok && unpacked.bundle.rows).toBeNull();
    // too large for a capsule
    const tooBig = await packCapsule(await bundleOf(7), { includeData: true, includeModel: true, dataLimitBytes: 100 });
    expect(tooBig.leftOut[0]).toMatchObject({ path: PATHS.rows });
    expect(tooBig.leftOut[0].reason).toContain("more than");
  }, 60000);

  it("refuses a file changed after the capsule was made, and names it", async () => {
    const { files } = await filesOf(await bundleOf());
    // a change the manifest does not know of
    const sneaky = new Map(files);
    sneaky.set(PATHS.code, enc(`${dec(files.get(PATHS.code)!)}\n// changed`));
    expect(await unpackCapsule(sneaky)).toMatchObject({ ok: false, reason: expect.stringContaining("code/script.js was changed after the capsule was made") });
    // a change, and the manifest made to agree with it: the capsule's own checks catch it
    const script = await withChange(files, PATHS.code, enc("// another script"));
    expect(await unpackCapsule(script)).toMatchObject({ ok: false, reason: expect.stringContaining("not the script the capsule says ran") });
    const editedRows = JSON.parse(dec(files.get(PATHS.rows)!)) as { columns: string[]; rows: unknown[][] };
    editedRows.rows[0][0] = 99;
    expect(await unpackCapsule(await withChange(files, PATHS.rows, enc(JSON.stringify(editedRows))))).toMatchObject({ ok: false, reason: expect.stringContaining("not the rows the capsule says the run read") });
    const capsule = JSON.parse(dec(files.get(PATHS.capsule)!)) as { results: { metrics: Record<string, number> } };
    capsule.results.metrics.valAccuracy = 1;
    expect(await unpackCapsule(await withChange(files, PATHS.capsule, enc(JSON.stringify(capsule))))).toMatchObject({ ok: false, reason: expect.stringContaining("does not match its own hash") });
    const model = JSON.parse(dec(files.get(PATHS.model)!)) as { weightDataBase64: string };
    model.weightDataBase64 = `${model.weightDataBase64.slice(0, -8)}AAAAAAA=`;
    expect(await unpackCapsule(await withChange(files, PATHS.model, enc(JSON.stringify(model))))).toMatchObject({ ok: false, reason: expect.stringContaining("not the model the capsule says the run made") });
    const design = JSON.parse(dec(files.get(PATHS.design)!)) as { nodes: { config: Record<string, unknown> }[] };
    design.nodes[1].config.units = 1000;
    expect(await unpackCapsule(await withChange(files, PATHS.design, enc(JSON.stringify(design))))).toMatchObject({ ok: false, reason: expect.stringContaining("not the design the capsule says") });
  }, 60000);

  it("refuses a missing or an unlisted file, a manifest of another format, and a newer one", async () => {
    const { files } = await filesOf(await bundleOf());
    const without = new Map(files);
    without.delete(PATHS.model);
    expect(await unpackCapsule(without)).toMatchObject({ ok: false, reason: expect.stringContaining("missing from the archive") });
    const extra = new Map(files);
    extra.set(PATHS.methodsTex, enc("x"));
    expect((await unpackCapsule(extra)).ok).toBe(false);
    const manifest = JSON.parse(dec(files.get(PATHS.manifest)!));
    expect(await unpackCapsule(new Map([...files, [PATHS.manifest, enc(JSON.stringify({ ...manifest, format: "other" }))]]))).toMatchObject({ ok: false, reason: "This is not a DLWAY capsule." });
    expect(await unpackCapsule(new Map([...files, [PATHS.manifest, enc(JSON.stringify({ ...manifest, formatVersion: 99 }))]]))).toMatchObject({ ok: false, reason: expect.stringContaining("newer DLWAY") });
  }, 60000);

  it("is not opened when the zip itself is not what a capsule is: a path that climbs out, a file it does not have, a repeated name, too many files, a damaged byte", async () => {
    const zipOf = async (entries: [string, Uint8Array][]) => {
      const chunks: Uint8Array[] = [];
      const zip = new ZipWriter(async (chunk) => void chunks.push(chunk.slice()));
      for (const [path, bytes] of entries) await zip.addBytes(path, bytes);
      await zip.finish();
      return new Blob(chunks as BlobPart[]);
    };
    expect(await readCapsuleZip(await zipOf([["../escape.txt", enc("x")]]))).toMatchObject({ ok: false, reason: expect.stringContaining("not allowed") });
    expect(await readCapsuleZip(await zipOf([["/abs.txt", enc("x")]]))).toMatchObject({ ok: false });
    expect(await readCapsuleZip(await zipOf([["notes/secret.txt", enc("x")]]))).toMatchObject({ ok: false, reason: expect.stringContaining("does not have") });
    expect(await readCapsuleZip(await zipOf([[PATHS.card, enc("a")], [PATHS.card, enc("b")]]))).toMatchObject({ ok: false, reason: expect.stringContaining("twice") });
    const many = Array.from({ length: ARCHIVE_LIMITS.entries + 1 }, (_, i): [string, Uint8Array] => [`f${i}.txt`, enc("x")]);
    expect(await readCapsuleZip(await zipOf(many))).toMatchObject({ ok: false, reason: expect.stringContaining("at most") });
    expect(await readCapsuleZip(new Blob([enc("this is not a zip file at all, not even close")]))).toMatchObject({ ok: false });

    const good = await capsuleZipBlob(await packCapsule(await bundleOf(), { includeData: false, includeModel: false }));
    const bytes = new Uint8Array(await good.arrayBuffer());
    bytes[120] ^= 0xff; // inside the first file's data
    expect(await readCapsuleZip(new Blob([bytes as BlobPart]))).toMatchObject({ ok: false, reason: expect.stringContaining("damaged") });
  }, 60000);

  it("is named for the model and the day, and nothing a file system minds", () => {
    expect(archiveName("My Model: v2/final", Date.UTC(2026, 10, 24))).toBe("my-model-v2-final-2026-11-24.dlway-capsule.zip");
    expect(archiveName("???", Date.UTC(2026, 10, 24))).toBe("run-2026-11-24.dlway-capsule.zip");
  });
});

describe("a capsule through two projects", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("is exported from one and imported into another, where its design, script, model and capsule are, and it can be verified", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const store = await import("../../lib/project-store");
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");
    const saving = await import("../../lib/ml/modelSaving");
    const runContext = await import("../../lib/ml/runContext");
    const builder = await import("../../lib/repro/capsule/builder");
    const project = await import("../../lib/repro/archive/project");
    const read = await import("../../lib/repro/capsule/read");
    const verify = await import("../../lib/repro/verify/run");
    const blobs = await import("../../lib/repro/capsule/blobs");

    const graph = store.upsertAsset({ type: "modelGraph", name: "toy-net", status: "ready", module: "modelBuilder", inputs: [], metadata: { graph: { nodes, connections, training: { modelName: "toy-net" } } } }, "proj-1")!;
    const code = scriptFor(555);
    const trained = await trainScript(code);
    const training = { epochs: 3, batchSize: 8, shuffle: true, modelName: "toy-net", runSeed: 555 };
    const start = await builder.startFor({ code, filename: "generated_model.js", modelGraphId: graph.id, nodes, connections, training, dataset: { datasetId: null, versionId: null, versionNumber: null, name: "toy", headers, records: rows } });
    const context = runContext.builderRunContext({ modelGraphId: graph.id, design: { nodes, connections, training }, datasetId: null, datasetName: "toy", datasetVersionId: null, datasetVersionNumber: null, capsule: start });
    const model = await saving.keepTrainedModel(trained.artifact, { filename: "generated_model.js", datasetName: "toy", context, run: { runId: 1, startedAt: Date.now() - 500, epochs: trained.epochs, runInfo: trained.runInfo } });
    const original = store.getProjectAssets("proj-1").find((asset) => asset.type === "trainingRun" && asset.metadata.modelAssetId === model!.id)!;

    const exported = await project.exportRunCapsule("proj-1", original.id, { includeData: true, includeModel: true });
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.name).toMatch(/^toy-net-\d{4}-\d{2}-\d{2}\.dlway-capsule\.zip$/);
    // the dataset is not in a Data Hub here, so the rows are named as left out
    expect(exported.leftOut.map((entry) => entry.path)).toContain(PATHS.rows);

    store.setActiveProjectId("proj-2");
    const imported = await project.importCapsuleFile("proj-2", exported.blob);
    expect(imported).toMatchObject({ ok: true, alreadyThere: false, data: "not-in-capsule" });
    if (!imported.ok) return;
    const run = store.getAsset(imported.runAssetId, "proj-2")!;
    const capsule = await read.capsuleOfRun(run, "proj-2");
    const originalCapsule = (await read.capsuleOfRun(original, "proj-1"))!.capsule;
    expect(capsule).toMatchObject({ recorded: true, intact: true });
    expect(capsule!.capsule.hash).toBe(originalCapsule.hash);
    expect(run.metadata.importedFromCapsule).toMatchObject({ hash: originalCapsule.hash });
    expect(imported.modelPath).toMatch(/^browser:/);
    expect(await blobs.projectBlobs("proj-2").get(originalCapsule.code!.blob)).toBe(code);
    // the design is a model design of its own in the new project
    expect(store.getProjectAssets("proj-2").some((asset) => asset.type === "modelGraph" && asset.name === "toy-net (from a capsule)")).toBe(true);

    // importing it again is the run it already has
    expect(await project.importCapsuleFile("proj-2", exported.blob)).toMatchObject({ ok: true, alreadyThere: true, runAssetId: imported.runAssetId });

    // and it can be verified there: the script is there, the design is there; the data is what a capsule without rows lacks
    const plan = await verify.prepareVerification("proj-2", imported.runAssetId);
    expect(plan!.preconditions.checks.find((check) => check.id === "code")!.state).toBe("ok");
    expect(plan!.preconditions.checks.find((check) => check.id === "design")!.state).toBe("ok");
    expect(plan!.code).toBe(code);
  }, 120000);

  it("refuses a file that is not a capsule, with a reason a person can read", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const store = await import("../../lib/project-store");
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");
    const project = await import("../../lib/repro/archive/project");
    expect(await project.importCapsuleFile("proj-1", new Blob([enc("hello")]))).toMatchObject({ ok: false });
  });
});
