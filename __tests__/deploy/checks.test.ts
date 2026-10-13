// The one check engine, run on real bundles and on bundles that have been broken in the ways a real one can break.

import { describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { judgeOutputRow, runChecks } from "@/lib/deploy/checks/run";
import { decodeText, jsonFile, type BundleFile } from "@/lib/deploy/bundle/files";
import type { BundleTestFile } from "@/lib/deploy/bundle/manifest";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import type { SignatureOutput } from "@/lib/deploy/signature/types";
import { builtBundle, type Kind } from "./helpers";

const replace = (files: BundleFile[], path: string, bytes: Uint8Array): BundleFile[] => files.map((f) => (f.path === path ? { ...f, bytes } : f));
const statuses = (report: Awaited<ReturnType<typeof runChecks>>) => report.results.map((r) => `${r.id}:${r.status}`);

describe("a sound bundle", () => {
  it.each<Kind>(["binary", "softmax", "regression", "multi"])("passes every check: %s", async (kind) => {
    const { artifact, bundle } = await builtBundle(kind);
    const report = await runChecks({ bundle, tf, findings: resolveSignature({ artifact }).findings });
    expect(statuses(report)).toEqual(["signature:passed", "loads:passed", "outputs:passed", "tests:passed"]);
    expect(report.ok).toBe(true);
    expect(report.summary).toBe("4 checks passed.");
  });

  it("says what each check found, by the model's own output names", async () => {
    const { artifact, bundle } = await builtBundle("multi");
    const report = await runChecks({ bundle, tf, findings: resolveSignature({ artifact }).findings });
    const outputs = report.results.find((r) => r.id === "outputs")!;
    expect(outputs.message).toContain('"species" gives 3 class scores summing to');
    expect(outputs.message).toContain('"total" gives one number');
  });

  it("does not leak tensors", async () => {
    const { artifact, bundle } = await builtBundle("multi");
    await runChecks({ bundle, tf, findings: [] });
    const before = tf.memory().numTensors;
    await runChecks({ bundle, tf, findings: resolveSignature({ artifact }).findings });
    expect(tf.memory().numTensors).toBe(before);
  });
});

describe("a bundle that is not sound", () => {
  it("fails the signature check on a blocking finding, and still runs the rest", async () => {
    const { bundle } = await builtBundle("binary");
    const report = await runChecks({ bundle, tf, findings: [{ id: "output-unknown", severity: "blocking", message: "The output is unknown." }] });
    expect(report.results[0]).toMatchObject({ id: "signature", status: "failed", blocking: true, message: "The output is unknown." });
    expect(report.ok).toBe(false);
    expect(report.summary).toBe("Inputs and outputs: The output is unknown.");
    expect(statuses(report).slice(1)).toEqual(["loads:passed", "outputs:passed", "tests:passed"]);
  });

  it("shows a warning without stopping anything", async () => {
    const { bundle } = await builtBundle("binary");
    const report = await runChecks({ bundle, tf, findings: [{ id: "feature-names-missing", severity: "warning", message: "Columns were guessed." }] });
    expect(report.results[0]).toMatchObject({ status: "warning", blocking: false, message: "Columns were guessed." });
    expect(report.ok).toBe(true);
  });

  it("fails when the model does not load, and says the other checks could not run", async () => {
    const { bundle } = await builtBundle("softmax");
    const broken = { ...bundle, files: replace(bundle.files, "model/model.json", new TextEncoder().encode("{ not json")) };
    const report = await runChecks({ bundle: broken, tf, findings: [] });
    expect(statuses(report)).toEqual(["signature:passed", "loads:failed", "outputs:skipped", "tests:skipped"]);
    expect(report.results[1].message).toMatch(/^The bundle's model did not load: /);
    expect(report.ok).toBe(false);
  });

  it("fails when the weights are not the size the model needs", async () => {
    const { bundle } = await builtBundle("softmax");
    const broken = { ...bundle, files: replace(bundle.files, "model/group1-shard1of1.bin", new Uint8Array(7)) };
    const report = await runChecks({ bundle: broken, tf, findings: [] });
    expect(report.results.find((r) => r.id === "loads")!.status).toBe("failed");
  });

  it("fails when the model answers NaN", async () => {
    const { bundle } = await builtBundle("binary");
    const shard = bundle.files.find((f) => f.path === "model/group1-shard1of1.bin")!;
    const nan = new Uint8Array(new Float32Array(shard.bytes.length / 4).fill(Number.NaN).buffer);
    const report = await runChecks({ bundle: { ...bundle, files: replace(bundle.files, shard.path, nan) }, tf, findings: [] });
    expect(report.results.find((r) => r.id === "outputs")).toMatchObject({ status: "failed" });
    expect(report.results.find((r) => r.id === "outputs")!.message).toContain("NaN or Infinity");
    expect(report.ok).toBe(false);
  });

  it("fails when the sample inputs do not give the answers the Studio got, naming the first", async () => {
    const { bundle } = await builtBundle("binary");
    const tests = JSON.parse(decodeText(bundle.files.find((f) => f.path === "tests.json")!)) as BundleTestFile;
    for (const c of tests.cases) c.expected = c.expected.map((row) => row.map((v) => v + 0.3));
    const report = await runChecks({ bundle: { ...bundle, files: replace(bundle.files, "tests.json", jsonFile("tests.json", tests).bytes) }, tf, findings: [] });
    const failed = report.results.find((r) => r.id === "tests")!;
    expect(failed.status).toBe("failed");
    expect(failed.message).toMatch(/^4 of 4 sample inputs gave different answers\. First: "the starting values", off by 0\.30\./);
    expect(report.ok).toBe(false);
  });

  it("skips the sample inputs, saying so, when the bundle carries none", async () => {
    const { bundle } = await builtBundle("binary");
    const manifest = JSON.parse(decodeText(bundle.files.find((f) => f.path === "dlway.json")!));
    delete manifest.tests;
    const report = await runChecks({ bundle: { ...bundle, files: replace(bundle.files, "dlway.json", jsonFile("dlway.json", manifest).bytes) }, tf, findings: [] });
    expect(report.results.find((r) => r.id === "tests")).toMatchObject({ status: "skipped", message: "The bundle carries no sample inputs." });
    expect(report.ok).toBe(true);
  });
});

describe("judging one output's row", () => {
  const binary: SignatureOutput = { kind: "binary", name: "p", labels: ["no", "yes"], threshold: 0.5 };
  const classes = (extra: Partial<Extract<SignatureOutput, { kind: "classes" }>> = {}): SignatureOutput => ({ kind: "classes", name: "p", labels: ["a", "b", "c"], form: "softmax", topK: 5, ...extra });

  it("wants one probability from a binary output, between 0 and 1", () => {
    expect(judgeOutputRow(binary, [0.4]).ok).toBe(true);
    expect(judgeOutputRow(binary, [1.4])).toMatchObject({ ok: false });
    expect(judgeOutputRow(binary, [0.4, 0.6]).message).toContain("should be a single probability");
  });

  it("wants a distribution from a softmax, probabilities from a sigmoid, and anything finite from logits", () => {
    expect(judgeOutputRow(classes(), [0.2, 0.5, 0.3]).ok).toBe(true);
    expect(judgeOutputRow(classes(), [5, 5, 5]).message).toContain("sum to 15.000");
    expect(judgeOutputRow(classes(), [0.5, 0.5]).message).toContain("should have 3 class scores, but the model returned 2");
    expect(judgeOutputRow(classes({ form: "sigmoid" }), [0.9, 0.8, 0.7]).ok).toBe(true);
    expect(judgeOutputRow(classes({ form: "sigmoid" }), [1.9, 0.8, 0.7]).ok).toBe(false);
    expect(judgeOutputRow(classes({ form: "logits" }), [5, -2, 9]).ok).toBe(true);
  });

  it("accepts one unit from a two-class output (a binary model whose layers could not be read)", () => {
    expect(judgeOutputRow(classes({ labels: ["no", "yes"] }), [0.7]).ok).toBe(true);
  });

  it("wants one number from a number output, and refuses empty and non-finite rows for every kind", () => {
    const number: SignatureOutput = { kind: "number", name: "price", decimals: 2 };
    expect(judgeOutputRow(number, [12.5]).ok).toBe(true);
    expect(judgeOutputRow(number, [1, 2]).message).toContain("needs one output for each");
    for (const output of [binary, classes(), number, { kind: "tensor", name: "t" } as SignatureOutput]) {
      expect(judgeOutputRow(output, []).ok).toBe(false);
      expect(judgeOutputRow(output, [Number.NaN]).message).toContain("NaN or Infinity");
      expect(judgeOutputRow(output, [Number.POSITIVE_INFINITY]).ok).toBe(false);
    }
    expect(judgeOutputRow({ kind: "tensor", name: "t" }, [1, 2, 3]).ok).toBe(true);
  });
});
