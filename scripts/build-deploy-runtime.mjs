// Builds the DLWAY runtime that every deployment bundle carries: lib/deploy/runtime/ → one script that puts `DLWAY` on a page.
//
//   node scripts/build-deploy-runtime.mjs          build into public/deploy-runtime/<version>/
//   node scripts/build-deploy-runtime.mjs --check  exit 1 when the committed build is out of date
//
// The output is committed, like a lockfile: the Studio, the bundle builder and the preview all load it from
// /deploy-runtime/, so a fresh checkout works without a build step. <version> is a hash of the runtime's SOURCE, not of
// the bundler's output, so it does not change when a different esbuild minifies the same code, and a test
// (__tests__/deploy/runtimeBuild.test.ts) can tell "the source changed and nobody rebuilt" from a harmless difference.

import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const RUNTIME_SOURCE_DIR = join(root, "lib", "deploy", "runtime");
export const RUNTIME_OUTPUT_DIR = join(root, "public", "deploy-runtime");
// What the runtime imports from outside its own folder: the bundle format, the pinned library addresses and the app description.
const EXTRA_SOURCES = [join(root, "lib", "deploy", "bundle", "manifest.ts"), join(root, "lib", "deploy", "pins.ts"), join(root, "lib", "deploy", "share", "code.ts"), join(root, "lib", "ml", "classical", "score.ts"), join(root, "lib", "ml", "classical", "types.ts"), join(root, "lib", "ml", "explain", "kernelShap.ts"), join(root, "lib", "ml", "explain", "random.ts")];
/** The page and worker for a Hugging Face model (lib/deploy/hub/): their own folder, and the few shared files beside it that they import. They ship in the same build, so their source is part of its version. */
const HUB_SOURCE_DIR = join(root, "lib", "deploy", "hub", "runtime");
const HUB_SHARED_SOURCES = ["app.ts", "languages.ts", "source.ts", "tasks.ts"].map((name) => join(root, "lib", "deploy", "hub", name));
const APP_SOURCE_DIR = join(root, "lib", "deploy", "app");
/** The Python runtime and its self-test: plain files, copied as they are. They have a version of their own, so a change to them does not change the version of the script every web page loads. */
export const PYTHON_SOURCE_DIR = join(root, "lib", "deploy", "python");
const PYTHON_OUTPUT_DIR = join(RUNTIME_OUTPUT_DIR, "python");
/** Changing how the runtime is built changes what it is, so it is part of its version. */
const BUILD_OPTIONS_LABEL = "esbuild iife DLWAY + esm + widget + hub iife DLWAYHub + hub worker iife es2020 minify";

async function sourceFiles() {
  const names = (await readdir(RUNTIME_SOURCE_DIR)).filter((n) => n.endsWith(".ts")).sort();
  const appNames = (await readdir(APP_SOURCE_DIR)).filter((n) => n.endsWith(".ts")).sort();
  const hubNames = (await readdir(HUB_SOURCE_DIR)).filter((n) => n.endsWith(".ts")).sort();
  return [...names.map((n) => join(RUNTIME_SOURCE_DIR, n)), ...appNames.map((n) => join(APP_SOURCE_DIR, n)), ...EXTRA_SOURCES, ...hubNames.map((n) => join(HUB_SOURCE_DIR, n)), ...HUB_SHARED_SOURCES];
}

/** A hash of everything the runtime is made from. */
export async function runtimeSourceHash() {
  const hash = createHash("sha256");
  hash.update(BUILD_OPTIONS_LABEL + "\n");
  for (const file of await sourceFiles()) {
    hash.update(relative(root, file).replaceAll("\\", "/") + "\n");
    // Line endings differ between checkouts; the code does not.
    hash.update((await readFile(file, "utf8")).replaceAll("\r\n", "\n") + "\n");
  }
  return hash.digest("hex");
}

async function pythonFiles() {
  return (await readdir(PYTHON_SOURCE_DIR)).filter((n) => n.endsWith(".py")).sort();
}

/** A hash of the Python runtime's source. */
export async function pythonSourceHash() {
  const hash = createHash("sha256");
  for (const name of await pythonFiles()) {
    hash.update(name + "\n");
    hash.update((await readFile(join(PYTHON_SOURCE_DIR, name), "utf8")).replaceAll("\r\n", "\n") + "\n");
  }
  return hash.digest("hex");
}

/**
 * The files a runtime build is made of: the script every page loads, the same code as an ES module, and the widget that embeds a published model in another page; and, for a
 * Hugging Face model, the page's script and the worker that runs the model (a classic script that imports transformers.js from its CDN with `import()`, which a worker started from a file on disk can run and a module worker cannot).
 */
