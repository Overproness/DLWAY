// A classical model trained on data a fitted preparation made (M11 §15, "raw inputs behind fitted preprocessing"): its page asks for the raw columns, the program in the bundle makes
// the model's own columns, and the answer is the one the Studio gives for the prepared row.
import { describe, expect, it } from "vitest";
import "@/lib/ml/preprocessing/transforms";
import { buildClassicalBundle } from "@/lib/deploy/bundle/classical";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { resolveClassicalSignature } from "@/lib/deploy/classical/signature";
import { runChecks } from "@/lib/deploy/checks/run";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import { runProgram } from "@/lib/deploy/runtime/program";
import { encodeRecord, scoreEncodedRows } from "@/lib/ml/classical/score";
import type { ClassicalModelFile } from "@/lib/ml/classical/types";
import { FEATURES, prepared } from "./prepHelpers";
import { runtimeFromDisk } from "./helpers";

/** A logistic regression on the nine prepared features. */
const model: ClassicalModelFile = {
  format: "dlway-classical-model", formatVersion: 1, algorithm: "logistic_regression", task: "classification", name: "churn", seed: 1, targetColumn: "spent", classes: ["low", "high"],
  encoding: { mode: "numeric", headers: FEATURES }, trainRows: 12,
  model: { classes: ["low", "high"], intercept: -0.2, weights: [0.8, 1.1, -0.4, 0.3, -0.6, 0.5, 0.9, 0.05, -0.02], threshold: 0.5 },
};

describe("a classical model behind its preparation", () => {
  it("asks for the raw columns and carries the program", async () => {
    const { lowered } = await prepared();
    const resolved = resolveClassicalSignature(model, undefined, undefined, { lowered });
    const input = resolved.signature.input;
    if (input.kind !== "tabular") throw new Error("a table");
    expect(input.fields.map((f) => f.name)).toEqual(["age", "income", "plan", "member", "joined"]);
    expect(input.prep?.output).toEqual(FEATURES);
    expect(resolved.findings.some((f) => f.id === "raw-inputs")).toBe(true);
    // Asked for the model's own numbers, it is as before.
    const features = resolveClassicalSignature(model, undefined, { inputs: "features" }, { lowered });
    expect(features.signature.input.kind === "tabular" && features.signature.input.fields.map((f) => f.name)).toEqual(FEATURES);
  });

  it("answers in the page what the Studio answers for the prepared row, and its own checks pass", async () => {
    const { lowered } = await prepared();
    const resolved = resolveClassicalSignature(model, undefined, undefined, { lowered });
    const bundle = await buildClassicalBundle({ file: model, signature: resolved.signature, runtime: await runtimeFromDisk() });
    const loaded = await loadModel({ source: memorySource(asMemoryFiles(bundle.files)) });
    try {
      const raw = { age: 40, income: 61000, plan: "pro", member: true, joined: "2021-03-14" };
      const [row] = await loaded.predictRaw(raw);
      const prepared_ = runProgram(lowered.program, raw);
      const expected = scoreEncodedRows(model, [encodeRecord(model.encoding, Object.fromEntries(FEATURES.map((name, i) => [name, prepared_[i]])))]);
      if (expected.task === "regression") throw new Error("a classifier");
      expect(row).toEqual(expected.probabilities[0]);
      // a blank age is filled as in training, where the preparation fills it
      await expect(loaded.predictRaw({ ...raw, age: "" })).resolves.toHaveLength(1);
    } finally {
      loaded.dispose();
    }
    const report = await runChecks({ bundle, findings: resolved.findings });
    expect(report.ok, JSON.stringify(report.results.filter((r) => r.status === "failed"))).toBe(true);
  });
});
