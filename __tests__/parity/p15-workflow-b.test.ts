// P15 (continued) — run variables, loops, failure handling, breakpoints, waits and branches that run together. The same way as p15-workflow.test.ts: real pipelines on the real coordinator, job runner, adapters
// and DuckDB-WASM over GlobalMart Mini, the results read from what the steps wrote. Loops run another published pipeline once for each pass, so each test publishes a small component first.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { asHandle, FakeDirectory } from "../helpers/fakeFolder";
import { ok } from "./harness/parity";
import { MINI_CSV } from "./fixtures/globalmartMini";
import { PROJECT, addDataset, addVersion, edge, freshEnv, globalmart, node, publish, rowsOf, run, runOk, sqlStep, type Env } from "./harness/pipelineEnv";
import type { PipelineNode, PipelineParameter } from "../../lib/pipelines/types";
import { schedulerTick, type SchedulerDeps } from "../../lib/pipelines/runtime/scheduler";
import { parseCron } from "../../lib/pipelines/cron";
import { isValidTimeZone, nextCronIn, nextDailyIn, nextIntervalIn, scheduleOptionsProblem, WEEKENDS } from "../../lib/pipelines/schedule";
import { describeTrigger, initialCron, initialDaily, initialInterval } from "../../lib/pipelines/triggers";
import { matchesPattern } from "../../lib/pipelines/filePattern";
import * as shelfLib from "../../lib/library/shelf";
import * as steps from "../../lib/pipelines/operations/stepShelf";
import * as palette from "../../lib/pipelines/operations/stepPalette";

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

async function withFolder(env: Env) {
  const folder = await import("../../lib/pipelines/portability/projectFolder");
  const project = new FakeDirectory();
  folder.setProjectFolderAccessForTests(async () => ({ ok: true, root: asHandle(project) }));
  void env;
  return project;
}

const setVariables = (config: Record<string, unknown>) => ({ operationId: "pipeline.setVariables", config: { projectId: PROJECT, ...config } });
const variablesToTable = (names?: string[]) => ({ operationId: "pipeline.variablesToTable", config: { projectId: PROJECT, names, output: { mode: "dedicated" } } });
const saveCsv = (folder: string) => ({ operationId: "files.saveToFolder", config: { projectId: PROJECT, folder, onExisting: "rename", dataFormat: "csv" } });

/** A component whose query is built in the run from its parameters: the formula in `query` becomes the SQL of the step "q" (a setting bound to a variable), over the orders table. */
async function queryComponent(env: Env, g: Awaited<ReturnType<typeof globalmart>>, name: string, parameterSchema: PipelineParameter[], query: string, input?: { rows?: boolean }) {
  // a component that works on the rows it is given reads the dataset and version named by its parameters ds and ver
  const schema = input?.rows ? [...parameterSchema, { name: "ds", type: "string" as const, default: g.dataset.id }, { name: "ver", type: "string" as const, default: g.version.id }] : parameterSchema;
  const nodes: PipelineNode[] = [
    node("src", input?.rows ? withPinnedVersion(g) : g.read, input?.rows ? { parameterBindings: { datasetId: "ds", "policy.versionId": "ver" } } : {}, env),
    node("vars", setVariables({ assignments: [{ name: "query", expression: query }] }), {}, env),
    node("q", sqlStep("SELECT 1 AS placeholder FROM data LIMIT 1"), { parameterBindings: { sql: "query" }, runAfter: ["vars"] }, env),
  ];
  const edges = [edge("src", "output", "vars", "data"), edge("vars", "data", "q", "data")];
  return publish(env, { name, nodes, edges, parameterSchema: schema });
}

const withPinnedVersion = (g: Awaited<ReturnType<typeof globalmart>>) => ({ ...g.read, config: { ...(g.read.config as object), policy: { policy: "pinned", versionId: g.version.id } } });
const loopStep = (config: Record<string, unknown>) => ({ operationId: "control.loop", config: { projectId: PROJECT, resultStepId: "q", resultPort: "output", collect: "concatenate", ...config } });

