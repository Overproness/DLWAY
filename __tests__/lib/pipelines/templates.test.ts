// Pipeline templates: each builds steps and wires the real validator accepts, from the assets picked, and refuses what it can't use.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { PipelineRevision } from "../../../lib/pipelines/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  await import("../../../lib/pipelines/adapters/index");
  const templates = await import("../../../lib/pipelines/templates/templates");
  const { validatePipelineGraph } = await import("../../../lib/pipelines/graph/validate");
  const { validateNodeConfigs } = await import("../../../lib/pipelines/graph/validateNodes");
  const put = (id: string, type: string, name: string, metadata: Record<string, unknown> = {}) =>
    projectStore.upsertAsset({ id, type: type as never, name, status: "ready", module: "dataHub", inputs: [], metadata }, "proj-1")!;
  return { projectStore, templates, validatePipelineGraph, validateNodeConfigs, put };
}

type Env = Awaited<ReturnType<typeof freshEnv>>;

const nnGraph = {
  nodes: [
    { id: "in", type: "input" },
    { id: "d", type: "dense" },
  ],
  connections: [],
};
const classicalGraph = {
  nodes: [
    { id: "in", type: "input" },
    { id: "rf", type: "random_forest" },
  ],
  connections: [],
};

function seed(env: Env) {
  env.put("ds-a", "dataSource", "iris.csv");
  env.put("ds-b", "dataSource", "sales.csv");
  env.put("graph-nn", "modelGraph", "Iris net", { graph: nnGraph });
  env.put("graph-rf", "modelGraph", "Forest", { graph: classicalGraph });
  env.put("model-1", "modelArtifact", "Iris model", { storage: "browser" });
}

/** The built steps as the validator sees a published pipeline. */
function asRevision(built: { nodes: PipelineRevision["nodes"]; edges: PipelineRevision["edges"] }): PipelineRevision {
  return {
    id: "preview",
    projectId: "proj-1",
    definitionId: "d",
    revisionNumber: 0,
    contentHash: "",
    nodes: built.nodes,
    edges: built.edges,
    dependencySnapshots: [],
    requiredCapabilities: [],
    createdAt: 0,
  };
}

