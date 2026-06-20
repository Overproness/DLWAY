import * as tf from "@tensorflow/tfjs";

// Minimal, deterministic text tokenization for DLWAY-trained text models.
//
// REAL LIMITATION: this app has no learned vocabulary anywhere (training data
// isn't persisted with the model), so there's no way to reconstruct the exact
// tokenizer a model was conceptually "trained" with. This hashing-trick scheme
// trades learned-vocabulary accuracy for being fully self-contained and
// reproducible — same text + same scheme/vocabSize always produces the same
// token IDs, with no separate vocab file to keep in sync. It's a basic
// fallback, not a real subword tokenizer (use the transformers.js path for
// pretrained Hugging Face models, which ship a real tokenizer per model).

export interface TextTokenizerConfig {
  scheme: string;
  vocabSize: number;
}

export const DEFAULT_TEXT_TOKENIZER: TextTokenizerConfig = {
  scheme: "hashing-v1",
  vocabSize: 10000,
};

function hashToken(token: string, vocabSize: number): number {
  let hash = 0;
  for (let i = 0; i < token.length; i++) {
    hash = (hash * 31 + token.charCodeAt(i)) >>> 0;
  }
  return (hash % (vocabSize - 1)) + 1; // reserve id 0 for padding
}

export function tokenizeText(
  text: string,
  sequenceLength: number,
  tokenizer: TextTokenizerConfig = DEFAULT_TEXT_TOKENIZER,
): number[] {
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) || [];
  const ids = tokens.slice(0, sequenceLength).map((t) => hashToken(t, tokenizer.vocabSize));
  while (ids.length < sequenceLength) ids.push(0);
  return ids;
}

/** Tokenizes text into a batched int32 tensor matching a model's expected sequence length. */
export function preprocessText(
  text: string,
  inputShape: number[],
  tokenizer: TextTokenizerConfig = DEFAULT_TEXT_TOKENIZER,
): tf.Tensor {
  const sequenceLength = inputShape[0] || 128;
  const ids = tokenizeText(text, sequenceLength, tokenizer);
  return tf.tensor2d([ids], [1, sequenceLength], "int32");
}
