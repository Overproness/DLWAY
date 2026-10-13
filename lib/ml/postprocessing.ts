import * as tf from "@tensorflow/tfjs";
import type { ModalityOutput, ModelHeadInfo } from "./modelArtifact";
import { classificationScores, formatHeadResult, type ClassificationResult, type HeadResult } from "./decodeOutputs";

export type { ClassificationResult, HeadResult };

export interface FormattedResult {
  kind: ModalityOutput;
  classification?: ClassificationResult[];
  regression?: number;
  /** One result per output, for a model that has several. */
  heads?: HeadResult[];
  text?: string;
  imageDataUrl?: string;
  raw: unknown;
}

function toRank3(tensor: tf.Tensor): tf.Tensor3D {
  if (tensor.rank === 3) return tensor as tf.Tensor3D;
  if (tensor.rank === 4) return tensor.squeeze([0]) as tf.Tensor3D;
  if (tensor.rank === 2) return tensor.expandDims(2) as unknown as tf.Tensor3D;
  throw new Error(`Cannot render a rank-${tensor.rank} tensor as an image`);
}

async function tensorToImageDataUrl(tensor: tf.Tensor): Promise<string> {
  const rank3 = toRank3(tensor);
  const [h, w] = rank3.shape;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  await tf.browser.toPixels(rank3, canvas);
  return canvas.toDataURL();
}

/** Turns a dlway-tfjs model's raw output tensor(s) into a display-ready result, based on its detected output modality. */
export async function formatModelOutput(
  output: tf.Tensor | tf.Tensor[],
  outputKind: ModalityOutput,
  opts: { classNames?: string[]; heads?: ModelHeadInfo[] } = {},
): Promise<FormattedResult> {
  const outputs = Array.isArray(output) ? output : [output];
  const heads = opts.heads ?? [];

  // A model with several outputs: each is read by its own head, never just the first.
  if (heads.length > 1) {
    if (outputs.length !== heads.length) {
      throw new Error(`The model returned ${outputs.length} output${outputs.length === 1 ? "" : "s"}, but its record lists ${heads.length}.`);
    }
    const rows = await Promise.all(outputs.map(async (t) => Array.from(await t.data())));
    return { kind: outputKind, heads: heads.map((head, i) => formatHeadResult(head, rows[i])), raw: rows };
  }

  const tensor = outputs[0];
  switch (outputKind) {
    case "classification": {
      const scores = Array.from(await tensor.data());
      return { kind: outputKind, classification: classificationScores(scores, opts.classNames), raw: scores };
    }
    case "regression": {
      const data = Array.from(await tensor.data());
      return { kind: outputKind, regression: data[0] ?? 0, raw: data };
    }
    case "text": {
      // No invertible vocabulary exists for the hashing tokenizer (see
      // textPreprocess.ts) — show the raw predicted token ids rather than
      // fabricating decoded words.
      const ids = Array.from(await tensor.data());
      const preview = ids.slice(0, 32).map((v) => Math.round(v));
      return {
        kind: outputKind,
        text: `Token IDs (no vocabulary available to decode): ${preview.join(", ")}${ids.length > 32 ? "…" : ""}`,
        raw: ids,
      };
    }
    case "image": {
      const imageDataUrl = await tensorToImageDataUrl(tensor);
      return { kind: outputKind, imageDataUrl, raw: null };
    }
    case "unknown":
    default: {
      const data = Array.from(await tensor.data());
      return { kind: "unknown", raw: data };
    }
  }
}
