import * as tf from "@tensorflow/tfjs";
import type { ModelArtifactFile, ModelEncoderRef } from "./modelArtifact";
import { loadEncoder, type EmbedOptions } from "./encoders";
import type { HFModelSelection, HFPipeline } from "./huggingFacePipeline";
import { runHFInference } from "./huggingFacePipeline";
import { preprocessImage } from "./preprocessing/imagePreprocess";
import { preprocessText, DEFAULT_TEXT_TOKENIZER } from "./preprocessing/textPreprocess";
import { preprocessTabular } from "./preprocessing/tabularPreprocess";
import { formatModelOutput, type FormattedResult } from "./postprocessing";
import { applyPrepFlow } from "./preprocessing/inferencePipelineAdapter";

// Unifying abstraction both deployment kinds funnel through — keeps
// Deployment.tsx's UI agnostic to which runtime is actually behind a
// deployment. dlway-tfjs loads a model this app trained itself (real
// pre/post-processing below); huggingface wraps a pretrained transformers.js
// pipeline, which already knows how to pre/post-process for its own task.
export type DeployedModelKind =
  | { kind: "dlway-tfjs"; artifact: ModelArtifactFile; model: tf.LayersModel }
  | { kind: "huggingface"; selection: HFModelSelection; pipeline: HFPipeline };

export type ModalityInputValue =
  | { type: "image"; file: File }
  | { type: "text"; text: string }
  | { type: "tabular"; values: Record<string, number> }
  | { type: "audio"; file: File };

export interface InferenceResult {
  raw: unknown;
  display: FormattedResult | { kind: "huggingface"; value: unknown };
}

/** The vector a head reads for one input: the encoder the model was trained on, run with the settings it was trained with, on this
 *  input alone (a quantized encoder's vector depends on its batch, and training embedded one input at a time for that reason). */
export async function encodeForHead(ref: ModelEncoderRef, input: ModalityInputValue, options: EmbedOptions = {}): Promise<tf.Tensor> {
  const what = ref.kind === "text" ? "text" : "a picture";
  if (input.type !== ref.kind) throw new Error(`This model reads ${what} through ${ref.modelId}; it was given ${input.type} input.`);
  const encoder = await loadEncoder(ref);
  if (encoder.ref.dimension !== ref.dimension) throw new Error(`The encoder ${ref.modelId} now answers with ${encoder.ref.dimension} numbers, and this model was trained on ${ref.dimension}. It cannot be used.`);
  const vector = await encoder.embed([input.type === "text" ? input.text : input.file], options);
  return tf.tensor2d(vector, [1, ref.dimension]);
}

export async function runInference(
  deployed: DeployedModelKind,
  input: ModalityInputValue,
): Promise<InferenceResult> {
  if (deployed.kind === "huggingface") {
    // transformers.js's documented usage is "give it a URL" — its internal
    // image/audio loaders fetch + decode (including audio resampling)
    // themselves, and `fetch()` happily reads object URLs in-browser.
    if (input.type === "image" || input.type === "audio") {
      const url = URL.createObjectURL(input.file);
      try {
        const raw = await runHFInference(deployed.pipeline, url);
        return { raw, display: { kind: "huggingface", value: raw } };
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    const hfInput = input.type === "text" ? input.text : input.values;
    const raw = await runHFInference(deployed.pipeline, hfInput);
    return { raw, display: { kind: "huggingface", value: raw } };
  }

  const { artifact, model } = deployed;
  let inputTensor: tf.Tensor;
  // A head on an encoder reads the encoder's vector of the input, not the input.
  if (artifact.encoder) {
    inputTensor = await encodeForHead(artifact.encoder, input);
  } else switch (input.type) {
    case "image":
      inputTensor = await preprocessImage(input.file, artifact.inputShape);
      break;
    case "text":
      inputTensor = preprocessText(
        input.text,
        artifact.inputShape,
        artifact.tokenizer ?? DEFAULT_TEXT_TOKENIZER,
      );
      break;
    case "tabular": {
      let tabularValues: Record<string, number> = input.values;
      if (artifact.prepFlow) {
        const processed = await applyPrepFlow(artifact.prepFlow, input.values as Record<string, unknown>);
        tabularValues = Object.fromEntries(
          Object.entries(processed).map(([k, v]) => [k, v != null ? Number(v) : 0])
        );
      }
      inputTensor = preprocessTabular(tabularValues, artifact.inputShape, artifact.featureNames);
      break;
    }
    default:
      throw new Error(`This model doesn't support "${input.type}" input, it expects ${artifact.modality.input}.`);
  }

  let output: tf.Tensor | tf.Tensor[];
  try {
    output = tf.tidy(() => model.predict(inputTensor)) as tf.Tensor | tf.Tensor[];
  } finally {
    inputTensor.dispose();
  }

  // Dispose the output tensors whether or not it could be read (a model whose outputs disagree with its record throws).
  try {
    const formatted = await formatModelOutput(output, artifact.modality.output, {
      classNames: artifact.classNames,
      heads: artifact.heads,
    });
    return { raw: formatted.raw, display: formatted };
  } finally {
    (Array.isArray(output) ? output : [output]).forEach((o) => o.dispose());
  }
}
