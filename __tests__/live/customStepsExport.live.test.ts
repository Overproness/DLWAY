// Opt-in: a flow with steps a person wrote, exported as a Python script, is run in a real Python with pandas and must give the same tables as the flow does in the Studio: a step that adds a column,
// one that learns from the training rows of a split table, one that works on the training rows only, one that takes two tables, and a check that fails the run. A step in JavaScript cannot be
// exported and is named as such. Skipped unless DLWAY_LIVE_PYTHON=1 (needs `python` with pandas and numpy on the PATH).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Edge } from "@xyflow/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { setCustomSourceRunner } from "../../lib/ml/preprocessing/customSteps/runtime";
import { registerCustomSteps } from "../../lib/ml/preprocessing/customSteps/store";
import type { CustomStepDefinition } from "../../lib/ml/preprocessing/customSteps/types";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import type { NodeResult, PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";
import { generatePrepFlowPython, PREPFLOW_REMOTE_RESULT_MARKER as MARKER } from "../../lib/ml/preprocessing/pythonCodeGenerator";
import { dfFromRecords, dfToRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import { realRunner } from "../helpers/customStepRunner";

const ENABLED = process.env.DLWAY_LIVE_PYTHON === "1";

const def = (patch: Partial<CustomStepDefinition> & Pick<CustomStepDefinition, "id" | "code">): CustomStepDefinition => ({ name: patch.id, description: "", language: "python", params: [], learns: false, twoInputs: false, trainingOnly: false, version: 1, createdAt: 0, updatedAt: 0, ...patch });

const steps: CustomStepDefinition[] = [
  def({ id: "user-scale", code: "def transform(df, params):\n    return [{**r, 'scaled': r['height'] * params['factor']} for r in df]\n", params: [{ key: "factor", label: "Factor", type: "number", default: 3 }] }),
  def({
    id: "user-centre",
    learns: true,
    code: "def fit(df, params):\n    v = [r['height'] for r in df]\n    return {'mean': sum(v) / len(v)}\n\ndef transform(df, params, state):\n    return [{**r, 'centred': r['height'] - state['mean']} for r in df]\n",
  }),
  def({ id: "user-double", trainingOnly: true, code: "def transform(df):\n    return df + df\n" }),
  def({ id: "user-lookup", twoInputs: true, code: "def transform(df, other, params):\n    names = {r['group']: r['name'] for r in other}\n    return [{**r, 'group_name': names.get(r['group'])} for r in df]\n" }),
  def({ id: "user-check", code: "def transform(df):\n    return {'rows': df, 'notes': ['too tall'], 'passed': all(r['height'] < 175 for r in df)}\n" }),
  def({ id: "user-js", language: "javascript", code: "function transform(df) { return df; }" }),
];

const table = (): DataFrame =>
  dfFromRecords([
    { id: 1, height: 150, group: "a", split: "train" },
    { id: 2, height: 160, group: "b", split: "train" },
    { id: 3, height: 170, group: "a", split: "val" },
    { id: 4, height: 190, group: "b", split: "test" },
  ]);
const lookup = (): DataFrame => dfFromRecords([{ group: "a", name: "Alpha" }, { group: "b", name: "Beta" }]);

const src = (id: string): PrepFlowNode => ({ id, type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: id, datasetName: id } }) as PrepFlowNode;
const stepNode = (id: string, transformId: string, params: Record<string, unknown> = {}): PrepFlowNode => ({ id, type: "default", position: { x: 1, y: 0 }, data: { kind: "step", transformId, params, enabled: true, status: "configured" } }) as PrepFlowNode;
const edge = (source: string, target: string, targetHandle?: string): Edge => ({ id: `${source}-${target}`, source, target, ...(targetHandle ? { targetHandle } : {}) });

/** The table a step gives in the Studio, and the one the exported script gives. */
async function both(nodes: PrepFlowNode[], edges: Edge[], sources: Record<string, DataFrame>, node: string) {
  const results: Record<string, NodeResult> = Object.fromEntries(Object.entries(sources).map(([id, df]) => [id, { status: "ok", df, log: [] } as NodeResult]));
  await runGraph(nodes, edges, results, { onNodeResult: (id, r) => void (results[id] = r), onNodeStatus: () => {} });
  const studio = results[node];

  const script = generatePrepFlowPython(nodes, edges, results, []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-custom-"));
  fs.writeFileSync(path.join(dir, "run.py"), `${script.executionPreamble}\n${script.code}`, "utf-8");
  let output = "";
  let failure = "";
  try {
    output = execFileSync("python", ["-I", "-X", "utf8", "run.py"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });
  } catch (error) {
    failure = String((error as { stderr?: string }).stderr ?? error);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  const text = output.split(MARKER)[1]?.trim().split(/\s/)[0];
  const payload = text ? (JSON.parse(Buffer.from(text, "base64").toString("utf8")) as Record<string, { records: Record<string, unknown>[] }>) : null;
  return { studio, python: payload?.[node]?.records ?? null, failure, script };
}

describe.skipIf(!ENABLED)("steps a person wrote, exported to Python", { timeout: 120_000 }, () => {
  beforeAll(() => {
    setCustomSourceRunner(realRunner);
    registerCustomSteps(steps);
  });
  afterAll(() => {
    setCustomSourceRunner(null);
    registerCustomSteps([]);
  });

  it("a step that adds a column gives the same table", async () => {
    const { studio, python, failure } = await both([src("a"), stepNode("s", "user-scale", { factor: 2 })], [edge("a", "s")], { a: table() }, "s");
    expect(failure.trim().split(/\r?\n/).slice(-6).join(" | ")).toBe("");
    expect(studio.status).toBe("ok");
    if (studio.status === "ok") expect(python).toEqual(dfToRecords(studio.df));
    expect(python?.map((r) => r.scaled)).toEqual([300, 320, 340, 380]);
  });

  it("a step that learns learns from the training rows only, and is applied to every row", async () => {
    const { studio, python, failure } = await both([src("a"), stepNode("s", "user-centre")], [edge("a", "s")], { a: table() }, "s");
    expect(failure.trim().split(/\r?\n/).slice(-6).join(" | ")).toBe("");
    expect(studio.status).toBe("ok");
    if (studio.status === "ok") expect(python).toEqual(dfToRecords(studio.df));
    // The mean of the two training rows (155), not of all four.
    expect(python?.map((r) => r.centred)).toEqual([-5, 5, 15, 35]);
  });

  it("a training-only step works on the training rows and leaves the others as they were", async () => {
    const { studio, python, failure } = await both([src("a"), stepNode("s", "user-double")], [edge("a", "s")], { a: table() }, "s");
    expect(failure.trim().split(/\r?\n/).slice(-6).join(" | ")).toBe("");
    expect(studio.status).toBe("ok");
    if (studio.status === "ok") {
      const inStudio = dfToRecords(studio.df);
      expect(python).toHaveLength(inStudio.length);
      expect(python?.map((r) => r.id).sort()).toEqual(inStudio.map((r) => r.id).sort());
    }
    expect(python).toHaveLength(6);
  });

  it("a step that takes two tables gets the second as `other`", async () => {
    const nodes = [src("a"), src("b"), stepNode("s", "user-lookup")];
    const { studio, python, failure } = await both(nodes, [edge("a", "s", "0"), edge("b", "s", "1")], { a: table(), b: lookup() }, "s");
    expect(failure.trim().split(/\r?\n/).slice(-6).join(" | ")).toBe("");
    expect(studio.status).toBe("ok");
    if (studio.status === "ok") expect(python).toEqual(dfToRecords(studio.df));
    expect(python?.map((r) => r.group_name)).toEqual(["Alpha", "Beta", "Alpha", "Beta"]);
  });

  it("a check that fails stops the run in both, with its reason", async () => {
    const { studio, python, failure } = await both([src("a"), stepNode("s", "user-check")], [edge("a", "s")], { a: table() }, "s");
    expect(studio.status).toBe("error");
    if (studio.status === "error") expect(studio.error).toMatch(/too tall/);
    expect(python).toBeNull();
    expect(failure).toMatch(/too tall/);
  });

  it("a step written in JavaScript is named as unsupported rather than silently dropped", async () => {
    const results: Record<string, NodeResult> = { a: { status: "ok", df: table(), log: [] } };
    const script = generatePrepFlowPython([src("a"), stepNode("s", "user-js")], [edge("a", "s")], results, []);
    expect(script.unsupportedTransformIds).toEqual(["user-js"]);
  });
});
