// Copies the single-threaded ("eh") DuckDB-WASM bundle into public/ so it's served from our own
// origin instead of duckdb.getJsDelivrBundles()'s CDN fetch — required for local-first/offline
// use. The threaded ("coi") bundle is deliberately not used: it requires COOP/COEP headers that
// would break the Firebase auth popup flow.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { DUCKDB_FILES, duckdbBundleVersion } from "./duckdb-bundle.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(here, "..", "node_modules", "@duckdb", "duckdb-wasm", "dist");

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
  copyFileSync(src, dest);
  console.log("[duckdb] copied", file, "->", path.relative(process.cwd(), dest));
}
