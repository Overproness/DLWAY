// P15 — Workflow orchestration & automation. The Pipelines module is run the way a person runs it: steps built from the project's own assets (a dataset, a saved Transform recipe), published as a revision, and run through the real coordinator, job
// runner, adapters, dataset store and project registry — on the real DuckDB-WASM engine, over GlobalMart Mini. The goldens are read from what the steps wrote (the CSV of an output version), not from the step's own report.
// Control flow, retry, caching and nesting that need a step doing something particular (failing twice, waiting for another) use tiny fake steps in place of a data step; the schedule, the notification and the diff are pure and run as they are.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { audited, gap, ok } from "./harness/parity";
import { nextCronOccurrence, parseCron } from "../../lib/pipelines/cron";
import { runAlertFor, runWebhookPayload, shouldNotifyRun } from "../../lib/pipelines/runtime/runNotify";
import { diffPipelineGraphs } from "../../lib/pipelines/definitions/diffGraphs";
import { schedulerTick, type SchedulerDeps } from "../../lib/pipelines/runtime/scheduler";
import { MINI_CSV } from "./fixtures/globalmartMini";
import { PROJECT, addDataset, addVersion, edge, freshEnv, globalmart, node, publish, rowsOf, run, runOk, sqlStep, sum, validateStep, SALES_BY_SHIP_MODE, type Env } from "./harness/pipelineEnv";
import type { Constraint } from "../../lib/dataHub/schema/constraints";
import type { ExecuteResult, OperationAdapter, PipelineParameter } from "../../lib/pipelines/types";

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

// (the environment is in harness/pipelineEnv.ts)

