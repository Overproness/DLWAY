// Which library a bundle's page loads to run its model, and the words and tags that follow from it. A bundle is TF.js layers files or an ONNX file; its manifest says which, and every
// target that names the library (the page's script tag, the README, the snippets, the offline cache, the model card) asks here.

import type { BundleManifest, BundleRuntime } from "../bundle/manifest";
import { ORT_BASE_URL, ORT_ENGINE_FILES, ORT_INTEGRITY, ORT_URL, ORT_VERSION, TFJS_INTEGRITY, TFJS_URL, TFJS_VERSION } from "../pins";

export interface Library {
  id: "tfjs" | "onnx";
  /** In a sentence: "TensorFlow.js". */
  name: string;
  version: string;
  /** The script a page loads, and the hash its tag is held to. */
  url: string;
  integrity: string;
  /** The npm package a project installs instead of the script tag. */
  npm: string;
  /** The name the script puts on the page, and the option the runtime takes it by. */
  global: "tf" | "ort";
  /** The line that imports it in a project. */
  importLine: string;
  /** Files the library fetches by itself once it is loaded, which a page that works offline has to keep as well. */
  engineFiles: string[];
}

export const TFJS_RUNTIME: Extract<BundleRuntime, { backend: "tfjs" }>["tfjs"] = { version: TFJS_VERSION, url: TFJS_URL, integrity: TFJS_INTEGRITY };
export const ONNX_RUNTIME: Extract<BundleRuntime, { backend: "onnx" }>["onnx"] = { version: ORT_VERSION, url: ORT_URL, integrity: ORT_INTEGRITY };

/** The library a bundle's runtime section names (TF.js, for a page that does not say). */
export function libraryOf(runtime?: BundleRuntime): Library {
  if (runtime?.backend === "onnx") {
    return {
      id: "onnx",
      name: "ONNX Runtime Web",
      version: runtime.onnx.version,
      url: runtime.onnx.url,
      integrity: runtime.onnx.integrity,
      npm: "onnxruntime-web",
      global: "ort",
      importLine: 'import * as ort from "onnxruntime-web";',
      engineFiles: ORT_ENGINE_FILES.map((file) => ORT_BASE_URL + file),
    };
  }
  const tfjs = runtime?.tfjs ?? TFJS_RUNTIME;
  return { id: "tfjs", name: "TensorFlow.js", version: tfjs.version, url: tfjs.url, integrity: tfjs.integrity, npm: "@tensorflow/tfjs", global: "tf", importLine: 'import * as tf from "@tensorflow/tfjs";', engineFiles: [] };
}

export const libraryOfManifest = (manifest: BundleManifest): Library => libraryOf(manifest.runtime);

/** The tag that loads the library under its hash. */
export const libraryTag = (library: Library): string => `<script src="${library.url}" integrity="${library.integrity}" crossorigin="anonymous"></script>`;

/** The model's files, in words: "the model, in the standard TensorFlow.js format", or the ONNX file. */
export function modelFormatName(manifest: BundleManifest): string {
  return manifest.model.format === "onnx" ? "ONNX" : "TensorFlow.js layers";
}
