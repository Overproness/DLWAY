// data.validateDataset: the pure rule evaluation, the adapter over a preset table, and the run
// outcomes (fail / warn) through the real coordinator.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { Constraint } from "../../../lib/dataHub/schema/constraints";
import type { ArtifactReference, ExecuteContext, PipelineNode } from "../../../lib/pipelines/types";
import type { ValidateDatasetAdapterConfig } from "../../../lib/pipelines/adapters/validateDatasetAdapter";
import { evaluateRules, summarizeOutcome } from "../../../lib/pipelines/data/validateRules";

let mockedActiveProjectId: string | null = null;

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

const range = (column: string, min?: number, max?: number): Constraint => ({ id: `r-${column}`, kind: "range", column, min, max });
const unique = (column: string): Constraint => ({ id: `u-${column}`, kind: "unique", column });
const notNull = (column: string): Constraint => ({ id: `n-${column}`, kind: "not-null", column });

describe("evaluateRules", () => {
  const headers = ["id", "age", "name"];
  const rows = [[1, 30, "a"], [2, 200, "b"], [2, null, "c"], [4, 45, null]];

  it("passes when every rule holds", () => {
    const outcome = evaluateRules(headers, rows, { requiredColumns: ["id", "age"], minRows: 4, constraints: [range("age", 0, 250), notNull("id")] });
    expect(outcome.passed).toBe(true);
    expect(outcome.failed).toEqual([]);
    expect(outcome.checks).toHaveLength(5);
    expect(summarizeOutcome(outcome)).toBe("All 5 checks passed on 4 rows.");
  });

  it("counts the rows that break each rule", () => {
    const outcome = evaluateRules(headers, rows, { requiredColumns: [], constraints: [range("age", 0, 120), unique("id"), notNull("name"), notNull("age")] });
    const byName = Object.fromEntries(outcome.checks.map((c) => [c.name, c]));
    expect(byName["age in 0-120"]).toMatchObject({ passed: false, violations: 1 }); // 200
    expect(byName["unique(id)"]).toMatchObject({ passed: false, violations: 1 }); // the second 2
    expect(byName["not null(name)"]).toMatchObject({ passed: false, violations: 1 });
    expect(byName["not null(age)"]).toMatchObject({ passed: false, violations: 1 });
    expect(outcome.passed).toBe(false);
    expect(summarizeOutcome(outcome)).toContain("4 of 4 checks failed");
  });

  it("fails a required column that is missing and a rule on a column the data doesn't have", () => {
    const outcome = evaluateRules(headers, rows, { requiredColumns: ["id", "email"], constraints: [range("salary", 0, 1)] });
    const failed = outcome.failed.map((c) => c.name);
    expect(failed).toEqual(['has column "email"', "salary in 0-1"]);
    expect(outcome.failed[0].detail).toContain("is missing");
    expect(outcome.failed[1].detail).toContain("can't be checked");
  });

  it("checks the minimum row count", () => {
    expect(evaluateRules(headers, rows, { requiredColumns: [], minRows: 5, constraints: [] }).failed[0].detail).toBe("Only 4 rows; at least 5 needed.");
    expect(evaluateRules(headers, [], { requiredColumns: [], minRows: 1, constraints: [] }).failed[0].detail).toBe("Only 0 rows; at least 1 needed.");
    expect(evaluateRules(headers, rows, { requiredColumns: [], minRows: 4, constraints: [] }).passed).toBe(true);
  });

  it("has nothing to say about no rules", () => {
    const outcome = evaluateRules(headers, rows, { requiredColumns: [], constraints: [] });
    expect(outcome.checks).toEqual([]);
    expect(summarizeOutcome(outcome)).toBe("No rules to check.");
  });
});

// ── The adapter ────────────────────────────────────────────────────────────────────────────

type Cell = string | number | null;
interface Table { headers: string[]; rows: Cell[][] }

