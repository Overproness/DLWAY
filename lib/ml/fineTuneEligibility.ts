// Decides whether fine-tuning a given base model can run live in the browser
// (real TF.js backprop, real epoch-by-epoch metrics) or has to fall back to a
// downloadable Python script (transformers + PEFT/LoRA) the user runs
// elsewhere. See components/studio/FineTune.tsx for where this gates the UI.
//
// Scoped deliberately narrow for v1: only the user's own previously-trained
// project models (tabular modality) qualify for the in-browser path. A
// Hugging Face Hub selection is virtually always a general transformer with
// no official TF.js port and no backprop path in-browser (no PyTorch/WASM-GPU
// autograd) — those always get the script-gen path. Image/text project
// models are also routed to script-gen for now: reconstructing a correct
// input pipeline (image resize/tokenization) for an arbitrary saved model is
// out of scope until there's a concrete model to test it against.

import type { ModelRegistryEntry } from "./modelRegistry";
import type { HFModelSelection } from "./huggingFacePipeline";

export type FineTuneBaseModel =
  | { source: "project"; entry: ModelRegistryEntry }
  | { source: "huggingface"; selection: HFModelSelection };

export interface FineTuneEligibility {
  path: "in-browser-tfjs" | "script-gen";
  reason: string;
}

export function resolveFineTunePath(base: FineTuneBaseModel): FineTuneEligibility {
  if (base.source === "huggingface") {
    return {
      path: "script-gen",
      reason:
        "Hugging Face transformer models can't run real backprop in the browser (no PyTorch or WASM-GPU autograd here) — DLWAY generates a ready-to-run Python fine-tuning script (transformers + PEFT/LoRA) instead.",
    };
  }
  if (base.entry.modality.input !== "tabular") {
    return {
      path: "script-gen",
      reason: `In-browser fine-tuning currently supports tabular models only (this model's input is "${base.entry.modality.input}") — generates a Python script instead.`,
    };
  }
  return {
    path: "in-browser-tfjs",
    reason: "A tabular model you trained in this project — continues training live in your browser with real epoch metrics.",
  };
}
