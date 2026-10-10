// Copies the OCR engine into public/ so Research reads scanned pages without any third-party
// request: the worker, the WebAssembly cores and the English model are served from our own origin,
// like the PDF.js and DuckDB assets. Other languages are downloaded on demand (see ocrAssets.ts).
// The multi-threaded core is deliberately not used: it needs the COOP/COEP headers that would break
// the Firebase auth popup flow.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { TESSERACT_FILES, tesseractBundleVersion, tesseractSource } from "./tesseract-bundle.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = tesseractBundleVersion(root);

if (!version) {
  console.warn("[tesseract] OCR engine files not found in node_modules, skipping asset copy");
  process.exit(0);
}

const outDir = path.join(root, "public", "tesseract", version);
mkdirSync(outDir, { recursive: true });
for (const file of TESSERACT_FILES) {
  const src = tesseractSource(root, file);
  const dest = path.join(outDir, file.to);
  if (!existsSync(src)) {
    console.warn("[tesseract] expected asset missing, skipping:", src);
    continue;
  }
  copyFileSync(src, dest);
}
console.log("[tesseract] copied the OCR engine ->", path.relative(process.cwd(), outDir));
