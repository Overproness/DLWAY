import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const DUCKDB_FILES = ["duckdb-eh.wasm", "duckdb-browser-eh.worker.js"];

export function duckdbBundleVersion(root) {
  const hash = createHash("sha256");
  for (const file of DUCKDB_FILES) hash.update(readFileSync(join(root, "node_modules", "@duckdb", "duckdb-wasm", "dist", file)));
  return hash.digest("hex").slice(0, 16);
}
