// Turning what a person gives a model into the tensor it reads, by the model's signature. Part of the runtime that ships in
// a bundle: it imports only types, so the same code runs in the Studio, in a browser tab and inside a built bundle.
//
// Each function matches what the Studio's own preprocessing does (lib/ml/preprocessing/*, lib/ml/encoders.ts), and
// __tests__/deploy/runtimePrep.test.ts holds the two together on the same inputs.

import type * as TfNamespace from "@tensorflow/tfjs";
import type { ModelEncoderRef } from "../../ml/modelArtifact";
import type { SignatureField, SignatureInput } from "../signature/types";

export type Tf = typeof TfNamespace;

/** The transformers.js a head's encoder is loaded from, pinned like the page that lib/ml/standaloneExport.ts builds. */
export const ENCODER_LIBRARY_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.2.0";

// ── Tabular ──────────────────────────────────────────────────────────────────

export type FieldValues = Record<string, number | string | boolean | null | undefined>;

/** One field's value as a number. A missing value takes the field's starting value, or is an error: never a hidden 0. */
export function fieldNumber(field: SignatureField, raw: FieldValues[string]): number {
  const value = raw === undefined || raw === null || raw === "" ? field.default : raw;
  if (value === undefined || value === null || value === "") throw new Error(`Enter a value for ${field.label}.`);
  const n = typeof value === "boolean" ? (value ? 1 : 0) : typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(n)) throw new Error(`${field.label} must be a number, not "${String(value)}".`);
  return n;
}

/** The row of numbers a tabular model takes, in the order of its fields. */
export function tabularRow(fields: SignatureField[], values: FieldValues): number[] {
  return fields.map((field) => fieldNumber(field, values[field.name]));
}

/** Fields whose value lies outside the range seen in training. Allowed, and worth saying. */
export function outOfRange(fields: SignatureField[], values: FieldValues): { field: SignatureField; value: number }[] {
  const out: { field: SignatureField; value: number }[] = [];
  for (const field of fields) {
    const raw = values[field.name];
    if (raw === undefined || raw === null || raw === "") continue;
    const n = typeof raw === "boolean" ? (raw ? 1 : 0) : Number(raw);
    if (Number.isFinite(n) && ((field.min !== undefined && n < field.min) || (field.max !== undefined && n > field.max))) out.push({ field, value: n });
  }
  return out;
}

// ── Text ─────────────────────────────────────────────────────────────────────

function hashToken(token: string, vocabSize: number): number {
  let hash = 0;
  for (let i = 0; i < token.length; i++) hash = (hash * 31 + token.charCodeAt(i)) >>> 0;
  return (hash % (vocabSize - 1)) + 1; // id 0 is padding
}

/** The hashing tokenizer's ids for a text, padded with 0 (or cut) to `maxLength`. */
export function tokenize(text: string, maxLength: number, vocabSize: number): number[] {
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) || [];
  const ids = tokens.slice(0, maxLength).map((t) => hashToken(t, vocabSize));
  while (ids.length < maxLength) ids.push(0);
  return ids;
}

// ── Pictures ─────────────────────────────────────────────────────────────────

export type ImageSource = Blob | ImageBitmap | HTMLImageElement | HTMLCanvasElement | ImageData;

/** A picture as the batched [1, height, width, channels] tensor of values in 0..1 that the model reads. */
export async function imageTensor(tf: Tf, source: ImageSource, input: Extract<SignatureInput, { kind: "image" }>): Promise<TfNamespace.Tensor> {
  const pixelSource = source instanceof Blob ? await createImageBitmap(source) : source;
  try {
    return tf.tidy(() => {
      const pixels = tf.browser.fromPixels(pixelSource as ImageData, input.channels);
      const resized = tf.image.resizeBilinear(pixels, [input.height, input.width]);
      const scaled = input.scale === "-1..1" ? resized.toFloat().div(127.5).sub(1) : resized.toFloat().div(255);
      return scaled.expandDims(0);
    });
  } finally {
    if (source instanceof Blob && "close" in pixelSource) (pixelSource as ImageBitmap).close();
  }
}

// ── A head on an encoder ─────────────────────────────────────────────────────