function tableEngine(table: Table): EngineHandle {
  const typeOf = (i: number) => (table.rows.every((r) => r[i] === null || typeof r[i] === "number") ? "Float64" : "Utf8");
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: table.headers.map((n, i) => ({ name: n, type: typeOf(i) })), rowCount: table.rows.length, rows: table.rows }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { validateDatasetAdapter } = await import("../../../lib/pipelines/adapters/validateDatasetAdapter");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const jobHandler = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, validateDatasetAdapter, registry, revisionStore, coordinator, runsStore, runner, jobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, constraints?: Constraint[]): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "people", kind: "tabular", origin: "data_hub" });
  if (constraints) await env.useDatasetStore.getState().setConstraints(dataset.id, { list: constraints, updatedAt: 1 });
  const stored = await env.opfs.putBlob("proj-1", new File(["a,b\n1,2"], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 4, columnCount: 3 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

const table: Table = { headers: ["id", "age", "name"], rows: [[1, 30, "a"], [2, 200, "b"], [3, 40, "c"]] };
const base: ValidateDatasetAdapterConfig = { projectId: "proj-1", useDatasetConstraints: true, requiredColumns: [], extraConstraints: [], onViolation: "fail" };

function ctxFor(config: ValidateDatasetAdapterConfig, inputs: Record<string, ArtifactReference>, engine: EngineHandle): ExecuteContext<ValidateDatasetAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine } };
}

