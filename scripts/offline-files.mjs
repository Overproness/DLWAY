#!/usr/bin/env node
// Writes public/offline-files.json after a build: every file the Studio can load from this site, with its size, so Settings > Compute
// can keep all of it in this browser at once ("Download everything for offline use", lib/net/offlineEverything.ts). Without the list
// only the files a browser happened to load were kept, and a module never opened since would not open without a connection.
//
// Listed: Next's build output (/_next/static, source maps left out) and the engines and libraries the Studio serves itself (DuckDB,
// pdf.js, Tesseract, the pinned runtime copies, the deploy runtime, the worker scripts and the small fixed files). Run as `postbuild`.

import { existsSync, readdirSync, statSync, writeFileSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const root = process.cwd();
const files = [];

function walk(dir, toUrl, keep = () => true) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, toUrl, keep);
    else if (entry.isFile() && keep(full)) files.push({ p: toUrl(relative(root, full).split(sep).join("/")), s: statSync(full).size });
  }
}

walk(join(root, ".next/static"), (path) => "/_next/static/" + path.slice(".next/static/".length), (full) => !full.endsWith(".map"));
for (const folder of ["duckdb", "pdfjs", "tesseract", "runtime-assets", "deploy-runtime", "samples", "icon-packs", "brand", "schemas"]) {
  walk(join(root, "public", folder), (path) => "/" + path.slice("public/".length), (full) => !full.endsWith(".map"));
}
for (const entry of readdirSync(join(root, "public"))) {
  if (/^[a-z0-9-]+-worker\.js$|^papaparse\.min\.js$|^icon\.svg$|^favicon\.ico$/.test(entry)) files.push({ p: `/${entry}`, s: statSync(join(root, "public", entry)).size });
}

let build = "";
try {
  build = readFileSync(join(root, ".next/BUILD_ID"), "utf8").trim();
} catch {
  // A build that wrote no id: the list is still right for it.
}
const bytes = files.reduce((n, f) => n + f.s, 0);
files.sort((a, b) => a.p.localeCompare(b.p));
writeFileSync(join(root, "public/offline-files.json"), JSON.stringify({ build, bytes, files }));
console.log(`offline-files.json: ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