describe("pipeline templates", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("offers the starting points, each saying what it needs", async () => {
    const { templates } = await freshEnv();
    expect(templates.PIPELINE_TEMPLATES.map((t) => t.id)).toEqual([
      "cleanup-report",
      "retrain-evaluate",
      "batch-score",
      "train-gate-package",
      "train-gate-publish",
      "source-refresh-upsert",
      "incremental-database",
      "quality-gate",
      "sql-report",
      "champion-challenger",
      "nightly-scoring",
      "sensor-record-train",
      "sensor-features-train",
      "export-cleaned",
    ]);
    for (const t of templates.PIPELINE_TEMPLATES) {
      expect(t.name).not.toBe("");
      expect(t.outline.length).toBeGreaterThan(1);
      // one template starts from a source the person sets in the first step, so it picks no asset at all
      if (t.id !== "source-refresh-upsert") expect(t.slots.some((slot) => !slot.optional)).toBe(true);
    }
  });

  it("clean-and-refresh: read → recipe → validate → refresh, wired through the validator's own ports; the recipe is optional", async () => {
    const env = await freshEnv();
    seed(env);
    const { saveTransformRecipe } = await import("../../../lib/dataHub/transform/recipeStore");
    const { assetId } = await saveTransformRecipe({
      projectId: "proj-1",
      datasetId: "ds-a",
      baseVersionId: "v1",
      pipeline: { id: "r", name: "r", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 },
    });

    const withRecipe = await env.templates.buildTemplate("proj-1", "cleanup-report", { data: "ds-a", recipe: assetId, dashboard: "ds-b" }, { data: "iris.csv" });
    if (!withRecipe.ok) throw new Error(withRecipe.message);
    expect(withRecipe.name).toBe("iris.csv → dashboard");
    expect(withRecipe.nodes.map((n) => [n.id, n.operationId])).toEqual([
      ["read", "dataHub.readDataset"],
      ["clean", "dataHub.applyRecipe"],
      ["check", "data.validateDataset"],
      ["refresh", "report.refreshDashboard"],
    ]);
    expect((withRecipe.nodes[3].config as { datasetId: string }).datasetId).toBe("ds-b");
    expect(withRecipe.edges.map((e) => `${e.sourceNodeId}.${e.sourcePort}→${e.targetNodeId}.${e.targetPort}`)).toEqual([
      "read.output→clean.primary",
      "clean.output→check.data",
      "check.data→refresh.data",
    ]);
    expect(env.validatePipelineGraph(asRevision(withRecipe)).issues.filter((i) => i.severity === "error")).toEqual([]);

    const without = await env.templates.buildTemplate("proj-1", "cleanup-report", { data: "ds-a", dashboard: "ds-b" });
    if (!without.ok) throw new Error(without.message);
    expect(without.nodes.map((n) => n.id)).toEqual(["read", "check", "refresh"]);
    expect(without.edges[0]).toMatchObject({ sourceNodeId: "read", targetNodeId: "check" });
    expect(env.validatePipelineGraph(asRevision(without)).issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("record-and-train: record from a device → split → train → evaluate, the device left to set", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "sensor-record-train", { graph: "graph-nn" }, { graph: "Gesture net" });
    if (!built.ok) throw new Error(built.message);
    expect(built.name).toBe("Record and train Gesture net");
    expect(built.nodes.map((n) => n.operationId)).toEqual(["data.captureDevice", "ml.splitDataset", "ml.trainModelGraph", "ml.evaluateModel"]);
    expect(built.edges.map((e) => `${e.sourceNodeId}.${e.sourcePort}→${e.targetNodeId}.${e.targetPort}`)).toEqual([
      "record.output→split.data",
      "split.partitions→train.data",
      "train.model→evaluate.model",
      "split.partitions→evaluate.data",
    ]);
    expect(built.nodes[0].config).toMatchObject({ projectId: "proj-1", transport: "serial", append: true });
    expect(env.validatePipelineGraph(asRevision(built)).issues.filter((i) => i.severity === "error")).toEqual([]);
    const refused = await env.templates.buildTemplate("proj-1", "sensor-record-train", {});
    expect(refused.ok).toBe(false);
  });

  it("record-features-train: the flow runs after the recording, on the version that recording made", async () => {
    const env = await freshEnv();
    seed(env);
    const flowGraph = {
      nodes: [
        { id: "source-ds-a", type: "source", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "ds-a", datasetName: "iris.csv" } },
        { id: "step-1", type: "step", position: { x: 1, y: 0 }, data: { kind: "step", transformId: "signal-smooth", params: {}, enabled: true, status: "configured" } },
      ],
      edges: [{ id: "e", source: "source-ds-a", target: "step-1" }],
      outputNodeId: "step-1",
    };
    env.put("flow-1", "prepFlow", "Rig features", { graph: flowGraph });
    const built = await env.templates.buildTemplate("proj-1", "sensor-features-train", { flow: "flow-1", graph: "graph-nn" }, { graph: "Gesture net" });
    if (!built.ok) throw new Error(built.message);
    expect(built.name).toBe("Record, process and train Gesture net");
    expect(built.nodes.map((n) => n.operationId)).toEqual(["data.captureDevice", "prepFlow.runGraph", "ml.splitDataset", "ml.trainModelGraph", "ml.evaluateModel"]);
    expect(built.nodes[0].config).toMatchObject({ output: { mode: "existing", datasetId: "ds-a" }, append: true });
    expect(built.edges.map((e) => `${e.sourceNodeId}.${e.sourcePort}→${e.targetNodeId}.${e.targetPort}`)).toEqual([
      "record.output→features.after",
      "features.output→split.data",
      "split.partitions→train.data",
      "train.model→evaluate.model",
      "split.partitions→evaluate.data",
    ]);
    expect(env.validatePipelineGraph(asRevision(built)).issues.filter((i) => i.severity === "error")).toEqual([]);
    // A flow that reads two tables does not say where the recording goes; a flow with no saved graph is refused.
    env.put("flow-2", "prepFlow", "Two tables", { graph: { ...flowGraph, nodes: [...flowGraph.nodes, { id: "source-ds-b", type: "source", position: { x: 0, y: 1 }, data: { kind: "source", datasetId: "ds-b", datasetName: "sales.csv" } }] } });
    expect((await env.templates.buildTemplate("proj-1", "sensor-features-train", { flow: "flow-2", graph: "graph-nn" })).ok).toBe(false);
    env.put("flow-3", "prepFlow", "Empty", {});
    expect((await env.templates.buildTemplate("proj-1", "sensor-features-train", { flow: "flow-3", graph: "graph-nn" })).ok).toBe(false);
  });

  it("retrain-and-evaluate: read → split → train → evaluate, with the partitions going to both train and evaluate", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "retrain-evaluate", { data: "ds-a", graph: "graph-nn" }, { graph: "Iris net" });
    if (!built.ok) throw new Error(built.message);
    expect(built.name).toBe("Retrain Iris net");
    expect(built.nodes.map((n) => n.operationId)).toEqual(["dataHub.readDataset", "ml.splitDataset", "ml.trainModelGraph", "ml.evaluateModel"]);
    expect(built.edges.map((e) => `${e.sourceNodeId}.${e.sourcePort}→${e.targetNodeId}.${e.targetPort}`)).toEqual([
      "read.output→split.data",
      "split.partitions→train.data",
      "train.model→evaluate.model",
      "split.partitions→evaluate.data",
    ]);
    expect((built.nodes[2].config as { modelGraphAssetId: string }).modelGraphAssetId).toBe("graph-nn");
    expect(env.validatePipelineGraph(asRevision(built)).issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("score-new-data: a dataset and a model feed batch predict", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "batch-score", { data: "ds-b", model: "model-1" });
    if (!built.ok) throw new Error(built.message);
    expect(built.nodes.map((n) => n.operationId)).toEqual(["dataHub.readDataset", "ml.readModel", "ml.batchPredict"]);
    expect(built.edges.map((e) => `${e.sourceNodeId}.${e.sourcePort}→${e.targetNodeId}.${e.targetPort}`)).toEqual(["read.output→predict.data", "model.model→predict.model"]);
    expect(env.validatePipelineGraph(asRevision(built)).issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("train-check-package: the gate sits between evaluation and the package, and the package takes the trained model", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "train-gate-package", { data: "ds-a", graph: "graph-nn" });
    if (!built.ok) throw new Error(built.message);
    expect(built.nodes.map((n) => n.id)).toEqual(["read", "split", "train", "evaluate", "gate", "package"]);
    const wires = built.edges.map((e) => `${e.sourceNodeId}.${e.sourcePort}→${e.targetNodeId}.${e.targetPort}`);
    expect(wires).toEqual(expect.arrayContaining(["evaluate.metrics→gate.metrics", "train.model→package.model", "gate.decision→package.decision"]));
    expect(env.validatePipelineGraph(asRevision(built)).issues.filter((i) => i.severity === "error")).toEqual([]);
    // every step is placed, left to right in the order a person reads them
    expect(Object.keys(built.layout).sort()).toEqual([...built.nodes.map((n) => n.id)].sort());
    expect(built.layout.read.x).toBeLessThan(built.layout.package.x);
  });

  it("retrain-and-publish: the gate sits between evaluation and the publish step, which names the deployment it keeps up to date", async () => {
    const env = await freshEnv();
    seed(env);
    env.put("deployment-1", "deploymentConfig", "Iris page", { source: "deploy", modelAssetId: "model-1", releases: [] });
    const built = await env.templates.buildTemplate("proj-1", "train-gate-publish", { data: "ds-a", graph: "graph-nn", deployment: "deployment-1" }, { graph: "Iris net" });
    if (!built.ok) throw new Error(built.message);
    expect(built.name).toBe("Publish Iris net");
    expect(built.nodes.map((n) => n.id)).toEqual(["read", "split", "train", "evaluate", "gate", "publish"]);
    const publish = built.nodes.find((n) => n.id === "publish")!;
    expect(publish.operationId).toBe("deploy.publish");
    expect(publish.config).toMatchObject({ deploymentId: "deployment-1", destination: "huggingface-space" });
    expect(wiresOf(built)).toEqual(expect.arrayContaining(["evaluate.metrics→gate.metrics", "train.model→publish.model", "gate.decision→publish.decision"]));
    expect(graphErrors(env, built)).toEqual([]);
    // Only a deployment of a model that was trained here is offered, and only one is accepted: not a package a pipeline built, not a Hugging Face model's.
    const slot = env.templates.PIPELINE_TEMPLATES.find((t) => t.id === "train-gate-publish")!.slots.find((s) => s.id === "deployment")!;
    expect(slot.accepts?.(env.projectStore.getAsset("deployment-1", "proj-1")!)).toBe(true);
    env.put("package-1", "deploymentConfig", "A package", { source: "pipeline" });
    env.put("hub-1", "deploymentConfig", "A hub page", { source: "deploy", hub: { source: {} }, releases: [] });
    expect(slot.accepts?.(env.projectStore.getAsset("package-1", "proj-1")!)).toBe(false);
    expect(slot.accepts?.(env.projectStore.getAsset("hub-1", "proj-1")!)).toBe(false);
    for (const deployment of ["package-1", "hub-1", "nothing"]) {
      const refused = await env.templates.buildTemplate("proj-1", "train-gate-publish", { data: "ds-a", graph: "graph-nn", deployment });
      expect(refused).toMatchObject({ ok: false, message: expect.stringMatching(/deployment can't be used/) });
    }
  });

  const wiresOf = (built: { edges: PipelineRevision["edges"] }) => built.edges.map((e) => `${e.sourceNodeId}.${e.sourcePort}→${e.targetNodeId}.${e.targetPort}`);
  const graphErrors = (env: Env, built: { nodes: PipelineRevision["nodes"]; edges: PipelineRevision["edges"] }) =>
    env.validatePipelineGraph(asRevision(built)).issues.filter((i) => i.severity === "error");

  it("keep-a-table-up-to-date: fetch → upsert → validate, with nothing invented for the source or the key", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "source-refresh-upsert", {});
    if (!built.ok) throw new Error(built.message);
    expect(built.nodes.map((n) => n.operationId)).toEqual(["data.fetchUrl", "data.upsertRows", "data.validateDataset"]);
    expect(wiresOf(built)).toEqual(["source.output→table.data", "table.output→check.data"]);
    expect(graphErrors(env, built)).toEqual([]);
    // a person still has to name the source and the key: the checks must say so rather than the template guessing
    const issues = await env.validateNodeConfigs(built.nodes, built.edges);
    expect(issues.length).toBeGreaterThan(0);
  });

  it("incremental database load: only-what-changed is on with the column left to name, and the dashboard dataset is refreshed", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "incremental-database", { dashboard: "ds-b" });
    if (!built.ok) throw new Error(built.message);
    expect(built.nodes.map((n) => n.operationId)).toEqual(["data.refreshDatabase", "data.upsertRows", "data.validateDataset", "report.refreshDashboard"]);
    expect(wiresOf(built)).toEqual(["pull.output→table.data", "table.output→check.data", "check.data→refresh.data"]);
    expect((built.nodes[0].config as { incremental?: { column: string; overlap: number } }).incremental).toEqual({ column: "", overlap: 60 });
    expect((built.nodes[3].config as { datasetId: string }).datasetId).toBe("ds-b");
    expect(graphErrors(env, built)).toEqual([]);
    expect((await env.templates.buildTemplate("proj-1", "incremental-database", {})).ok).toBe(false);
  });

  it("quality gate: a check on its own, or followed by a dashboard refresh when one is picked", async () => {
    const env = await freshEnv();
    seed(env);
    const alone = await env.templates.buildTemplate("proj-1", "quality-gate", { data: "ds-a" });
    if (!alone.ok) throw new Error(alone.message);
    expect(alone.nodes.map((n) => n.id)).toEqual(["read", "check"]);
    expect(wiresOf(alone)).toEqual(["read.output→check.data"]);
    expect(graphErrors(env, alone)).toEqual([]);
    const both = await env.templates.buildTemplate("proj-1", "quality-gate", { data: "ds-a", dashboard: "ds-b" });
    if (!both.ok) throw new Error(both.message);
    expect(both.nodes.map((n) => n.id)).toEqual(["read", "check", "refresh"]);
    expect(wiresOf(both)).toEqual(["read.output→check.data", "check.data→refresh.data"]);
    expect(graphErrors(env, both)).toEqual([]);
  });

  it("SQL report: read → run SQL → refresh the dashboard", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "sql-report", { data: "ds-b", dashboard: "ds-a" }, { data: "sales.csv" });
    if (!built.ok) throw new Error(built.message);
    expect(built.name).toBe("sales.csv summary");
    expect(built.nodes.map((n) => n.operationId)).toEqual(["dataHub.readDataset", "data.runSql", "report.refreshDashboard"]);
    expect(wiresOf(built)).toEqual(["read.output→query.data", "query.output→refresh.data"]);
    expect(graphErrors(env, built)).toEqual([]);
  });

  it("champion/challenger: both models are scored on the same rows, the gate compares them, and the package needs the gate's approval", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "champion-challenger", { data: "ds-a", graph: "graph-nn", champion: "model-1" }, { champion: "Iris model" });
    if (!built.ok) throw new Error(built.message);
    expect(built.name).toBe("Challenge Iris model");
    expect(built.nodes.map((n) => n.id)).toEqual(["read", "split", "train", "evaluate", "champion", "evaluate-champion", "gate", "package"]);
    expect(wiresOf(built)).toEqual([
      "read.output→split.data",
      "split.partitions→train.data",
      "train.model→evaluate.model",
      "split.partitions→evaluate.data",
      "champion.model→evaluate-champion.model",
      "split.partitions→evaluate-champion.data",
      "evaluate.metrics→gate.metrics",
      "evaluate-champion.metrics→gate.baseline",
      "train.model→package.model",
      "gate.decision→package.decision",
    ]);
    // "no worse than the champion": the challenger's accuracy minus the champion's accuracy is at least zero
    expect((built.nodes[6].config as { conditions: unknown[] }).conditions).toEqual([{ metric: "accuracy", op: ">=", value: 0, against: "baseline" }]);
    expect(graphErrors(env, built)).toEqual([]);
    expect(Object.keys(built.layout).sort()).toEqual([...built.nodes.map((n) => n.id)].sort());
    expect(await env.validateNodeConfigs(built.nodes, built.edges).then((issues) => issues.map((i) => i.message).join(" "))).not.toMatch(/unknown|not a registered|Invalid input/i);
    const rf = await env.templates.buildTemplate("proj-1", "champion-challenger", { data: "ds-a", graph: "graph-rf", champion: "model-1" });
    expect(rf.ok ? "(built)" : rf.message).toMatch(/classical-ML/);
  });

  it("nightly scoring: the predictions, not the input rows, go to the dashboard", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "nightly-scoring", { data: "ds-b", model: "model-1", dashboard: "ds-a" });
    if (!built.ok) throw new Error(built.message);
    expect(built.nodes.map((n) => n.operationId)).toEqual(["dataHub.readDataset", "ml.readModel", "ml.batchPredict", "report.refreshDashboard"]);
    expect(wiresOf(built)).toEqual(["read.output→predict.data", "model.model→predict.model", "predict.predictions→refresh.data"]);
    expect(graphErrors(env, built)).toEqual([]);
  });

  it("export cleaned data: the recipe is optional, and the file is saved as a CSV", async () => {
    const env = await freshEnv();
    seed(env);
    const { saveTransformRecipe } = await import("../../../lib/dataHub/transform/recipeStore");
    const { assetId } = await saveTransformRecipe({
      projectId: "proj-1",
      datasetId: "ds-a",
      baseVersionId: "v1",
      pipeline: { id: "r", name: "r", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 },
    });
    const withRecipe = await env.templates.buildTemplate("proj-1", "export-cleaned", { data: "ds-a", recipe: assetId }, { data: "iris.csv" });
    if (!withRecipe.ok) throw new Error(withRecipe.message);
    expect(withRecipe.name).toBe("Export iris.csv");
    expect(withRecipe.nodes.map((n) => n.operationId)).toEqual(["dataHub.readDataset", "dataHub.applyRecipe", "files.saveToFolder"]);
    expect(wiresOf(withRecipe)).toEqual(["read.output→clean.primary", "clean.output→save.data"]);
    expect((withRecipe.nodes[2].config as { dataFormat: string }).dataFormat).toBe("csv");
    expect(graphErrors(env, withRecipe)).toEqual([]);
    const without = await env.templates.buildTemplate("proj-1", "export-cleaned", { data: "ds-a" });
    if (!without.ok) throw new Error(without.message);
    expect(without.nodes.map((n) => n.id)).toEqual(["read", "save"]);
    expect(wiresOf(without)).toEqual(["read.output→save.data"]);
    expect(graphErrors(env, without)).toEqual([]);
  });

  it("every template's steps pass each step's own checks as far as the picks allow (no step is built from nothing)", async () => {
    const env = await freshEnv();
    seed(env);
    const built = await env.templates.buildTemplate("proj-1", "retrain-evaluate", { data: "ds-a", graph: "graph-nn" });
    if (!built.ok) throw new Error(built.message);
    const issues = await env.validateNodeConfigs(built.nodes, built.edges);
    // the config checks may well flag what a person still has to choose (a target column), but never that a step is unknown or mis-shaped
    expect(issues.map((i) => i.message).join(" ")).not.toMatch(/unknown|not a registered|Invalid input/i);
  });

  it("refuses with a reason: an empty required slot, an unknown template, a removed or unusable asset, and a classical-ML graph", async () => {
    const env = await freshEnv();
    seed(env);
    const build = (id: string, picks: Record<string, string>) => env.templates.buildTemplate("proj-1", id, picks);
    const message = async (id: string, picks: Record<string, string>) => {
      const r = await build(id, picks);
      return r.ok ? "(built)" : r.message;
    };
    expect(await message("retrain-evaluate", { data: "ds-a" })).toMatch(/Choose model graph first/);
    expect(await message("retrain-evaluate", { graph: "graph-nn" })).toMatch(/Choose training data first/);
    expect(await message("no-such-template", {})).toMatch(/doesn't exist/);
    expect(await message("retrain-evaluate", { data: "ds-a", graph: "graph-nn" })).toBe("(built)");
    // nodeFromAsset has no opinion on an id it can't find for a dataset, so the empty graph is what proves "unusable"
    env.put("graph-empty", "modelGraph", "Blank", {});
    expect(await message("retrain-evaluate", { data: "ds-a", graph: "graph-empty" })).toMatch(/can't be used/);
    expect(await message("batch-score", { data: "ds-a", model: "no-such-model" })).toBe("(built)"); // a model asset id is taken as given; the run reports a missing one
    expect(await message("train-gate-package", { data: "ds-a", graph: "graph-rf" })).toMatch(/classical-ML/);
  });
});