describe("data.validateDataset", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("passes the dataset through and records a passing report", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, [range("age", 0, 250), notNull("id")]);
    const result = await env.validateDatasetAdapter.execute(ctxFor(base, { data }, tableEngine(table)));
    expect(result.ok).toBe(true);
    expect(result.warnings).toBeUndefined();
    expect(result.outputs.data).toEqual(data); // the very same dataset version, unchanged
    const report = env.projectStore.getAsset(result.outputs.report.assetId!, "proj-1")!;
    expect(report.type).toBe("validationReport");
    expect(report.metadata).toMatchObject({ passed: true, rows: 3, onViolation: "fail" });
    expect(report.inputs).toContain(data.versionId);
    expect(result.outputs.report.label).toBe("Passed");
  });

  it("enforces the dataset's saved constraints and the step's own rules together", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, [range("age", 0, 120)]);
    const config = { ...base, requiredColumns: ["id", "email"], minRows: 2, extraConstraints: [unique("id")] };
    const result = await env.validateDatasetAdapter.execute(ctxFor({ ...config, onViolation: "warn" }, { data }, tableEngine(table)));
    expect(result.ok).toBe(true);
    const checks = env.projectStore.getAsset(result.outputs.report.assetId!, "proj-1")!.metadata.checks as { name: string; passed: boolean }[];
    expect(checks.filter((c) => !c.passed).map((c) => c.name).sort()).toEqual(['has column "email"', "age in 0-120"].sort());
    expect(checks.filter((c) => c.passed).map((c) => c.name).sort()).toEqual(['has column "id"', "at least 2 rows", "unique(id)"].sort());
  });

  it("fails the step when a rule is broken and it is set to stop, keeping the report as evidence", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, [range("age", 0, 120)]);
    const result = await env.validateDatasetAdapter.execute(ctxFor(base, { data }, tableEngine(table)));
    expect(result.ok).toBe(false);
    expect(result.outputs).toEqual({});
    expect(result.reason).toContain("Validation failed");
    expect(result.reason).toContain("age in 0-120");
    expect(env.projectStore.getProjectAssets("proj-1").some((a) => a.type === "validationReport" && a.metadata.passed === false)).toBe(true);
  });

  it("warns and carries on when set to warn", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, [range("age", 0, 120)]);
    const result = await env.validateDatasetAdapter.execute(ctxFor({ ...base, onViolation: "warn" }, { data }, tableEngine(table)));
    expect(result.ok).toBe(true);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings![0]).toContain("age in 0-120");
    expect(result.outputs.data).toEqual(data);
    expect(result.outputs.report.label).toBe("1 check failed");
  });

  it("does not enforce saved constraints when that is turned off", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, [range("age", 0, 120)]);
    const result = await env.validateDatasetAdapter.execute(ctxFor({ ...base, useDatasetConstraints: false, requiredColumns: ["id"] }, { data }, tableEngine(table)));
    expect(result.ok).toBe(true);
    expect(env.projectStore.getAsset(result.outputs.report.assetId!, "proj-1")!.metadata.passed).toBe(true);
  });

  it("refuses a step with nothing to check", async () => {
    const env = await freshEnv();
    const data = await addDataset(env); // no saved constraints
    const empty = await env.validateDatasetAdapter.execute(ctxFor(base, { data }, tableEngine(table)));
    expect(empty.ok).toBe(false);
    expect(empty.reason).toContain("nothing to check");
    expect((await env.validateDatasetAdapter.validate({ ...base, useDatasetConstraints: false })).ok).toBe(false);
    expect((await env.validateDatasetAdapter.validate(base)).ok).toBe(true);
  });

  it("validates its settings", async () => {
    const env = await freshEnv();
    const v = (patch: Partial<ValidateDatasetAdapterConfig>) => env.validateDatasetAdapter.validate({ ...base, ...patch });
    expect((await v({ minRows: 0 })).ok).toBe(false);
    expect((await v({ extraConstraints: [{ id: "x", kind: "range", column: "age" }] })).ok).toBe(false); // a range needs a bound
    expect((await v({ extraConstraints: [{ id: "x", kind: "unique", column: "" }] })).ok).toBe(false);
    expect((await v({ extraConstraints: [{ id: "x", kind: "range", column: "age", max: 5 }] })).ok).toBe(true);
    expect((await v({ onViolation: "ignore" as unknown as "fail" })).ok).toBe(false);
  });

  describe("in a run", () => {
    const node = (id: string, operationId: string, config: unknown, inputs: string[] = [], outputs: string[] = []): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs, outputs });

    async function runPipeline(env: Env, onViolation: "fail" | "warn") {
      const data = await addDataset(env, [range("age", 0, 120)]);
      env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine(table));
      const seen: string[] = [];
      env.registry.registerOperationAdapter({
        operationId: "test.after", operationVersion: 1, owningModule: "test", inputPorts: [{ name: "in", kind: "Dataset", required: true }], outputPorts: [],
        requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false,
        capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
        validate: async () => ({ ok: true, issues: [] }), execute: async (c) => { seen.push(c.nodeId); return { ok: true, outputs: {}, diagnostics: [] }; },
      });
      const nodes = [
        node("read", "dataHub.readDataset", { projectId: "proj-1", datasetId: data.assetId, policy: { policy: "latestReady" } }, [], ["output"]),
        node("check", "data.validateDataset", { ...base, onViolation }, ["data"], ["data", "report"]),
        node("after", "test.after", { projectId: "proj-1" }, ["in"]),
      ];
      const edges = [
        { sourceNodeId: "read", sourcePort: "output", targetNodeId: "check", targetPort: "data", kind: "data" as const },
        { sourceNodeId: "check", sourcePort: "data", targetNodeId: "after", targetPort: "in", kind: "data" as const },
      ];
      const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "v", nodes, edges, requiredCapabilities: ["manualExecution"] });
      env.jobHandler.registerPipelineStepJobHandler();
      const stop = env.runner.startScheduler();
      try {
        const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
        if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
        const run = await env.coordinator.awaitRunTerminal(started.runId);
        return { run, nodeRuns: await env.runsStore.getNodeRuns(started.runId), seen };
      } finally {
        stop();
      }
    }

    it("stops the pipeline at a broken rule: the step fails and what follows is blocked", async () => {
      const env = await freshEnv();
      const { run, nodeRuns, seen } = await runPipeline(env, "fail");
      expect(run.status).toBe("failed");
      expect(nodeRuns.find((n) => n.nodeId === "check")?.status).toBe("failed");
      expect(nodeRuns.find((n) => n.nodeId === "after")?.status).toBe("blocked");
      expect(seen).toEqual([]);
    });

    it("finishes the run 'with warnings' when set to warn, and runs what follows", async () => {
      const env = await freshEnv();
      const { run, nodeRuns, seen } = await runPipeline(env, "warn");
      expect(run.status).toBe("succeeded_with_warnings");
      expect(run.failureSummary).toContain("Finished with a warning");
      const check = nodeRuns.find((n) => n.nodeId === "check")!;
      expect(check.status).toBe("succeeded");
      expect(check.warnings?.[0]).toContain("age in 0-120");
      expect(seen).toEqual(["after"]);
    });
  });
});
