import * as tf from "@tensorflow/tfjs";
import type { ModelArtifactFile } from "./modelArtifact";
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
  switch (input.type) {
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
      throw new Error(`This model doesn't support "${input.type}" input — it expects ${artifact.modality.input}.`);
  }

  let output: tf.Tensor | tf.Tensor[];
  try {
    output = tf.tidy(() => model.predict(inputTensor)) as tf.Tensor | tf.Tensor[];
  } finally {
    inputTensor.dispose();
  }

  const formatted = await formatModelOutput(output, artifact.modality.output, {
    classNames: artifact.classNames,
  });
  (Array.isArray(output) ? output : [output]).forEach((o) => o.dispose());

  return { raw: formatted.raw, display: formatted };
}
