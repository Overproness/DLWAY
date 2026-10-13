// The one check engine: what must be true of a built bundle before it is published or handed on. It replaces the two checks that
// grew up apart (the Deployment view's and the pipeline step's), which disagreed about a binary model.
//
// Every check runs against the bundle's own files, through the runtime that ships in them, so a pass means that this bundle, as
// built, loads and answers; not merely that the model it was made from did.

import type { BuiltBundle } from "../bundle/build";
import { asMemoryFiles } from "../bundle/files";
import { zeroShape } from "../bundle/tests";
import { memorySource } from "../runtime/files";
import { loadModel, type LoadedModel } from "../runtime/model";
import type { Tf } from "../runtime/prep";
import type { Finding, SignatureOutput } from "../signature/types";

export type CheckStatus = "passed" | "failed" | "warning" | "skipped";

export interface CheckResult {
  id: "signature" | "loads" | "outputs" | "tests";
  label: string;
  status: CheckStatus;
  message: string;
  /** A failed blocking check stops a build being published. */
  blocking: boolean;
}

export interface CheckReport {
  results: CheckResult[];
  /** True when no blocking check failed. */
  ok: boolean;
  /** One sentence: what passed, or what stopped it. */
  summary: string;
}

/** Whether one output's row of numbers is what the signature says it should be, and a sentence about it. */
export function judgeOutputRow(output: SignatureOutput, row: number[]): { ok: boolean; message: string } {
  const name = output.name;
  if (row.length === 0) return { ok: false, message: `"${name}" returned nothing.` };
  if (row.some((v) => !Number.isFinite(v))) return { ok: false, message: `"${name}" produced NaN or Infinity for the check input.` };

  switch (output.kind) {
    case "binary":
      if (row.length !== 1) return { ok: false, message: `"${name}" should be a single probability, but the model returned ${row.length} numbers.` };
      return row[0] >= 0 && row[0] <= 1
        ? { ok: true, message: `"${name}" gives a probability (${row[0].toFixed(3)} for the check input).` }
        : { ok: false, message: `"${name}" should be a probability between 0 and 1, but the model returned ${row[0]}.` };
    case "classes": {
      const expected = output.labels.length;
      if (!(row.length === expected || (expected === 2 && row.length === 1))) {
        return { ok: false, message: `"${name}" should have ${expected} class scores, but the model returned ${row.length}.` };
      }
      if (row.length === 1) return { ok: true, message: `"${name}" gives a probability.` };
      if (output.form === "logits") return { ok: true, message: `"${name}" gives ${row.length} class scores.` };
      if (output.form === "sigmoid") {
        return row.every((v) => v >= 0 && v <= 1) ? { ok: true, message: `"${name}" gives ${row.length} probabilities.` } : { ok: false, message: `"${name}" should be probabilities between 0 and 1.` };
      }
      const sum = row.reduce((a, b) => a + b, 0);
      return sum >= 0.5 && sum <= 1.5
        ? { ok: true, message: `"${name}" gives ${row.length} class scores summing to ${sum.toFixed(3)}.` }
        : { ok: false, message: `"${name}" should be a probability distribution, but its scores sum to ${sum.toFixed(3)}.` };
    }
    case "number":
      return row.length === 1
        ? { ok: true, message: `"${name}" gives one number (${row[0].toFixed(4)} for the check input).` }
        : { ok: false, message: `"${name}" should be one number, but the model returned ${row.length}. A model that predicts several numbers needs one output for each.` };
    default:
      return { ok: true, message: `"${name}" gives ${row.length} value${row.length === 1 ? "" : "s"}.` };
  }
}

const result = (id: CheckResult["id"], label: string, status: CheckStatus, message: string, blocking = true): CheckResult => ({ id, label, status, message, blocking });

function summarize(results: CheckResult[]): string {
  const stopped = results.find((r) => r.blocking && r.status === "failed");
  if (stopped) return `${stopped.label}: ${stopped.message}`;
  const passed = results.filter((r) => r.status === "passed").length;
  const skipped = results.filter((r) => r.status === "skipped").length;
  return `${passed} check${passed === 1 ? "" : "s"} passed${skipped ? `, ${skipped} skipped` : ""}.`;
}

