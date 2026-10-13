// Copies the single-threaded ("eh") DuckDB-WASM bundle into public/ so it's served from our own
// origin instead of duckdb.getJsDelivrBundles()'s CDN fetch — required for local-first/offline
// use. The threaded ("coi") bundle is deliberately not used: it requires COOP/COEP headers that
// would break the Firebase auth popup flow.
//
// The worker is copied through scripts/duckdb-worker-patch.mjs, which fixes remote reads by signed link
// (a whole-file download in the shipped 1.3x workers) and fails the install if the worker's code moved.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { DUCKDB_FILES, duckdbBundleFileBytes, duckdbBundleVersion } from "./duckdb-bundle.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const distDir = path.join(root, "node_modules", "@duckdb", "duckdb-wasm", "dist");

if (!existsSync(distDir)) {
  console.warn("[duckdb] node_modules/@duckdb/duckdb-wasm/dist not found, skipping asset copy");
  process.exit(0);
}

const outDir = path.join(here, "..", "public", "duckdb", duckdbBundleVersion(path.join(here, "..")));
mkdirSync(outDir, { recursive: true });
for (const file of DUCKDB_FILES) {
  const src = path.join(distDir, file);
  const dest = path.join(outDir, file);
  if (!existsSync(src)) {
    console.warn("[duckdb] expected asset missing, skipping:", src);
    continue;
  }
  writeFileSync(dest, duckdbBundleFileBytes(root, file));
  console.log("[duckdb] copied", file, "->", path.relative(process.cwd(), dest));
}
