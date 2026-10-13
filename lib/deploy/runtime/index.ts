// The DLWAY runtime's public face. Built by scripts/build-deploy-runtime.mjs into one script that puts `DLWAY` on the page:
//
//   const model = await DLWAY.load("./");
//   const result = await model.predict({ age: 42, plan: "pro" });
//   // → { churn: { kind: "binary", label: "yes", confidence: 0.83, scores: { no: 0.17, yes: 0.83 }, … } }
//
// or, for the ready-made page: `DLWAY.mountApp(document.getElementById("app"))`.

import { decodeOutput } from "./decode";
import { bytesFromBase64, fetchSource, memorySource, type FileSource } from "./files";
import { loadModel, readManifest, type LoadedModel } from "./model";
import { mountApp } from "./shell";
import type { Tf } from "./prep";

export { decodeOutput, bytesFromBase64, fetchSource, memorySource, loadModel, readManifest, mountApp };
export type { LoadedModel, FileSource };

/** Loads the bundle served at `base`, with the page's own TF.js unless one is given. */
export function load(base = "./", options: { tf?: Tf; onProgress?: (message: string) => void } = {}): Promise<LoadedModel> {
  const tf = options.tf ?? (globalThis as { tf?: Tf }).tf;
  if (!tf) throw new Error("TensorFlow.js is not loaded on this page. Add its script tag before the DLWAY runtime's.");
  return loadModel({ tf, source: fetchSource(base), onProgress: options.onProgress });
}
