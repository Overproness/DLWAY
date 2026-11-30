// Our own copies of the libraries the Studio loads at run time (trust_and_gpu_plan.md, W3).
//
// lib/net/ownCopies.json lists each library, the URL it would come from on a CDN, and the SHA-256 of every file we serve. This script puts
// those files under public/runtime-assets/<host>/<path> (the layout lib/ai/runtime-assets.ts maps CDN addresses onto), from a copy that is
// already there, from node_modules when the installed file is the pinned one, or else from the CDN. A file whose hash differs is refused,
// so the bytes this site serves are the bytes the repository names, whoever builds it.
//
// When every file is in place it writes public/runtime-assets/own-copies.json, which next.config.ts reads to switch the Studio over to
// these copies, and own-copies.js, which the workers read for the same list. If anything is missing (no network during an install, say),
// the Studio keeps loading that library from the CDN as before, and the build says so; DLWAY_REQUIRE_OWN_COPIES=1 makes that an error.
//
//   node scripts/runtime-assets.mjs           put the files in place (postinstall)
//   node scripts/runtime-assets.mjs --check   verify what is in place, no downloads
//   node scripts/runtime-assets.mjs --pin     download every picked file again and record its hash (after changing a version)
//
// A package may name files it serves rewritten (`rewrite`): the pinned hash is then the upstream file's, kept beside it as
// <file>.upstream, and what is served is made from it by a fixed function below. Pyodide's lock file is the one case: its package file
// names are made absolute jsDelivr addresses, so Python's runtime comes from this site while the packages a step installs still come
// from jsDelivr, each checked by Pyodide against the SHA-256 this pinned lock lists.
//
// DLWAY_SKIP_OWN_COPIES=1 skips the whole step (an install with no network that does not need the copies).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "lib", "net", "ownCopies.json");
const output = join(root, "public", "runtime-assets");
const args = new Set(process.argv.slice(2));
const PIN = args.has("--pin");
const CHECK = args.has("--check");
const STRICT = args.has("--strict") || process.env.DLWAY_REQUIRE_OWN_COPIES === "1";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const log = (message) => console.log(`[runtime-assets] ${message}`);

/** Where a file of a package lives on disk: the CDN address's host and path under public/runtime-assets. */
export function localPath(base, file) {
  const url = new URL(file, base);
  const target = resolve(output, url.hostname, "." + decodeURIComponent(url.pathname));
  const inside = relative(output, target);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new Error(`Unsafe path for ${url.href}`);
  return target;
}

/** The rewrites a package may ask for, by name. Each must give the same bytes for the same input. */
export const REWRITES = {
  absolutePackageUrls(bytes, base) {
    const lock = JSON.parse(new TextDecoder().decode(bytes));
    for (const entry of Object.values(lock.packages ?? {})) {
      if (entry && typeof entry.file_name === "string") entry.file_name = new URL(entry.file_name, base).href;
    }
    return new TextEncoder().encode(JSON.stringify(lock));
  },
};

function rewritten(pkg, file, upstream) {
  const name = pkg.rewrite?.[file];
  if (!name) return null;
  const rewrite = REWRITES[name];
  if (!rewrite) throw new Error(`${pkg.name}: unknown rewrite ${name}`);
  return rewrite(upstream, pkg.base);
}

async function download(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (attempt >= 3) throw new Error(`could not download ${url}: ${error instanceof Error ? error.message : error}`);
    }
  }
}

/** The files a `pick` entry names. `dir/**` lists a jsDelivr package's folder through jsDelivr's own listing. */
async function resolvePicks(pkg) {
  const out = [];
  let listing = null;
  for (const pick of pkg.pick) {
    if (!pick.endsWith("/**")) {
      out.push(pick);
      continue;
    }
    if (!pkg.base.startsWith("https://cdn.jsdelivr.net/npm/")) throw new Error(`${pkg.name}: folder picks need a jsDelivr base`);
    listing ??= (await (await fetch(`https://data.jsdelivr.com/v1/packages/npm/${pkg.name}@${pkg.version}?structure=flat`)).json()).files.map((f) => f.name.slice(1));
    const folder = pick.slice(0, -2);
    out.push(...listing.filter((name) => name.startsWith(folder) && !name.endsWith(".map")));
  }
  return [...new Set(out)].sort();
}