describe("P15 — variables, loops and failure handling", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  ok("P15.S042", "A table row becomes variables and variables become a table row: the line with the most units is read from a table into the variables mode and biggest, a formula makes a folder name of the mode, a step saving files writes into that folder and a branch compares the rows with twice the biggest line — both settings were bound to variables; the variables are put back in a one-row table; a run started from the saving step still has them; a setting bound to a variable that no earlier step sets is refused, and so is a variable that has the name of a parameter", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const nodes: PipelineNode[] = [
      node("read", g.read, {}, env),
      node("top", sqlStep("SELECT ship_mode, MAX(qty) AS biggest FROM data GROUP BY ship_mode ORDER BY biggest DESC, ship_mode LIMIT 1"), {}, env),
      node("vars", setVariables({ fromRow: { columns: [{ column: "ship_mode", variable: "mode" }, { column: "biggest", variable: "biggest" }] }, assignments: [{ name: "folder", expression: 'CONCAT("reports/", LOWER([mode]))' }, { name: "threshold", expression: "[biggest] * 2" }] }), {}, env),
      node("back", variablesToTable(["mode", "biggest", "folder", "threshold"]), { runAfter: ["vars"] }, env),
      node("save", saveCsv("placeholder"), { runAfter: ["vars"], parameterBindings: { folder: "folder" } }, env),
      node("gate", { operationId: "control.branch", config: { projectId: PROJECT, condition: { kind: "rowCount", op: ">=", value: 0 } } }, { runAfter: ["vars"], parameterBindings: { "condition.value": "threshold" } }, env),
    ];
    const edges = [edge("read", "output", "top", "data"), edge("top", "output", "vars", "data"), edge("read", "output", "save", "data"), edge("read", "output", "gate", "value")];
    const revision = await publish(env, { name: "Variables", nodes, edges });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const biggest = Math.max(...MINI_CSV.orders.trim().split("\n").slice(1).map((l) => Number(l.split(",")[6])));
    const standardBiggest = (await rowsOf(env, result.node("top")!.outputsByPort!.output.versionId!))[0];
    expect(Number(standardBiggest.biggest)).toBe(biggest);
    const mode = String(standardBiggest.ship_mode);
    // what the step set is on the step, in words and as values
    expect(result.node("vars")?.variables).toEqual({ mode, biggest, folder: `reports/${mode.toLowerCase()}`, threshold: biggest * 2 });
    expect(result.node("vars")?.note).toContain(`folder = reports/${mode.toLowerCase()}`);
    // the settings bound to them took their values
    expect((await project.listAll()).filter((f) => f.startsWith(`reports/${mode.toLowerCase()}/`)).length).toBe(1);
    expect(result.node("gate")?.note).toContain(`rows >= ${biggest * 2}`);
    // variables back to a table
    const table = await rowsOf(env, result.node("back")!.outputsByPort!.output.versionId!);
    expect(table).toEqual([{ mode, biggest, folder: `reports/${mode.toLowerCase()}`, threshold: biggest * 2 }]);
    // a run from the saving step: the step that sets the variables runs again, so the folder is still known
    const again = await runOk(env, revision.id, { fromNodeId: "save" });
    expect(again.run.status, again.why).toBe("succeeded");
    expect(again.node("vars")?.status).toBe("succeeded");
    expect((await project.listAll()).filter((f) => f.startsWith(`reports/${mode.toLowerCase()}/`)).length).toBe(2);
    // a setting bound to a variable of a step that does not come before it is refused, with the way out
    const unordered = await publish(env, { name: "Unordered", nodes: nodes.map((n) => (n.id === "save" ? { ...n, runAfter: undefined } : n)), edges });
    const refused = await run(env, unordered.id);
    expect(refused.refused?.join(" ")).toMatch(/uses the variable "folder", set by "vars", but "save" does not come after it/);
    // a variable may not take the name of a parameter
    const clash = await publish(env, { name: "Clash", nodes: [node("vars", setVariables({ assignments: [{ name: "region", expression: '"x"' }] }), {}, env)], edges: [], parameterSchema: [{ name: "region", type: "string", default: "West" }] });
    expect((await run(env, clash.id)).refused?.join(" ")).toMatch(/"region" is already a parameter/);
    // a variable nobody sets
    const missing = await publish(env, { name: "Missing", nodes: [node("read", g.read, {}, env), node("save", saveCsv("x"), { parameterBindings: { folder: "nowhere" } }, env)], edges: [edge("read", "output", "save", "data")] });
    expect((await run(env, missing.id)).refused?.join(" ")).toMatch(/nowhere/);
  });

  ok("P15.S043", "Variable expressions and string manipulation: formulas over the parameters turn region West and factor 1.5 into the file name sales_WEST_150.csv, its length 18, the first three letters Wes and 2.5; the run's values change them (East and 2 give sales_EAST_200.csv); a formula that cannot be worked out fails the step with its name and the reason, and one that does not parse is refused before the run", async () => {
    const env = await freshEnv();
    const parameters: PipelineParameter[] = [{ name: "region", type: "string", default: "West" }, { name: "factor", type: "number", default: 1.5 }];
    const assignments = [
      { name: "file", expression: 'CONCAT("sales_", UPPER([region]), "_", TEXT([factor] * 100, "0"), ".csv")' },
      { name: "length", expression: "LEN([file])" },
      { name: "tag", expression: "LEFT([region], 3)" },
      { name: "next", expression: "[factor] + 1" },
    ];
    const nodes = [node("vars", setVariables({ assignments }), {}, env), node("back", variablesToTable(["file", "length", "tag", "next"]), { runAfter: ["vars"] }, env)];
    const revision = await publish(env, { name: "Strings", nodes, edges: [], parameterSchema: parameters });
    const first = await runOk(env, revision.id);
    expect(first.run.status, first.why).toBe("succeeded");
    expect(await rowsOf(env, first.node("back")!.outputsByPort!.output.versionId!)).toEqual([{ file: "sales_WEST_150.csv", length: 18, tag: "Wes", next: 2.5 }]);
    const second = await runOk(env, revision.id, { parameterValues: { region: "East", factor: 2 } });
    expect(await rowsOf(env, second.node("back")!.outputsByPort!.output.versionId!)).toEqual([{ file: "sales_EAST_200.csv", length: 18, tag: "Eas", next: 3 }]);
    // a formula that fails to work out names itself
    const broken = await publish(env, { name: "Broken", nodes: [node("vars", setVariables({ assignments: [{ name: "x", expression: "NOSUCHFUNCTION([region])" }] }), {}, env)], edges: [], parameterSchema: parameters });
    const failed = await runOk(env, broken.id);
    expect(failed.run.status).toBe("failed");
    expect(failed.node("vars")?.errorMessage).toMatch(/^x: /);
    // one that does not parse never starts
    const syntax = await publish(env, { name: "Syntax", nodes: [node("vars", setVariables({ assignments: [{ name: "x", expression: "CONCAT(" }] }), {}, env)], edges: [], parameterSchema: parameters });
    expect((await run(env, syntax.id)).refused?.join(" ")).toMatch(/x:/);
    void addDataset; void addVersion;
  });

  ok("P15.S060", "A counting loop: a loop of 4 passes runs the component once for each number 1 to 4 (each pass is a run of its own, recorded in the history), hands the number to its parameter, and the passes' tables are joined with the pass number — 1, 4, 9 and 16 as the squares; it can be told to keep only the last pass; a loop that names a parameter the component does not have is refused", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const component = await queryComponent(env, g, "Square", [{ name: "i", type: "number", default: 1 }], 'CONCAT("SELECT ", [i], " AS pass, ", [i] * [i], " AS square FROM data LIMIT 1")');
    const parent = await publish(env, { name: "Counting loop", nodes: [node("loop", loopStep({ pipelineId: component.definitionId, mode: "count", count: 4, itemParameter: "i" }), {}, env)], edges: [] });
    const result = await runOk(env, parent.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("loop")!.outputsByPort!.result.versionId!)).toEqual([
      { iteration: 1, pass: 1, square: 1 }, { iteration: 2, pass: 2, square: 4 }, { iteration: 3, pass: 3, square: 9 }, { iteration: 4, pass: 4, square: 16 },
    ]);
    expect(result.node("loop")?.note).toContain("4 passes of");
    const nested = (await env.runsStore.queryRunsByProject(PROJECT)).filter((r) => r.definitionId === component.definitionId && (r.triggerContext as { kind?: string })?.kind === "nested");
    expect(nested).toHaveLength(4);
    // only the last pass
    const last = await publish(env, { name: "Last pass", nodes: [node("loop", loopStep({ pipelineId: component.definitionId, mode: "count", count: 4, itemParameter: "i", collect: "last" }), {}, env)], edges: [] });
    const lastResult = await runOk(env, last.id);
    expect(await rowsOf(env, lastResult.node("loop")!.outputsByPort!.result.versionId!)).toEqual([{ pass: 4, square: 16 }]);
    // a parameter the component does not have
    const wrong = await publish(env, { name: "Wrong parameter", nodes: [node("loop", loopStep({ pipelineId: component.definitionId, mode: "count", count: 2, itemParameter: "nothing" }), {}, env)], edges: [] });
    expect((await run(env, wrong.id)).refused?.join(" ")).toMatch(/has no parameter "nothing"/);
  });

  ok("P15.S064", "A column list loop — one check for each column: over the numeric columns of the orders (quantity, unit price, discount) the component computes each column's mean and row count; the pass gets the column's name, the table joined has a row per column with the pass number and the column in a column of its own, and text columns are left out when asked for the numeric ones", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const component = await queryComponent(env, g, "Column check", [{ name: "col", type: "string", default: "qty" }], 'CONCAT("SELECT \'", [col], "\' AS metric, ROUND(AVG(", [col], "), 2) AS mean, COUNT(*) AS n FROM data")');
    const parent = await publish(env, { name: "Column loop", nodes: [node("read", g.read, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "columns", columnKind: "numeric", itemParameter: "col", itemColumn: "column" }), {}, env)], edges: [edge("read", "output", "loop", "data")] });
    const result = await runOk(env, parent.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const rows = await rowsOf(env, result.node("loop")!.outputsByPort!.result.versionId!);
    expect(rows.map((r) => [r.iteration, r.column, r.metric, r.n])).toEqual([[1, "qty", "qty", 12], [2, "unit_price", "unit_price", 12], [3, "discount", "discount", 12]]);
    const lines = MINI_CSV.orders.trim().split("\n").slice(1).map((l) => l.split(","));
    expect(Number(rows[0].mean)).toBeCloseTo(lines.reduce((s, l) => s + Number(l[6]), 0) / 12, 2);
    // a loop over columns needs the table
    const unconnected = await publish(env, { name: "No table", nodes: [node("loop", loopStep({ pipelineId: component.definitionId, mode: "columns", itemParameter: "col" }), {}, env)], edges: [] });
    expect((await run(env, unconnected.id)).refused?.join(" ")).toMatch(/needs the table connected/);
  });

  ok("P15.S067", "Loop end collectors: the passes' tables are joined under one another with the pass number (and the item) added as columns of the names asked for — or without a pass column when it is left empty —, tables whose columns differ are joined by name with the missing cells empty, the result is one ordinary dataset with the passes as its lineage, and a pass that fails stops the loop (naming the pass) or is left out with a warning when so set", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    // pass 3 builds a query that does not run
    const component = await queryComponent(env, g, "Sometimes broken", [{ name: "i", type: "number", default: 1 }], 'IF([i] = 3, "SELECT * FROM nothing_here", CONCAT("SELECT ", [i], " AS pass, ", IF([i] = 2, "\'two\' AS extra, ", ""), "COUNT(*) AS n FROM data"))');
    const stopping = await publish(env, { name: "Stops", nodes: [node("loop", loopStep({ pipelineId: component.definitionId, mode: "values", values: ["1", "2", "3", "4"], itemParameter: "i" }), {}, env)], edges: [] });
    const failed = await runOk(env, stopping.id);
    expect(failed.run.status).toBe("failed");
    expect(failed.node("loop")?.errorMessage).toMatch(/Pass 3 of "Sometimes broken" failed/);
    const skipping = await publish(env, { name: "Skips", nodes: [node("loop", loopStep({ pipelineId: component.definitionId, mode: "values", values: ["1", "2", "3", "4"], itemParameter: "i", onPassFailure: "skip", iterationColumn: "pass_no", itemColumn: "item" }), {}, env)], edges: [] });
    const result = await runOk(env, skipping.id);
    expect(result.run.status, result.why).toBe("succeeded_with_warnings");
    expect(result.node("loop")?.warnings?.[0]).toMatch(/Pass 3 of "Sometimes broken" failed/);
    const rows = await rowsOf(env, result.node("loop")!.outputsByPort!.result.versionId!);
    expect(rows.map((r) => [r.pass_no, r.item, r.pass, r.extra ?? null, r.n])).toEqual([[1, "1", 1, null, 12], [2, "2", 2, "two", 12], [4, "4", 4, null, 12]]); // joined by name
    const quiet = await publish(env, { name: "No pass column", nodes: [node("loop", loopStep({ pipelineId: component.definitionId, mode: "values", values: ["1", "4"], itemParameter: "i", iterationColumn: "" }), {}, env)], edges: [] });
    const plain = await runOk(env, quiet.id);
    expect(Object.keys((await rowsOf(env, plain.node("loop")!.outputsByPort!.result.versionId!))[0])).toEqual(["pass", "n"]);
  });

  ok("P15.S061", "A chunk loop: the 12 orders are processed in chunks of 5 rows (three passes of 5, 5 and 2 rows, each pass reading only its chunk), and the total of the passes — 101 units over 12 lines — is the same as the component run once on the whole table; one row to a chunk makes 12 passes, and a loop over chunks has to be told which two parameters carry the rows", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const component = await queryComponent(env, g, "Chunk total", [], 'CONCAT("SELECT COUNT(*) AS n, SUM(qty) AS qty FROM data")', { rows: true });
    // once on everything: the defaults are the whole table
    const whole = await publish(env, { name: "Whole", nodes: [node("loop", loopStep({ pipelineId: component.definitionId, mode: "count", count: 1 }), {}, env)], edges: [] });
    const wholeRows = await rowsOf(env, (await runOk(env, whole.id)).node("loop")!.outputsByPort!.result.versionId!);
    expect(wholeRows).toEqual([{ iteration: 1, n: 12, qty: 101 }]);
    const parent = await publish(env, { name: "Chunks", nodes: [node("read", g.read, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "chunks", chunkRows: 5, datasetParameter: "ds", versionParameter: "ver" }), {}, env)], edges: [edge("read", "output", "loop", "data")] });
    const result = await runOk(env, parent.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const rows = await rowsOf(env, result.node("loop")!.outputsByPort!.result.versionId!);
    expect(rows.map((r) => [r.iteration, r.n])).toEqual([[1, 5], [2, 5], [3, 2]]);
    expect(rows.reduce((s, r) => s + Number(r.n), 0)).toBe(12);
    expect(rows.reduce((s, r) => s + Number(r.qty), 0)).toBe(101);
    // a chunk size that makes too many passes
    const tiny = await publish(env, { name: "Tiny chunks", nodes: [node("read", g.read, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "chunks", chunkRows: 1, datasetParameter: "ds", versionParameter: "ver", maxPasses: 3 }), {}, env)], edges: [edge("read", "output", "loop", "data")] });
    const fine = await runOk(env, tiny.id); // 12 passes are fine: under the 200 a loop makes
    expect(fine.run.status, fine.why).toBe("succeeded");
    expect((await rowsOf(env, fine.node("loop")!.outputsByPort!.result.versionId!)).length).toBe(12);
    // the two parameters that carry the rows must be named
    const unnamed = await publish(env, { name: "Unnamed", nodes: [node("read", g.read, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "chunks", chunkRows: 5 }), {}, env)], edges: [edge("read", "output", "loop", "data")] });
    expect((await run(env, unnamed.id)).refused?.join(" ")).toMatch(/Name the two parameters that take a pass's rows/);
  });

  /** A component that reads the rows it is given (parameters ds and ver) and runs a fixed query over them as `data`, with `other` as a second dataset when given. */
  async function rowsComponent(env: Env, g: Awaited<ReturnType<typeof globalmart>>, name: string, sql: string, extra?: { other?: { operationId: string; config: unknown }; allowEmpty?: boolean; wait?: number }) {
    const q = sqlStep(sql);
    (q.config as Record<string, unknown>).allowEmpty = extra?.allowEmpty;
    const nodes: PipelineNode[] = [node("src", withPinnedVersion(g), { parameterBindings: { datasetId: "ds", "policy.versionId": "ver" } }, env), node("q", q, {}, env)];
    const edges = extra?.wait
      ? [edge("src", "output", "w", "after"), edge("w", "after", "q", "data")]
      : [edge("src", "output", "q", "data")];
    if (extra?.wait) nodes.push(node("w", { operationId: "control.wait", config: { projectId: PROJECT, until: "seconds", seconds: extra.wait } }, {}, env));
    if (extra?.other) {
      nodes.push(node("emp", extra.other, {}, env));
      edges.push(edge("emp", "output", "q", "other"));
    }
    return publish(env, { name, nodes, edges, parameterSchema: [{ name: "ds", type: "string", default: g.dataset.id }, { name: "ver", type: "string", default: g.version.id }] });
  }

  ok("P15.S065", "A recursive loop: the staff table is walked one level at a time from the top person — each pass takes the people who report to the ones the pass before found, until a pass finds nobody — and the passes joined are the whole tree with each person's depth (Ben and Cy at 1, Dee, Eli and Fay at 2, Gus at 3); the loop stops at the most passes it is given and says so", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const staff = await addDataset(env, "staff", "emp_id,name,manager_id\n1,Ada,\n2,Ben,1\n3,Cy,1\n4,Dee,2\n5,Eli,2\n6,Fay,3\n7,Gus,6\n");
    const top = await addDataset(env, "top", "emp_id,name,manager_id,depth\n1,Ada,,0\n");
    const readStaff = (await env.nodeFromAsset(PROJECT, "dataSource", staff.dataset.id))!;
    const readTop = (await env.nodeFromAsset(PROJECT, "dataSource", top.dataset.id))!;
    const component = await rowsComponent(env, g, "Next level", "SELECT e.emp_id, e.name, e.manager_id, f.depth + 1 AS depth FROM other e JOIN data f ON e.manager_id = f.emp_id ORDER BY e.emp_id", { other: readStaff, allowEmpty: true });
    const parent = await publish(env, { name: "Walk the tree", nodes: [node("top", readTop, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "repeat", stopWhen: "noRows", maxPasses: 10, datasetParameter: "ds", versionParameter: "ver", itemColumn: "level" }), {}, env)], edges: [edge("top", "output", "loop", "data")] });
    const result = await runOk(env, parent.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const rows = await rowsOf(env, result.node("loop")!.outputsByPort!.result.versionId!);
    expect(rows.map((r) => [r.name, r.depth, r.iteration])).toEqual([["Ben", 1, 1], ["Cy", 1, 1], ["Dee", 2, 2], ["Eli", 2, 2], ["Fay", 2, 2], ["Gus", 3, 3]]);
    expect(result.node("loop")?.note).toContain("4 passes of"); // the fourth found nobody
    // told to stop sooner, it says that it did
    const short = await publish(env, { name: "Two levels", nodes: [node("top", readTop, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "repeat", stopWhen: "noRows", maxPasses: 2, datasetParameter: "ds", versionParameter: "ver" }), {}, env)], edges: [edge("top", "output", "loop", "data")] });
    const cut = await runOk(env, short.id);
    expect(cut.run.status, cut.why).toBe("succeeded_with_warnings");
    expect(cut.node("loop")?.warnings?.[0]).toContain("Stopped after 2 passes");
    expect((await rowsOf(env, cut.node("loop")!.outputsByPort!.result.versionId!)).map((r) => r.name)).toEqual(["Ben", "Cy", "Dee", "Eli", "Fay"]);
  });

  ok("P15.S066", "A generic loop with a while condition: the table is cut to its top half again and again while it still has more than three rows (12, 6, 3) — the loop stops when a formula over the pass says so ([rows] <= 3), or when a pass gives as many rows as the one before; a condition that never holds ends at the most passes, with a note", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const component = await rowsComponent(env, g, "Half", "SELECT * FROM data ORDER BY order_id LIMIT (SELECT GREATEST(CEIL(COUNT(*) / 2.0), 1) FROM data)", { allowEmpty: true });
    const loop = (config: Record<string, unknown>) => publish(env, { name: `While ${JSON.stringify(config).slice(0, 40)}`, nodes: [node("read", g.read, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "repeat", datasetParameter: "ds", versionParameter: "ver", ...config }), {}, env)], edges: [edge("read", "output", "loop", "data")] });
    const counts = async (r: Awaited<ReturnType<typeof runOk>>) => {
      const rows = await rowsOf(env, r.node("loop")!.outputsByPort!.result.versionId!);
      return [...new Set(rows.map((x) => Number(x.iteration)))].map((i) => rows.filter((x) => Number(x.iteration) === i).length);
    };
    const byFormula = await runOk(env, (await loop({ stopWhen: "condition", stopCondition: "[rows] <= 3" })).id);
    expect(byFormula.run.status, byFormula.why).toBe("succeeded");
    expect(await counts(byFormula)).toEqual([6, 3]);
    const byPass = await runOk(env, (await loop({ stopWhen: "condition", stopCondition: "[pass] >= 3" })).id);
    expect(await counts(byPass)).toEqual([6, 3, 2]);
    const firstRow = await runOk(env, (await loop({ stopWhen: "condition", stopCondition: '[order_id] = "O1001" AND [rows] <= 3' })).id); // the first row of the pass can be used too
    expect(await counts(firstRow)).toEqual([6, 3]);
    const settled = await runOk(env, (await loop({ stopWhen: "sameRowCount", maxPasses: 12 })).id);
    expect(settled.run.status, settled.why).toBe("succeeded");
    expect((await counts(settled)).slice(-2)).toEqual([1, 1]); // 12, 6, 3, 2, 1, 1: the last two gave the same
    const never = await runOk(env, (await loop({ stopWhen: "condition", stopCondition: "[rows] < 0", maxPasses: 3 })).id);
    expect(never.run.status, never.why).toBe("succeeded_with_warnings");
    expect(never.node("loop")?.warnings?.[0]).toContain("Stopped after 3 passes");
    const badFormula = await runOk(env, (await loop({ stopWhen: "condition", stopCondition: "NOSUCH([rows])" })).id);
    expect(badFormula.run.status).toBe("failed");
    expect(badFormula.node("loop")?.errorMessage).toContain("The condition to stop could not be worked out after pass 1");
  });

  ok("P15.S068", "A parallel chunk loop: the orders in chunks of 3 rows (four passes) with three passes at a time give the same table as one at a time, in the order of the passes, and finish sooner — the passes' runs overlap when they are told to go together and do not when they are told to go one by one", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const component = await rowsComponent(env, g, "Slow chunk", "SELECT COUNT(*) AS n, SUM(qty) AS qty FROM data", { wait: 0.5 });
    const loop = (parallel: number) => publish(env, { name: `Chunks ${parallel}`, nodes: [node("read", g.read, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "chunks", chunkRows: 3, datasetParameter: "ds", versionParameter: "ver", parallel }), {}, env)], edges: [edge("read", "output", "loop", "data")] });
    const nestedRuns = async () => (await env.runsStore.queryRunsByProject(PROJECT)).filter((r) => r.definitionId === component.definitionId && (r.triggerContext as { kind?: string })?.kind === "nested");
    const overlaps = (runs: { createdAt: number; updatedAt: number }[]) => runs.some((a, i) => runs.some((b, j) => i !== j && a.createdAt < b.updatedAt - 100 && b.createdAt < a.updatedAt - 100));
    const together = await runOk(env, (await loop(3)).id);
    expect(together.run.status, together.why).toBe("succeeded");
    const togetherRows = await rowsOf(env, together.node("loop")!.outputsByPort!.result.versionId!);
    const togetherRuns = await nestedRuns();
    expect(togetherRuns).toHaveLength(4);
    expect(overlaps(togetherRuns)).toBe(true);
    const oneByOne = await runOk(env, (await loop(1)).id);
    const oneRows = await rowsOf(env, oneByOne.node("loop")!.outputsByPort!.result.versionId!);
    expect(togetherRows).toEqual(oneRows);
    expect(togetherRows.map((r) => [r.iteration, r.n])).toEqual([[1, 3], [2, 3], [3, 3], [4, 3]]);
    expect(togetherRows.reduce((s, r) => s + Number(r.qty), 0)).toBe(101);
    const sequentialRuns = (await nestedRuns()).filter((r) => !togetherRuns.some((t) => t.id === r.id));
    expect(overlaps(sequentialRuns)).toBe(false);
    const span = (r: Awaited<ReturnType<typeof runOk>>) => r.node("loop")!.endedAt! - r.node("loop")!.startedAt!;
    expect(span(together)).toBeLessThan(span(oneByOne) - 500);
  });

  ok("P15.S023", "Standard, batch and iterative macros: a standard macro is a component called with parameters (the Standard orders), a batch macro is a loop over the groups of a column (one pass for each shipping mode, each getting only its rows — Express 5 lines and Standard 7, with their units), an iterative macro is a repeat that feeds its output back until a condition holds (halving the table down to three rows) — all three are the same published component run in different ways", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    // the batch macro
    const batch = await rowsComponent(env, g, "Per group", "SELECT ship_mode, COUNT(*) AS lines, SUM(qty) AS qty FROM data GROUP BY ship_mode");
    const grouped = await publish(env, { name: "Batch", nodes: [node("read", g.read, {}, env), node("loop", loopStep({ pipelineId: batch.definitionId, mode: "groups", groupColumn: "ship_mode", datasetParameter: "ds", versionParameter: "ver", itemColumn: "mode" }), {}, env)], edges: [edge("read", "output", "loop", "data")] });
    const result = await runOk(env, grouped.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const rows = await rowsOf(env, result.node("loop")!.outputsByPort!.result.versionId!);
    expect(rows.map((r) => [r.iteration, r.mode, r.ship_mode, r.lines])).toEqual([[1, "Express", "Express", 5], [2, "Standard", "Standard", 7]]);
    const lines = MINI_CSV.orders.trim().split("\n").slice(1).map((l) => l.split(","));
    expect(rows.map((r) => Number(r.qty))).toEqual(["Express", "Standard"].map((m) => lines.filter((l) => l[9] === m).reduce((s, l) => s + Number(l[6]), 0)));
    // the standard macro: the same component, called once with the parameters it takes (the whole table here)
    const standard = await publish(env, { name: "Standard", nodes: [node("call", { operationId: "pipeline.run", config: { projectId: PROJECT, pipelineId: batch.definitionId, resultStepId: "q", resultPort: "output" } }, {}, env)], edges: [] });
    const called = await runOk(env, standard.id);
    expect((await rowsOf(env, called.node("call")!.outputsByPort!.result.versionId!)).map((r) => Number(r.lines)).sort()).toEqual([5, 7]);
    // the iterative macro: its output goes back in until the condition holds
    const half = await rowsComponent(env, g, "Half", "SELECT * FROM data ORDER BY order_id LIMIT (SELECT GREATEST(CEIL(COUNT(*) / 2.0), 1) FROM data)", { allowEmpty: true });
    const iterative = await publish(env, { name: "Iterative", nodes: [node("read", g.read, {}, env), node("loop", loopStep({ pipelineId: half.definitionId, mode: "repeat", stopWhen: "condition", stopCondition: "[rows] <= 3", datasetParameter: "ds", versionParameter: "ver", collect: "last" }), {}, env)], edges: [edge("read", "output", "loop", "data")] });
    const iterated = await runOk(env, iterative.id);
    expect(iterated.run.status, iterated.why).toBe("succeeded");
    expect(await rowsOf(env, iterated.node("loop")!.outputsByPort!.result.versionId!)).toHaveLength(3);
  });

  ok("P04.S105", "A script applied to each group of rows: a loop over the groups of the shipping mode runs a component that holds a code step, so the trusted JavaScript is run once for each group on that group's rows only — Express 5 lines and Standard 7, the biggest order of each and its units, one row back from each pass, put together by the loop (the sandbox the browser starts for the script is stood in for by one that runs the same text in Node)", async () => {
    const { codeContentHash } = await import("../../lib/pipelines/code/codeSnapshot");
    const env = await freshEnv();
    const g = await globalmart(env);
    const code = "const sorted = [...data].sort((a, b) => b.qty - a.qty);\nreturn [{ lines: sorted.length, biggest_order: sorted[0].order_id, biggest_qty: sorted[0].qty, total_qty: sorted.reduce((s, r) => s + r.qty, 0), factor: params.factor }];";
    const content = { runtime: "javascript" as const, code };
    const codeStep = { operationId: "code.runScript", config: { projectId: PROJECT, ...content, source: { origin: "inline" }, params: { factor: 2 }, timeoutSec: 30, trust: { codeHash: await codeContentHash(content), trustedAt: 1 }, output: { mode: "dedicated" } } };
    const component = await publish(env, {
      name: "Per group script",
      nodes: [node("src", withPinnedVersion(g), { parameterBindings: { datasetId: "ds", "policy.versionId": "ver" } }, env), node("q", codeStep, {}, env)],
      edges: [edge("src", "output", "q", "data")],
      parameterSchema: [{ name: "ds", type: "string", default: g.dataset.id }, { name: "ver", type: "string", default: g.version.id }],
    });
    // the sandbox the step starts: the script's text is run over the rows it is handed, as the worker of the browser does
    class SandboxStandIn {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: ((event: { message?: string }) => void) | null = null;
      runs = 0;
      constructor() {
        queueMicrotask(() => this.onmessage?.({ data: { type: "ready" } }));
      }
      postMessage(message: { id: string; code: string; hubData: unknown }) {
        sandboxRuns.push(message.hubData as { ship_mode: string }[]);
        const out = new Function("hubData", message.code)(message.hubData);
        queueMicrotask(() => {
          this.onmessage?.({ data: { id: message.id, type: "result", data: out } });
          this.onmessage?.({ data: { id: message.id, type: "done" } });
        });
      }
      terminate() {}
    }
    const sandboxRuns: { ship_mode: string }[][] = [];
    vi.stubGlobal("Worker", SandboxStandIn);
    try {
      const grouped = await publish(env, { name: "Script per group", nodes: [node("read", g.read, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "groups", groupColumn: "ship_mode", datasetParameter: "ds", versionParameter: "ver", itemColumn: "mode" }), {}, env)], edges: [edge("read", "output", "loop", "data")] });
      const result = await runOk(env, grouped.id);
      expect(result.run.status, result.why).toBe("succeeded");
      const rows = await rowsOf(env, result.node("loop")!.outputsByPort!.result.versionId!);
      const lines = MINI_CSV.orders.trim().split("\n").slice(1).map((l) => l.split(","));
      const inMode = (mode: string) => lines.filter((l) => l[9] === mode);
      expect(rows.map((r) => r.mode)).toEqual(["Express", "Standard"]);
      expect(rows.map((r) => r.lines)).toEqual([inMode("Express").length, inMode("Standard").length]);
      expect(rows.map((r) => Number(r.total_qty))).toEqual(["Express", "Standard"].map((m) => inMode(m).reduce((s, l) => s + Number(l[6]), 0)));
      expect(rows.map((r) => Number(r.biggest_qty))).toEqual(["Express", "Standard"].map((m) => Math.max(...inMode(m).map((l) => Number(l[6])))));
      expect(rows.map((r) => Number(r.factor))).toEqual([2, 2]);
      // each run of the script was handed the rows of one group, and only those
      expect(sandboxRuns).toHaveLength(2);
      expect(sandboxRuns.map((r) => [...new Set(r.map((x) => x.ship_mode))])).toEqual([["Express"], ["Standard"]]);
      expect(sandboxRuns.map((r) => r.length)).toEqual([5, 7]);
    } finally {
      vi.unstubAllGlobals();
    }
  }, { level: "L1" });

  ok("P20.N046", "N046 flatten the employee hierarchy with a recursive loop (GOLD-14): from the CEO, each pass takes the people who report to the ones the pass before found and adds a step to their path — the passes joined with the first row are the 8 rows of GOLD-14 with their path (E1|E2|E4|E8), depth 1 to 4 and a column for the name at each level, the loop ending when a pass finds nobody", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const staff = await addDataset(env, "mini_employees", MINI_CSV.employees);
    const seedCsv = "emp_id,name,manager_id,depth,path,names\nE1,Grace Hopper,,1,E1,Grace Hopper\n";
    const top = await addDataset(env, "ceo", seedCsv);
    const readStaff = (await env.nodeFromAsset(PROJECT, "dataSource", staff.dataset.id))!;
    const readTop = (await env.nodeFromAsset(PROJECT, "dataSource", top.dataset.id))!;
    const component = await rowsComponent(env, g, "Next level of the hierarchy", "SELECT e.emp_id, e.name, e.manager_id, f.depth + 1 AS depth, f.path || '|' || e.emp_id AS path, f.names || '|' || e.name AS names FROM other e JOIN data f ON e.manager_id = f.emp_id ORDER BY e.emp_id", { other: readStaff, allowEmpty: true });
    const flatten = "SELECT emp_id, path, depth, NULLIF(split_part(names, '|', 1), '') AS Level1, NULLIF(split_part(names, '|', 2), '') AS Level2, NULLIF(split_part(names, '|', 3), '') AS Level3, NULLIF(split_part(names, '|', 4), '') AS Level4 FROM (SELECT emp_id, path, depth, names FROM data UNION ALL SELECT emp_id, path, depth, names FROM other) ORDER BY emp_id";
    const parent = await publish(env, {
      name: "Flatten the hierarchy",
      nodes: [node("top", readTop, {}, env), node("loop", loopStep({ pipelineId: component.definitionId, mode: "repeat", stopWhen: "noRows", maxPasses: 10, datasetParameter: "ds", versionParameter: "ver" }), {}, env), node("flat", sqlStep(flatten), {}, env), node("seed", readTop, {}, env)],
      edges: [edge("top", "output", "loop", "data"), edge("loop", "result", "flat", "data"), edge("seed", "output", "flat", "other")],
    });
    const result = await runOk(env, parent.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(result.node("loop")?.note).toContain("4 passes of"); // the fourth found nobody
    const rows = await rowsOf(env, result.node("flat")!.outputsByPort!.output.versionId!);
    expect(rows.map((r) => [r.emp_id, r.path, r.depth, r.Level1, r.Level2, r.Level3, r.Level4])).toEqual([
      ["E1", "E1", 1, "Grace Hopper", null, null, null],
      ["E2", "E1|E2", 2, "Grace Hopper", "Ken Thompson", null, null],
      ["E3", "E1|E3", 2, "Grace Hopper", "Ada Lovelace", null, null],
      ["E4", "E1|E2|E4", 3, "Grace Hopper", "Ken Thompson", "Linus Torvalds", null],
      ["E5", "E1|E2|E5", 3, "Grace Hopper", "Ken Thompson", "Margaret Hamilton", null],
      ["E6", "E1|E2|E6", 3, "Grace Hopper", "Ken Thompson", "Tim Berners-Lee", null],
      ["E7", "E1|E3|E7", 3, "Grace Hopper", "Ada Lovelace", "Barbara Liskov", null],
      ["E8", "E1|E2|E4|E8", 4, "Grace Hopper", "Ken Thompson", "Linus Torvalds", "Dennis Ritchie"],
    ]);
  }, { level: "L1" });

  ok("P13.S123", "A data app: a button on a dashboard runs a published workflow with the dashboard's own controls as its widgets — a dropdown (ship mode), a slider (the fewest units, 0 to 50), a date, and a file the viewer picks that becomes the dataset the run reads — and the dashboard's data is brought in again when it finishes: 'Express, at least 3 units, since 1 March' on the picked orders file is 2 lines and 8 units, the next run with other controls gives the other figures, a control the pipeline cannot take is refused with a sentence before anything starts, and a pipeline that is not published cannot be run", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const { runWorkflow, appWidgets, widgetKindOf, workflowValues, bindingProblems } = await import("../../lib/pipelines/dataApp");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { WorkflowButton } = await import("../../components/studio/dashboard/WorkflowButton");
    const parameterSchema: PipelineParameter[] = [
      { name: "mode", type: "enum", options: ["Express", "Standard"], default: "Standard", label: "Shipping mode" },
      { name: "min_qty", type: "number", min: 0, max: 50, default: 0, label: "Fewest units" },
      { name: "since_date", type: "string", default: "2024-01-01", label: "Since" },
      { name: "ds", type: "string", default: g.dataset.id },
      { name: "ver", type: "string", default: g.version.id },
    ];
    const query = 'CONCAT("SELECT ship_mode, COUNT(*) AS lines, SUM(qty) AS qty FROM data WHERE ship_mode = \'", [mode], "\' AND qty >= ", [min_qty], " AND order_date >= \'", [since_date], "\' GROUP BY ship_mode")';
    const component = await queryComponent(env, g, "Sales app", parameterSchema.filter((p) => p.name !== "ds" && p.name !== "ver"), query, { rows: true });
    // the controls, as the dashboard holds them
    const controls = [
      { id: "c-mode", name: "Ship mode", kind: "list" as const, listValues: ["Express", "Standard"], currentValue: "Express" },
      { id: "c-min", name: "Fewest units", kind: "number" as const, numberRange: { min: 0, max: 50, step: 1 }, integer: true, currentValue: 3 },
      { id: "c-since", name: "Since", kind: "date" as const, currentValue: Date.UTC(2024, 2, 1) },
    ];
    const binding = { definitionId: component.definitionId, mapping: { mode: "c-mode", min_qty: "c-min", since_date: "c-since" }, uploads: [{ parameter: "ds", versionParameter: "ver", label: "Orders file" }], refreshAfter: true };
    // the widgets the workflow asks for, from its parameters
    const published = await env.revisionStore.getRevision(component.id);
    const asked = appWidgets(published!.parameterSchema ?? [], binding);
    expect(asked.map((w) => [w.parameter, w.kind]).sort()).toEqual([["ds", "file"], ["min_qty", "slider"], ["mode", "dropdown"], ["since_date", "date"]]);
    expect(widgetKindOf({ name: "note", type: "string", default: "" })).toBe("text");
    expect(widgetKindOf({ name: "n", type: "number", default: 1 })).toBe("number");
    expect(widgetKindOf({ name: "on", type: "boolean", default: false })).toBe("switch");
    // what the controls give, as the pipeline's own values
    const values = workflowValues(binding, published!.parameterSchema ?? [], controls);
    expect(values).toEqual({ ok: true, values: { mode: "Express", min_qty: 3, since_date: "2024-03-01" } });
    // the button, drawn: it waits for the file
    const widget = { id: "w", chartType: "button", datasetId: "", shelves: { columns: [], rows: [] }, marks: { title: "Run the app", buttonAction: "workflow", buttonWorkflow: binding }, x: 0, y: 0, width: 200, height: 120 };
    const drawn = renderToStaticMarkup(createElement(WorkflowButton, { widget: widget as never }));
    expect(drawn).toContain("Run the app");
    expect(drawn).toContain('type="file"');
    expect(drawn).toMatch(/<button[^>]*disabled/);
    // the run, with the file the viewer picked
    const ordersFile = new File([MINI_CSV.orders], "my orders.csv", { type: "text/csv" });
    const stop = env.runner.startScheduler();
    try {
      const statuses: string[] = [];
      const first = await runWorkflow({ projectId: PROJECT, binding, controls, files: { ds: ordersFile }, because: "the Run button", onStatus: (t) => statuses.push(t) });
      expect(first.ok, first.ok ? "" : first.problems.join(" ")).toBe(true);
      expect(statuses).toEqual(["Reading my orders.csv…", "Running “Sales app”…"]);
      const outputOf = async (run: { id: string }) => rowsOf(env, (await env.runsStore.getNodeRuns(run.id)).find((n) => n.nodeId === "q")!.outputsByPort!.output.versionId!);
      const lines = MINI_CSV.orders.trim().split("\n").slice(1).map((l) => l.split(","));
      const expected = (mode: string, min: number, since: string) => {
        const picked = lines.filter((l) => l[9] === mode && Number(l[6]) >= min && l[1] >= since);
        return [{ ship_mode: mode, lines: picked.length, qty: picked.reduce((s, l) => s + Number(l[6]), 0) }];
      };
      expect(first.ok && (await outputOf(first.run))).toEqual(expected("Express", 3, "2024-03-01"));
      expect(expected("Express", 3, "2024-03-01")).toEqual([{ ship_mode: "Express", lines: 2, qty: 8 }]);
      expect(first.ok && first.run.triggerContext).toMatchObject({ kind: "dashboard", because: "the Run button" });
      // other controls, another file: the figures follow
      const second = await runWorkflow({ projectId: PROJECT, binding, controls: controls.map((c) => (c.id === "c-mode" ? { ...c, currentValue: "Standard" } : c.id === "c-min" ? { ...c, currentValue: 1 } : { ...c, currentValue: Date.UTC(2024, 0, 1) })), files: { ds: ordersFile } });
      expect(second.ok && (await outputOf(second.run))).toEqual(expected("Standard", 1, "2024-01-01"));
      // refused before anything starts: a file is needed, a control is gone, a value out of range, the file is not a table
      const none = await runWorkflow({ projectId: PROJECT, binding, controls });
      expect(none).toEqual({ ok: false, problems: ["Pick a file for “Orders file”."] });
      const lost = await runWorkflow({ projectId: PROJECT, binding, controls: controls.slice(0, 2), files: { ds: ordersFile } });
      expect(!lost.ok && lost.problems).toEqual(["The control for “since_date” is not on the dashboard any more."]);
      const high = await runWorkflow({ projectId: PROJECT, binding, controls: controls.map((c) => (c.id === "c-min" ? { ...c, currentValue: 99 } : c)), files: { ds: ordersFile } });
      expect(!high.ok && high.problems.join(" ")).toMatch(/min_qty.*above the/);
      const photo = await runWorkflow({ projectId: PROJECT, binding, controls, files: { ds: new File(["x"], "photo.png") } });
      expect(!photo.ok && photo.problems).toEqual(["photo.png: A file here has to be a CSV, a TSV or a JSON file."]);
      expect(bindingProblems({ ...binding, mapping: { ...binding.mapping, nope: "c-mode" }, uploads: [{ parameter: "mode" }] }, published!.parameterSchema ?? [], controls)).toEqual(["The pipeline has no parameter “nope”.", "“mode” takes both a control and a file."]);
      // a pipeline nobody published cannot be run from a button
      const draft = await env.revisionStore.saveDraft({ projectId: PROJECT, name: "Not yet", nodes: [], edges: [], layout: {} });
      const unpublished = await runWorkflow({ projectId: PROJECT, binding: { definitionId: draft.id, mapping: {} }, controls });
      expect(unpublished).toEqual({ ok: false, problems: ["Publish “Not yet” first: a button runs the published version."] });
    } finally {
      stop();
    }
  }, { level: "L1" });

  ok("P13.S124", "Widget values as flow variables, with the steps after them run again: the dashboard's dropdown sets the pipeline parameter that the clean-up step reads, and the button runs from that step — the read of the source is not repeated (its earlier result stands in), the clean-up and the SQL run again, and the answer follows the control: 7 lines for Standard, 5 for Express; a button set to run when a control changes notices which controls moved, and only those it reads", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const { runWorkflow, changedControls } = await import("../../lib/pipelines/dataApp");
    const nodes = [node("read", g.read, {}, env), node("clean", { ...g.clean, config: { ...(g.clean.config as object), parameterValues: { ship_mode: "Standard" } } }, { parameterBindings: { "parameterValues.ship_mode": "mode" } }, env), node("sql", sqlStep("SELECT ship_mode, COUNT(*) AS lines FROM data GROUP BY ship_mode"), {}, env)];
    const edges = [edge("read", "output", "clean", "primary"), edge("clean", "output", "sql", "data")];
    const pipeline = await publish(env, { name: "Flow variable", nodes, edges, parameterSchema: [{ name: "mode", type: "enum", options: ["Express", "Standard"], default: "Standard" }] });
    const first = await runOk(env, pipeline.id);
    expect(first.run.status, first.why).toBe("succeeded");
    expect(await rowsOf(env, first.node("sql")!.outputsByPort!.output.versionId!)).toEqual([{ ship_mode: "Standard", lines: 7 }]);
    const control = { id: "c-mode", name: "Ship mode", kind: "list" as const, listValues: ["Express", "Standard"], currentValue: "Express" };
    const binding = { definitionId: pipeline.definitionId, mapping: { mode: "c-mode" }, fromNodeId: "clean", runWhenChanged: true };
    const stop = env.runner.startScheduler();
    try {
      const again = await runWorkflow({ projectId: PROJECT, binding, controls: [control], because: "a control changed" });
      expect(again.ok, again.ok ? "" : again.problems.join(" ")).toBe(true);
      const nodeRuns = again.ok ? await env.runsStore.getNodeRuns(again.run.id) : [];
      const at = (id: string) => nodeRuns.find((n) => n.nodeId === id);
      expect(at("read")?.status).toBe("cached"); // its earlier result stands in: the source is not read again
      expect(at("read")?.outputsByPort?.output.versionId).toBe(first.node("read")?.outputsByPort?.output.versionId);
      expect(at("clean")?.status).toBe("succeeded");
      expect(at("sql")?.status).toBe("succeeded");
      expect(await rowsOf(env, at("sql")!.outputsByPort!.output.versionId!)).toEqual([{ ship_mode: "Express", lines: 5 }]);
      expect(again.ok && again.run.triggerContext).toMatchObject({ kind: "dashboard", because: "a control changed", fromNodeId: "clean" });
    } finally {
      stop();
    }
    // a control that is moved: only the ones the button reads count
    const other = { id: "c-other", name: "Other", kind: "text" as const, currentValue: "a" };
    expect(changedControls(binding, [control, other], [{ ...control, currentValue: "Standard" }, { ...other, currentValue: "b" }])).toEqual(["c-mode"]);
    expect(changedControls(binding, [control, other], [control, { ...other, currentValue: "b" }])).toEqual([]);
  }, { level: "L1" });

  ok("P15.S020", "A metanode — a group of steps collapsed into one box: grouping two steps makes a group (a step is in one group, a group of one step is no group), collapsing it hides the steps and draws one box whose ports are the wires that cross its edge (the one coming in, and the one going out to what follows), the wires inside it are not drawn, expanding puts the picture back, the groups are kept with the working copy and travel in an export, and a pipeline with a collapsed group runs exactly as before", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const canvasLib = await import("../../lib/pipelines/canvasObjects");
    const nodes: PipelineNode[] = [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("sql", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env), node("after", sqlStep("SELECT n * 2 AS twice FROM data"), {}, env)];
    const edges = [edge("read", "output", "clean", "primary"), edge("clean", "output", "sql", "data"), edge("sql", "output", "after", "data")];
    // grouping
    expect(canvasLib.groupSteps([], ["clean"], "g1", "x")).toMatchObject({ ok: false });
    const first = canvasLib.groupSteps([], ["clean", "sql"], "g1", "Clean and count");
    expect(first).toMatchObject({ ok: true, groups: [{ id: "g1", name: "Clean and count", nodeIds: ["clean", "sql"] }] });
    // a step can be in one group only: grouping it again takes it out of the first, which is dissolved when one step is left
    const second = canvasLib.groupSteps(first.groups, ["sql", "after"], "g2", "Tail");
    expect(second.groups.map((x) => [x.id, x.nodeIds])).toEqual([["g2", ["sql", "after"]]]);
    // the picture with the group collapsed
    const collapsed = canvasLib.setCollapsed(first.groups, "g1", true);
    const view = canvasLib.collapsedView(collapsed, edges.map((e) => ({ sourceNodeId: e.sourceNodeId, sourcePort: e.sourcePort, targetNodeId: e.targetNodeId, targetPort: e.targetPort })));
    expect([...view.hidden].sort()).toEqual(["clean", "sql"]);
    expect(view.boxes).toHaveLength(1);
    expect(view.boxes[0].inputs.map((p) => p.handle)).toEqual(["in:clean:primary"]);
    expect(view.boxes[0].outputs.map((p) => p.handle)).toEqual(["out:sql:output"]);
    expect(view.edges.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle])).toEqual([["read", "output", "group:g1", "in:clean:primary"], ["group:g1", "out:sql:output", "after", "data"]]); // the wire between clean and sql is inside
    expect(canvasLib.collapsedView(first.groups, []).boxes).toEqual([]); // expanded: nothing hidden
    expect(canvasLib.groupFrame(first.groups[0], { clean: { x: 100, y: 100 }, sql: { x: 400, y: 100 } })).toMatchObject({ x: 76 });
    expect(canvasLib.ungroup(collapsed, "g1")).toEqual([]);
    // groups that name steps that are gone are dropped when the working copy is kept
    expect(canvasLib.normalizeGroups([{ id: "g", name: " ", nodeIds: ["clean", "gone"] }], new Set(["clean"]))).toEqual([]);
    // kept with the working copy, and the revision is the same with or without them
    const withGroups = await env.revisionStore.saveDraft({ projectId: PROJECT, name: "Grouped", nodes, edges, layout: {}, canvas: { annotations: [], groups: collapsed } });
    const without = await env.revisionStore.saveDraft({ projectId: PROJECT, name: "Ungrouped", nodes, edges, layout: {} });
    expect(withGroups.draft?.canvas?.groups).toEqual(collapsed);
    expect(without.draft?.canvas).toBeUndefined();
    expect(withGroups.draft?.contentHash).toBe(without.draft?.contentHash); // what the pipeline does has not changed
    const reloaded = await env.revisionStore.getDefinition(withGroups.id);
    expect(reloaded?.draft?.canvas?.groups[0]).toMatchObject({ name: "Clean and count", collapsed: true });
    // it travels in an export, and back
    const exporter = await import("../../lib/pipelines/portability/exportDefinition");
    const importer = await import("../../lib/pipelines/portability/importDefinition");
    const exported = await exporter.buildPipelineExport(PROJECT, reloaded!);
    if (!exported.ok) throw new Error(exported.message);
    expect(exported.file.canvas?.groups).toHaveLength(1);
    const imported = await importer.importPipelineDefinition(PROJECT, exporter.serializePipelineExport(exported.file));
    expect(imported.ok, imported.ok ? "" : imported.message).toBe(true);
    if (imported.ok) expect(imported.report.definition.draft?.canvas?.groups[0]).toMatchObject({ name: "Clean and count", collapsed: true, nodeIds: ["clean", "sql"] });
    // a group does not change a run
    const plain = await publish(env, { name: "Plain", nodes, edges });
    const result = await runOk(env, plain.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("after")!.outputsByPort!.output.versionId!)).toEqual([{ twice: 14 }]);
  });

  ok("P15.S006b", "Workflow annotations and per-step comments: a coloured note with text is put on the canvas (an unknown colour becomes yellow, a note too small to see gets a minimum size, its text is cut to a sensible length, there are at most 100), notes are kept with the working copy and travel in an export while the revision is the same with or without them; a comment on a step is part of the step — kept in the published revision, shown in the comparison of two versions, written to the export and read back — and a comment that is too long is refused on import", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const canvasLib = await import("../../lib/pipelines/canvasObjects");
    const notes = canvasLib.normalizeAnnotations([
      { id: "a", x: 10.4, y: 20.6, width: 10, height: 5, color: "pink", text: "Cleaning happens here" },
      { id: "b", x: 0, y: 0, color: "mauve" as never, text: "x".repeat(5000) },
      { id: "a", text: "a repeated id is dropped" },
      { id: "", text: "no id" },
    ]);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatchObject({ id: "a", x: 10, y: 21, width: 80, height: 40, color: "pink" });
    expect(notes[1]).toMatchObject({ color: "yellow", width: 220, height: 120 });
    expect(notes[1].text).toHaveLength(2000);
    expect(canvasLib.normalizeAnnotations(Array.from({ length: 150 }, (_, i) => ({ id: `n${i}` })))).toHaveLength(100);
    const nodes: PipelineNode[] = [node("read", g.read, {}, env), node("clean", g.clean, { comment: "Only the Standard lines — finance asked for these" }, env)];
    const edges = [edge("read", "output", "clean", "primary")];
    // kept with the working copy
    const saved = await env.revisionStore.saveDraft({ projectId: PROJECT, name: "Noted", nodes, edges, layout: {}, canvas: { annotations: notes, groups: [] } });
    expect((await env.revisionStore.getDefinition(saved.id))?.draft?.canvas?.annotations.map((a) => a.text.slice(0, 8))).toEqual(["Cleaning", "xxxxxxxx"]);
    const bare = await env.revisionStore.saveDraft({ projectId: PROJECT, name: "Bare", nodes, edges, layout: {} });
    expect(bare.draft?.contentHash).toBe(saved.draft?.contentHash); // a note on the canvas changes no run
    // a comment on a step is in the published revision
    const revision = await publish(env, { name: "Noted", nodes, edges }, saved.id);
    expect(revision.nodes.find((n) => n.id === "clean")?.comment).toContain("finance asked");
    expect((await runOk(env, revision.id)).run.status).toBe("succeeded");
    // and in the comparison with a version without it
    const diff = await import("../../lib/pipelines/definitions/diffGraphs");
    const silent = nodes.map((n) => ({ ...n, comment: undefined }));
    const changes = diff.diffPipelineGraphs({ nodes: silent, edges }, { nodes, edges });
    expect(JSON.stringify(changes)).toContain("comment");
    // exported and read back
    const exporter = await import("../../lib/pipelines/portability/exportDefinition");
    const importer = await import("../../lib/pipelines/portability/importDefinition");
    const exported = await exporter.buildPipelineExport(PROJECT, (await env.revisionStore.getDefinition(saved.id))!);
    if (!exported.ok) throw new Error(exported.message);
    expect(exported.file.canvas?.annotations).toHaveLength(2);
    expect(exported.file.nodes.find((n) => n.id === "clean")?.comment).toContain("finance asked");
    const text = exporter.serializePipelineExport(exported.file);
    const imported = await importer.importPipelineDefinition(PROJECT, text);
    expect(imported.ok, imported.ok ? "" : imported.message).toBe(true);
    if (imported.ok) {
      expect(imported.report.definition.draft?.canvas?.annotations).toHaveLength(2);
      expect(imported.report.definition.draft?.nodes.find((n) => n.id === "clean")?.comment).toContain("finance asked");
    }
    // a comment that is far too long is refused
    const tooLong = text.replace("Only the Standard lines — finance asked for these", "x".repeat(900));
    expect((await importer.importPipelineDefinition(PROJECT, tooLong)).ok).toBe(false);
  });

  ok("P15.S022", "Linked components with an 'update available' notice: a step linked to version 1 of a component keeps running version 1 after version 2 is published (while a step that is not linked takes the newest), the pipeline lists the linked step as having an update (version 1 → 2) and not the other, taking the update links the step to version 2 and the notice is gone, linking and unlinking a step by hand works, and a step linked to a version that belongs to another pipeline is refused", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const components = await import("../../lib/pipelines/components");
    const edges = [edge("read", "output", "sql", "data")];
    const version = (word: string) => [node("read", g.read, {}, env), node("sql", sqlStep(`SELECT '${word}' AS version FROM data LIMIT 1`), {}, env)];
    const first = await publish(env, { name: "Component", nodes: version("one"), edges });
    const call = (id: string, extra: Record<string, unknown> = {}) => node(id, { operationId: "pipeline.run", config: { projectId: PROJECT, pipelineId: first.definitionId, resultStepId: "sql", resultPort: "output", ...extra } }, {}, env);
    const parentNodes = [call("linked", { linkedRevisionId: first.id }), call("following")];
    const parent = await publish(env, { name: "Parent", nodes: parentNodes, edges: [] });
    expect(await components.componentUpdates(parentNodes)).toEqual([]); // nothing newer yet
    const second = await publish(env, { name: "Component", nodes: version("two"), edges }, first.definitionId);
    expect(second.id).not.toBe(first.id);
    // the notice
    const updates = await components.componentUpdates(parentNodes);
    expect(updates).toEqual([{ nodeId: "linked", pipelineId: first.definitionId, pipelineName: "Component", linkedNumber: 1, currentNumber: 2, currentRevisionId: second.id }]);
    // what each step runs
    const result = await runOk(env, parent.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("linked")!.outputsByPort!.result.versionId!)).toEqual([{ version: "one" }]);
    expect(await rowsOf(env, result.node("following")!.outputsByPort!.result.versionId!)).toEqual([{ version: "two" }]);
    // taking the update
    const updated = components.withUpdatedLinks(parentNodes, updates);
    expect((updated[0].config as { linkedRevisionId?: string }).linkedRevisionId).toBe(second.id);
    expect(await components.componentUpdates(updated)).toEqual([]);
    const again = await runOk(env, (await publish(env, { name: "Parent", nodes: updated, edges: [] }, parent.definitionId)).id);
    expect(await rowsOf(env, again.node("linked")!.outputsByPort!.result.versionId!)).toEqual([{ version: "two" }]);
    // by hand
    const unlinked = await components.linkStep(parentNodes[0], false);
    expect((unlinked.config as { linkedRevisionId?: string }).linkedRevisionId).toBeUndefined();
    const relinked = await components.linkStep(unlinked, true);
    expect((relinked.config as { linkedRevisionId?: string }).linkedRevisionId).toBe(second.id);
    expect(components.linkedRevisionOf(parentNodes[1])).toBeUndefined();
    // a version of another pipeline can't be linked
    const other = await publish(env, { name: "Other", nodes: version("other"), edges });
    const wrong = await publish(env, { name: "Wrong link", nodes: [call("linked", { linkedRevisionId: other.id })], edges: [] });
    expect((await run(env, wrong.id)).refused?.join(" ")).toMatch(/linked to is missing/);
  });

  ok("P15.S046", "A component's configuration dialog made from its own settings: the parameters of a pipeline make the dialog that asks for them — in the author's order, under the headings they named (Basics, Full run), with the label and help text shown, and a field shown only while the parameter above it has the value asked for (history days only in a full run) — the same dialog in the Run panel and in the step that calls the pipeline; a hidden field keeps its default; the settings are checked (a condition on a missing, later or the same parameter is refused), kept in the published revision and carried by an export", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const dialog = await import("../../lib/pipelines/parameterDialog");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { ParametersSection } = await import("../../components/studio/pipelines/editor/ParametersSection");
    const parameters: PipelineParameter[] = [
      { name: "mode", type: "enum", options: ["fast", "full"], default: "fast", label: "Run mode", group: "Basics", description: "Fast skips the history" },
      { name: "region", type: "string", default: "West", group: "Basics" },
      { name: "history_days", type: "number", default: 30, group: "Full run", showWhen: { parameter: "mode", equals: "full" } },
      { name: "deep", type: "boolean", default: false, group: "Full run", showWhen: { parameter: "history_days", equals: 7 } },
      { name: "notify", type: "boolean", default: false },
    ].map((p, order) => ({ ...p, order })) as PipelineParameter[];
    const shape = (d: ReturnType<typeof dialog.parameterDialog>) => d.sections.map((s) => [s.title, s.parameters.map((p) => p.name)]);
    expect(shape(dialog.parameterDialog(parameters))).toEqual([["Basics", ["mode", "region"]], [null, ["notify"]]]);
    expect(dialog.parameterDialog(parameters).hidden).toEqual(["history_days", "deep"]);
    expect(shape(dialog.parameterDialog(parameters, { mode: "full" }))).toEqual([["Basics", ["mode", "region"]], ["Full run", ["history_days"]], [null, ["notify"]]]);
    expect(shape(dialog.parameterDialog(parameters, { mode: "full", history_days: "7" }))).toEqual([["Basics", ["mode", "region"]], ["Full run", ["history_days", "deep"]], [null, ["notify"]]]); // a field can depend on one that is itself conditional
    expect(dialog.parameterDialog(parameters, { mode: "fast", history_days: "7" }).hidden).toEqual(["history_days", "deep"]); // hidden because the one above it is
    expect(dialog.effectiveValue(parameters[2], {})).toBe(30);
    // the Run panel's section is made from it
    const section = (values: Record<string, string>) => renderToStaticMarkup(createElement(ParametersSection, { parameters, values, onValuesChange: () => {}, onEdit: () => {}, problems: [] }));
    const fast = section({});
    expect(fast).toContain("Basics");
    expect(fast).toContain("Run mode");
    expect(fast).toContain("Fast skips the history");
    expect(fast).not.toContain("Full run");
    expect(fast).not.toContain('aria-label="Value of history_days"');
    const full = section({ mode: "full" });
    expect(full).toContain("Full run");
    expect(full).toContain('aria-label="Value of history_days"');
    // the settings are checked
    const bad = (p: PipelineParameter) => dialog.dialogProblems([parameters[0], p]);
    expect(bad({ name: "x", type: "string", default: "", showWhen: { parameter: "nowhere", equals: "a" } })[0]).toMatch(/no such parameter/);
    expect(bad({ name: "x", type: "string", default: "", showWhen: { parameter: "x", equals: "a" } })[0]).toMatch(/itself/);
    expect(dialog.dialogProblems([{ name: "late", type: "string", default: "", showWhen: { parameter: "mode", equals: "full" } }, parameters[0]])[0]).toMatch(/put "mode" above it/);
    expect(bad({ name: "x", type: "string", default: "", group: "g".repeat(80) })[0]).toMatch(/heading is longer/);
    await expect(publish(env, { name: "Bad dialog", nodes: [node("read", g.read, {}, env)], edges: [], parameterSchema: [{ name: "x", type: "string", default: "", showWhen: { parameter: "nowhere", equals: "a" } }] })).rejects.toThrow(/no such parameter/);
    // kept in the published revision, used by a run (a hidden field keeps its default), and carried by an export
    const revision = await publish(env, { name: "Dialog", nodes: [node("read", g.read, {}, env)], edges: [], parameterSchema: parameters });
    expect(revision.parameterSchema?.map((p) => p.name)).toEqual(["mode", "region", "history_days", "deep", "notify"]); // the author's order, not alphabetical
    expect(revision.parameterSchema?.find((p) => p.name === "history_days")).toMatchObject({ group: "Full run", showWhen: { parameter: "mode", equals: "full" } });
    const quick = await runOk(env, revision.id);
    expect(quick.run.status, quick.why).toBe("succeeded");
    expect(quick.run.parameterValues.history_days).toBe(30);
    const complete = await runOk(env, revision.id, { parameterValues: { mode: "full", history_days: 7 } });
    expect(complete.run.parameterValues).toMatchObject({ mode: "full", history_days: 7 });
    const exporter = await import("../../lib/pipelines/portability/exportDefinition");
    const importer = await import("../../lib/pipelines/portability/importDefinition");
    const exported = await exporter.buildPipelineExport(PROJECT, (await env.revisionStore.getDefinition(revision.definitionId))!);
    if (!exported.ok) throw new Error(exported.message);
    const imported = await importer.importPipelineDefinition(PROJECT, exporter.serializePipelineExport(exported.file));
    expect(imported.ok, imported.ok ? "" : imported.message).toBe(true);
    if (imported.ok) expect(imported.report.definition.draft?.parameters?.find((p) => p.name === "history_days")).toMatchObject({ group: "Full run", showWhen: { parameter: "mode", equals: "full" } });
  });

  ok("P15.S001b", "Favourites and recently used steps in the palette: a star puts a step on the favourites (the palette shows them in its own order), the steps added or dragged onto the canvas are remembered newest first, once each, and only twenty are kept, the three views — all, favourites, recent — show the right steps, the lists are kept in this browser for the project and separate from the favourite pipelines, and a step that no longer exists in the palette is not shown", () => {
    const ids = (view: import("../../lib/pipelines/operations/stepShelf").StepView, shelf: import("../../lib/library/shelf").Shelf) => steps.stepsFor(shelf, view).map((s) => s.operationId);
    let shelf = shelfLib.emptyShelf();
    expect(ids("all", shelf)).toEqual(palette.STEP_PALETTE.map((s) => s.operationId));
    expect(ids("favourites", shelf)).toEqual([]);
    expect(ids("recent", shelf)).toEqual([]);
    // starred: in the palette's own order, whatever order they were starred in
    shelf = steps.starStep(steps.starStep(shelf, "control.loop"), "data.runSql");
    expect(ids("favourites", shelf)).toEqual(palette.STEP_PALETTE.map((s) => s.operationId).filter((id) => id === "data.runSql" || id === "control.loop"));
    expect(ids("all", shelf)).toHaveLength(palette.STEP_PALETTE.length);
    shelf = steps.starStep(shelf, "control.loop"); // unstarred
    expect(ids("favourites", shelf)).toEqual(["data.runSql"]);
    // used: newest first, once each
    shelf = steps.useStep(steps.useStep(steps.useStep(steps.useStep(shelf, "data.runSql", 1), "control.loop", 2), "control.wait", 3), "data.runSql", 4);
    expect(ids("recent", shelf)).toEqual(["data.runSql", "control.wait", "control.loop"]);
    // only twenty are kept
    for (const [i, step] of palette.STEP_PALETTE.entries()) shelf = steps.useStep(shelf, step.operationId, 10 + i);
    expect(shelf.recents.length).toBe(Math.min(shelfLib.RECENT_LIMIT, palette.STEP_PALETTE.length));
    expect(ids("recent", shelf)[0]).toBe(palette.STEP_PALETTE[palette.STEP_PALETTE.length - 1].operationId);
    // kept for the project, apart from the favourite pipelines
    shelf = shelfLib.toggleFavourite(shelf, "pipeline", "control.loop");
    shelfLib.saveShelf(PROJECT, shelf);
    const loaded = shelfLib.loadShelf(PROJECT);
    expect(ids("favourites", loaded)).toEqual(["data.runSql"]); // the favourite pipeline of the same name is another thing
    expect(shelfLib.isFavourite(loaded, "pipeline", "control.loop")).toBe(true);
    expect(shelfLib.loadShelf("another-project").favourites).toEqual([]);
    // a step the palette no longer has is not listed
    expect(steps.stepsFor(steps.starStep(shelfLib.emptyShelf(), "old.step"), "favourites")).toEqual([]);
    // the new workflow steps are in the palette
    expect(palette.STEP_PALETTE.map((s) => s.operationId)).toEqual(expect.arrayContaining(["pipeline.setVariables", "control.wait", "control.loop", "pipeline.variablesToTable"]));
  });

  ok("P15.S120b", "A time zone and a business calendar on a schedule: 08:30 on weekdays in Tokyo means 08:30 there (the Monday after a Friday evening in Tokyo, not New York's morning); across the day the clocks go forward 09:00 in New York is an hour sooner in UTC, a time that doesn't exist that day (02:30) is skipped and a time that happens twice (01:30 when they go back) runs once; weekends and holidays are closed days — a run due on one is dropped, or moved to the next open day (one run, not one for every closed day), an interval that would land on a closed day waits for the next open one; a zone that doesn't exist or a holiday that isn't a date is refused; the zone and calendar are kept with the trigger, shown in its description and used by the scheduler when it works out the next run", async () => {
    const at = (iso: string) => Date.parse(iso);
    const cron = (text: string) => {
      const parsed = parseCron(text);
      if (!parsed.ok) throw new Error(parsed.message);
      return parsed.spec;
    };
    // the zone
    expect(isValidTimeZone("Asia/Tokyo")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    const weekdays = cron("30 8 * * 1-5");
    expect(new Date(nextCronIn(weekdays, at("2024-06-07T00:00:00Z"), { timeZone: "Asia/Tokyo" })!).toISOString()).toBe("2024-06-09T23:30:00.000Z"); // Friday 09:00 in Tokyo is past 08:30: Monday 08:30 JST
    expect(new Date(nextCronIn(weekdays, at("2024-06-06T20:00:00Z"), { timeZone: "Asia/Tokyo" })!).toISOString()).toBe("2024-06-06T23:30:00.000Z"); // Friday 05:00 in Tokyo: this morning
    // the clocks going forward and back
    const nine = cron("0 9 * * *");
    expect(new Date(nextCronIn(nine, at("2024-03-09T15:00:00Z"), { timeZone: "America/New_York" })!).toISOString()).toBe("2024-03-10T13:00:00.000Z"); // 09:00 EDT, an hour earlier in UTC than the day before
    expect(new Date(nextCronIn(nine, at("2024-03-08T15:00:00Z"), { timeZone: "America/New_York" })!).toISOString()).toBe("2024-03-09T14:00:00.000Z"); // 09:00 EST
    const half2 = cron("30 2 * * *");
    expect(new Date(nextCronIn(half2, at("2024-03-09T12:00:00Z"), { timeZone: "America/New_York" })!).toISOString()).toBe("2024-03-11T06:30:00.000Z"); // 02:30 does not exist on 10 March
    const half1 = cron("30 1 * * *");
    const firstOfTwo = nextCronIn(half1, at("2024-11-02T12:00:00Z"), { timeZone: "America/New_York" })!;
    expect(new Date(firstOfTwo).toISOString()).toBe("2024-11-03T05:30:00.000Z"); // the first 01:30 of 3 November
    expect(new Date(nextCronIn(half1, firstOfTwo, { timeZone: "America/New_York" })!).toISOString()).toBe("2024-11-04T06:30:00.000Z"); // not the second one an hour later
    expect(new Date(nextDailyIn(8 * 60, at("2024-06-07T10:00:00Z"), { timeZone: "Europe/London" })!).toISOString()).toBe("2024-06-08T07:00:00.000Z"); // 08:00 BST
    // a calendar: weekends and one holiday
    const calendar = { closedWeekdays: WEEKENDS, holidays: ["2024-06-10"] };
    expect(new Date(nextCronIn(cron("0 9 * * *"), at("2024-06-07T10:00:00Z"), { timeZone: "UTC", calendar })!).toISOString()).toBe("2024-06-11T09:00:00.000Z"); // Saturday, Sunday and the Monday holiday dropped
    expect(nextCronIn(cron("0 9 * * 6"), at("2024-06-07T10:00:00Z"), { timeZone: "UTC", calendar })).toBeNull(); // a schedule for Saturdays only never runs when Saturdays are closed
    expect(new Date(nextCronIn(cron("0 9 * * 6"), at("2024-06-07T10:00:00Z"), { timeZone: "UTC", calendar: { ...calendar, onClosedDay: "next" } })!).toISOString()).toBe("2024-06-11T09:00:00.000Z"); // moved to the next open day
    const moved = { ...calendar, onClosedDay: "next" as const };
    const afterTuesday = nextCronIn(cron("0 9 * * *"), at("2024-06-11T09:00:00Z"), { timeZone: "UTC", calendar: moved })!;
    expect(new Date(afterTuesday).toISOString()).toBe("2024-06-12T09:00:00.000Z"); // one run a day, closed days folded into the next open one
    expect(new Date(nextIntervalIn(1440, at("2024-06-07T18:00:00Z"), { timeZone: "UTC", calendar })).toISOString()).toBe("2024-06-11T00:00:00.000Z"); // the next day is closed, so it waits for the next open day
    expect(new Date(nextIntervalIn(60, at("2024-06-07T10:00:00Z"), { timeZone: "UTC", calendar })).toISOString()).toBe("2024-06-07T11:00:00.000Z"); // an open day is left alone
    // refused
    expect(scheduleOptionsProblem({ timeZone: "Mars/Olympus" })).toMatch(/isn't a time zone/);
    expect(scheduleOptionsProblem({ calendar: { holidays: ["Christmas"] } })).toMatch(/isn't a date/);
    expect(scheduleOptionsProblem({ calendar: { closedWeekdays: [9] } })).toMatch(/from 0 \(Sunday\) to 6/);
    expect(scheduleOptionsProblem({ timeZone: "Asia/Tokyo", calendar })).toBeNull();
    // in a trigger: kept, described, and used when the scheduler works out the next run
    const now = at("2024-06-07T00:00:00Z");
    const trigger = initialCron("30 8 * * 1-5", now, { timeZone: "Asia/Tokyo", calendar: { closedWeekdays: WEEKENDS } })!;
    expect(trigger).toMatchObject({ kind: "cron", timeZone: "Asia/Tokyo", calendar: { closedWeekdays: WEEKENDS }, nextDueAt: at("2024-06-09T23:30:00Z") });
    expect(describeTrigger(trigger)).toBe("on schedule 30 8 * * 1-5 (Asia/Tokyo, not on weekends)");
    expect(describeTrigger(initialDaily(480, now))).toBe("every day at 08:00"); // no zone: as before
    expect((initialInterval(60, now) as { nextDueAt?: number }).nextDueAt).toBe(now + 3_600_000);
    const saved: unknown[] = [];
    const deps: SchedulerDeps = {
      now: () => at("2024-06-09T23:30:00Z"),
      activeProjectId: () => "p",
      isLeader: () => true,
      runInFlightHere: () => false,
      listDefinitions: async () => [{ id: "d1", projectId: "p", name: "Report", schemaVersion: 1, draft: null, publishedRevisionId: "rev1", trigger, createdAt: 0, updatedAt: 0, archived: false }],
      activeDefinitionIds: async () => new Set(),
      startRun: async () => ({ ok: true, runId: "r1" }) as never,
      saveTrigger: async (_id, t) => void saved.push(t),
      newestVersion: () => null,
    };
    expect((await schedulerTick(deps)).started).toEqual(["d1"]);
    expect(saved[0]).toMatchObject({ nextDueAt: at("2024-06-10T23:30:00Z"), timeZone: "Asia/Tokyo" }); // Tuesday 08:30 in Tokyo
  });

  ok("P15.S121b", "A file arriving as a trigger: a schedule that watches a folder of the project folder does nothing about the files that are there when it is turned on, starts a run when a file that matches the name turns up (giving its path to a parameter and naming it in the run's trigger), ignores other files and the ones seen, starts again for a file that was removed and put back, says so when the folder can't be looked into, and a Read file step set from that parameter reads the file that arrived — CSV, TSV, JSON and a row-to-a-line JSON; webhooks and API calls from outside are not possible (see P15.S121c)", async () => {
    const env = await freshEnv();
    const project = await withFolder(env);
    const folder = await import("../../lib/pipelines/portability/projectFolder");
    void folder;
    // the names that count
    expect(matchesPattern("*.csv", "Orders.CSV")).toBe(true);
    expect(matchesPattern("orders_??.csv", "orders_07.csv")).toBe(true);
    expect(matchesPattern("orders_??.csv", "orders_7.csv")).toBe(false);
    expect(matchesPattern("", "anything.bin")).toBe(true);
    // the trigger's decisions
    let names: string[] | null = ["incoming/old.csv"];
    const started: { values: unknown; context: unknown }[] = [];
    const saved: { seen?: string[] }[] = [];
    let current: Record<string, unknown> = { kind: "fileArrival", enabled: true, folder: "incoming", pattern: "*.csv", fileParameter: "file", parameterValues: { mode: "fast" } };
    const deps = (): SchedulerDeps => ({
      now: () => Date.UTC(2024, 5, 7, 9, 0, 0),
      activeProjectId: () => "p",
      isLeader: () => true,
      runInFlightHere: () => false,
      listDefinitions: async () => [{ id: "d1", projectId: "p", name: "Intake", schemaVersion: 1, draft: null, publishedRevisionId: "rev1", trigger: current as never, createdAt: 0, updatedAt: 0, archived: false }],
      activeDefinitionIds: async () => new Set(),
      startRun: async (input) => (started.push({ values: input.parameterValues, context: input.triggerContext }), { ok: true, runId: "r1" }) as never,
      saveTrigger: async (_id, t) => {
        saved.push(t as { seen?: string[] });
        current = t as never;
      },
      newestVersion: () => null,
      listFiles: async () => names,
    });
    expect((await schedulerTick(deps())).started).toEqual([]); // first look: what is there starts nothing
    expect(current.seen).toEqual(["incoming/old.csv"]);
    names = ["incoming/old.csv", "incoming/notes.txt"];
    expect((await schedulerTick(deps())).started).toEqual([]); // a file that doesn't match
    names = ["incoming/old.csv", "incoming/notes.txt", "incoming/new.csv"];
    expect((await schedulerTick(deps())).started).toEqual(["d1"]);
    expect(started[0]).toEqual({ values: { mode: "fast", file: "incoming/new.csv" }, context: { kind: "fileArrival", scheduled: true, files: ["incoming/new.csv"] } });
    expect((await schedulerTick(deps())).started).toEqual([]); // seen
    names = ["incoming/old.csv"]; // new.csv taken away
    expect((await schedulerTick(deps())).started).toEqual([]);
    names = ["incoming/old.csv", "incoming/new.csv"]; // put back
    expect((await schedulerTick(deps())).started).toEqual(["d1"]);
    names = null;
    const blind = await schedulerTick(deps());
    expect(blind.started).toEqual([]);
    expect(blind.skipped[0].reason).toMatch(/can't be looked into/);
    expect(describeTrigger(current as never)).toBe("when a file turns up in incoming (*.csv)");
    // the real way of looking: the project folder
    const real = (await import("../../lib/pipelines/runtime/scheduler")).realDeps();
    await project.put("incoming/a.csv", "x\n1\n");
    await project.put("incoming/b.txt", "text");
    await project.put("elsewhere/c.csv", "x\n1\n");
    expect(await real.listFiles!(PROJECT, "incoming")).toEqual(["incoming/a.csv", "incoming/b.txt"]);
    expect(await real.listFiles!(PROJECT, "nothing-here")).toEqual([]);
    expect(await real.listFiles!(PROJECT, "../escape")).toBeNull();
    // the step that reads what arrived
    const readStep = { operationId: "files.readFromFolder", config: { projectId: PROJECT, path: "incoming/placeholder.csv", format: "auto" } };
    const revision = await publish(env, { name: "Intake", nodes: [node("read", readStep, { parameterBindings: { path: "file" } }, env)], edges: [], parameterSchema: [{ name: "file", type: "string", default: "incoming/a.csv" }] });
    const csv = await runOk(env, revision.id);
    expect(csv.run.status, csv.why).toBe("succeeded");
    expect(await rowsOf(env, csv.node("read")!.outputsByPort!.output.versionId!)).toEqual([{ x: 1 }]);
    expect(csv.node("read")?.note).toContain("Read 1 rows × 1 columns from incoming/a.csv");
    await project.put("incoming/b.tsv", "name\tqty\nlamp\t3\ntable\t4\n");
    await project.put("incoming/d.json", '[{"name":"lamp","qty":3},{"name":"table","qty":4}]');
    await project.put("incoming/e.ndjson", '{"name":"lamp","qty":3}\n{"name":"table","qty":4}\n');
    for (const file of ["incoming/b.tsv", "incoming/d.json", "incoming/e.ndjson"]) {
      const result = await runOk(env, revision.id, { parameterValues: { file } });
      expect(result.run.status, `${file}: ${result.why}`).toBe("succeeded");
      expect((await rowsOf(env, result.node("read")!.outputsByPort!.output.versionId!)).map((r) => [r.name, Number(r.qty)])).toEqual([["lamp", 3], ["table", 4]]);
    }
    // a file that is not there, and one whose kind can't be told
    const missing = await runOk(env, revision.id, { parameterValues: { file: "incoming/gone.csv" } });
    expect(missing.run.status).toBe("failed");
    expect(missing.node("read")?.errorMessage).toContain("There is no file incoming/gone.csv in the project folder");
    await project.put("incoming/mystery.bin", "???");
    const unknown = await publish(env, { name: "Unknown kind", nodes: [node("read", { ...readStep, config: { ...readStep.config, path: "incoming/mystery.bin" } }, {}, env)], edges: [] });
    expect((await run(env, unknown.id)).refused?.join(" ")).toMatch(/Choose the kind of file/);
  });

  ok("P15.S080", "Try / Catch: a step that fails (a query on a table that is not there) does not stop the run when it is set to carry on — it is recovered, a fallback table of two rows stands in for its output so the step after it counts 2 rows, the message of the failure is in a variable that a step puts in a table, and the run ends 'succeeded with warnings' naming the step; without a fallback the steps depending on it are skipped; without the setting the run fails as before", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const fallback = await addDataset(env, "fallback", "ship_mode,sales\nNone,0\nNone,0\n");
    const failing = (id: string, onFailure?: PipelineNode["onFailure"]) => node(id, sqlStep("SELECT * FROM nosuchtable"), { onFailure }, env);
    const nodes: PipelineNode[] = [
      node("read", g.read, {}, env),
      failing("bad", { action: "continue", fallback: { datasetId: fallback.dataset.id }, messageVariable: "err" }),
      node("count", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env),
      node("what", variablesToTable(["err"]), { runAfter: ["bad"] }, env),
    ];
    const edges = [edge("read", "output", "bad", "data"), edge("bad", "output", "count", "data")];
    const revision = await publish(env, { name: "Catch", nodes, edges });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded_with_warnings");
    expect(result.node("bad")?.status).toBe("recovered");
    expect(result.node("bad")?.errorMessage).toMatch(/nosuchtable/i);
    expect(result.node("bad")?.note).toContain("fallback table stands in");
    expect(result.run.failureSummary).toContain('Step "bad" failed and the run carried on');
    expect(await rowsOf(env, result.node("count")!.outputsByPort!.output.versionId!)).toEqual([{ n: 2 }]);
    const err = (await rowsOf(env, result.node("what")!.outputsByPort!.output.versionId!))[0].err;
    expect(String(err)).toMatch(/nosuchtable/i);
    // no fallback: what depends on the step is skipped, and the run still goes on elsewhere
    const bare = await publish(env, { name: "Catch without fallback", nodes: [node("read", g.read, {}, env), failing("bad", { action: "continue" }), node("count", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env), node("other", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)], edges: [edge("read", "output", "bad", "data"), edge("bad", "output", "count", "data"), edge("read", "output", "other", "data")] });
    const second = await runOk(env, bare.id);
    expect(second.run.status, second.why).toBe("succeeded_with_warnings");
    expect(second.node("count")?.status).toBe("skipped");
    expect(second.node("other")?.status).toBe("succeeded");
    // a failing step with no handler fails the run
    const plain = await publish(env, { name: "No catch", nodes: [node("read", g.read, {}, env), failing("bad"), node("count", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)], edges: [edge("read", "output", "bad", "data"), edge("bad", "output", "count", "data")] });
    const third = await runOk(env, plain.id);
    expect(third.run.status).toBe("failed");
    expect(third.node("bad")?.status).toBe("failed");
    // a handled step that does not fail leaves its message variable empty
    const fine = await publish(env, { name: "Catch not needed", nodes: [node("read", g.read, {}, env), node("ok", sqlStep("SELECT COUNT(*) AS n FROM data"), { onFailure: { action: "continue", messageVariable: "err" } }, env), node("what", variablesToTable(["err"]), { runAfter: ["ok"] }, env)], edges: [edge("read", "output", "ok", "data")] });
    const fourth = await runOk(env, fine.id);
    expect(fourth.run.status, fourth.why).toBe("succeeded");
    expect(await rowsOf(env, fourth.node("what")!.outputsByPort!.output.versionId!)).toEqual([{ err: null }]);
  });

  ok("P15.S081", "A breakpoint that stops when a condition holds: with the clean-up giving 7 rows, a breakpoint 'more than 5 rows' stops the run before the SQL step (it says so: 7 rows is more than 5) and the run goes on when it is resumed; 'more than 100' never stops; a formula over a parameter stops only when it is true for that run; 'always' stops and a cancel while it is stopped ends the run as cancelled", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const stop = env.runner.startScheduler();
    const until = async (check: () => Promise<boolean>, what: string) => {
      const end = Date.now() + 15_000;
      while (Date.now() < end) {
        if (await check()) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for ${what}`);
    };
    const statusOf = async (runId: string, id: string) => (await env.runsStore.getNodeRuns(runId)).find((n) => n.nodeId === id);
    const build = async (name: string, breakpoint: PipelineNode["breakpoint"], parameterSchema?: PipelineParameter[]) =>
      publish(env, { name, nodes: [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("sql", sqlStep("SELECT COUNT(*) AS n FROM data"), { breakpoint }, env)], edges: [edge("read", "output", "clean", "primary"), edge("clean", "output", "sql", "data")], parameterSchema });
    try {
      // stops, says why, and goes on when it is let go
      const stopping = await build("Stops", { when: "rowsAbove", rows: 5 });
      const started = await env.coordinator.startRun({ projectId: PROJECT, revisionId: stopping.id });
      if (!started.ok) throw new Error("run should start");
      await until(async () => (await statusOf(started.runId, "sql"))?.status === "paused", "the breakpoint");
      expect(env.coordinator.pausedSteps(started.runId)).toEqual(["sql"]);
      expect((await statusOf(started.runId, "sql"))?.errorMessage).toContain("7 rows is more than 5");
      expect((await statusOf(started.runId, "clean"))?.status).toBe("succeeded"); // what came before has run and can be looked at
      expect(env.coordinator.resumeRun(started.runId)).toBe(1);
      const finished = await env.coordinator.awaitRunTerminal(started.runId);
      expect(finished.status).toBe("succeeded");
      expect((await statusOf(started.runId, "sql"))?.status).toBe("succeeded");
      expect(env.coordinator.pausedSteps(started.runId)).toEqual([]);
      // a condition that does not hold never stops it
      const quiet = await build("Quiet", { when: "rowsAbove", rows: 100 });
      expect((await runOk(env, quiet.id)).run.status).toBe("succeeded");
      const fewer = await build("Fewer", { when: "rowsBelow", rows: 3 });
      expect((await runOk(env, fewer.id)).run.status).toBe("succeeded");
      // a formula over a parameter: true for one run, not for the next
      const guarded = await build("Guarded", { when: "expression", expression: "[limit] > 3" }, [{ name: "limit", type: "number", default: 5 }]);
      const quietRun = await runOk(env, guarded.id, { parameterValues: { limit: 1 } });
      expect(quietRun.run.status, quietRun.why).toBe("succeeded");
      env.runner.startScheduler(); // a finished runOk stops it
      const guardedRun = await env.coordinator.startRun({ projectId: PROJECT, revisionId: guarded.id });
      if (!guardedRun.ok) throw new Error("run should start");
      await until(async () => (await statusOf(guardedRun.runId, "sql"))?.status === "paused", "the formula breakpoint");
      expect((await statusOf(guardedRun.runId, "sql"))?.errorMessage).toContain("[limit] > 3 is true");
      env.coordinator.resumeRun(guardedRun.runId, "sql");
      expect((await env.coordinator.awaitRunTerminal(guardedRun.runId)).status).toBe("succeeded");
      // always, and a cancel while stopped
      const always = await build("Always", { when: "always" });
      env.runner.startScheduler();
      const held = await env.coordinator.startRun({ projectId: PROJECT, revisionId: always.id });
      if (!held.ok) throw new Error("run should start");
      await until(async () => (await statusOf(held.runId, "sql"))?.status === "paused", "the breakpoint");
      env.coordinator.cancelRun(held.runId);
      const cancelled = await env.coordinator.awaitRunTerminal(held.runId);
      expect(cancelled.status).toBe("cancelled");
      expect((await statusOf(held.runId, "sql"))?.status).toBe("cancelled");
    } finally {
      stop();
    }
  });

  ok("P15.S073b", "Wait, timer and file-exists steps inside a run: a wait of a fraction of a second holds the run (the step takes that long and hands the table on), a wait until a time in the near future does the same, a wait for a file in the project folder ends when the file turns up mid-run, one that never comes gives up after its time and fails — or carries on with a warning when so set —, a wait for a new version of a dataset ends when one arrives, and a cancel ends a wait at once", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const waitStep = (config: Record<string, unknown>) => ({ operationId: "control.wait", config: { projectId: PROJECT, ...config } });
    const around = async (waitConfig: Record<string, unknown>) => {
      const revision = await publish(env, { name: `Wait ${JSON.stringify(waitConfig).slice(0, 30)}`, nodes: [node("read", g.read, {}, env), node("wait", waitStep(waitConfig), {}, env), node("sql", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)], edges: [edge("read", "output", "wait", "after"), edge("wait", "after", "sql", "data")] });
      return revision;
    };
    const took = (r: { node: (id: string) => { startedAt?: number; endedAt?: number } | undefined }) => (r.node("wait")!.endedAt ?? 0) - (r.node("wait")!.startedAt ?? 0);
    // some seconds
    const seconds = await runOk(env, (await around({ until: "seconds", seconds: 0.4 })).id);
    expect(seconds.run.status, seconds.why).toBe("succeeded");
    expect(took(seconds)).toBeGreaterThanOrEqual(380);
    expect(seconds.node("wait")?.note).toContain("Waited 0.4 second");
    expect(await rowsOf(env, seconds.node("sql")!.outputsByPort!.output.versionId!)).toEqual([{ n: 12 }]); // the table went on through the wait
    // a time
    const at = new Date(Date.now() + 500).toISOString();
    const timed = await runOk(env, (await around({ until: "time", time: at })).id);
    expect(timed.run.status, timed.why).toBe("succeeded");
    expect(took(timed)).toBeGreaterThanOrEqual(300);
    expect(timed.node("wait")?.note).toContain("Waited until");
    // a file that turns up while the run waits
    env.runner.startScheduler();
    const fileRevision = await around({ until: "file", path: "incoming/orders.csv", checkEverySeconds: 0.05, giveUpAfterSeconds: 20 });
    const waiting = await env.coordinator.startRun({ projectId: PROJECT, revisionId: fileRevision.id });
    if (!waiting.ok) throw new Error("run should start");
    await new Promise((r) => setTimeout(r, 400));
    expect((await env.runsStore.getNodeRuns(waiting.runId)).find((n) => n.nodeId === "wait")?.status).toBe("running");
    expect((await env.runsStore.getNodeRuns(waiting.runId)).find((n) => n.nodeId === "sql")?.status).toBe("pending");
    await project.put("incoming/orders.csv", "order_id\nO1\n");
    const arrived = await env.coordinator.awaitRunTerminal(waiting.runId);
    expect(arrived.status).toBe("succeeded");
    expect((await env.runsStore.getNodeRuns(waiting.runId)).find((n) => n.nodeId === "wait")?.note).toContain("incoming/orders.csv arrived");
    // a file that never comes: the step gives up, or the run carries on with a warning
    const never = await runOk(env, (await around({ until: "file", path: "incoming/never.csv", checkEverySeconds: 0.05, giveUpAfterSeconds: 0.3 })).id);
    expect(never.run.status).toBe("failed");
    expect(never.node("wait")?.errorMessage).toContain("Gave up waiting for the file incoming/never.csv after 0.3 s");
    expect(never.node("sql")?.status).toBe("blocked");
    const patient = await runOk(env, (await around({ until: "file", path: "incoming/never.csv", checkEverySeconds: 0.05, giveUpAfterSeconds: 0.3, onTimeout: "continue" })).id);
    expect(patient.run.status, patient.why).toBe("succeeded_with_warnings");
    expect(patient.node("sql")?.status).toBe("succeeded");
    // a new version of a dataset
    env.runner.startScheduler();
    const versionRevision = await around({ until: "datasetVersion", datasetId: g.dataset.id, checkEverySeconds: 0.05, giveUpAfterSeconds: 20 });
    const versionWait = await env.coordinator.startRun({ projectId: PROJECT, revisionId: versionRevision.id });
    if (!versionWait.ok) throw new Error("run should start");
    await new Promise((r) => setTimeout(r, 300));
    expect((await env.runsStore.getNodeRuns(versionWait.runId)).find((n) => n.nodeId === "wait")?.status).toBe("running");
    await addVersion(env, g.dataset.id, `${MINI_CSV.orders.trim()}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
    expect((await env.coordinator.awaitRunTerminal(versionWait.runId)).status).toBe("succeeded");
    // a cancel ends a long wait at once
    env.runner.startScheduler();
    const long = await env.coordinator.startRun({ projectId: PROJECT, revisionId: (await around({ until: "seconds", seconds: 600 })).id });
    if (!long.ok) throw new Error("run should start");
    await new Promise((r) => setTimeout(r, 300));
    const before = Date.now();
    env.coordinator.cancelRun(long.runId);
    expect((await env.coordinator.awaitRunTerminal(long.runId)).status).toBe("cancelled");
    expect(Date.now() - before).toBeLessThan(3000);
    // the settings are checked before the run
    const bad = await publish(env, { name: "Bad wait", nodes: [node("wait", waitStep({ until: "time", time: "tea time" }), {}, env)], edges: [] });
    expect((await run(env, bad.id)).refused?.join(" ")).toMatch(/isn't a time/);
  });

  ok("P15.S011", "Independent branches running at the same time: two branches that each wait 0.6 seconds run one after the other with the setting at 1 (the second starts after the first has ended) and together with it at 2 (the second starts before the first has ended, and the run is shorter), and a step that needs both still waits for both", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const settings = await import("../../lib/pipelines/settings");
    const waitStep = { operationId: "control.wait", config: { projectId: PROJECT, until: "seconds", seconds: 0.6 } };
    const nodes: PipelineNode[] = [
      node("read", g.read, {}, env),
      node("waitA", waitStep, {}, env),
      node("waitB", waitStep, {}, env),
      node("sqlA", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env),
      node("sqlB", sqlStep("SELECT SUM(qty) AS qty FROM data"), {}, env),
      node("join", sqlStep("SELECT a.n, b.qty FROM data a, other b"), {}, env),
    ];
    const edges = [
      edge("read", "output", "waitA", "after"), edge("read", "output", "waitB", "after"),
      edge("waitA", "after", "sqlA", "data"), edge("waitB", "after", "sqlB", "data"),
      edge("sqlA", "output", "join", "data"), edge("sqlB", "output", "join", "other"),
    ];
    const revision = await publish(env, { name: "Two branches", nodes, edges });
    const spans = (r: Awaited<ReturnType<typeof runOk>>) => ({ a: r.node("waitA")!, b: r.node("waitB")! });
    await settings.savePipelineSettings({ parallelSteps: 1 });
    const one = await runOk(env, revision.id, { reuseResults: false });
    expect(one.run.status, one.why).toBe("succeeded");
    const o = spans(one);
    expect(Math.max(o.a.startedAt!, o.b.startedAt!)).toBeGreaterThanOrEqual(Math.min(o.a.endedAt!, o.b.endedAt!));
    await settings.savePipelineSettings({ parallelSteps: 2 });
    const two = await runOk(env, revision.id, { reuseResults: false });
    expect(two.run.status, two.why).toBe("succeeded");
    const t = spans(two);
    expect(Math.max(t.a.startedAt!, t.b.startedAt!)).toBeLessThan(Math.min(t.a.endedAt!, t.b.endedAt!)); // they overlapped
    const length = (r: typeof one) => Math.max(...r.nodeRuns.map((n) => n.endedAt ?? 0)) - Math.min(...r.nodeRuns.map((n) => n.startedAt ?? Infinity));
    expect(length(two)).toBeLessThan(length(one) - 400);
    // the step that needs both started only after both
    expect(two.node("join")!.startedAt!).toBeGreaterThanOrEqual(Math.max(two.node("sqlA")!.endedAt!, two.node("sqlB")!.endedAt!));
    expect(await rowsOf(env, two.node("join")!.outputsByPort!.output.versionId!)).toEqual([{ n: 12, qty: 101 }]);
    // the setting is kept within what the job runner has room for
    expect((await settings.savePipelineSettings({ parallelSteps: 9 })).parallelSteps).toBe(3);
    await settings.savePipelineSettings({ parallelSteps: 1 });
  });
});
