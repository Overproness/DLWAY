// Heavy-import-free entry point — safe to import from anywhere. The actual @duckdb/duckdb-wasm
// dependency is only pulled in once createEngine() is actually called, via a dynamic import.
export type { EngineColumn, EngineHandle, EngineQueryResult } from "./types";
import type { EngineHandle } from "./types";

export async function createEngine(): Promise<EngineHandle> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mod = await Promise.race([
    import("./duckdb"),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Loading the data engine timed out. Please retry.")), 30_000); }),
  ]).finally(() => clearTimeout(timer));
  return mod.createEngine();
}

/** Warm only after user intent (for example, hovering the large-dataset profile action). */
let warming: Promise<void> | null = null;
export function warmEngine(): Promise<void> {
  if (!warming) warming = createEngine().then((engine) => engine.close()).catch((error) => { warming = null; throw error; });
  return warming;
}
