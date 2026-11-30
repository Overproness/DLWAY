// The release manifest (trust_and_gpu_plan.md, W8): the SHA-256 of every file a build serves as it is, so anyone can check that what
// dlway.org sends their browser is exactly what a given public commit builds to (scripts/verify-deployment.mjs does the checking).
//
// It hashes the static files of a finished build, under the paths the site serves them at:
//
//   node scripts/release-manifest.mjs --static .vercel/output/static --out .vercel/output/static/.well-known/dlway-build.json
//       a `vercel build` output: everything in the static folder (Next's /_next/static files and public/)
//   node scripts/release-manifest.mjs --out public/.well-known/dlway-build.json
//       a `next build` for `next start`: .next/static as /_next/static, plus public/
//
// Pages rendered per request (every page carries a fresh CSP nonce) are not static and are not in the manifest; the scripts, workers,
// styles and WebAssembly they load are. The manifest names the commit and build id (GIT_COMMIT), and the pinned own copies' manifest.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Served path -> SHA-256 for every file under `dir`, served under `prefix`. */
export function hashTree(dir, prefix, skip = () => false) {
  const out = {};
  const visit = (d) => {
    for (const name of readdirSync(d).sort()) {
      const path = join(d, name);
      if (statSync(path).isDirectory()) visit(path);
      else {
        const served = `${prefix}/${relative(dir, path).split(sep).join("/")}`.replace(/\/+/g, "/");
        if (!skip(served)) out[served] = sha256(readFileSync(path));
      }
    }
  };
  if (existsSync(dir)) visit(dir);
  return out;
}

export const MANIFEST_PATH = "/.well-known/dlway-build.json";
// The manifest does not list itself.
const SKIP = (served) => served === MANIFEST_PATH;

export function buildManifest({ staticDir, commit, buildId }) {
  const files = staticDir
    ? hashTree(resolve(root, staticDir), "", SKIP)
    : { ...hashTree(join(root, ".next", "static"), "/_next/static", SKIP), ...hashTree(join(root, "public"), "", SKIP) };
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  let ownCopies = null;
  try {
    ownCopies = sha256(readFileSync(join(root, "lib", "net", "ownCopies.json")));
  } catch {
    // Not in this checkout.
  }
  return {
    schema: "dlway-build/1",
    commit,
    buildId,
    ownCopiesManifestSha256: ownCopies,
    fileCount: Object.keys(sorted).length,
    files: sorted,
  };
}

function main() {
  const commit = process.env.GIT_COMMIT || process.env.GITHUB_SHA || process.env.VERCEL_GIT_COMMIT_SHA || "unknown";
  let buildId = null;
  try {
    buildId = readFileSync(join(root, ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    // A `vercel build` keeps it elsewhere; the commit is the id when GIT_COMMIT is set (next.config.ts).
  }
  const manifest = buildManifest({ staticDir: value("--static"), commit, buildId });
  const out = value("--out") ?? join("public", ".well-known", "dlway-build.json");
  const text = JSON.stringify(manifest, null, 2) + "\n";
  mkdirSync(dirname(resolve(root, out)), { recursive: true });
  writeFileSync(resolve(root, out), text);
  console.log(`[release-manifest] ${manifest.fileCount} files, commit ${commit.slice(0, 12)}, manifest sha256 ${sha256(text)} -> ${out}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
