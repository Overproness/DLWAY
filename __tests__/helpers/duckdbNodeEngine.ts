// A REAL DuckDB, bridged to the EngineHandle the pipelines use, for the opt-in tests that check SQL against it. Two engines can stand behind it:
//
//  - DuckDB's Node build — set DLWAY_LIVE_DUCKDB to its entry point (after `npm install @duckdb/node-api` in a folder of your choice):
//      DLWAY_LIVE_DUCKDB=/path/to/node_modules/@duckdb/node-api/lib/index.js npx vitest run __tests__/live
//    Registered files are written to a temporary folder and the SQL's quoted names are pointed at them; files DuckDB writes itself (COPY ... TO 'x.parquet') land there too and are
//    read back by name. Fast, and the memory it uses is its own, outside the JavaScript heap.
//  - DuckDB-WASM, the engine the app runs in the browser — set DLWAY_LIVE_DUCKDB=wasm (it is already in node_modules). The same module and SQL as the tab, driven through its Node
//    runtime (see duckdbWasmNodeEngine.ts). Slower, bounded by WebAssembly's 4 GB, and the one that says whether a statement works in the browser's DuckDB version.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { EngineHandle, EngineQueryResult } from "../../lib/dataHub/engine/types";

export const DUCKDB_MODULE = process.env.DLWAY_LIVE_DUCKDB;
export const DUCKDB_ENABLED = !!DUCKDB_MODULE;

/** True when the tests run against DuckDB-WASM rather than the Node build. */
export const USING_WASM = DUCKDB_MODULE === "wasm";

export async function realEngine(): Promise<EngineHandle> {
  if (USING_WASM) return (await import("./duckdbWasmNodeEngine")).wasmEngine();
  const { DuckDBInstance } = await import(/* @vite-ignore */ pathToFileURL(DUCKDB_MODULE!).href);
  const instance = await DuckDBInstance.create(":memory:");
  const connection = await instance.connect();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-duck-"));
  const names = new Map<string, string>();
  const onDisk = (name: string) => path.join(folder, name.replace(/[^A-Za-z0-9._-]/g, "_"));
  const rewrite = (sql: string) => {
    let out = sql;
    for (const [name, file] of names) out = out.split(`'${name}'`).join(`'${file.replaceAll("\\", "/")}'`);
    // a name DuckDB is about to WRITE (COPY ... TO 'x.parquet' or 'x.csv') goes to the folder too (a CSV used to be written into the working directory and left there)
    out = out.replace(/TO '([^'/\\]+\.(?:parquet|csv))'/g, (_match, name: string) => {
      const file = onDisk(name);
      names.set(name, file);
      return `TO '${file.replaceAll("\\", "/")}'`;
    });
    return out;
  };
  const kind = (type: string) => (/^(DOUBLE|FLOAT|DECIMAL)/i.test(type) ? "Float64" : /INT/i.test(type) ? "Int64" : /BOOL/i.test(type) ? "Bool" : "Utf8");
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      const reader = await connection.runAndReadAll(rewrite(sql));
      const columns = reader.columnNames().map((name: string, i: number) => ({ name, type: kind(String(reader.columnTypes()[i])) }));
      const rows = reader.getRows().map((row: unknown[]) => row.map((v) => (typeof v === "bigint" ? Number(v) : v && typeof v === "object" ? String(v) : v)));
      return { columns, rowCount: rows.length, rows } as EngineQueryResult;
    },
    queryArrow: async (sql: string) => {
      const reader = await connection.runAndReadAll(rewrite(sql));
      const rows = reader.getRows() as unknown[][];
      return {
        rowCount: rows.length,
        columns: reader.columnNames().map((name: string, c: number) => ({
          name,
          type: kind(String(reader.columnTypes()[c])),
          length: rows.length,
          get: (row: number) => (typeof rows[row][c] === "bigint" ? Number(rows[row][c]) : rows[row][c]),
          isNull: (row: number) => rows[row][c] === null,
        })),
      };
    },
    registerFile: async (name: string, file: File | Blob) => {
      const target = onDisk(name);
      fs.writeFileSync(target, Buffer.from(await file.arrayBuffer()));
      names.set(name, target);
    },
    registerFileURL: async () => {},
    readFile: async (name: string) => new Uint8Array(fs.readFileSync(names.get(name) ?? onDisk(name))),
    dropFile: async (name: string) => {
      const file = names.get(name);
      if (file) fs.rmSync(file, { force: true });
      names.delete(name);
    },
    close: async () => {
      fs.rmSync(folder, { recursive: true, force: true });
    },
  };
}
