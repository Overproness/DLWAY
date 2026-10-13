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
const EXTRA_SOURCES = [join(root, "lib", "deploy", "bundle", "manifest.ts")];
/** Changing how the runtime is built changes what it is, so it is part of its version. */
const BUILD_OPTIONS_LABEL = "esbuild iife DLWAY es2020 minify";

async function sourceFiles() {
  const names = (await readdir(RUNTIME_SOURCE_DIR)).filter((n) => n.endsWith(".ts")).sort();
  return [...names.map((n) => join(RUNTIME_SOURCE_DIR, n)), ...EXTRA_SOURCES];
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

/** Builds the runtime script. Returns its text; writes nothing. */
export async function buildRuntimeScript() {
  const result = await build({
    entryPoints: [join(RUNTIME_SOURCE_DIR, "index.ts")],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "DLWAY",
    platform: "browser",
    target: ["es2020"],
    minify: true,
    legalComments: "none",
    logLevel: "silent",
  });
  return result.outputFiles[0].text;
}

export async function writeRuntime() {
  const sourceHash = await runtimeSourceHash();
  const version = sourceHash.slice(0, 12);
  const script = await buildRuntimeScript();
  const bytes = Buffer.from(script, "utf8");
  const dir = join(RUNTIME_OUTPUT_DIR, version);
  // One version at a time: git keeps the history.
  await rm(RUNTIME_OUTPUT_DIR, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "dlway-runtime.js"), bytes);
  const latest = {
    version,
    sourceHash,
    files: [{ path: "dlway-runtime.js", size: bytes.length, hash: "sha256-" + createHash("sha256").update(bytes).digest("hex") }],
  };
  await writeFile(join(RUNTIME_OUTPUT_DIR, "latest.json"), JSON.stringify(latest, null, 2) + "\n");
  return latest;
}

/** True when the committed build was made from the source as it is now. */
export async function runtimeIsCurrent() {
  try {
    const latest = JSON.parse(await readFile(join(RUNTIME_OUTPUT_DIR, "latest.json"), "utf8"));
    await readFile(join(RUNTIME_OUTPUT_DIR, latest.version, "dlway-runtime.js"));
    return latest.sourceHash === (await runtimeSourceHash());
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
  console.log(`Built the deploy runtime ${latest.version} (${latest.files[0].size} bytes).`);
}
