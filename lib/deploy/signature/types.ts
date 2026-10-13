// A model's signature: what a person (or a program) gives it and what comes back, in their terms. It is worked out
// from the model, the run that made it and the data it was trained on (see resolve.ts), reviewed once by a person, and kept
// with the deployment. The form of a web page, the widgets of a Streamlit app and the request format of an API are all
// generated from it, so none of them can disagree about what the model takes.
//
// Plain data with no TF.js and no React: the runtime that ships in a bundle reads the same shape from `dlway.json`.

import type { ModelEncoderRef } from "@/lib/ml/modelArtifact";

export type FieldType = "number" | "integer" | "category" | "boolean" | "text" | "date";

/** One value a person enters for a tabular model. */
export interface SignatureField {
  /** The column the model was trained on. The value is looked up by this name. */
  name: string;
  /** What the person sees. Derived from the name; editable. */
  label: string;
  help?: string;
  unit?: string;
  type: FieldType;
  /** The choices of a category field. */
  options?: string[];
  /** The range seen in training. A value outside it is allowed and flagged. */
  min?: number;
  max?: number;
  /** What the form starts with: the median seen in training. */
  default?: string | number | boolean;
  required: boolean;
}

export type SignatureInput =
  | { kind: "tabular"; fields: SignatureField[] }
  | { kind: "image"; height: number; width: number; channels: 1 | 3 | 4; fit: "stretch" | "cover" | "contain"; scale: "0..1" | "-1..1" }
  | { kind: "text"; maxLength: number; tokenizer: { scheme: string; vocabSize: number } }
  | { kind: "audio"; sampleRate: number; seconds: number }
  /** A head on a pretrained encoder: the encoder runs first, and the head reads the vector it makes of a text or a picture. */
  | { kind: "encoded"; source: "text" | "image"; encoder: ModelEncoderRef }
  /** The fallback for a developer: a raw tensor of this shape. */
  | { kind: "tensor"; shape: number[]; dtype: string };

export type SignatureOutput =
  /** One score per class. `softmax` and `sigmoid` rows are already probabilities; `logits` are made into them. */
  | { kind: "classes"; name: string; labels: string[]; form: "softmax" | "sigmoid" | "logits"; topK: number }
  /** One sigmoid unit: the probability of the second label. */
  | { kind: "binary"; name: string; labels: [string, string]; threshold: number }
  | { kind: "number"; name: string; unit?: string; decimals: number }
  | { kind: "image" | "text" | "tensor"; name: string };

export interface ModelSignature {
  /** Bumped when the shape of a signature changes, so a bundle says which it carries. */
  version: 1;
  input: SignatureInput;
  /** One per output, in the model's order. */
  outputs: SignatureOutput[];
}

/** What stands between a model and a deployment, or is worth knowing about it. */
export interface Finding {
  /** A stable name, so a correction or a test can refer to one. */
  id: string;
  /** `blocking` stops a build; `warning` is shown and does not; `info` is context. */
  severity: "blocking" | "warning" | "info";
  message: string;
  /** What to do about it, in a sentence. */
  fix?: string;
}

/** What a person changes about a derived signature. Kept on the deployment, and offered back to the model's asset. */
export interface SignatureCorrections {
  /** The input and output kinds, when the model's own guess is wrong. */
  modality?: { input?: "image" | "text" | "tabular" | "audio"; output?: "classification" | "regression" | "text" | "image" };
  /** Class names, for a model that recorded none (or the wrong ones). */
  classNames?: string[];
  /** Per-field edits, by column name. */
  fields?: Record<string, Partial<Pick<SignatureField, "label" | "help" | "unit" | "type" | "options" | "min" | "max" | "default" | "required">>>;
}

export interface ResolvedSignature {
  signature: ModelSignature;
  findings: Finding[];
  /** True when nothing in `findings` blocks a build. */
  ready: boolean;
}
