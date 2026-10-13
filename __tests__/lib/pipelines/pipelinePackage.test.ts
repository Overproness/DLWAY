// Self-contained pipeline packages: a package carries the pipeline plus the datasets (all the versions it pins), browser
// models and saved graphs its steps read, and importing it into another project brings COPIES of all of them and saves a
// new draft whose steps point at those copies. Nothing is written when any part of the package is unreadable.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { PipelineNode } from "../../../lib/pipelines/types";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import { asHandle, FakeDirectory } from "../../helpers/fakeFolder";

function artifact(marker: string): ModelArtifactFile {
  return {
    formatVersion: 1,
    kind: "model",
    modelName: `model-${marker}`,
    savedAt: new Date(0).toISOString(),
    framework: "tfjs",
    modality: { input: "tabular", output: "classification" },
    inputShape: [2],
    featureNames: ["a", "b"],
    classNames: ["x", "y"],
    topology: { marker },
    weightSpecs: [],
    weightDataBase64: "AAAA",
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats");
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "Source");
  projectStore.ensureProject("proj-2", "Elsewhere");
  projectStore.setActiveProjectId("proj-1");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  await useDatasetStore.getState().load("proj-1");
  const { ingestFolderAsDataset } = await import("../../../lib/dataHub/ingestFolderDataset");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const packer = await import("../../../lib/pipelines/portability/exportPackage");
  const unpacker = await import("../../../lib/pipelines/portability/importPackage");
  const browserModels = await import("../../../lib/ml/browserModels");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const zip = await import("../../../lib/dataHub/bundle/zip");
  const folder = await import("../../../lib/pipelines/portability/projectFolder");
  const recipes = await import("../../../lib/dataHub/transform/recipeStore");
  const fittedMod = await import("../../../lib/ml/fittedPreprocessing");
  return { projectStore, useDatasetStore, ingestFolderAsDataset, revisionStore, packer, unpacker, browserModels, opfs, zip, folder, recipes, fittedMod };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const node = (id: string, operationId: string, config: Record<string, unknown>): PipelineNode => ({ id, operationId, operationVersion: 1, config: { projectId: "proj-1", ...config }, inputs: [], outputs: [] });

/** A dataset with two versions (a second file added), so a pin to the first can be told from "latest". */
async function seedDataset(env: Env) {
  const { datasetId } = await env.ingestFolderAsDataset("proj-1", "iris", [{ file: new File(["a,b\n1,2\n"], "one.csv", { type: "text/csv" }), relativePath: "one.csv" }]);
  const store = env.useDatasetStore.getState();
  const first = store.datasets[datasetId].currentVersionId;
  const firstNumber = store.versions[first].versionNumber;
  await store.addDirectory(datasetId, "", "extra");
  const second = env.useDatasetStore.getState().datasets[datasetId].currentVersionId;
  expect(second).not.toBe(first);
  return { datasetId, first, second, firstNumber };
}

async function buildSource(env: Env) {
  const data = await seedDataset(env);
  const model = await env.browserModels.registerBrowserModel("proj-1", artifact("one"), { metadata: { targetColumn: "species", taskType: "classification", trainingRunId: "run-in-source" } });
  const graph = env.projectStore.upsertAsset({ type: "modelGraph", name: "Small net", status: "ready", module: "modelBuilder", inputs: [], metadata: { graph: { nodes: [{ id: "in" }], edges: [] }, note: "kept" } }, "proj-1")!;
  const recipe = env.projectStore.upsertAsset({ type: "transformRecipe", name: "Clean, recipe", status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj-1")!;
  const definition = await env.revisionStore.saveDraft({
    projectId: "proj-1",
    name: "Iris flow",
    nodes: [
      node("read", "dataHub.readDataset", { datasetId: data.datasetId, policy: { policy: "pinned", versionId: data.first } }),
      node("clean", "dataHub.applyRecipe", { datasetId: data.datasetId, primary: { policy: "latestReady" }, recipeAssetId: recipe.id }),
      node("train", "ml.trainModelGraph", { modelGraphAssetId: graph.id }),
      node("model", "ml.readModel", { modelAssetId: model!.asset.id }),
    ],
    edges: [],
    layout: {},
  });
  return { ...data, model: model!.asset, graph, recipe, definition };
}

async function packageOf(env: Env, definitionId: string): Promise<{ blob: Blob; plan: Awaited<ReturnType<Env["packer"]["planPackage"]>> }> {
  const definition = (await env.revisionStore.getDefinition(definitionId))!;
  const plan = await env.packer.planPackage("proj-1", definition);
  if (!plan.ok) throw new Error(plan.message);
  const chunks: Uint8Array[] = [];
  await env.packer.writePackage("proj-1", plan.plan, async (c) => void chunks.push(c.slice()));
  return { blob: new Blob(chunks as BlobPart[]), plan };
}

describe("pipeline packages", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("plans what it carries and says what it leaves out, with the reason", async () => {
    const env = await freshEnv();
    const src = await buildSource(env);
    const definition = (await env.revisionStore.getDefinition(src.definition.id))!;
    const planned = await env.packer.planPackage("proj-1", definition);
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const { plan } = planned;

    // the dataset comes once, with the version the step pinned AND the current one
    expect(plan.datasets).toEqual([{ id: src.datasetId, name: "iris", versions: 2 }]);
    expect(plan.info.models.map((m) => m.name)).toEqual(["model-one"]);
    expect(plan.info.workflows.map((w) => [w.type, w.name])).toEqual([["modelGraph", "Small net"]]);
    // a recipe can't travel yet, and the package says so instead of silently dropping it
    expect(plan.info.notIncluded).toEqual([{ name: "Clean, recipe", assetType: "recipe", reason: expect.stringContaining("steps are missing") }]);
    expect(plan.file.contents).toBe("package");
    // ids of runs in the source project never leave with the model
    expect(JSON.stringify(plan.info.models[0].metadata)).not.toContain("run-in-source");
  });

  it("round-trips into another project as copies, with the pipeline pointed at them", async () => {
    const env = await freshEnv();
    const src = await buildSource(env);
    const { blob } = await packageOf(env, src.definition.id);

    // a package is still a dataset bundle, so the Data Hub's own reader accepts it
    const asBundle = await (await import("../../../lib/dataHub/bundle/importBundle")).readBundle(blob);
    expect(asBundle.manifest.datasets.map((d) => d.name)).toEqual(["iris"]);

    env.projectStore.setActiveProjectId("proj-2");
    await env.useDatasetStore.getState().load("proj-2");
    const before = env.projectStore.getProjectAssets("proj-2").length;
    const result = await env.unpacker.importPipelinePackage("proj-2", blob);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { report } = result;

    expect(report.datasets).toEqual(["iris"]);
    expect(report.models).toEqual(["model-one"]);
    expect(report.workflows).toEqual(["Small net"]);
    expect(env.projectStore.getProjectAssets("proj-2").length).toBeGreaterThan(before);

    // the new draft: in proj-2, untrusted, nothing published
    const definition = (await env.revisionStore.getDefinition(report.definition.id))!;
    expect(definition.projectId).toBe("proj-2");
    expect(definition.publishedRevisionId ?? null).toBeNull();
    const nodes = definition.draft!.nodes;
    const read = nodes.find((n) => n.id === "read")!.config as { datasetId: string; policy: { policy: string; versionId: string } };
    const train = nodes.find((n) => n.id === "train")!.config as { modelGraphAssetId: string };
    const model = nodes.find((n) => n.id === "model")!.config as { modelAssetId: string };

    // every settings id is now one of proj-2's own assets, never the source's
    for (const id of [read.datasetId, train.modelGraphAssetId, model.modelAssetId]) {
      expect(env.projectStore.getAsset(id, "proj-2")).not.toBeNull();
    }
    expect(read.datasetId).not.toBe(src.datasetId);
    expect(train.modelGraphAssetId).not.toBe(src.graph.id);
    expect(model.modelAssetId).not.toBe(src.model.id);

    // the pin followed the version it named (the first one), not "latest"
    expect(read.policy.policy).toBe("pinned");
    const state = env.useDatasetStore.getState();
    const history = await state.loadVersionHistory(read.datasetId);
    expect(history).toHaveLength(2); // the pinned version and the current one — not the source's earlier versions
    expect(read.policy.versionId).not.toBe(src.first);
    expect(history.find((v) => v.id === read.policy.versionId)?.versionNumber).toBe(src.firstNumber);

    // the copied graph and model are real and usable
    expect(env.projectStore.getAsset(train.modelGraphAssetId, "proj-2")!.metadata.graph).toEqual({ nodes: [{ id: "in" }], edges: [] });
    const usable = await env.browserModels.readBrowserModelArtifact("proj-2", env.browserModels.browserModelPath(model.modelAssetId));
    expect(usable?.featureNames).toEqual(["a", "b"]);
    expect(env.projectStore.getAsset(model.modelAssetId, "proj-2")!.metadata).toMatchObject({ targetColumn: "species", taskType: "classification", importedFrom: "package" });
    expect(env.projectStore.getAsset(model.modelAssetId, "proj-2")!.metadata.trainingRunId).toBeUndefined();

    // what could not travel is reported, and is still a missing asset the person can rebind
    expect(report.notIncluded.map((n) => n.assetType)).toEqual(["recipe"]);
    expect(report.missing.map((m) => m.step)).toEqual(["clean"]);
    expect(report.notes.some((n) => n.includes("Clean, recipe"))).toBe(true);
  });

  it("importing the same package twice reuses the identical model and copies the dataset again", async () => {
    const env = await freshEnv();
    const src = await buildSource(env);
    const { blob } = await packageOf(env, src.definition.id);
    const one = await env.unpacker.importPipelinePackage("proj-1", blob);
    const two = await env.unpacker.importPipelinePackage("proj-1", blob);
    expect(one.ok && two.ok).toBe(true);
    if (!one.ok || !two.ok) return;
    const modelId = (r: typeof one) => (r.report.definition.draft!.nodes.find((n) => n.id === "model")!.config as { modelAssetId: string }).modelAssetId;
    expect(modelId(one)).toBe(modelId(two)); // same bytes, same model asset
    const dataId = (r: typeof one) => (r.report.definition.draft!.nodes.find((n) => n.id === "read")!.config as { datasetId: string }).datasetId;
    expect(dataId(one)).not.toBe(dataId(two)); // datasets are always independent copies
    expect(one.report.definition.name).not.toBe(two.report.definition.name);
  });

  it("refuses a package whose model is missing or damaged, and writes nothing", async () => {
    const env = await freshEnv();
    const src = await buildSource(env);
    const { blob } = await packageOf(env, src.definition.id);
    const entries = await env.zip.readZipDirectory(blob);
    const modelEntry = entries.find((e) => e.name.startsWith("models/"))!;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const start = modelEntry.localHeaderOffset + 30 + new TextEncoder().encode(modelEntry.name).length;
    bytes[start + 3] ^= 0xff; // one flipped byte inside the model's JSON

    env.projectStore.setActiveProjectId("proj-2");
    await env.useDatasetStore.getState().load("proj-2");
    const assetsBefore = env.projectStore.getProjectAssets("proj-2").length;
    const definitionsBefore = (await env.revisionStore.listDefinitionsByProject("proj-2")).length;
    const result = await env.unpacker.importPipelinePackage("proj-2", new Blob([bytes]));
    expect(result.ok).toBe(false);
    expect(env.projectStore.getProjectAssets("proj-2")).toHaveLength(assetsBefore);
    expect(Object.keys(env.useDatasetStore.getState().datasets)).toHaveLength(0);
    expect(await env.revisionStore.listDefinitionsByProject("proj-2")).toHaveLength(definitionsBefore);
  });

  it("carries a recipe with its join partner's dataset, a fitted preprocessing and a model saved in the project folder", async () => {
    const env = await freshEnv();
    const main = await seedDataset(env);
    const partner = await env.ingestFolderAsDataset("proj-1", "lookup", [{ file: new File(["k,v\n1,x\n"], "lookup.csv", { type: "text/csv" }), relativePath: "lookup.csv" }]);
    const store = env.useDatasetStore.getState();
    const partnerVersion = store.datasets[partner.datasetId].currentVersionId;

    // a recipe that joins with the partner (pinned to its version), a fitted preprocessing, and a model that only exists as a file in the project folder
    const recipeId = "transform-recipe-aaaa1111";
    await env.recipes.putImportedRecipe({
      id: recipeId,
      projectId: "proj-1",
      datasetId: main.datasetId,
      baseVersionId: main.first,
      pipeline: { id: "p", name: "Join lookup", steps: [{ id: "s1", transformId: "join", params: { secondaryDatasetId: partner.datasetId, on: "k" }, enabled: true }], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 },
      hash: "sha256-test",
      createdAt: 1,
    } as never);
    const graph = env.projectStore.upsertAsset({ type: "prepFlow", name: "Clean flow", status: "ready", module: "prepFlow", inputs: [], metadata: { graph: { nodes: [{ id: "n" }], edges: [] } } }, "proj-1")!;
    const fitted = await env.fittedMod.registerFittedPreprocessing(
      "proj-1",
      {
        formatVersion: 1,
        kind: "fittedPreprocessing",
        pipeline: { id: "fp", name: "fit", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 },
        inputColumns: [{ name: "a", type: "float64" }],
        outputColumns: ["a"],
        fit: { partition: "train", rowsFitted: 10, sourceVersionId: main.first, prepFlowAssetId: graph.id },
        fittedAt: new Date(0).toISOString(),
      } as never,
      { name: "Clean flow, fitted" },
    );
    const project = new FakeDirectory();
    await project.put("models/disk-net.json", JSON.stringify(artifact("disk")));
    env.folder.setProjectFolderAccessForTests(async () => ({ ok: true, root: asHandle(project) }));
    const diskModel = env.projectStore.upsertAsset({ type: "modelArtifact", name: "disk-net", status: "ready", module: "fineTune", inputs: [], metadata: { path: "models/disk-net.json", framework: "tfjs" } }, "proj-1")!;

    const definition = await env.revisionStore.saveDraft({
      projectId: "proj-1",
      name: "Everything",
      nodes: [
        node("clean", "dataHub.applyRecipe", { datasetId: main.datasetId, primary: { policy: "latestReady" }, recipeAssetId: recipeId, secondary: { s1: { policy: "pinned", versionId: partnerVersion } } }),
        node("fit", "ml.readFitted", { fittedAssetId: fitted!.asset.id }),
        node("model", "ml.readModel", { modelAssetId: diskModel.id }),
      ],
      edges: [],
      layout: {},
    });

    const planned = await env.packer.planPackage("proj-1", (await env.revisionStore.getDefinition(definition.id))!);
    if (!planned.ok) throw new Error(planned.message);
    expect(planned.plan.info.recipes.map((r) => r.name)).toEqual(["Join lookup, recipe"]);
    expect(planned.plan.info.fitted.map((f) => f.name)).toEqual(["Clean flow, fitted"]);
    expect(planned.plan.info.models.map((m) => [m.name, m.origin])).toEqual([["disk-net", "disk"]]);
    expect(planned.plan.datasets.map((d) => d.name).sort()).toEqual(["iris", "lookup"]); // the join partner comes with the recipe
    expect(planned.plan.info.notIncluded).toEqual([]);

    const { blob } = await packageOf(env, definition.id);
    env.projectStore.setActiveProjectId("proj-2");
    await env.useDatasetStore.getState().load("proj-2");
    const result = await env.unpacker.importPipelinePackage("proj-2", blob);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report).toMatchObject({ recipes: ["Join lookup, recipe"], fitted: ["Clean flow, fitted"], models: ["model-disk"] });
    expect(result.report.datasets.sort()).toEqual(["iris", "lookup"]);
    expect(result.report.missing).toEqual([]);

    const draft = (await env.revisionStore.getDefinition(result.report.definition.id))!.draft!;
    const clean = draft.nodes.find((n) => n.id === "clean")!.config as { datasetId: string; recipeAssetId: string; secondary: Record<string, { policy: string }> };
    const fit = draft.nodes.find((n) => n.id === "fit")!.config as { fittedAssetId: string };
    const model = draft.nodes.find((n) => n.id === "model")!.config as { modelAssetId: string };
    expect(clean.recipeAssetId).not.toBe(recipeId);
    expect(clean.secondary.s1).toEqual({ policy: "latestReady" }); // the pin was to the OLD partner's version
    // the recipe's join now reads the copy of the partner that came with the package
    const copy = await env.recipes.getRecipe(clean.recipeAssetId);
    const copiedPartner = Object.values(env.useDatasetStore.getState().datasets).find((d) => d.name === "lookup")!;
    expect((copy!.pipeline.steps[0].params as { secondaryDatasetId: string }).secondaryDatasetId).toBe(copiedPartner.id);
    expect(copy!.projectId).toBe("proj-2");
    expect(copy!.datasetId).toBe(clean.datasetId);
    // the fitted state is usable and no longer points at the source project's workflow
    const fittedCopy = env.projectStore.getAsset(fit.fittedAssetId, "proj-2")!;
    expect(fittedCopy.metadata).toMatchObject({ storage: "browser", importedFrom: "package" });
    const stored = await env.fittedMod.loadFittedPreprocessing("proj-2", fittedCopy.metadata.hash as string);
    expect(stored?.fit.prepFlowAssetId).toBeUndefined(); // that workflow wasn't a step of this pipeline, so it didn't come along
    // the disk model is a browser model now
    expect(env.projectStore.getAsset(model.modelAssetId, "proj-2")!.metadata).toMatchObject({ storage: "browser", importedFrom: "package" });
    expect((await env.browserModels.readBrowserModelArtifact("proj-2", env.browserModels.browserModelPath(model.modelAssetId)))?.featureNames).toEqual(["a", "b"]);
  });

  it("leaves a disk-saved model out, with the reason, when the project folder isn't connected", async () => {
    const env = await freshEnv();
    env.folder.setProjectFolderAccessForTests(async () => ({ ok: false, reason: env.folder.NO_FOLDER_OPEN }));
    const diskModel = env.projectStore.upsertAsset({ type: "modelArtifact", name: "disk-net", status: "ready", module: "fineTune", inputs: [], metadata: { path: "models/disk-net.json", framework: "tfjs" } }, "proj-1")!;
    const definition = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Disk", nodes: [node("model", "ml.readModel", { modelAssetId: diskModel.id })], edges: [], layout: {} });
    const planned = await env.packer.planPackage("proj-1", (await env.revisionStore.getDefinition(definition.id))!);
    if (!planned.ok) throw new Error(planned.message);
    expect(planned.plan.info.models).toEqual([]);
    expect(planned.plan.info.notIncluded).toEqual([{ name: "disk-net", assetType: "model", reason: expect.stringContaining("isn't connected right now") }]);
  });

  it("points a plain dataset bundle to the Data Hub instead of importing it as a package", async () => {
    const env = await freshEnv();
    const src = await buildSource(env);
    const exporter = await import("../../../lib/dataHub/bundle/exportBundle");
    const versions = await exporter.listExportableVersions(src.datasetId);
    const plan = await exporter.planExport([{ datasetId: src.datasetId, versionIds: versions.map((v) => v.version.id) }]);
    const chunks: Uint8Array[] = [];
    await exporter.writeBundle("proj-1", plan, async (c) => void chunks.push(c.slice()));
    const result = await env.unpacker.importPipelinePackage("proj-1", new Blob(chunks as BlobPart[]));
    expect(result).toEqual({ ok: false, message: expect.stringContaining("Data Hub") });
  });

  it("refuses a pipeline file with a prototype-changing key, before importing any dataset", async () => {
    const env = await freshEnv();
    const src = await buildSource(env);
    const { blob } = await packageOf(env, src.definition.id);
    // rewrite the package with a hostile pipeline.json in place of the real one
    const entries = await env.zip.readZipDirectory(blob);
    const chunks: Uint8Array[] = [];
    const writer = new env.zip.ZipWriter(async (c) => void chunks.push(c.slice()));
    for (const entry of entries) {
      const data = new Uint8Array(await (await env.zip.entryBlob(blob, entry)).arrayBuffer());
      if (entry.name === "pipeline.json") {
        const doc = JSON.parse(new TextDecoder().decode(data));
        doc.nodes[0].config = JSON.parse('{"__proto__": {"x": 1}}');
        await writer.addBytes(entry.name, new TextEncoder().encode(JSON.stringify(doc)));
      } else {
        await writer.addBytes(entry.name, data);
      }
    }
    await writer.finish();
    env.projectStore.setActiveProjectId("proj-2");
    await env.useDatasetStore.getState().load("proj-2");
    const result = await env.unpacker.importPipelinePackage("proj-2", new Blob(chunks as BlobPart[]));
    expect(result.ok).toBe(false);
    expect(Object.keys(env.useDatasetStore.getState().datasets)).toHaveLength(0);
  });
});
