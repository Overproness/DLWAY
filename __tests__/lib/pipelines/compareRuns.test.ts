import { describe, expect, it } from "vitest";
import { betterDirection, buildComparison, summarizeRun, type RunSummary } from "../../../lib/pipelines/runs/compare";
import type { NodeRun, PipelineRun } from "../../../lib/pipelines/types";

const run = (id: string, at: number, parameterValues: Record<string, unknown> = {}, status: PipelineRun["status"] = "succeeded"): PipelineRun => ({
  id,
  projectId: "p",
  definitionId: "d",
  revisionId: "r",
  triggerContext: { kind: "manual" },
  resolvedInputManifest: {},
  parameterValues,
  runtimeFingerprint: "x",
  status,
  createdAt: at,
  updatedAt: at,
  outputRefs: [],
});

const nodeRun = (nodeId: string, kind: string, assetId: string, status: NodeRun["status"] = "succeeded"): NodeRun => ({
  runId: "run",
  nodeId,
  resolvedInputHashes: {},
  status,
  attempt: 1,
  outputCommitRefs: [],
  outputsByPort: { out: { kind: kind as never, projectId: "p", assetId } },
});

const assets: Record<string, { metadata: Record<string, unknown> }> = {
  classify: { metadata: { metrics: { kind: "classification", total: 30, accuracy: 0.9, macro: { precision: 0.9, recall: 0.9, f1: 0.88 }, weighted: { precision: 0, recall: 0, f1: 0 }, perClass: [], confusion: [] } } },
  regress: { metadata: { metrics: { kind: "regression", total: 30, mae: 1.5, mse: 4, rmse: 2, r2: 0.7 } } },
  model: { metadata: { metrics: { loss: 0.31, accuracy: 0.95 } } },
  approved: { metadata: { approved: true } },
  rejected: { metadata: { approved: false } },
};
const assetOf = (id: string) => assets[id] ?? null;
const steps = [
  { id: "train", operationId: "ml.trainModelGraph" },
  { id: "eval", operationId: "ml.evaluateModel" },
  { id: "gate", operationId: "ml.qualityGate" },
];

describe("reading one run", () => {
  it("takes the parameter values it used and the headline numbers it produced", () => {
    const summary = summarizeRun(
      "p",
      run("a", 1, { epochs: 10, mode: "fast" }),
      [nodeRun("train", "ModelArtifact", "model"), nodeRun("eval", "MetricSet", "classify"), nodeRun("gate", "Decision", "approved")],
      steps,
      assetOf,
    );
    expect(summary.parameters).toEqual({ epochs: 10, mode: "fast" });
    expect(summary.metrics).toEqual({
      "Train Model · training loss": 0.31,
      "Train Model · training accuracy": 0.95,
      "Evaluate Model · accuracy": 0.9,
      "Evaluate Model · macro F1": 0.88,
    });
    expect(summary.gates).toEqual({ "Quality Gate": "approved" });
  });

  it("reads regression metrics, and skips numbers that are undefined", () => {
    const summary = summarizeRun("p", run("a", 1), [nodeRun("eval", "MetricSet", "regress")], steps, assetOf);
    expect(summary.metrics).toEqual({ "Evaluate Model · RMSE": 2, "Evaluate Model · MAE": 1.5, "Evaluate Model · R²": 0.7 });
    assets.nulls = { metadata: { metrics: { kind: "regression", total: 1, mae: null, mse: null, rmse: null, r2: null } } };
    expect(summarizeRun("p", run("b", 1), [nodeRun("eval", "MetricSet", "nulls")], steps, assetOf).metrics).toEqual({});
  });

  it("ignores steps that didn't succeed, and reads a reused (cached) step like any other", () => {
    const summary = summarizeRun("p", run("a", 1), [nodeRun("eval", "MetricSet", "classify", "failed"), nodeRun("train", "ModelArtifact", "model", "cached")], steps, assetOf);
    expect(Object.keys(summary.metrics)).toEqual(["Train Model · training loss", "Train Model · training accuracy"]);
  });

  it("tells apart several steps of the same kind by their ids", () => {
    const two = [
      { id: "evalA", operationId: "ml.evaluateModel" },
      { id: "evalB", operationId: "ml.evaluateModel" },
    ];
    const summary = summarizeRun("p", run("a", 1), [nodeRun("evalA", "MetricSet", "classify"), nodeRun("evalB", "MetricSet", "regress")], two, assetOf);
    expect(Object.keys(summary.metrics)).toContain("Evaluate Model (evalA) · accuracy");
    expect(Object.keys(summary.metrics)).toContain("Evaluate Model (evalB) · RMSE");
  });

  it("falls back to the plain output list for runs recorded before outputs were kept by port", () => {
    const old: NodeRun = { ...nodeRun("eval", "MetricSet", "classify"), outputsByPort: undefined, outputCommitRefs: [{ kind: "MetricSet", projectId: "p", assetId: "classify" }] };
    expect(summarizeRun("p", run("a", 1), [old], steps, assetOf).metrics["Evaluate Model · accuracy"]).toBe(0.9);
  });
});

describe("lining runs up", () => {
  const summary = (id: string, at: number, parameters: RunSummary["parameters"], metrics: RunSummary["metrics"], gates: RunSummary["gates"] = {}): RunSummary => ({ runId: id, at, status: "succeeded", parameters, metrics, gates });

  it("makes a column of every parameter and metric any run has, and marks the best of each", () => {
    const table = buildComparison([
      summary("a", 1, { epochs: 5 }, { "Evaluate Model · accuracy": 0.8, "Train Model · training loss": 0.5 }),
      summary("b", 2, { epochs: 20 }, { "Evaluate Model · accuracy": 0.95, "Train Model · training loss": 0.2 }),
      summary("c", 3, { epochs: 10, seed: 3 }, { "Evaluate Model · accuracy": 0.95 }),
    ]);
    expect(table.parameterNames).toEqual(["epochs", "seed"]);
    expect(table.metricNames).toEqual(["Evaluate Model · accuracy", "Train Model · training loss"]);
    expect([...table.best["Evaluate Model · accuracy"]].sort()).toEqual(["b", "c"]); // a tie for best
    expect([...table.best["Train Model · training loss"]]).toEqual(["b"]); // lower is better; c has no loss, so only a and b compete
  });

  it("singles out nothing when a metric is the same everywhere, has one run, or has no clear direction", () => {
    const table = buildComparison([
      summary("a", 1, {}, { "Evaluate Model · accuracy": 0.9, "Step · rows": 10 }),
      summary("b", 2, {}, { "Evaluate Model · accuracy": 0.9, "Step · rows": 20, "Only · accuracy": 1 }),
    ]);
    expect(table.best).toEqual({});
  });

  it("collects gate verdicts by step", () => {
    const table = buildComparison([summary("a", 1, {}, {}, { "Quality Gate": "approved" }), summary("b", 2, {}, {}, { "Quality Gate": "rejected" })]);
    expect(table.gateNames).toEqual(["Quality Gate"]);
  });

  it("knows which way is better for the metrics it reads", () => {
    expect(betterDirection("Evaluate Model · accuracy")).toBe("higher");
    expect(betterDirection("Evaluate Model · macro F1")).toBe("higher");
    expect(betterDirection("Evaluate Model · R²")).toBe("higher");
    expect(betterDirection("Train Model · training loss")).toBe("lower");
    expect(betterDirection("Evaluate Model · RMSE")).toBe("lower");
    expect(betterDirection("Evaluate Model · MAE")).toBe("lower");
    expect(betterDirection("Split · rows")).toBeNull();
  });
});