/** Reduces an encoder's token vectors to one vector per input and, when asked, scales each to length 1. `data` is [n, tokens, size] row-major. */
export function poolTokens(data: ArrayLike<number>, dims: readonly number[], pooling: "mean" | "cls", normalize: boolean): Float32Array {
  const n = dims[0];
  const size = dims[dims.length - 1];
  const out = new Float32Array(n * size);
  if (dims.length === 2) {
    for (let i = 0; i < out.length; i++) out[i] = data[i];
  } else if (dims.length === 3) {
    const tokens = dims[1];
    for (let i = 0; i < n; i++) {
      const base = i * tokens * size;
      if (pooling === "cls") {
        for (let d = 0; d < size; d++) out[i * size + d] = data[base + d];
      } else {
        for (let t = 0; t < tokens; t++) for (let d = 0; d < size; d++) out[i * size + d] += data[base + t * size + d];
        for (let d = 0; d < size; d++) out[i * size + d] /= tokens;
      }
    }
  } else {
    throw new Error(`The encoder answered with ${dims.length} dimensions; expected [inputs, tokens, size] or [inputs, size].`);
  }
  if (normalize) {
    for (let offset = 0; offset < out.length; offset += size) {
      let sum = 0;
      for (let d = 0; d < size; d++) sum += out[offset + d] * out[offset + d];
      const length = Math.sqrt(sum) || 1;
      for (let d = 0; d < size; d++) out[offset + d] /= length;
    }
  }
  return out;
}

interface LoadedEncoder {
  hf: { RawImage: { fromBlob(blob: Blob): Promise<unknown> } };
  pipe: (inputs: unknown[], options?: Record<string, unknown>) => Promise<{ data: ArrayLike<number>; dims: number[] }>;
}

const encoders = new Map<string, Promise<LoadedEncoder>>();

/** Loads an encoder once per page, from transformers.js, with the settings the model was trained with. */
export function loadEncoder(ref: ModelEncoderRef, onProgress?: (message: string) => void, library: string = ENCODER_LIBRARY_URL): Promise<LoadedEncoder> {
  const key = [ref.kind, ref.modelId, ref.dtype].join("|");
  let loading = encoders.get(key);
  if (!loading) {
    loading = (async () => {
      // Keep this browser-fetched URL external in Next's bundlers and in Vite-based tests.
      const hf = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ /* @vite-ignore */ library);
      const task = ref.kind === "text" ? "feature-extraction" : "image-feature-extraction";
      const pipe = await hf.pipeline(task, ref.modelId, {
        dtype: ref.dtype,
        progress_callback: (p: { file?: string; status?: string }) => onProgress?.(`Loading the encoder ${ref.modelId}: ${p.file || p.status || ""}`),
      });
      return { hf, pipe } as LoadedEncoder;
    })();
    encoders.set(key, loading);
    loading.catch(() => encoders.delete(key));
  }
  return loading;
}

/** The vector a head reads for one input: the encoder run on that input alone (a quantized encoder's vector depends on its batch,
 *  and training embedded one input at a time for that reason). */
export async function encodeInput(ref: ModelEncoderRef, input: string | Blob, onProgress?: (message: string) => void): Promise<Float32Array> {
  const encoder = await loadEncoder(ref, onProgress);
  let vector: Float32Array;
  if (ref.kind === "text") {
    if (typeof input !== "string" || !input.trim()) throw new Error("Enter some text first.");
    const answered = await encoder.pipe([input], { pooling: ref.pooling ?? "mean", normalize: !!ref.normalize });
    vector = Float32Array.from(answered.data as ArrayLike<number>);
  } else {
    if (typeof input === "string") throw new Error("Choose a picture first.");
    const image = await encoder.hf.RawImage.fromBlob(input);
    const tokens = await encoder.pipe([image]);
    vector = poolTokens(tokens.data, tokens.dims, ref.pooling ?? "cls", !!ref.normalize);
  }
  if (vector.length !== ref.dimension) {
    throw new Error(`The encoder answered with ${vector.length} numbers; this model was trained on ${ref.dimension}.`);
  }
  return vector;
}
