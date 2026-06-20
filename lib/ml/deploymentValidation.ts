import * as tf from "@tensorflow/tfjs";
import type { DeployedModelKind } from "./inferencePipeline";

export interface ValidationResult {
  ok: boolean;
  message: string;
  sampleOutput?: unknown;
}

function canonicalSampleInput(task: string): unknown {
  if (task.startsWith("image") || task === "object-detection") {
    // 1x1 transparent PNG — a trivial, always-decodable image input.
    return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  }
  if (task.startsWith("audio")) {
    return new Float32Array(16000); // 1s of silence at 16kHz
  }
  return "test";
}

async function validateTFJSDeployment(
  deployed: Extract<DeployedModelKind, { kind: "dlway-tfjs" }>,
): Promise<ValidationResult> {
  const { artifact, model } = deployed;
  const shape = artifact.inputShape.length > 0 ? artifact.inputShape : [1];

  try {
    const sample = tf.zeros([1, ...shape]);
    let output: tf.Tensor | tf.Tensor[];
    try {
      output = tf.tidy(() => model.predict(sample)) as tf.Tensor | tf.Tensor[];
    } finally {
      sample.dispose();
    }
    const tensor = Array.isArray(output) ? output[0] : output;
    const data = Array.from(await tensor.data());
    (Array.isArray(output) ? output : [output]).forEach((o) => o.dispose());

    if (data.some((v) => !Number.isFinite(v))) {
      return { ok: false, message: "Model produced NaN/Infinity on a sample input.", sampleOutput: data };
    }

    switch (artifact.modality.output) {
      case "classification": {
        const expectedLen = artifact.classNames?.length;
        if (expectedLen && data.length !== expectedLen) {
          return {
            ok: false,
            message: `Expected ${expectedLen} class scores (matching classNames), got ${data.length}.`,
            sampleOutput: data,
          };
        }
        const sum = data.reduce((a, b) => a + b, 0);
        if (sum < 0.5 || sum > 1.5) {
          return {
            ok: false,
            message: `Classification output doesn't look like a probability distribution (sums to ${sum.toFixed(3)}).`,
            sampleOutput: data,
          };
        }
        return { ok: true, message: `Produces ${data.length} class score(s) summing to ~1.`, sampleOutput: data };
      }
      case "regression":
        return data.length === 1
          ? { ok: true, message: `Produces a single finite value (${data[0].toFixed(4)} on a zero input).`, sampleOutput: data }
          : { ok: false, message: `Expected a single regression value, got ${data.length}.`, sampleOutput: data };
      case "text":
      case "image":
      case "unknown":
      default:
        return data.length > 0
          ? { ok: true, message: `Produces a finite, non-empty output (${data.length} value(s)).`, sampleOutput: data.slice(0, 8) }
          : { ok: false, message: "Model produced an empty output." };
    }
  } catch (e) {
    return { ok: false, message: `Validation failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function validateHFDeployment(
  deployed: Extract<DeployedModelKind, { kind: "huggingface" }>,
): Promise<ValidationResult> {
  try {
    const canned = canonicalSampleInput(deployed.selection.task);
    const result = await deployed.pipeline(canned);
    const isEmpty = result == null || (Array.isArray(result) && result.length === 0);
    return isEmpty
      ? { ok: false, message: "Pipeline returned an empty result for a sample input." }
      : { ok: true, message: "Pipeline ran successfully on a sample input.", sampleOutput: result };
  } catch (e) {
    return { ok: false, message: `Validation failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Runs a synthetic/canned sample input through a deployment and sanity-checks
 * the shape of its output before the deployment is marked "live". This
 * intentionally only checks shape/finite-ness, not semantic correctness — a
 * model legitimately producing low-confidence output on a synthetic zero
 * tensor isn't broken, so the check stays loose to avoid false negatives.
 */
export async function validateDeployment(deployed: DeployedModelKind): Promise<ValidationResult> {
  return deployed.kind === "huggingface"
    ? validateHFDeployment(deployed)
    : validateTFJSDeployment(deployed);
}
