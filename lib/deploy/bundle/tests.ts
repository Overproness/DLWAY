// The sample inputs a bundle carries, with the answers the Studio got for them. Any copy of the bundle (the preview, a
// published site, a Streamlit app made from the same files) runs them again and must answer the same: that is how "what is
// tested is what ships" is checked, not merely hoped.
//
// The inputs are made from what the signature knows (each field's starting value, its range, random values inside it),
// never from the training data's rows: a bundle is public, and a row of someone's data is not ours to publish.

import type { ModelSignature, SignatureField, SignatureInput } from "../signature/types";
import type { BundleTestCase, BundleTestFile } from "./manifest";
import type { LoadedModel } from "../runtime/model";

/** A test case before the model has answered it. (`Omit` alone does not distribute over a union.) */
type Sample = BundleTestCase extends infer T ? (T extends unknown ? Omit<T, "expected"> : never) : never;

/** How far a copy's answer may be from the expected one: `abs + rel × |expected|`. A GPU may round differently from a CPU. */
export const TEST_TOLERANCE = { abs: 1e-3, rel: 1e-3 } as const;

/** A small deterministic generator, so the same model always gets the same test cases (and so the same bundle hash). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rounded = (n: number) => Math.round(n * 10000) / 10000;

/** The shape of one input, without the batch dimension, for the zero-input case every model can have. */
export function zeroShape(input: SignatureInput): number[] {
  switch (input.kind) {
    case "tabular":
      return [input.fields.length];
    case "image":
      return [input.height, input.width, input.channels];
    case "text":
      return [input.maxLength];
    case "encoded":
      return [input.encoder.dimension];
    case "tensor":
      return input.shape;
    case "audio":
      return [input.sampleRate * input.seconds];
  }
}

/** Inputs for a signature, before the model has answered. A table model gets its starting row, the two ends of every range and
 *  some random rows inside it; a text model gets two sentences; every kind of model gets zeros. */
export function sampleInputs(signature: ModelSignature, seed: number): Sample[] {
  const input = signature.input;
  const cases: Sample[] = [];
  if (input.kind === "tabular") {
    const random = mulberry32(seed);
    const middle = (f: SignatureField) => (typeof f.default === "number" ? f.default : f.min !== undefined && f.max !== undefined ? (f.min + f.max) / 2 : 0);
    const row = (pick: (f: SignatureField) => number) => Object.fromEntries(input.fields.map((f) => [f.name, rounded(pick(f))]));
    cases.push({ kind: "values", label: "the starting values", values: row(middle) });
    if (input.fields.some((f) => f.min !== undefined && f.max !== undefined)) {
      cases.push({ kind: "values", label: "the low end of each range", values: row((f) => f.min ?? middle(f)) });
      cases.push({ kind: "values", label: "the high end of each range", values: row((f) => f.max ?? middle(f)) });
    }
    for (let i = 1; i <= 2; i++) {
      cases.push({ kind: "values", label: `random values ${i}`, values: row((f) => (f.min !== undefined && f.max !== undefined ? f.min + random() * (f.max - f.min) : random() * 2 - 1)) });
    }
  } else if (input.kind === "text") {
    cases.push({ kind: "text", label: "a short text", text: "hello world" });
    cases.push({ kind: "text", label: "a longer text", text: "the quick brown fox jumps over the lazy dog and keeps running" });
  }
  if (input.kind !== "audio") cases.push({ kind: "zeros", label: "all zeros", shape: zeroShape(input) });
  return cases;
}

/** Runs the sample inputs through a loaded model and keeps what it answered as the answers to expect. */
export async function makeTestFile(model: LoadedModel, seed: number): Promise<BundleTestFile> {
  const cases: BundleTestCase[] = [];
  for (const sample of sampleInputs(model.signature, seed)) {
    const expected = sample.kind === "values" ? await model.predictRaw(sample.values) : sample.kind === "text" ? await model.predictRaw(sample.text) : await model.predictZeros(sample.shape);
    cases.push({ ...sample, expected } as BundleTestCase);
  }
  return { formatVersion: 1, tolerance: { ...TEST_TOLERANCE }, cases };
}
