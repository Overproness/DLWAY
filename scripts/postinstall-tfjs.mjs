// Copies TensorFlow.js into public/deploy-runtime/vendor/ so the Deployment preview loads it from our own origin and never from a CDN
// (deployment_module_plan.md 4.14). A published bundle still loads it from jsDelivr under an integrity hash; the preview is the one
// place that must work with no third-party request.
//
// The copy is refused unless the installed file is the one lib/deploy/pins.ts names, by its hash: the preview then runs the very
// bytes a published page is held to.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "node_modules", "@tensorflow", "tfjs", "dist", "tf.min.js");
const pins = readFileSync(join(root, "lib", "deploy", "pins.ts"), "utf8");
const version = /TFJS_VERSION = "([^"]+)"/.exec(pins)?.[1];
const integrity = /TFJS_INTEGRITY = "(sha384-[^"]+)"/.exec(pins)?.[1];

if (!version || !integrity) {
  console.warn("[tfjs] could not read the pinned version from lib/deploy/pins.ts, skipping the preview copy");
  process.exit(0);
}
if (!existsSync(source)) {
  console.warn("[tfjs] @tensorflow/tfjs is not installed, skipping the preview copy");
  process.exit(0);
}

const bytes = readFileSync(source);
const actual = "sha384-" + createHash("sha384").update(bytes).digest("base64");
if (actual !== integrity) {
  console.warn(`[tfjs] the installed tf.min.js is not the pinned ${version} (hash differs); the Deployment preview will not run until they agree`);
  process.exit(0);
}

const outDir = join(root, "public", "deploy-runtime", "vendor");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
copyFileSync(source, join(outDir, `tf-${version}.min.js`));
console.log(`[tfjs] copied TensorFlow.js ${version} -> ${join("public", "deploy-runtime", "vendor")}`);

// ONNX Runtime Web, the same way: the Deployment preview (and the check that holds an ONNX export to TF.js's numbers) runs it from our own origin. The script is held to the hash
// lib/deploy/pins.ts names. Its engine (a loader module and the WebAssembly) is fetched by the library itself; the Studio hands those two files to the sandboxed frame, which
// has no connection to this origin, so they are copied beside the script under names that carry the version.
const ortVersion = /ORT_VERSION = "([^"]+)"/.exec(pins)?.[1];
const ortIntegrity = /ORT_INTEGRITY = "(sha384-[^"]+)"/.exec(pins)?.[1];
const ortDist = join(root, "node_modules", "onnxruntime-web", "dist");
const ortScript = join(ortDist, "ort.wasm.min.js");
if (!ortVersion || !ortIntegrity) {
  console.warn("[ort] could not read the pinned ONNX Runtime from lib/deploy/pins.ts, skipping the preview copy");
} else if (!existsSync(ortScript) || !existsSync(join(ortDist, "ort-wasm-simd-threaded.wasm"))) {
  console.warn("[ort] onnxruntime-web is not installed, skipping the preview copy");
} else if ("sha384-" + createHash("sha384").update(readFileSync(ortScript)).digest("base64") !== ortIntegrity) {
  console.warn(`[ort] the installed ort.wasm.min.js is not the pinned ${ortVersion} (hash differs); an ONNX model will not run in the Deployment preview until they agree`);
} else {
  copyFileSync(ortScript, join(outDir, `ort-${ortVersion}.wasm.min.js`));
  copyFileSync(join(ortDist, "ort-wasm-simd-threaded.mjs"), join(outDir, `ort-${ortVersion}.engine.mjs`));
  copyFileSync(join(ortDist, "ort-wasm-simd-threaded.wasm"), join(outDir, `ort-${ortVersion}.engine.wasm`));
  console.log(`[ort] copied ONNX Runtime Web ${ortVersion} -> ${join("public", "deploy-runtime", "vendor")}`);
}
