// DuckDB-WASM — the engine the app really runs in the browser, the same single-threaded "eh" bundle — driven from Node through its blocking runtime, as the EngineHandle the pipelines
// use. It is the same WebAssembly module and the same SQL, so what runs here is what the tab runs, minus the tab itself: browser memory limits, the worker boundary and the
// BROWSER_FILEREADER that reads a registered file by ranges (here a registered file is held in the module's memory whole, so inputs cost MORE memory than in a tab).
//
// One thing the Node runtime does differently, and this file undoes: a file DuckDB WRITES (COPY ... TO 'x.parquet') that was never registered goes to the REAL current directory, and
// when that name already exists DuckDB writes "tmp_x.parquet" and renames, which the runtime does not carry out — the old file is silently kept and read back. In a tab every written
// file lives in the module's memory. So each COPY target is registered as an empty in-memory file first (and the temporary-file step, which only exists to protect an existing file, is
// switched off), which makes a write land in memory, be readable by name, and be replaceable.
//
// Used by the opt-in tests when DLWAY_LIVE_DUCKDB=wasm (see duckdbNodeEngine.ts). Results are mapped the way lib/dataHub/engine/duckdb.ts maps them: Arrow type names, bigint and
// decimals scaled, by the app's own tableRows.

import { createRequire } from "node:module";
import path from "node:path";
import { tableRows } from "../../lib/dataHub/engine/duckdb";
import type { EngineHandle, EngineQueryResult } from "../../lib/dataHub/engine/types";

type Bindings = {
  instantiate(progress?: (p: unknown) => void): Promise<unknown>;
  open(config: Record<string, unknown>): void;
  connect(): { query(sql: string): { schema: { fields: { name: string; type: unknown }[] }; numRows: number; [Symbol.iterator](): Iterator<{ toArray(): unknown[] }> }; close(): void };
  registerFileBuffer(name: string, buffer: Uint8Array): void;
  copyFileToBuffer(name: string): Uint8Array;
  dropFile(name: string): void;
};

let shared: Promise<Bindings> | null = null;

/** One WebAssembly instance for the whole test process: compiling and starting it costs ~350 MB, and every test cleans up the files it registered. */
function wasmDatabase(): Promise<Bindings> {
  if (!shared) {
    shared = (async () => {
      // the package's "exports" map doesn't list package.json or the dist files, so the files are reached by path (Vitest runs from the repository root)
      const require = createRequire(path.join(process.cwd(), "package.json"));
      const dist = path.join(process.cwd(), "node_modules", "@duckdb", "duckdb-wasm", "dist");
      const duckdb = require(path.join(dist, "duckdb-node-blocking.cjs"));
      const bundles = {
        mvp: { mainModule: path.join(dist, "duckdb-mvp.wasm"), mainWorker: path.join(dist, "duckdb-node-mvp.worker.cjs") },
        eh: { mainModule: path.join(dist, "duckdb-eh.wasm"), mainWorker: path.join(dist, "duckdb-node-eh.worker.cjs") },
      };
      const db: Bindings = await duckdb.createDuckDB(bundles, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
      await db.instantiate(() => {});
      db.open({});
      return db;
    })();
  }
  return shared;
}

export async function wasmEngine(): Promise<EngineHandle> {
  const db = await wasmDatabase();
  const connection = db.connect();
  const registered = new Set<string>();
  /** Points every `COPY ... TO 'x.parquet' (options)` at an empty in-memory file of that name. */
  const writesToMemory = (sql: string) =>
    sql.replace(/\bTO '([^'/\\]+\.parquet)' \(([^)]*)\)/g, (_match, name: string, options: string) => {
      try {
        db.dropFile(name);
      } catch {
        // not there yet
      }
      db.registerFileBuffer(name, new Uint8Array(0));
      registered.add(name);
      return `TO '${name}' (${options}, USE_TMP_FILE false)`;
    });
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      const table = connection.query(writesToMemory(sql));
      const columns = table.schema.fields.map((f) => ({ name: f.name, type: String(f.type) }));
      return { columns, rowCount: table.numRows, rows: tableRows(table) };
    },
    queryArrow: async (sql: string) => {
      const table = connection.query(writesToMemory(sql));
      return {
        rowCount: table.numRows,
        columns: table.schema.fields.map((f, i) => {
          const vector = (table as unknown as { getChildAt(index: number): { length: number; get(row: number): unknown } }).getChildAt(i);
          return { name: f.name, type: String(f.type), length: vector.length, get: (row: number) => vector.get(row), isNull: (row: number) => vector.get(row) === null };
        }),
      };
    },
    registerFile: async (name: string, file: File | Blob) => {
      db.registerFileBuffer(name, new Uint8Array(await file.arrayBuffer()));
      registered.add(name);
    },
    registerFileURL: async () => {},
    readFile: async (name: string) => db.copyFileToBuffer(name).slice(), // a copy: the runtime hands back a view of module memory that a later dropFile frees (in a tab the bytes come over a message, already a copy)
    dropFile: async (name: string) => {
      try {
        db.dropFile(name);
      } catch {
        // already gone
      }
      registered.delete(name);
    },
    close: async () => {
      for (const name of registered) {
        try {
          db.dropFile(name);
        } catch {
          // already gone
        }
      }
      registered.clear();
      connection.close();
    },
  };
}
