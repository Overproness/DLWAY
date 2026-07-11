#!/usr/bin/env node
// Guards the DataHub bundle-size discipline: every heavy parser library must
// only ever be reached through a dynamic import() inside lib/dataHub/parse/
// or lib/dataHub/workers/ (which are themselves lazily loaded per-format),
// never statically imported from a component or any other eagerly-bundled
// module. Run via `npm run check:bundle-discipline`.

import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

const ROOT = process.cwd();

// Packages that are large, format-specific, and dynamic-imported inside the
// DataHub parser/worker modules — see lib/dataHub/parse/*.ts for the actual
// dynamic import() call sites.
const HEAVY_PACKAGES = [
  "@mozilla/readability",
  "@tmcw/togeojson",
  "apache-arrow",
  "avsc",
  "exifr",
  "fast-xml-parser",
  "geotiff",
  "h5wasm",
  "hyparquet",
  "hyparquet-compressors",
  "mammoth",
  "music-metadata",
  "netcdfjs",
  "pdfjs-dist",
  "sql.js",
  "topojson-client",
  "topojson-specification",
  "turndown",
  "utif2",
  "xlsx",
];

// Directories where a *static* top-level import of a heavy package is fine:
// either the module is only ever reached via dynamic import() (DataHub's own
// parse/worker modules), or it never ships to the browser at all (Next.js
// API routes run server-side only, so they have no client bundle to bloat).
const ALLOWED_DIRS = ["lib/dataHub/parse", "lib/dataHub/workers", "app/api"];

const SCAN_EXTENSIONS = new Set([".ts", ".tsx"]);
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "dist", "build"]);

const staticImportRe = /^\s*import\s+(?:type\s+)?[^;]*?\sfrom\s+["']([^"']+)["']/gm;

function isAllowed(relPath) {
  const normalized = relPath.replace(/\\/g, "/");
  return ALLOWED_DIRS.some((dir) => normalized === dir || normalized.startsWith(`${dir}/`));
}

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, files);
    else if (SCAN_EXTENSIONS.has(entry.slice(entry.lastIndexOf(".")))) files.push(full);
  }
  return files;
}

function main() {
  const files = walk(join(ROOT, "components")).concat(
    walk(join(ROOT, "lib")),
    walk(join(ROOT, "hooks")),
    walk(join(ROOT, "app")),
  );

  const violations = [];
  for (const file of files) {
    const relPath = relative(ROOT, file);
    if (isAllowed(relPath)) continue;
    const text = readFileSync(file, "utf-8");
    for (const match of text.matchAll(staticImportRe)) {
      const specifier = match[1];
      const pkg = HEAVY_PACKAGES.find(
        (name) => specifier === name || specifier.startsWith(`${name}/`),
      );
      if (pkg) {
        const line = text.slice(0, match.index).split("\n").length;
        violations.push(`  ${relPath}:${line} — static import of "${pkg}"`);
      }
    }
  }

  if (violations.length > 0) {
    console.error("Bundle discipline check failed — heavy parser libraries must only be dynamic-imported");
    console.error("inside lib/dataHub/parse/ or lib/dataHub/workers/, never statically imported elsewhere:\n");
    console.error(violations.join("\n"));
    console.error(
      `\nFix: move the import into a lib/dataHub/parse/<format>.ts module and reach it via ` +
        `\`await import("../parse/<format>")\` from a dispatch module.`,
    );
    process.exit(1);
  }

  console.log(`Bundle discipline check passed (${files.length} files scanned, ${HEAVY_PACKAGES.length} guarded packages).`);
}

main();
