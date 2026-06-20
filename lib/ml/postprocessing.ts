import * as tf from "@tensorflow/tfjs";
import type { ModalityOutput } from "./modelArtifact";

export interface ClassificationResult {
  label: string;
  score: number;
}

export interface FormattedResult {
  kind: ModalityOutput;
  classification?: ClassificationResult[];
  regression?: number;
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

/** Turns a dlway-tfjs model's raw output tensor into a display-ready result, based on its detected output modality. */
export async function formatModelOutput(
  output: tf.Tensor | tf.Tensor[],
  outputKind: ModalityOutput,
  opts: { classNames?: string[] } = {},
): Promise<FormattedResult> {
  const tensor = Array.isArray(output) ? output[0] : output;

  switch (outputKind) {
    case "classification": {
      const scores = Array.from(await tensor.data());
      const labels =
        opts.classNames && opts.classNames.length === scores.length
          ? opts.classNames
          : scores.map((_, i) => `class_${i}`);
      const classification = labels
        .map((label, i) => ({ label, score: scores[i] }))
        .sort((a, b) => b.score - a.score);
      return { kind: outputKind, classification, raw: scores };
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