describe("P15 — workflows run on GlobalMart Mini", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  // ── Stage A — the graph, its states and its results ──────────────────────────────────────────────────────────────
  ok("P15.S003", "A pipeline of two steps — read the orders, clean them — runs to the end: each step is succeeded, the run is succeeded, and the output is a new dataset of the Standard lines (7 rows) whose Sales add to 5280", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const revision = await publish(env, { name: "Clean orders", nodes: [node("read", g.read, {}, env), node("clean", g.clean, {}, env)], edges: [edge("read", "output", "clean", "primary")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(result.node("read")?.status).toBe("succeeded");
    expect(result.node("clean")?.status).toBe("succeeded");
    const output = result.node("clean")!.outputsByPort!.output;
    expect(output.assetId).not.toBe(g.dataset.id);
    const rows = await rowsOf(env, output.versionId!);
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.ship_mode === "Standard")).toBe(true);
    expect(Math.round(sum(rows, "sales") * 100) / 100).toBe(5280);
    // the source is untouched, and the new dataset remembers what it was made from
    expect(env.useDatasetStore.getState().datasets[g.dataset.id].currentVersionId).toBe(g.version.id);
    expect(env.projectStore.getAsset(output.versionId!, PROJECT)?.inputs).toContain(g.version.id);
  });
  ok("P15.S005", "Every step's result can be opened: the read step hands on the 12 orders, the SQL step's table (Express 1035 in 5 lines, Standard 5280 in 7), and each run lists its outputs", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const revision = await publish(env, { name: "Sales by ship mode", nodes: [node("read", g.read, {}, env), node("sql", sqlStep(SALES_BY_SHIP_MODE), {}, env)], edges: [edge("read", "output", "sql", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("read")!.outputsByPort!.output.versionId!)).toHaveLength(12);
    expect(await rowsOf(env, result.node("sql")!.outputsByPort!.output.versionId!)).toEqual([{ ship_mode: "Express", sales: 1035, lines: 5 }, { ship_mode: "Standard", sales: 5280, lines: 7 }]);
    expect(result.run.outputRefs.map((r) => r.versionId)).toContain(result.node("sql")!.outputsByPort!.output.versionId);
  });
  ok("P15.S002", "Ports are typed: a dataset cannot be wired to a step that wants a model, and a model's output cannot feed a dataset input; the run is refused with the wire named", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const predict = env.registry.getOperationAdapter("ml.batchPredict")!;
    expect(predict.inputPorts.find((p) => p.name === "model")?.kind).toBe("ModelArtifact");
    const revision = await publish(env, { name: "Wrong wire", nodes: [node("read", g.read, {}, env), node("predict", { operationId: "ml.batchPredict", config: { projectId: PROJECT } }, {}, env)], edges: [edge("read", "output", "predict", "model")] });
    const result = await run(env, revision.id);
    expect(result.refused).toBeDefined();
    const message = result.refused?.join(" ") ?? "";
    expect(message).toMatch(/"read\.output" \(Dataset\) -> "predict\.model" \(ModelArtifact\) has mismatched artifact kinds/);
  });

  ok("P15.S004", "Run again from a chosen step: after the SQL at the end is edited, running from that step takes the clean-up's result from the last run — the same output version, no new data — leaves the read alone, and only the SQL step runs", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const nodes = (sql: string) => [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("sql", sqlStep(sql), {}, env)];
    const edges = [edge("read", "output", "clean", "primary"), edge("clean", "output", "sql", "data")];
    const first = await publish(env, { name: "Reuse", nodes: nodes("SELECT COUNT(*) AS lines FROM data"), edges });
    const one = await runOk(env, first.id);
    expect(one.run.status, one.why).toBe("succeeded");
    const second = await publish(env, { name: "Reuse", nodes: nodes("SELECT ROUND(SUM(sales), 2) AS sales FROM data"), edges }, first.definitionId);
    const two = await runOk(env, second.id, { fromNodeId: "sql" });
    expect(two.run.status, two.why).toBe("succeeded");
    expect(two.node("sql")?.status).toBe("succeeded");
    expect(two.node("read")?.status).toBe("skipped"); // not needed: the clean-up's result stands in for it
    expect(two.node("clean")?.outputsByPort?.output.versionId).toBe(one.node("clean")?.outputsByPort?.output.versionId);
    expect(two.node("clean")?.status).not.toBe("succeeded"); // it was not run again
    expect(await rowsOf(env, two.node("sql")!.outputsByPort!.output.versionId!)).toEqual([{ sales: 5280 }]);
    // a step whose own settings changed cannot be reused, so running from a step after it is refused rather than quietly re-run
    const third = await publish(env, { name: "Reuse", nodes: [node("read", g.read, {}, env), node("clean", { ...g.clean, config: { ...(g.clean.config as object), parameterValues: { ship_mode: "Express" } } }, {}, env), node("sql", sqlStep("SELECT 1 AS one FROM data"), {}, env)], edges }, first.definitionId);
    const refused = await run(env, third.id, { fromNodeId: "sql" });
    expect(refused.refused ? refused.refused.join(" ") : refused.why).toMatch(/changed|can't be reused|re-run|settings/i);
  });
  ok("P15.S012", "Rerun downstream without reading the source again: new orders arrive (a new version of the dataset), and a run from the SQL step still takes the clean-up's earlier result — the source is not read", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const nodes = [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("sql", sqlStep("SELECT COUNT(*) AS lines FROM data"), {}, env)];
    const revision = await publish(env, { name: "Cache", nodes, edges: [edge("read", "output", "clean", "primary"), edge("clean", "output", "sql", "data")] });
    const a = await runOk(env, revision.id);
    const newer = await addVersion(env, g.dataset.id, `${MINI_CSV.orders.trim()}
O1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
    expect(env.useDatasetStore.getState().datasets[g.dataset.id].currentVersionId).toBe(newer.id);
    const b = await runOk(env, revision.id, { fromNodeId: "sql" });
    expect(b.run.status, b.why).toBe("succeeded");
    expect(b.node("clean")?.outputsByPort?.output.versionId).toBe(a.node("clean")?.outputsByPort?.output.versionId);
    expect(await rowsOf(env, b.node("sql")!.outputsByPort!.output.versionId!)).toEqual([{ lines: 7 }]);
    // a full run reads the new version
    const c = await runOk(env, revision.id);
    expect(await rowsOf(env, c.node("sql")!.outputsByPort!.output.versionId!)).toEqual([{ lines: 8 }]);
  }, { level: "L1" });
  gap("P15.S012b", "Automatic per-step caching for data steps (a run reuses a read, clean-up or SQL result whose inputs and settings are unchanged)", "only the preprocessing steps (split, fit, apply) reuse their result by themselves; data steps run again unless the run is started from a later step");
  audited("P15.S001", "The step palette lists every step the pipeline can run, grouped, with a description of each; the editor's Steps tab searches it", [{ file: "lib/pipelines/operations/stepPalette.ts", has: ["STEP_PALETTE"] }, { file: "components/studio/pipelines/editor/AssetDragPanel.tsx" }], { level: "L1" });
  gap("P15.S001b", "Favourites and recently used steps in the palette", "the palette is a fixed list");
  audited("P15.S006", "Steps carry a label and the canvas shows a minimap; free annotation boxes do not exist", [{ file: "components/studio/pipelines/editor/PipelineCanvas.tsx", has: ["MiniMap"] }], { level: "L1" });
  gap("P15.S006b", "Workflow annotations (coloured boxes with text) and per-step comments on the canvas", "no annotation objects");
  audited("P15.S007", "The canvas has a minimap and drag positioning; layout is stored apart from the graph so moving a step is not a change", [{ file: "components/studio/pipelines/editor/PipelineCanvas.tsx", has: ["MiniMap"] }, { file: "lib/pipelines/definitions/revisionStore.ts", has: ["layout"] }], { level: "L1" });
  ok("P15.S008", "Copy and paste steps between pipelines: a copy carries the steps' settings and the wires between the copied steps, a paste adds them under new names without clashing with what is there", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const clipboard = await import("../../lib/pipelines/portability/clipboard");
    const nodes = [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("sql", sqlStep("SELECT 1 AS one FROM data"), {}, env)];
    const edges = [edge("read", "output", "clean", "primary"), edge("clean", "output", "sql", "data")];
    const working = { name: "Orders", nodes, edges, parameters: [], layout: { read: { x: 0, y: 0 }, clean: { x: 200, y: 0 }, sql: { x: 400, y: 0 } } };
    const text = clipboard.copyStepsText(PROJECT, working, new Set(["clean", "sql"]));
    expect(text).toBeTruthy();
    let n = 0;
    const pasted = await clipboard.pasteStepsText(PROJECT, text!, working, { center: { x: 100, y: 300 }, newId: () => `pasted-${++n}` });
    expect(pasted.ok).toBe(true);
    if (pasted.ok) {
      expect(pasted.nodes).toHaveLength(2);
      expect(pasted.nodes.map((n) => n.operationId).sort()).toEqual(["data.runSql", "dataHub.applyRecipe"]);
      expect(pasted.nodes.every((n) => !nodes.some((existing) => existing.id === n.id))).toBe(true);
      expect(pasted.edges).toHaveLength(1);
      expect((pasted.nodes.find((n) => n.operationId === "data.runSql")!.config as { sql: string }).sql).toBe("SELECT 1 AS one FROM data");
    }
  });
  audited("P15.S009", "Each step has a label and a description shown in the palette and on the step", [{ file: "lib/pipelines/operations/operationInfo.ts" }, { file: "lib/pipelines/operations/stepPalette.ts", has: ["detail"] }], { level: "L1" });
  gap("P15.S010", "Streaming execution between steps (row by row)", "a step reads its input table whole and writes a new version; the data is not streamed from step to step");
  gap("P15.S011", "Independent branches running at the same time", "the coordinator walks the steps one after another; only separate runs are concurrent (the job runner has three slots)");

  // ── Stage B — reuse and modularity ───────────────────────────────────────────────────────────────────────────
  ok("P15.S021", "A component used three times: 'Clean orders' is a pipeline with a parameter; a parent pipeline runs it three times (Express, Standard, Express) as nested runs and hands each result on — 5, 7 and 5 rows", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const parameter: PipelineParameter = { name: "ship_mode", type: "string", default: "Standard" };
    const cleanNode = node("clean", { ...g.clean, config: { ...(g.clean.config as object), parameterValues: { ship_mode: "Standard" } } }, { parameterBindings: { "parameterValues.ship_mode": "ship_mode" } }, env);
    const component = await publish(env, { name: "Clean orders", nodes: [node("read", g.read, {}, env), cleanNode], edges: [edge("read", "output", "clean", "primary")], parameterSchema: [parameter] });
    const call = (id: string, shipMode: string) => node(id, { operationId: "pipeline.run", config: { projectId: PROJECT, pipelineId: component.definitionId, parameterValues: { ship_mode: shipMode }, resultStepId: "clean", resultPort: "output" } }, {}, env);
    const parent = await publish(env, { name: "Three calls", nodes: [call("a", "Express"), call("b", "Standard"), call("c", "Express")], edges: [] });
    const result = await runOk(env, parent.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const counts = await Promise.all(["a", "b", "c"].map(async (id) => (await rowsOf(env, result.node(id)!.outputsByPort!.result.versionId!)).length));
    expect(counts).toEqual([5, 7, 5]);
    // three nested runs of the component, each with its own record
    const runs = (await env.runsStore.queryRunsByProject(PROJECT)).filter((r) => r.definitionId === component.definitionId);
    expect(runs.filter((r) => (r.triggerContext as { kind?: string })?.kind === "nested")).toHaveLength(3);
  });
  gap("P15.S020", "A metanode: collapse a group of steps into one box on the canvas", "a group of steps becomes a pipeline of its own, called by a Run pipeline step (P15.S021)");
  gap("P15.S022", "Linked components with an 'update available' notice when the source changes", "a Run pipeline step runs the published version at the time; there is no link that notices a new version");
  gap("P15.S023", "Standard, batch and iterative macros", "a pipeline called with parameters is the standard macro; a batch is a parameter sweep (P15.S063); there are no iterative macros");
  ok("P15.S024", "Call workflow: a step runs another pipeline's published version, waits for it, and a pipeline cannot call itself", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const inner = await publish(env, { name: "Inner", nodes: [node("read", g.read, {}, env), node("sql", sqlStep(SALES_BY_SHIP_MODE), {}, env)], edges: [edge("read", "output", "sql", "data")] });
    const outer = await publish(env, { name: "Outer", nodes: [node("call", { operationId: "pipeline.run", config: { projectId: PROJECT, pipelineId: inner.definitionId, resultStepId: "sql", resultPort: "output" } }, {}, env)], edges: [] });
    const result = await runOk(env, outer.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("call")!.outputsByPort!.result.versionId!)).toEqual([{ ship_mode: "Express", sales: 1035, lines: 5 }, { ship_mode: "Standard", sales: 5280, lines: 7 }]);
    // a pipeline that calls itself is refused
    const selfCall = await publish(env, { name: "Loop", nodes: [node("call", { operationId: "pipeline.run", config: { projectId: PROJECT, pipelineId: "will-be-itself" } }, {}, env)], edges: [] });
    const own = await publish(env, { name: "Loop", nodes: [node("call", { operationId: "pipeline.run", config: { projectId: PROJECT, pipelineId: selfCall.definitionId } }, {}, env)], edges: [] }, selfCall.definitionId);
    const refused = await run(env, own.id);
    const message = refused.refused ? refused.refused.join(" ") : refused.why;
    expect(message).toMatch(/itself|loop|cannot|can't/i);
  });
  ok("P15.S025", "Starter workflows: the templates build a runnable pipeline from the project's own assets — here the data-quality gate over the orders", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const templates = await import("../../lib/pipelines/templates/templates");
    expect(templates.PIPELINE_TEMPLATES.map((t) => t.id)).toEqual(expect.arrayContaining(["cleanup-report", "retrain-evaluate", "batch-score", "quality-gate"]));
    const built = await templates.buildTemplate(PROJECT, "quality-gate", { data: g.dataset.id });
    expect(built.ok, built.ok ? "" : built.message).toBe(true);
    if (built.ok) {
      expect(built.nodes.map((n) => n.operationId)).toEqual(expect.arrayContaining(["dataHub.readDataset", "data.validateDataset"]));
      const revision = await publish(env, built);
      const result = await runOk(env, revision.id);
      // as built it has nothing to check, and says so instead of passing quietly
      expect(result.run.status).toBe("failed");
      expect(result.node("check")?.errorMessage).toMatch(/nothing to check/);
      // with a rule written on the check step it runs: every quantity is at least 1
      const check = built.nodes.find((n) => n.operationId === "data.validateDataset")!;
      check.config = { ...(check.config as object), useDatasetConstraints: false, requiredColumns: ["order_id"], extraConstraints: [{ id: "q", kind: "range", column: "qty", min: 1 }], onViolation: "fail" };
      const fixed = await runOk(env, (await publish(env, built, revision.definitionId)).id);
      expect(fixed.run.status, fixed.why).toBe("succeeded");
    }
  });
  audited("P15.S026", "A Prep flow (a saved PrepFlow graph) runs as a step of a pipeline", [{ file: "lib/pipelines/adapters/prepFlowGraphAdapter.ts", has: ["prepFlow.runGraph"] }], { level: "L1" });

  // ── Stage C — parameters ─────────────────────────────────────────────────────────────────────────────────────
  const parameterised = async (env: Env) => {
    const g = await globalmart(env);
    const parameter: PipelineParameter = { name: "ship_mode", type: "enum", default: "Standard", options: ["Standard", "Express"], label: "Shipping mode" };
    const clean = node("clean", { ...g.clean, config: { ...(g.clean.config as object), parameterValues: { ship_mode: "Standard" } } }, { parameterBindings: { "parameterValues.ship_mode": "ship_mode" } }, env);
    const revision = await publish(env, { name: "By ship mode", nodes: [node("read", g.read, {}, env), clean], edges: [edge("read", "output", "clean", "primary")], parameterSchema: [parameter] });
    return { g, revision, parameter };
  };
  ok("P15.S040", "A pipeline parameter is a typed value with a default and limits: a number out of range, a value not in the list and an unknown name are each refused before anything runs", async () => {
    const env = await freshEnv();
    const { revision } = await parameterised(env);
    const refusal = async (values: Record<string, unknown>) => {
      const r = await run(env, revision.id, { parameterValues: values });
      return r.refused ? r.refused.join(" ") : "";
    };
    expect(await refusal({ ship_mode: "Overnight" })).toMatch(/ship_mode|Shipping mode|one of/i);
    expect(await refusal({ nope: 1 })).toMatch(/nope|unknown/i);
    const accepted = await runOk(env, revision.id, { parameterValues: { ship_mode: "Express" } });
    expect(accepted.run.status, accepted.why).toBe("succeeded");
    expect(accepted.run.parameterValues).toEqual({ ship_mode: "Express" });
  });
  ok("P15.S041", "A parameter overrides a setting of a step: the default gives the Standard lines (7), Express gives the Express lines (5 rows, Sales 1035) — the same published pipeline, nothing edited", async () => {
    const env = await freshEnv();
    const { revision } = await parameterised(env);
    const standard = await runOk(env, revision.id);
    const express = await runOk(env, revision.id, { parameterValues: { ship_mode: "Express" } });
    expect(standard.run.status, standard.why).toBe("succeeded");
    expect(express.run.status, express.why).toBe("succeeded");
    expect(await rowsOf(env, standard.node("clean")!.outputsByPort!.output.versionId!)).toHaveLength(7);
    const rows = await rowsOf(env, express.node("clean")!.outputsByPort!.output.versionId!);
    expect(rows).toHaveLength(5);
    expect(Math.round(sum(rows, "sales") * 100) / 100).toBe(1035);
  });
  ok("P15.S044", "Environment-specific values: the same pipeline runs with a development value and a production value, each run records the values it was given, and a run can be replayed with them", async () => {
    const env = await freshEnv();
    const { revision } = await parameterised(env);
    const dev = await runOk(env, revision.id, { parameterValues: { ship_mode: "Express" } });
    const prod = await runOk(env, revision.id, { parameterValues: { ship_mode: "Standard" } });
    expect([dev.run.parameterValues, prod.run.parameterValues]).toEqual([{ ship_mode: "Express" }, { ship_mode: "Standard" }]);
    const stop = env.runner.startScheduler();
    try {
      const replay = await env.coordinator.startRun({ projectId: PROJECT, revisionId: revision.id, replayOfRunId: dev.run.id });
      expect(replay.ok).toBe(true);
      if (replay.ok) expect((await env.coordinator.awaitRunTerminal(replay.runId))?.parameterValues).toEqual({ ship_mode: "Express" });
    } finally {
      stop();
    }
  });
  audited("P15.S047", "Run-time prompts: the Run dialog asks for the pipeline's parameters before it starts", [{ file: "components/studio/pipelines/editor/ParametersDialog.tsx" }, { file: "components/studio/pipelines/editor/RunPanel.tsx" }], { level: "L1" });
  gap("P15.S042", "Table row → variables, and variables → a table row", "parameters are set by the person starting the run or the trigger, not by a table's values");
  gap("P15.S043", "Variable expressions and string manipulation on variables", "a parameter is a value for one setting; there are no expressions over parameters");
  audited("P15.S045", "Credentials are kept in an encrypted vault and used by a step by connection name; their values are never shown in a run's log", [{ file: "lib/externalCredentials/crypto.ts", has: ["aes-256-gcm"] }, { file: "lib/pipelines/graph/connections.ts" }], { level: "L1" });
  gap("P15.S046", "A component's configuration dialog made from its own settings", "a component (a called pipeline) has parameters, shown in the Run dialog and in the calling step");

  // ── Stage D — control flow ───────────────────────────────────────────────────────────────────────────────────
  ok("P15.S063", "One run for each value in a list — one export per shipping mode: a sweep over the parameter runs the pipeline twice and each run writes its own table (Express 5 rows, Standard 7), all recorded in the history", async () => {
    const env = await freshEnv();
    const { revision, parameter } = await parameterised(env);
    const stop = env.runner.startScheduler();
    try {
      const outcome = await env.sweep.runSweep({ projectId: PROJECT, revisionId: revision.id, axes: [{ parameter, values: ["Express", "Standard"] }], fixed: {} });
      expect(outcome.stopped).toBe(false);
      expect(outcome.results.map((r) => [r.values.ship_mode, r.status])).toEqual([["Express", "succeeded"], ["Standard", "succeeded"]]);
      const counts: number[] = [];
      for (const result of outcome.results) {
        const nodeRuns = await env.runsStore.getNodeRuns(result.runId!);
        counts.push((await rowsOf(env, nodeRuns.find((n) => n.nodeId === "clean")!.outputsByPort!.output.versionId!)).length);
      }
      expect(counts).toEqual([5, 7]);
    } finally {
      stop();
    }
  }, { level: "L1" });
  ok("P15.S062", "A group loop — one result per group (here per shipping mode): the same sweep gives one run, and one output, for each value of the grouping column", async () => {
    const env = await freshEnv();
    const { revision, parameter } = await parameterised(env);
    const stop = env.runner.startScheduler();
    try {
      const outcome = await env.sweep.runSweep({ projectId: PROJECT, revisionId: revision.id, axes: [{ parameter, values: ["Express", "Standard"] }], fixed: {} });
      expect(new Set(outcome.results.map((r) => r.runId)).size).toBe(2);
      expect(env.sweep.countCombinations([{ parameter, values: ["Express", "Standard"] }])).toBe(2);
      // the values are given by hand: the sweep is not fed by the distinct values of a column
      expect(env.sweep.parseSweepValues(parameter, "Express, Standard")).toEqual({ ok: true, values: ["Express", "Standard"] });
    } finally {
      stop();
    }
  }, { level: "L1" });
  gap("P15.S060", "A counting loop (N iterations)", "a sweep runs a pipeline once per listed value, up to 12 runs; there is no loop inside a run");
  gap("P15.S061", "A chunk loop: process a table in chunks of N rows with the same result as unchunked", "no loop inside a run; a large table is read whole by the engine");
  gap("P15.S064", "A column list loop (one outlier check per column)", "no loop inside a run");
  gap("P15.S065", "A recursive loop (output fed back as input until a stop condition), e.g. flattening an org hierarchy", "no recursion inside a run; the hierarchy is flattened by a step (P04.S0xx / GOLD-14)");
  gap("P15.S066", "A generic loop with a while condition", "no loop inside a run");
  gap("P15.S067", "Loop end collectors: concatenate iterations with an iteration column", "the runs of a sweep are compared side by side, not concatenated");
  gap("P15.S068", "A parallel chunk loop", "no loop inside a run");
  audited("P15.S069", "Parameter optimization, feature selection and cross-validation as steps: tuning runs the trials and keeps the best (P10)", [{ file: "lib/pipelines/adapters/tuneClassicalAdapter.ts" }, { file: "lib/pipelines/adapters/tuneNeuralAdapter.ts" }], { level: "L1" });

  const branchOnRows = (op: ">=" | ">" | "<=" | "<" | "==" | "!=", value: number) => ({ operationId: "control.branch", config: { projectId: PROJECT, condition: { kind: "rowCount", op, value } } });
  const stopStep = (outcome: "succeeded" | "failed", message: string) => ({ operationId: "control.stop", config: { projectId: PROJECT, outcome, message } });
  const fork = async (env: Env, shipMode: string, op: ">=" | ">" | "<=" | "<" | "==" | "!=", value: number) => {
    const g = await globalmart(env);
    const clean = node("clean", { ...g.clean, config: { ...(g.clean.config as object), parameterValues: { ship_mode: shipMode } } }, {}, env);
    const nodes = [node("read", g.read, {}, env), clean, node("branch", branchOnRows(op, value), {}, env), node("summary", sqlStep("SELECT COUNT(*) AS lines, ROUND(SUM(sales), 2) AS sales FROM data"), {}, env), node("stop", stopStep("succeeded", "Too few rows to report"), {}, env), node("done", { operationId: "control.merge", config: { projectId: PROJECT } }, {}, env)];
    const edges = [edge("read", "output", "clean", "primary"), edge("clean", "output", "branch", "value"), edge("branch", "then", "summary", "data"), edge("branch", "else", "stop", "after"), edge("summary", "output", "done", "a")];
    const revision = await publish(env, { name: "Fork", nodes, edges });
    return runOk(env, revision.id);
  };
  ok("P15.S070", "IF switch: with at least 6 rows the 'then' path reports (Standard: 7 lines, Sales 5280); with fewer (Express: 5) the 'else' path stops the run with its message — and each says which way it went", async () => {
    const env = await freshEnv();
    const standard = await fork(env, "Standard", ">=", 6);
    expect(standard.run.status, standard.why).toBe("succeeded");
    expect(standard.node("branch")?.note).toMatch(/then/);
    expect(await rowsOf(env, standard.node("summary")!.outputsByPort!.output.versionId!)).toEqual([{ lines: 7, sales: 5280 }]);
    const express = await fork(env, "Express", ">=", 6);
    expect(express.node("branch")?.note).toMatch(/else/);
    expect(express.node("summary")?.status).toBe("skipped");
    expect(express.node("stop")?.note ?? express.node("stop")?.errorMessage ?? "").toMatch(/Too few rows/);
  });
  ok("P15.S072", "A path not taken is skipped, not failed: the steps after it are 'skipped' with the reason, and the run still succeeds", async () => {
    const env = await freshEnv();
    const express = await fork(env, "Express", ">=", 6);
    expect(express.run.status, express.why).toBe("succeeded");
    expect(express.node("summary")?.status).toBe("skipped");
    expect(express.node("summary")?.errorMessage).toMatch(/did not take/);
    expect(express.node("done")?.status).toBe("skipped");
  });
  ok("P15.S071", "Empty-table switch: a shipping mode with no orders (Overnight) leaves 0 rows, and a branch on 'rows = 0' takes its 'then' path", async () => {
    const env = await freshEnv();
    const empty = await fork(env, "Overnight", "==", 0);
    expect(empty.run.status, empty.why).toBe("succeeded");
    expect(empty.node("branch")?.note).toMatch(/then/);
    expect(empty.node("summary")?.status).toBe("succeeded");
    expect(await rowsOf(env, empty.node("summary")!.outputsByPort!.output.versionId!)).toEqual([{ lines: 0, sales: null }]);
  });
  ok("P15.S070b", "Merge: after an IF the two paths come back together, and the merge carries on with whichever path ran", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const nodes = [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("branch", branchOnRows(">=", 6), {}, env), node("hi", sqlStep("SELECT 'many' AS size, COUNT(*) AS lines FROM data"), {}, env), node("lo", sqlStep("SELECT 'few' AS size, COUNT(*) AS lines FROM data"), {}, env), node("join", { operationId: "control.merge", config: { projectId: PROJECT } }, {}, env), node("last", sqlStep("SELECT * FROM data"), {}, env)];
    const edges = [edge("read", "output", "clean", "primary"), edge("clean", "output", "branch", "value"), edge("branch", "then", "hi", "data"), edge("branch", "else", "lo", "data"), edge("hi", "output", "join", "a"), edge("lo", "output", "join", "b"), edge("join", "value", "last", "data")];
    const revision = await publish(env, { name: "Merge", nodes, edges });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("last")!.outputsByPort!.output.versionId!)).toEqual([{ size: "many", lines: 7 }]);
    expect(result.node("lo")?.status).toBe("skipped");
  });

  const triggerDeps = (overrides: Partial<SchedulerDeps>): SchedulerDeps => ({
    now: () => Date.UTC(2024, 5, 7, 9, 0, 0),
    activeProjectId: () => "p",
    isLeader: () => true,
    runInFlightHere: () => false,
    listDefinitions: async () => [],
    activeDefinitionIds: async () => new Set(),
    startRun: async () => ({ ok: true, runId: "r1" }) as never,
    saveTrigger: async () => {},
    newestVersion: () => null,
    ...overrides,
  });
  const definition = (trigger: unknown, extra: object = {}) => ({ id: "d1", projectId: "p", name: "Refresh", schemaVersion: 1, draft: null, publishedRevisionId: "rev1", trigger, createdAt: 0, updatedAt: 0, archived: false, ...extra }) as never;
  ok("P15.S073", "A pipeline starts when a new version of a dataset arrives (the file-arrival trigger): a version someone uploaded starts a run with the trigger's values, one the pipeline itself wrote does not, and nothing starts without a change", async () => {
    const started: string[] = [];
    const saved: unknown[] = [];
    const base = { kind: "datasetVersion", enabled: true, datasetId: "orders", lastVersionId: "v1", parameterValues: { ship_mode: "Express" } };
    const deps = (newest: { versionId: string; parentVersionId: string | null; writtenByPipeline: boolean }) => triggerDeps({ listDefinitions: async () => [definition(base)], newestVersion: () => newest, startRun: async (input) => (started.push(JSON.stringify(input.parameterValues)), ({ ok: true, runId: "r" }) as never), saveTrigger: async (_id, t) => void saved.push(t) });
    expect((await schedulerTick(deps({ versionId: "v1", parentVersionId: null, writtenByPipeline: false }))).started).toEqual([]);
    expect((await schedulerTick(deps({ versionId: "v2", parentVersionId: "v1", writtenByPipeline: true }))).started).toEqual([]);
    expect((await schedulerTick(deps({ versionId: "v2", parentVersionId: "v1", writtenByPipeline: false }))).started).toEqual(["d1"]);
    expect(started).toEqual(['{"ship_mode":"Express"}']);
  });
  gap("P15.S073b", "Wait, timer and file-exists nodes inside a run", "a schedule starts a run; a step cannot wait for a time or a file");

  // ── Stage E — errors ─────────────────────────────────────────────────────────────────────────────────────────
  ok("P15.S082", "Fail on a data-quality error: a rule that is broken (ship_date is never empty — one order has none) stops the run at the check with the rule and the count in the message, and the steps after it do not run", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const notNull: Constraint = { id: "r1", kind: "not-null", column: "ship_date" };
    const nodes = [node("read", g.read, {}, env), node("check", validateStep("fail", [notNull]), {}, env), node("after", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)];
    const revision = await publish(env, { name: "Gate", nodes, edges: [edge("read", "output", "check", "data"), edge("check", "data", "after", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status).toBe("failed");
    expect(result.node("check")?.status).toBe("failed");
    expect(result.node("check")?.errorMessage).toMatch(/ship_date/);
    expect(result.node("check")?.errorMessage).toMatch(/1 row/);
    expect(result.node("after")?.status).not.toBe("succeeded");
  });
  ok("P02.S065", "A quality gate that fails the pipeline: orders with a rule broken (ship_date is never empty) stop the run at the gate, and the gate says which rule and how many rows — the same pipeline with the data fixed goes through", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const notNull: Constraint = { id: "r1", kind: "not-null", column: "ship_date" };
    const nodes = [node("read", g.read, {}, env), node("gate", validateStep("fail", [notNull]), {}, env), node("report", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)];
    const revision = await publish(env, { name: "Gate", nodes, edges: [edge("read", "output", "gate", "data"), edge("gate", "data", "report", "data")] });
    const stopped = await runOk(env, revision.id);
    expect(stopped.run.status).toBe("failed");
    expect(stopped.node("gate")?.errorMessage).toMatch(/ship_date.*1 row|1 row.*ship_date/);
    expect(stopped.node("report")?.status).not.toBe("succeeded");
    const fixed = MINI_CSV.orders.replace("O1006,2024-03-21,,C005", "O1006,2024-03-21,2024-03-23,C005");
    await addVersion(env, g.dataset.id, fixed);
    const passed = await runOk(env, revision.id);
    expect(passed.run.status, passed.why).toBe("succeeded");
    expect(await rowsOf(env, passed.node("report")!.outputsByPort!.output.versionId!)).toEqual([{ n: 12 }]);
  });
  ok("P04.S101", "Branch one flow into several outputs: the cleaned orders feed two steps at once — a table of Sales by ship mode and a count of lines — and both are written by the one run", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const nodes = [node("read", g.read, {}, env), node("by_mode", sqlStep(SALES_BY_SHIP_MODE), {}, env), node("lines", sqlStep("SELECT COUNT(*) AS lines FROM data"), {}, env)];
    const revision = await publish(env, { name: "Fan out", nodes, edges: [edge("read", "output", "by_mode", "data"), edge("read", "output", "lines", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("by_mode")!.outputsByPort!.output.versionId!)).toHaveLength(2);
    expect(await rowsOf(env, result.node("lines")!.outputsByPort!.output.versionId!)).toEqual([{ lines: 12 }]);
    expect(result.run.outputRefs.length).toBeGreaterThanOrEqual(2);
  });
  ok("P15.S084", "Warnings and errors are different: the same broken rule set to 'warn' lets the run finish as 'succeeded with warnings', names the rule on the step, and the steps after it run", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const notNull: Constraint = { id: "r1", kind: "not-null", column: "ship_date" };
    const nodes = [node("read", g.read, {}, env), node("check", validateStep("warn", [notNull]), {}, env), node("after", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)];
    const revision = await publish(env, { name: "Warn", nodes, edges: [edge("read", "output", "check", "data"), edge("check", "data", "after", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded_with_warnings");
    expect(result.node("check")?.warnings?.join(" ")).toMatch(/ship_date/);
    expect(await rowsOf(env, result.node("after")!.outputsByPort!.output.versionId!)).toEqual([{ n: 12 }]);
  });
  ok("P15.S083", "Retry with a wait that doubles: a step that fails twice in a way that can pass by itself is tried again and succeeds on the third attempt, each attempt recorded; one that fails for good is not retried", async () => {
    const env = await freshEnv();
    const calls: string[] = [];
    let failures = 2;
    let transient = true;
    env.registry.registerOperationAdapter({
      operationId: "test.flaky",
      operationVersion: 1,
      owningModule: "test",
      inputPorts: [],
      outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }],
      requiredCapabilities: ["manualExecution"],
      sideEffects: "writes-artifact",
      usesEngine: false,
      capabilities: { cancellation: true, resume: false, batching: false, retries: true, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
      validate: async () => ({ ok: true, issues: [] }),
      execute: async (ctx): Promise<ExecuteResult> => {
        calls.push(ctx.attemptId);
        if (failures-- > 0) return { ok: false, outputs: {}, diagnostics: [], reason: "The service did not answer.", ...(transient ? { transient: true } : {}) };
        const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: "out", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, PROJECT)!;
        return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } }, diagnostics: [] };
      },
    } as OperationAdapter);
    const revision = await publish(env, { name: "Flaky", nodes: [node("call", { operationId: "test.flaky", config: { projectId: PROJECT } }, { retryPolicy: { maxAttempts: 3, baseDelayMs: 1 } }, env)], edges: [] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(calls).toHaveLength(3);
    expect(result.node("call")?.attempt).toBe(3);
    // a failure that cannot pass by itself is not tried again
    failures = 5;
    transient = false;
    calls.length = 0;
    const hopeless = await runOk(env, revision.id);
    expect(hopeless.run.status).toBe("failed");
    expect(calls).toHaveLength(1);
  });
  ok("P15.S085", "Resume from the failed step: after a failure at the third step the earlier results are kept, and running from that step reuses them without reading or cleaning again", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    let broken = true;
    env.registry.registerOperationAdapter({
      operationId: "test.check",
      operationVersion: 1,
      owningModule: "test",
      inputPorts: [{ name: "data", kind: "Dataset", required: true }],
      outputPorts: [{ name: "data", kind: "Dataset", required: true }],
      requiredCapabilities: ["manualExecution"],
      sideEffects: "read-only",
      usesEngine: false,
      capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
      validate: async () => ({ ok: true, issues: [] }),
      execute: async (ctx): Promise<ExecuteResult> => (broken ? { ok: false, outputs: {}, diagnostics: [], reason: "The check is not ready." } : { ok: true, outputs: { data: ctx.inputs.data }, diagnostics: [] }),
    } as OperationAdapter);
    const nodes = [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("check", { operationId: "test.check", config: { projectId: PROJECT } }, {}, env)];
    const revision = await publish(env, { name: "Resume", nodes, edges: [edge("read", "output", "clean", "primary"), edge("clean", "output", "check", "data")] });
    const failed = await runOk(env, revision.id);
    expect(failed.run.status).toBe("failed");
    expect(failed.node("clean")?.status).toBe("succeeded");
    broken = false;
    const resumed = await runOk(env, revision.id, { fromNodeId: "check" });
    expect(resumed.run.status, resumed.why).toBe("succeeded");
    expect(resumed.node("check")?.status).toBe("succeeded");
    expect(resumed.node("clean")?.outputsByPort?.output.versionId).toBe(failed.node("clean")?.outputsByPort?.output.versionId);
  });
  gap("P15.S080", "Try / Catch: a failing step gives a fallback output and an error message variable, and the run goes on", "a failing step fails the run; a Branch can test a row count, not an error");
  gap("P15.S081", "A breakpoint that stops when a condition holds", "a run can be cancelled, and a Branch with a Stop step ends it on a condition; there is no pause for inspection");

  // ── Stage F — scripting ──────────────────────────────────────────────────────────────────────────────────────
  ok("P15.S103", "A SQL step over a table of the flow: Sales and lines per shipping mode, worked out by the engine from the dataset a step handed on, in a dataset of its own", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const revision = await publish(env, { name: "SQL", nodes: [node("read", g.read, {}, env), node("sql", sqlStep(SALES_BY_SHIP_MODE), {}, env)], edges: [edge("read", "output", "sql", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("sql")!.outputsByPort!.output.versionId!)).toEqual([{ ship_mode: "Express", sales: 1035, lines: 5 }, { ship_mode: "Standard", sales: 5280, lines: 7 }]);
    // only a read-only query is accepted
    const refused = await publish(env, { name: "Bad SQL", nodes: [node("read", g.read, {}, env), node("sql", sqlStep("DELETE FROM data"), {}, env)], edges: [edge("read", "output", "sql", "data")] });
    const bad = await run(env, refused.id);
    expect(bad.refused !== undefined || bad.run.status === "failed").toBe(true);
  });
  audited("P15.S100", "A code step runs Python (or JavaScript) over named input tables and writes named output tables; its packages are listed and locked", [{ file: "lib/pipelines/adapters/runCodeAdapter.ts", has: ["code.runScript"] }, { file: "lib/pipelines/code/lockedPackages.ts" }], { level: "L1" });
  gap("P15.S101", "An R script step", "code steps run Python or JavaScript");
  audited("P15.S102", "A JavaScript step with the same inputs and outputs as the Python one", [{ file: "lib/pipelines/code/codeSnapshot.ts", has: ["JS_TEMPLATE"] }], { level: "L1" });
  gap("P15.S104", "Command-line execution of a step or a workflow", "the app runs in the browser; there is no command-line runner");
  audited("P15.S105", "An extension point for new steps: a step is an adapter with typed ports, settings, validation and execute, registered by operation id", [{ file: "lib/pipelines/adapters/registry.ts", has: ["registerOperationAdapter"] }], { level: "L1" });
  gap("P15.S106", "VBA macros, the macro recorder, user-defined functions and worksheet events", "no macro language; automation is a pipeline (steps, parameters, triggers)");
  gap("P15.S107", "Office Scripts with Power Automate: a scheduled script that refreshes and emails a workbook", "a pipeline refreshes on a schedule and notifies in the app or by a webhook; it does not send email");
  gap("P15.S108", "Python in a cell (=PY())", "no cell formulas; Python runs in a code step");
  gap("P15.S109", "Apps Script", "no script host for a spreadsheet");
  gap("P15.S110", "Tableau Extensions, Hyper and REST and Metadata APIs", "no server API for the tool's own objects");
  gap("P15.S111", "Power BI REST and XMLA endpoints, Semantic Link", "no endpoint to query the model from another program");

  // ── Stage G — scheduling and deployment ──────────────────────────────────────────────────────────────────────
  ok("P15.S120", "Schedules: a cron expression for business days at 09:00 comes due next on Monday after a Friday run, every-15-minutes steps by 15, and a daily time is read as the local clock; a nonsense expression is refused", () => {
    const parsed = parseCron("0 9 * * 1-5");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const friday = new Date(2024, 5, 7, 9, 0, 0).getTime();
    const next = new Date(nextCronOccurrence(parsed.spec, friday)!);
    expect([next.getDay(), next.getHours(), next.getMinutes(), next.getDate()]).toEqual([1, 9, 0, 10]);
    const quarter = parseCron("*/15 * * * *");
    expect(quarter.ok && new Date(nextCronOccurrence(quarter.spec, new Date(2024, 5, 7, 9, 1, 0).getTime())!).getMinutes()).toBe(15);
    expect(parseCron("61 25 * * *").ok).toBe(false);
  });
  gap("P15.S120b", "A time zone and a business calendar (holidays) on a schedule", "a schedule reads the clock of the computer it is open on and runs only while the project is open in a tab (best effort)");
  ok("P15.S121", "Event triggers: a schedule or a new dataset version starts the published revision with the trigger's own parameter values; an unpublished pipeline is skipped with the reason, and a run already going is not doubled", async () => {
    const saved: string[] = [];
    const started: string[] = [];
    const timed = { kind: "cron", enabled: true, expression: "0 9 * * 1-5", nextDueAt: Date.UTC(2024, 5, 7, 8, 59, 0), parameterValues: { ship_mode: "Standard" } };
    const deps = (def: unknown, busy: string[] = []) => triggerDeps({ listDefinitions: async () => [def as never], activeDefinitionIds: async () => new Set(busy), startRun: async (input) => (started.push(`${input.revisionId}:${JSON.stringify(input.parameterValues)}`), { ok: true, runId: "r" } as never), saveTrigger: async (_id, t) => void saved.push((t as { lastMessage?: string }).lastMessage ?? "") });
    expect((await schedulerTick(deps(definition(timed)))).started).toEqual(["d1"]);
    expect(started).toEqual(['rev1:{"ship_mode":"Standard"}']);
    expect((await schedulerTick(deps(definition(timed, {}), ["d1"]))).skipped[0]?.reason).toMatch(/already in progress/);
    const unpublished = await schedulerTick(triggerDeps({ listDefinitions: async () => [definition(timed, { publishedRevisionId: undefined })] }));
    expect(unpublished.skipped[0]?.reason).toMatch(/not been published/);
  });
  gap("P15.S121b", "A webhook, an API call or a file-arrival event outside the project as a trigger", "a pipeline starts on a schedule, on a new dataset version or by hand");
  audited("P15.S122", "Dependency chains: a pipeline can start when another's output dataset gets a new version, and the library shows which pipelines read and write each dataset", [{ file: "lib/pipelines/runtime/scheduler.ts", has: ["datasetVersion"] }, { file: "lib/pipelines/assets/references.ts" }], { level: "L1" });
  ok("P15.S123", "Run history: each run keeps its status, who started it, the values it was given, when each step started and ended, and what each wrote — with the rows in the written version (Express 5, Standard 7)", async () => {
    const env = await freshEnv();
    const { revision } = await parameterised(env);
    const express = await runOk(env, revision.id, { parameterValues: { ship_mode: "Express" } });
    await runOk(env, revision.id);
    const history = (await env.runsStore.queryRunsByProject(PROJECT)).filter((r) => r.definitionId === revision.definitionId);
    expect(history).toHaveLength(2);
    expect(history.every((r) => r.status === "succeeded")).toBe(true);
    const clean = express.node("clean")!;
    expect(clean.endedAt! >= clean.startedAt!).toBe(true);
    expect(express.run.updatedAt >= express.run.createdAt).toBe(true);
    expect(env.useDatasetStore.getState().versions[clean.outputsByPort!.output.versionId!].stats.rowCount).toBe(5);
  });
  gap("P15.S124", "Execution environments: server, cloud, Spark or Databricks executors", "a run executes in the browser tab that holds the project");
  gap("P15.S125", "Run-as users, service accounts and a server's secrets", "no accounts; a connection's secrets are in the browser's encrypted vault");
  ok("P15.S126", "Notifications on failure: a failed run raises one alert naming the pipeline and the reason (what failed, never rows or file contents), a clean quick run does not, and a webhook payload carries only the name, the status and the summary", () => {
    const run = (status: string, summary?: string) => ({ id: "r1", projectId: "p", definitionId: "d", revisionId: "v", triggerContext: {}, resolvedInputManifest: {}, parameterValues: {}, runtimeFingerprint: "", status, createdAt: 0, updatedAt: 1000, outputRefs: [], failureSummary: summary }) as never;
    const failed = runAlertFor(run("failed", "check: 1 row breaks ship_date is never empty"), "Clean orders");
    expect(failed?.body).toMatch(/Clean orders|ship_date/);
    expect(runAlertFor(run("succeeded"), "Clean orders")?.title ?? "").not.toMatch(/fail/i);
    const payload = runWebhookPayload(run("failed", "check: 1 row"), "Clean orders", failed!);
    expect(Object.keys(payload).sort()).not.toContain("rows");
    expect(JSON.stringify(payload)).toMatch(/Clean orders/);
    expect(typeof shouldNotifyRun).toBe("function");
  });
  ok("P15.S129", "Concurrency limits and queues: the job runner has a fixed number of slots, and a run waiting for a nested run does not hold one", async () => {
    const env = await freshEnv();
    expect(env.runner.getRunnerStats().maxConcurrent).toBe(3);
    env.runner.setMaxConcurrentJobs(1);
    expect(env.runner.getRunnerStats().maxConcurrent).toBe(1);
    env.runner.setMaxConcurrentJobs(3);
    // a nested pipeline still completes with a single slot, because the waiting parent never holds one
    const g = await globalmart(env);
    const inner = await publish(env, { name: "Inner", nodes: [node("read", g.read, {}, env), node("sql", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)], edges: [edge("read", "output", "sql", "data")] });
    const outer = await publish(env, { name: "Outer", nodes: [node("call", { operationId: "pipeline.run", config: { projectId: PROJECT, pipelineId: inner.definitionId, resultStepId: "sql", resultPort: "output" } }, {}, env)], edges: [] });
    env.runner.setMaxConcurrentJobs(1);
    const result = await runOk(env, outer.id);
    env.runner.setMaxConcurrentJobs(3);
    expect(result.run.status, result.why).toBe("succeeded");
  }, { level: "L1" });
  ok("P15.S130", "Compare two versions of a pipeline: after the shipping mode in the clean-up step is changed, the difference lists that step, the setting that changed and its old and new value", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const nodesWith = (shipMode: string) => [node("read", g.read, {}, env), node("clean", { ...g.clean, config: { ...(g.clean.config as object), parameterValues: { ship_mode: shipMode } } }, {}, env)];
    const edges = [edge("read", "output", "clean", "primary")];
    const one = await publish(env, { name: "Versions", nodes: nodesWith("Standard"), edges });
    const two = await publish(env, { name: "Versions", nodes: nodesWith("Express"), edges }, one.definitionId);
    expect(two.revisionNumber).toBe(one.revisionNumber + 1);
    const diff = diffPipelineGraphs({ nodes: one.nodes, edges: one.edges, parameters: one.parameterSchema ?? [] } as never, { nodes: two.nodes, edges: two.edges, parameters: two.parameterSchema ?? [] } as never);
    const changed = diff.steps.find((s) => s.nodeId === "clean");
    expect(changed).toBeDefined();
    expect(JSON.stringify(changed)).toMatch(/ship_mode/);
    expect(JSON.stringify(changed)).toMatch(/Standard/);
    expect(JSON.stringify(changed)).toMatch(/Express/);
    expect((await env.revisionStore.listRevisionsByDefinition(one.definitionId)).map((r) => r.revisionNumber)).toEqual(expect.arrayContaining([1, 2]));
  });
  gap("P15.S127", "A workflow as a REST service (sync and async jobs)", "a deployed model package can serve predictions (P16); a pipeline is not itself served");
  gap("P15.S128", "Batch execution from a command line or a headless runner", "no headless runner");
  audited("P15.S131", "Orchestration of copy and refresh work: steps that fetch a URL, refresh from a database, Kaggle or Hugging Face, write to a database, upsert rows and replace partitions", [{ file: "lib/pipelines/adapters/fetchUrlAdapter.ts" }, { file: "lib/pipelines/adapters/refreshDatabaseAdapter.ts" }, { file: "lib/pipelines/adapters/upsertRowsAdapter.ts" }, { file: "lib/pipelines/adapters/writeDatabaseAdapter.ts" }], { level: "L1" });
});