const OUTPUTS = [
  { path: "dlway-runtime.js", entry: join(RUNTIME_SOURCE_DIR, "index.ts"), format: "iife", globalName: "DLWAY" },
  { path: "dlway-runtime.mjs", entry: join(RUNTIME_SOURCE_DIR, "index.ts"), format: "esm" },
  { path: "dlway-widget.js", entry: join(RUNTIME_SOURCE_DIR, "widget.ts"), format: "iife" },
  { path: "dlway-hub.js", entry: join(HUB_SOURCE_DIR, "index.ts"), format: "iife", globalName: "DLWAYHub", hub: true },
  { path: "dlway-hub-worker.js", entry: join(HUB_SOURCE_DIR, "worker.ts"), format: "iife", hub: true },
];

/** Builds the runtime's files. Returns their text by file name; writes nothing. */
export async function buildRuntimeScripts() {
  const out = {};
  for (const { path, entry, format, globalName } of OUTPUTS) {
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format,
      ...(globalName ? { globalName } : {}),
      platform: "browser",
      target: ["es2020"],
      minify: true,
      legalComments: "none",
      logLevel: "silent",
    });
    out[path] = result.outputFiles[0].text;
  }
  return out;
}

export async function writeRuntime() {
  const sourceHash = await runtimeSourceHash();
  const version = sourceHash.slice(0, 12);
  const scripts = await buildRuntimeScripts();
  const dir = join(RUNTIME_OUTPUT_DIR, version);
  // One version at a time: git keeps the history. The folder also holds the preview frame and the vendored TensorFlow.js, which stay.
  for (const entry of await readdir(RUNTIME_OUTPUT_DIR, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && /^[0-9a-f]{12}$/.test(entry.name)) await rm(join(RUNTIME_OUTPUT_DIR, entry.name), { recursive: true, force: true });
  }
  await mkdir(dir, { recursive: true });
  const files = [];
  const hubFiles = [];
  for (const [path, text] of Object.entries(scripts)) {
    const bytes = Buffer.from(text, "utf8");
    await writeFile(join(dir, path), bytes);
    (OUTPUTS.find((o) => o.path === path)?.hub ? hubFiles : files).push({ path, size: bytes.length, hash: "sha256-" + createHash("sha256").update(bytes).digest("hex") });
  }
  // The Python runtime: copied, with a hash of the text it has once its line endings are LF (so that a checkout on Windows gives the same file).
  const pythonHash = await pythonSourceHash();
  const pythonVersion = pythonHash.slice(0, 12);
  for (const entry of await readdir(PYTHON_OUTPUT_DIR, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && /^[0-9a-f]{12}$/.test(entry.name)) await rm(join(PYTHON_OUTPUT_DIR, entry.name), { recursive: true, force: true });
  }
  await mkdir(join(PYTHON_OUTPUT_DIR, pythonVersion), { recursive: true });
  const python = [];
  for (const name of await pythonFiles()) {
    const bytes = Buffer.from((await readFile(join(PYTHON_SOURCE_DIR, name), "utf8")).replaceAll("\r\n", "\n"), "utf8");
    await writeFile(join(PYTHON_OUTPUT_DIR, pythonVersion, name), bytes);
    python.push({ path: name, size: bytes.length, hash: "sha256-" + createHash("sha256").update(bytes).digest("hex") });
  }
  const latest = { version, sourceHash, files, hub: { files: hubFiles }, python: { version: pythonVersion, sourceHash: pythonHash, files: python } };
  await writeFile(join(RUNTIME_OUTPUT_DIR, "latest.json"), JSON.stringify(latest, null, 2) + "\n");
  return latest;
}

/** True when the committed build was made from the source as it is now. */
export async function runtimeIsCurrent() {
  try {
    const latest = JSON.parse(await readFile(join(RUNTIME_OUTPUT_DIR, "latest.json"), "utf8"));
    for (const file of latest.files) await readFile(join(RUNTIME_OUTPUT_DIR, latest.version, file.path));
    if (!latest.hub) return false;
    for (const file of latest.hub.files) await readFile(join(RUNTIME_OUTPUT_DIR, latest.version, file.path));
    if (!latest.python) return false;
    for (const file of latest.python.files) await readFile(join(PYTHON_OUTPUT_DIR, latest.python.version, file.path));
    return latest.sourceHash === (await runtimeSourceHash()) && latest.python.sourceHash === (await pythonSourceHash());
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--check")) {
    const current = await runtimeIsCurrent();
    console.log(current ? "The deploy runtime is up to date." : "The deploy runtime is out of date. Run: node scripts/build-deploy-runtime.mjs");
    process.exit(current ? 0 : 1);
  }
  const latest = await writeRuntime();
  console.log(`Built the deploy runtime ${latest.version}: ${[...latest.files, ...latest.hub.files].map((f) => `${f.path} ${f.size} bytes`).join(", ")}.`);
}
