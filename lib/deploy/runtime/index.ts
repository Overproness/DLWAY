// The DLWAY runtime's public face. Built by scripts/build-deploy-runtime.mjs into one script that puts `DLWAY` on the page:
//
//   const model = await DLWAY.load("./");
//   const result = await model.predict({ age: 42, plan: "pro" });
//   // → { churn: { kind: "binary", label: "yes", confidence: 0.83, scores: { no: 0.17, yes: 0.83 }, … } }
//
// or, for the ready-made page: `DLWAY.mountApp(document.getElementById("app"))`. The same source is also built as an ES module
// (`dlway-runtime.mjs`) for a project that imports it.

import { decodeOutput } from "./decode";
import { bytesFromBase64, fetchSource, memorySource, type FileSource } from "./files";
import { measureBackends, type BackendMeasurement } from "./measure";
import { loadModel, readManifest, type LoadedModel } from "./model";
import type { Ort, OrtOptions } from "./onnx";
import { mountApp, type AppHandle, type MountOptions } from "./shell";
import type { Tf } from "./prep";

export { decodeOutput, bytesFromBase64, fetchSource, memorySource, loadModel, readManifest, mountApp, measureBackends };
export type { LoadedModel, FileSource, AppHandle, MountOptions, BackendMeasurement };

/**
 * Loads the bundle served at `base`, on the library its manifest names (TF.js or ONNX Runtime): the page's own unless one is given. A bundle published with WebGPU runs on it where the
 * browser has it and the model gives its sample answers there; `webgpu: false` keeps it on the usual engine.
 */
export function load(base = "./", options: { tf?: Tf; ort?: Ort; onnx?: OrtOptions; webgpu?: boolean; onProgress?: (message: string, fraction?: number) => void } = {}): Promise<LoadedModel> {
  const globals = globalThis as { tf?: Tf; ort?: Ort };
  return loadModel({ tf: options.tf ?? globals.tf, ort: options.ort ?? globals.ort, onnx: options.onnx, webgpu: options.webgpu ?? true, source: fetchSource(base), onProgress: options.onProgress });
}
