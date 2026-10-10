import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** What the OCR engine loads at run time. tesseract.js picks one core by CPU features and runs the
 *  LSTM engine only, so the legacy cores and the legacy language data are never needed. */
export const TESSERACT_FILES = [
  { from: ["tesseract.js", "dist", "worker.min.js"], to: "worker.min.js" },
  { from: ["tesseract.js-core", "tesseract-core-lstm.wasm.js"], to: "tesseract-core-lstm.wasm.js" },
  { from: ["tesseract.js-core", "tesseract-core-simd-lstm.wasm.js"], to: "tesseract-core-simd-lstm.wasm.js" },
  { from: ["tesseract.js-core", "tesseract-core-relaxedsimd-lstm.wasm.js"], to: "tesseract-core-relaxedsimd-lstm.wasm.js" },
  { from: ["@tesseract.js-data", "eng", "4.0.0_best_int", "eng.traineddata.gz"], to: "eng.traineddata.gz" },
];

export function tesseractSource(root, file) {
  return join(root, "node_modules", ...file.from);
}

/** A short content hash, so a new engine or model is a new URL and an old copy is never reused. */
export function tesseractBundleVersion(root) {
  const hash = createHash("sha256");
  for (const file of TESSERACT_FILES) {
    try {
      hash.update(readFileSync(tesseractSource(root, file)));
    } catch {
      // Not installed (an install that skipped scripts): the OCR assets are simply absent.
      return "";
    }
  }
  return hash.digest("hex").slice(0, 16);
}
