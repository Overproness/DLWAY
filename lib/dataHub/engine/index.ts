// Heavy-import-free entry point — safe to import from anywhere. The actual @duckdb/duckdb-wasm
// dependency is only pulled in once createEngine() is actually called, via a dynamic import.
export type { EngineColumn, EngineHandle, EngineQueryResult } from "./types";
import type { EngineHandle } from "./types";

export async function createEngine(): Promise<EngineHandle> {
  const mod = await import("./duckdb");
  return mod.createEngine();
}
