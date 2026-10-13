import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { patchDuckDbWorker, WORKER_PATCH_VERSION } from "./duckdb-worker-patch.mjs";

export const DUCKDB_FILES = ["duckdb-eh.wasm", "duckdb-browser-eh.worker.js"];
const WORKER_FILE = "duckdb-browser-eh.worker.js";

/** The bytes served for a bundle file: the worker with the remote-read fix, everything else as shipped. */
export function duckdbBundleFileBytes(root, file) {
  const raw = readFileSync(join(root, "node_modules", "@duckdb", "duckdb-wasm", "dist", file));
  if (file !== WORKER_FILE) return raw;
  return Buffer.from(patchDuckDbWorker(raw.toString("utf8")).source, "utf8");
}

// The version names the folder the files are served from, so it must change when the served bytes do.
export function duckdbBundleVersion(root) {
  const hash = createHash("sha256");
  hash.update(`worker-patch-${WORKER_PATCH_VERSION}`);
  for (const file of DUCKDB_FILES) hash.update(duckdbBundleFileBytes(root, file));
  return hash.digest("hex").slice(0, 16);
}
