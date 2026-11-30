// Guards the DataHub bundle-size discipline: every heavy parser library must
// only ever be reached through a dynamic import() inside lib/dataHub/parse/,
// lib/dataHub/workers/, or lib/dataHub/engine/ (which are themselves lazily
// loaded per-format), never statically imported from a component or any
// other eagerly-bundled module. Run via `npm run check:bundle-discipline`.

import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { fileURLToPath } from "url";

const ROOT = process.cwd();

// Packages that are large, format-specific, and dynamic-imported inside the
// DataHub parser/worker/engine modules — see lib/dataHub/parse/*.ts and
// lib/dataHub/engine/*.ts for the actual dynamic import() call sites.
export const HEAVY_PACKAGES = [
  // Microsoft sign-in (lib/cloudDrive): loaded only when OneDrive is used, never in the Studio's own bundle
  "@azure/msal-browser",
  "@duckdb/duckdb-wasm",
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
  "tesseract.js",
  "topojson-client",
  "topojson-specification",
  "turndown",
  "utif2",
  "xlsx",
];

// Directories where a *static* top-level import of a heavy package is fine:
// either the module is only ever reached via dynamic import() (DataHub's own
// parse/worker/engine modules), or it never ships to the browser at all
// (Next.js API routes run server-side only, so they have no client bundle to
// bloat).
export const ALLOWED_DIRS = ["lib/dataHub/parse", "lib/dataHub/workers", "lib/dataHub/engine", "app/api"];

const SCAN_EXTENSIONS = new Set([".ts", ".tsx"]);
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "dist", "build"]);

// Three alternatives, combined so a single matchAll pass catches all forms:
//   1. `import ... from "pkg"` / `export ... from "pkg"` (the named/default form)
//   2. `import "pkg"` (bare side-effect import, no `from`)
//   3. `require("pkg")` (CommonJS)
const staticImportRe =
  /^\s*(?:import|export)\s+(?:type\s+)?[^;]*?\sfrom\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']\s*\)/gm;

export function isAllowed(relPath, allowedDirs = ALLOWED_DIRS) {
  const normalized = relPath.replace(/\\/g, "/");
  return allowedDirs.some((dir) => normalized === dir || normalized.startsWith(`${dir}/`));
}

function walk(dir, files = []) {
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, files);
    else if (SCAN_EXTENSIONS.has(entry.slice(entry.lastIndexOf(".")))) files.push(full);
  }
  return files;
}

function collectFiles(root = ROOT) {
  return walk(join(root, "components")).concat(
    walk(join(root, "lib")),
    walk(join(root, "hooks")),
    walk(join(root, "app")),
  );
}

/**
 * Scans the repo (or a given root, for tests) and returns a list of
 * human-readable violation strings. Empty array = clean.
 */
export function findViolations(root = ROOT) {
  const files = collectFiles(root);
  const violations = [];

  for (const file of files) {
    const relPath = relative(root, file);
    if (isAllowed(relPath)) continue;
    const text = readFileSync(file, "utf-8");
    for (const match of text.matchAll(staticImportRe)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      const pkg = HEAVY_PACKAGES.find(
        (name) => specifier === name || specifier.startsWith(`${name}/`),
      );
      if (pkg) {
        const line = text.slice(0, match.index).split("\n").length;
        violations.push(`  ${relPath}:${line} — static import of "${pkg}"`);
      }
    }
  }

  return violations;
}

function main() {
  const violations = findViolations();

  if (violations.length > 0) {
    console.error("Bundle discipline check failed — heavy parser libraries must only be dynamic-imported");
    console.error(
      "inside lib/dataHub/parse/, lib/dataHub/workers/, or lib/dataHub/engine/, never statically imported elsewhere:\n",
    );
    console.error(violations.join("\n"));
    console.error(
      `\nFix: move the import into a lib/dataHub/parse/<format>.ts (or engine/<name>.ts) module and reach it via ` +
        `\`await import("../parse/<format>")\` from a dispatch module.`,
    );
    process.exit(1);
  }

  console.log(
    `Bundle discipline check passed (${collectFiles().length} files scanned, ${HEAVY_PACKAGES.length} guarded packages).`,
  );
}

// Only run the CLI when this file is executed directly (not when imported by a test).
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main();
}