export interface CheckInput {
  bundle: BuiltBundle;
  tf: Tf;
  /** What `resolveSignature` found: blocking findings fail the first check, warnings are shown. */
  findings: Finding[];
}

/** Runs every check on a built bundle. Never throws: a check that cannot run is a failed check, with the reason. */
export async function runChecks({ bundle, tf, findings }: CheckInput): Promise<CheckReport> {
  const results: CheckResult[] = [];

  // 1. The signature: nothing the model takes or gives is unknown.
  const blocking = findings.filter((f) => f.severity === "blocking");
  const warnings = findings.filter((f) => f.severity === "warning");
  if (blocking.length > 0) results.push(result("signature", "Inputs and outputs", "failed", blocking.map((f) => f.message).join(" ")));
  else if (warnings.length > 0) results.push(result("signature", "Inputs and outputs", "warning", warnings.map((f) => f.message).join(" "), false));
  else results.push(result("signature", "Inputs and outputs", "passed", "What the model takes and gives is known."));

  // 2. It loads, in the runtime that ships, from the bundle's own files.
  let model: LoadedModel | null = null;
  try {
    model = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
    results.push(result("loads", "Loads in the runtime", "passed", `Loaded ${model.parameterCount.toLocaleString()} parameters from the bundle's files.`));
  } catch (error) {
    results.push(result("loads", "Loads in the runtime", "failed", `The bundle's model did not load: ${error instanceof Error ? error.message : String(error)}`));
  }
  if (!model) {
    results.push(result("outputs", "Answers in the right form", "skipped", "The model did not load."), result("tests", "Reproduces the Studio's answers", "skipped", "The model did not load."));
    return { results, ok: false, summary: summarize(results) };
  }

  try {
    const { signature } = model;
    // 3. Every output is finite and the shape the signature says. All-zero input exists for every kind of model.
    if (signature.input.kind === "audio") {
      results.push(result("outputs", "Answers in the right form", "skipped", "Audio input cannot be checked yet."));
    } else {
      const rows = await model.predictZeros(zeroShape(signature.input));
      if (rows.length !== signature.outputs.length) {
        results.push(result("outputs", "Answers in the right form", "failed", `The model returned ${rows.length} output${rows.length === 1 ? "" : "s"}, but its signature lists ${signature.outputs.length}.`));
      } else {
        const judged = signature.outputs.map((output, i) => judgeOutputRow(output, rows[i]));
        const failed = judged.filter((j) => !j.ok);
        results.push(failed.length > 0 ? result("outputs", "Answers in the right form", "failed", failed.map((j) => j.message).join(" ")) : result("outputs", "Answers in the right form", "passed", judged.map((j) => j.message).join(" ")));
      }
    }

    // 4. The bundle's own sample inputs give the answers the Studio got.
    const report = await model.runTests();
    if (report.skipped) results.push(result("tests", "Reproduces the Studio's answers", "skipped", "The bundle carries no sample inputs."));
    else if (report.failures.length > 0) {
      const first = report.failures[0];
      results.push(result("tests", "Reproduces the Studio's answers", "failed", `${report.failures.length} of ${report.total} sample inputs gave different answers. First: "${first.label}"${first.message ? ` (${first.message})` : first.worstDifference === Infinity ? "" : `, off by ${first.worstDifference.toPrecision(2)}`}.`));
    } else {
      results.push(result("tests", "Reproduces the Studio's answers", "passed", `All ${report.total} sample inputs gave the answers the Studio got.`));
    }
  } catch (error) {
    results.push(result("outputs", "Answers in the right form", "failed", `The check could not run the model: ${error instanceof Error ? error.message : String(error)}`));
  } finally {
    model.dispose();
  }

  return { results, ok: !results.some((r) => r.blocking && r.status === "failed"), summary: summarize(results) };
}