async function pool(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

function installedCopy(pkg, file, expected) {
  try {
    const meta = JSON.parse(readFileSync(join(root, "node_modules", pkg.name, "package.json"), "utf8"));
    if (meta.version !== pkg.version) return null;
    const bytes = readFileSync(join(root, "node_modules", pkg.name, file));
    return sha256(bytes) === expected ? bytes : null;
  } catch {
    return null;
  }
}

async function pin(manifest) {
  for (const pkg of manifest.packages) {
    const files = {};
    const names = await resolvePicks(pkg);
    await pool(names, 8, async (name) => {
      const url = new URL(name, pkg.base).href;
      let bytes;
      try {
        bytes = await download(url);
      } catch (error) {
        // A licence file under another name is not worth failing over; anything else is.
        if (/^LICEN[CS]E/i.test(name)) return log(`${pkg.name}: no ${name}, skipped`);
        throw error;
      }
      files[name] = sha256(bytes);
      const target = localPath(pkg.base, name);
      mkdirSync(dirname(target), { recursive: true });
      const served = rewritten(pkg, name, bytes);
      if (served) writeFileSync(`${target}.upstream`, bytes);
      writeFileSync(target, served ?? bytes);
    });
    pkg.files = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
    log(`${pkg.name}@${pkg.version}: ${Object.keys(pkg.files).length} file(s) pinned`);
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
}

async function ensure(manifest) {
  const missing = [];
  let copied = 0;
  let fetched = 0;
  const jobs = manifest.packages.flatMap((pkg) => Object.entries(pkg.files).map(([file, hash]) => ({ pkg, file, hash })));
  if (jobs.length === 0) missing.push("(no files are pinned yet: run with --pin)");
  await pool(jobs, 8, async ({ pkg, file, hash }) => {
    const served = localPath(pkg.base, file);
    // A rewritten file keeps its pinned upstream bytes beside it; the served file is made from those.
    const isRewritten = !!pkg.rewrite?.[file];
    const target = isRewritten ? `${served}.upstream` : served;
    const finish = (bytes) => {
      if (!isRewritten) return;
      const out = rewritten(pkg, file, bytes);
      if (!existsSync(served) || sha256(readFileSync(served)) !== sha256(out)) {
        if (CHECK) return void missing.push(`${pkg.name}/${file} (the served copy is not the rewrite of the pinned file)`);
        writeFileSync(served, out);
      }
    };
    if (existsSync(target) && sha256(readFileSync(target)) === hash) return finish(readFileSync(target));
    if (CHECK) return void missing.push(`${pkg.name}/${file}`);
    let bytes = installedCopy(pkg, file, hash);
    if (bytes) copied++;
    else {
      try {
        bytes = await download(new URL(file, pkg.base).href);
      } catch (error) {
        return void missing.push(`${pkg.name}/${file} (${error instanceof Error ? error.message : error})`);
      }
      if (sha256(bytes) !== hash) return void missing.push(`${pkg.name}/${file} (the downloaded file's hash is not the pinned one)`);
      fetched++;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    finish(bytes);
  });
  return { missing, copied, fetched, total: jobs.length };
}

/** What next.config.ts and the workers read: the CDN bases this site now answers for itself. */
function writeIndex(manifest, complete) {
  mkdirSync(output, { recursive: true });
  const bases = complete ? manifest.packages.map((p) => p.base) : [];
  const index = { complete, manifestSha256: sha256(readFileSync(manifestPath)), bases };
  writeFileSync(join(output, "own-copies.json"), JSON.stringify(index, null, 2) + "\n");
  writeFileSync(join(output, "own-copies.js"), `// Written by scripts/runtime-assets.mjs. The CDN addresses this site serves its own pinned copy of.\nself.DLWAY_OWN_COPY_BASES = ${JSON.stringify(bases)};\n`);
}

async function main() {
  if (process.env.DLWAY_SKIP_OWN_COPIES === "1" && !PIN) return log("skipped (DLWAY_SKIP_OWN_COPIES=1); the Studio loads these libraries from their CDNs");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (PIN) await pin(manifest);
  const { missing, copied, fetched, total } = await ensure(manifest);
  const complete = missing.length === 0;
  writeIndex(manifest, complete);
  if (complete) {
    log(`${total} file(s) in place${copied ? `, ${copied} copied from node_modules` : ""}${fetched ? `, ${fetched} downloaded and checked` : ""}`);
    return;
  }
  const message = `${missing.length} of ${total} file(s) are missing or wrong, so the Studio will load these libraries from their CDNs:\n  ${missing.slice(0, 20).join("\n  ")}${missing.length > 20 ? `\n  …and ${missing.length - 20} more` : ""}`;
  if (STRICT || CHECK) {
    console.error(`[runtime-assets] ${message}`);
    process.exit(1);
  }
  console.warn(`[runtime-assets] ${message}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[runtime-assets] ${error instanceof Error ? error.message : error}`);
    process.exit(STRICT || PIN ? 1 : 0);
  });
}
