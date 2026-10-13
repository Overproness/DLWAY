// Building a bundle from a trained model: its files in the standard TF.js layout, the signature and the sample inputs with the
// Studio's answers, the runtime, and the page that opens them. Everything is derived from the model and the signature, and the
// same model built the same way always gives the same bytes, so an identical rebuild is recognised by its hash.

import type { ModelArtifactFile } from "@/lib/ml/modelArtifact";
import { TFJS_INTEGRITY, TFJS_URL, TFJS_VERSION } from "../pins";
import { loadModel } from "../runtime/model";
import { memorySource } from "../runtime/files";
import type { Tf } from "../runtime/prep";
import type { ModelSignature } from "../signature/types";
import { indexHtml, readme } from "../targets/webApp";
import { safeFileName } from "../targets/html";
import { asMemoryFiles, jsonFile, sha256, textFile, type BundleFile } from "./files";
import { BUNDLE_FORMAT_VERSION, MANIFEST_PATH, type BundleManifest } from "./manifest";
import { MODEL_JSON_PATH, modelFiles } from "./modelFiles";
import type { RuntimeFiles } from "./runtimeFiles";
import { makeTestFile } from "./tests";

export const TESTS_PATH = "tests.json";

export interface BuildBundleInput {
  artifact: ModelArtifactFile;
  signature: ModelSignature;
  /** What the bundle is called. Defaults to the model's name. */
  name?: string;
  runtime: RuntimeFiles;
}

export interface BuiltBundle {
  name: string;
  /** A safe stem for file names made from this bundle. */
  stem: string;
  manifest: BundleManifest;
  /** Every file, `dlway.json` included, in path order. */
  files: BundleFile[];
  /** "sha256-<hex>" of `dlway.json`. It names every file by hash, so it names the bundle. */
  hash: string;
  /** How many sample inputs the bundle carries. */
  testCount: number;
}

/** The number a test generator is seeded with: the model's own bytes, so the same model always gets the same samples. */
async function seedOf(files: BundleFile[]): Promise<number> {
  const model = files.find((f) => f.path === MODEL_JSON_PATH);
  const hash = await sha256(model?.bytes ?? new Uint8Array());
  return parseInt(hash.slice("sha256-".length, "sha256-".length + 8), 16);
}

function manifestOf(name: string, artifact: ModelArtifactFile, signature: ModelSignature, runtimeVersion: string, files: BundleFile[], hashes: string[], tests: number | null): BundleManifest {
  return {
    formatVersion: BUNDLE_FORMAT_VERSION,
    kind: "dlway-bundle",
    name,
    model: { format: "tfjs-layers", url: MODEL_JSON_PATH, name: artifact.modelName },
    signature,
    runtime: { version: runtimeVersion, backend: "tfjs", tfjs: { version: TFJS_VERSION, url: TFJS_URL, integrity: TFJS_INTEGRITY } },
    ...(tests === null ? {} : { tests: { url: TESTS_PATH, count: tests } }),
    files: files.map((file, i) => ({ path: file.path, size: file.bytes.length, hash: hashes[i] })),
  };
}

/**
 * Builds the bundle. The model is loaded once, through the runtime that ships, to get the answers the sample inputs are
 * expected to give; that is also the first proof that the files load.
 */
export async function buildBundle(input: BuildBundleInput, tf: Tf): Promise<BuiltBundle> {
  const { artifact, signature, runtime } = input;
  const name = (input.name ?? artifact.modelName).trim() || artifact.modelName;
  const model = modelFiles(artifact);

  // Load the model from just its own files, and ask it the sample questions.
  const trial = manifestOf(name, artifact, signature, runtime.version, model, await Promise.all(model.map((f) => sha256(f.bytes))), null);
  const loaded = await loadModel({ tf, source: memorySource({ ...asMemoryFiles(model), [MANIFEST_PATH]: JSON.stringify(trial) }) });
  let testFile;
  try {
    testFile = await makeTestFile(loaded, await seedOf(model));
  } finally {
    loaded.dispose();
  }

  const body: BundleFile[] = [
    ...model,
    jsonFile(TESTS_PATH, testFile),
    textFile("index.html", indexHtml(name), "text/html"),
    ...runtime.files,
  ];
  // The README describes the manifest, so it is written from a manifest of everything but itself.
  const draft = manifestOf(name, artifact, signature, runtime.version, body, await Promise.all(body.map((f) => sha256(f.bytes))), testFile.cases.length);
  body.push(textFile("README.md", readme(draft), "text/markdown"));

  const sorted = body.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = manifestOf(name, artifact, signature, runtime.version, sorted, await Promise.all(sorted.map((f) => sha256(f.bytes))), testFile.cases.length);
  const manifestFile = jsonFile(MANIFEST_PATH, manifest, true);
  const files = [manifestFile, ...sorted];
  return { name, stem: safeFileName(name), manifest, files, hash: await sha256(manifestFile.bytes), testCount: testFile.cases.length };
}
