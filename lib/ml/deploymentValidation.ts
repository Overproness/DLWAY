import * as tf from "@tensorflow/tfjs";
import { encodeForHead, type DeployedModelKind } from "./inferencePipeline";
import { judgeSmokeHeads, judgeSmokeOutput } from "./packageSmokeCheck";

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

/** 1x1 transparent PNG, as bytes. */
const BLANK_PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (ch) => ch.charCodeAt(0));

function canonicalEncoderInput(kind: "text" | "image") {
  return kind === "text" ? ({ type: "text", text: "test" } as const) : ({ type: "image", file: new File([BLANK_PNG], "check.png", { type: "image/png" }) } as const);
}

async function validateTFJSDeployment(
  deployed: Extract<DeployedModelKind, { kind: "dlway-tfjs" }>,
): Promise<ValidationResult> {
  const { artifact, model } = deployed;
  const shape = artifact.inputShape.length > 0 ? artifact.inputShape : [1];

  try {
    // A head on an encoder is checked as the pair it is: the encoder is loaded (downloaded the first time) and reads a sample, so a
    // pass means the whole of it runs, not only the small model.
    const sample = artifact.encoder ? await encodeForHead(artifact.encoder, canonicalEncoderInput(artifact.encoder.kind)) : tf.zeros([1, ...shape]);
    let output: tf.Tensor | tf.Tensor[];
    try {
      output = tf.tidy(() => model.predict(sample)) as tf.Tensor | tf.Tensor[];
    } finally {
      sample.dispose();
    }
    const outputs = Array.isArray(output) ? output : [output];
    let rows: number[][];
    try {
      rows = await Promise.all(outputs.map(async (t) => Array.from(await t.data())));
    } finally {
      outputs.forEach((o) => o.dispose());
    }

    // The same judging the pipeline's package step does, so a model that passes in one place passes in the other
    // (one sigmoid unit is a binary model, and every output of a multi-output model is held to its own task).
    const heads = artifact.heads ?? [];
    if (heads.length > 1 && rows.length !== heads.length) {
      return {
        ok: false,
        message: `The model returned ${rows.length} output${rows.length === 1 ? "" : "s"}, but its record lists ${heads.length}.`,
        sampleOutput: rows.map((row) => row.slice(0, 8)),
      };
    }
    const judged = heads.length > 1 ? judgeSmokeHeads(heads, rows) : judgeSmokeOutput(artifact, rows[0] ?? []);
    return { ok: judged.status !== "failed", message: judged.message, sampleOutput: judged.sample };
  } catch (e) {
    return { ok: false, message: `The check failed: ${e instanceof Error ? e.message : String(e)}` };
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
    return { ok: false, message: `The check failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Runs a synthetic/canned sample input through a model and sanity-checks the shape of its output. A pass means
 * the model loads and answers in the form its record says; it does not mean the model has been published
 * anywhere. This intentionally only checks shape and finiteness, not semantic correctness — a model
 * legitimately producing low-confidence output on a synthetic zero tensor isn't broken, so the check stays
 * loose to avoid false negatives.
 */
export async function validateDeployment(deployed: DeployedModelKind): Promise<ValidationResult> {
  return deployed.kind === "huggingface"
    ? validateHFDeployment(deployed)
    : validateTFJSDeployment(deployed);
}
