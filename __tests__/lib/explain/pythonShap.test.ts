import { describe, it, expect } from "vitest";
import { explainWithPythonShap, explanationFromKernel, listKernelObjects, PYTHON_SHAP_CODE } from "../../../lib/ml/explain/pythonShap";
import type { PythonRunOptions, PythonSessionLike } from "../../../lib/ml/tune/pythonSession";

/** A session that records what it was asked and answers from a script. */
function fakeSession(answer: (code: string, options: PythonRunOptions) => unknown) {
  const calls: { kind: "install" | "run"; code?: string; packages?: string[]; options?: PythonRunOptions }[] = [];
  const session: PythonSessionLike = {
    async start() {},
    async install(packages) {
      calls.push({ kind: "install", packages });
    },
    async run(code, options = {}) {
      calls.push({ kind: "run", code, options });
      return answer(code, options);
    },
    terminate() {},
  };
  return { session, calls };
}

const result = (over: Record<string, unknown> = {}) => ({
  features: ["tenure", "charges"],
  base: 0.3,
  rows: [
    { source: 4, values: [10, "x"], shap: [0.2, -0.1], prediction: 0.4 },
    { source: 9, values: [null, 5.5], shap: [0.05, 0.05], prediction: 0.4 },
  ],
  explainer: "TreeExplainer",
  positiveClass: "Yes",
  background: 12,
  how: "clusters",
  note: "",
  version: "0.46.0",
  ...over,
});

describe("Python shap on a kernel", () => {
  it("lists what the kernel has", async () => {
    const { session } = fakeSession(() => ({ models: [{ name: "forest", type: "RandomForestClassifier", features: ["a"], classes: ["No", "Yes"] }], frames: [{ name: "X", rows: 5, columns: ["a"] }], shapVersion: null }));
    expect(await listKernelObjects(session)).toEqual({ models: [{ name: "forest", type: "RandomForestClassifier", features: ["a"], classes: ["No", "Yes"] }], frames: [{ name: "X", rows: 5, columns: ["a"] }], shapVersion: null });
    expect(await listKernelObjects(fakeSession(() => undefined).session)).toEqual({ models: [], frames: [], shapVersion: null });
  });

  it("installs shap first, hands the names over as data (never in the code), and shows the answer as an explanation", async () => {
    const { session, calls } = fakeSession(() => result());
    const out = await explainWithPythonShap(session, { model: "forest", frame: "X", rows: 40, background: 15, positiveClass: "Yes", seed: 3, leaveOut: "Churn" });
    expect(calls.map((c) => c.kind)).toEqual(["install", "run"]);
    expect(calls[0].packages).toEqual(["shap"]);
    expect(calls[1].code).toBe(PYTHON_SHAP_CODE);
    expect(calls[1].code).not.toContain("forest");
    expect(calls[1].options).toMatchObject({ dataInName: "_args", captureVar: "_result", dataIn: { model: "forest", frame: "X", leaveOut: "Churn", rows: 40, background: 15, positiveClass: "Yes", seed: 3 } });
    expect(out).toMatchObject({ method: "python-shap", exact: true, features: ["tenure", "charges"], baseValue: 0.3 });
    expect(out.target).toMatchObject({ scale: "value", positiveClass: "Yes" });
    expect(out.target.label).toMatch(/forest as the shap library gives it, for Yes/);
    expect(out.rows.map((r) => r.prediction)).toEqual([0.4, 0.4]);
    expect(out.rows[0].index).toBe(0);
    // The kernel's rows have no place among DLWAY's rows, so a row outside the sample cannot be asked for.
    expect(out.rows.every((r) => r.source === undefined)).toBe(true);
    expect(out.settings).toMatchObject({ rowsExplained: 2, backgroundRows: 12, backgroundClusters: 12, seed: 3 });
    expect(out.settings.note).toMatch(/Python shap library 0\.46\.0 \(TreeExplainer\) on the connected kernel/);
  });

  it("calls an estimating explainer an estimate, and says when the background was only a sample", () => {
    const kernel = explanationFromKernel(result({ explainer: "PermutationExplainer", how: "sample", note: "The background rows are a random sample: clustering them failed (x)." }) as never, { seed: 1, model: "m" });
    expect(kernel.exact).toBe(false);
    expect(kernel.settings.backgroundClusters).toBeUndefined();
    expect(kernel.settings.note).toMatch(/random sample/);
  });

  it("refuses names that are not Python variables, before asking the kernel anything", async () => {
    const { session, calls } = fakeSession(() => result());
    await expect(explainWithPythonShap(session, { model: "forest; import os", frame: "X", rows: 5, background: 5, seed: 1 })).rejects.toThrow(/not the name of a Python variable/);
    await expect(explainWithPythonShap(session, { model: "forest", frame: "X['a']", rows: 5, background: 5, seed: 1 })).rejects.toThrow(/not the name of a Python variable/);
    expect(calls).toEqual([]);
  });

  it("says so when the kernel sends back nothing", async () => {
    const { session } = fakeSession(() => undefined);
    await expect(explainWithPythonShap(session, { model: "m", frame: "X", rows: 5, background: 5, seed: 1 })).rejects.toThrow(/no explanation/);
  });
});
