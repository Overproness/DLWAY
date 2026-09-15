// Heavy module — never import this directly outside lib/dataHub/engine/. Use index.ts's
// createEngine(), which loads this via a dynamic import so @duckdb/duckdb-wasm never lands in a
// shared/eagerly-loaded bundle (enforced by scripts/check-bundle-discipline.mjs).
//
// Self-hosted, single bundle: duckdb.getJsDelivrBundles() is a CDN fetch and breaks offline —
// fatal for a local-first product (see scripts/postinstall-duckdb.mjs). Deliberately the "eh"
// (exception-handling, single-threaded) bundle only, not "coi": the threaded bundle needs
// COOP: same-origin / COEP: require-corp response headers, which would break the Firebase auth
// popup flow. That means no cross-origin isolation and no wasm threads in M1 — a real ceiling on
// throughput for very large sources, accepted deliberately rather than rediscovered later.

import * as duckdb from "@duckdb/duckdb-wasm";
import type { ArrowPage, ColumnVector, EngineColumn, EngineHandle, EngineQueryResult } from "./types";

// Derived from AsyncDuckDBConnection.query()'s own return type rather than imported from the
// top-level "apache-arrow" package: duckdb-wasm bundles its own nested apache-arrow dependency,
// which TS treats as a structurally distinct (if identical-looking) Table type from the
// workspace's top-level one — importing the wrong one here breaks assignability at the call site.
type QueryResultTable = Awaited<ReturnType<duckdb.AsyncDuckDBConnection["query"]>>;

const BUNDLE: duckdb.DuckDBBundle = {
  mainModule: "/duckdb/duckdb-eh.wasm",
  mainWorker: "/duckdb/duckdb-browser-eh.worker.js",
  pthreadWorker: null,
};

let dbPromise: Promise<duckdb.AsyncDuckDB> | null = null;

function instantiateDb(): Promise<duckdb.AsyncDuckDB> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const worker = new Worker(BUNDLE.mainWorker!);
      const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
      const db = new duckdb.AsyncDuckDB(logger, worker);
      await db.instantiate(BUNDLE.mainModule, BUNDLE.pthreadWorker);
      return db;
    })().catch((err: unknown) => {
      // Don't cache a permanent failure — a transient issue (e.g. offline on first load before
      // the wasm asset is cached) shouldn't wedge every future call.
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

// arrow.Table rows come back as bigint for integer columns (DuckDB's BIGINT) and can't be
// structurally cloned/JSON-serialized as-is; downgrade to number where it's lossless, else a
// string so at least nothing throws.
//
// DuckDB HUGEINT / DECIMAL (e.g. the result of sum() on a BIGINT column) come back from
// duckdb-wasm's bundled Arrow as a `DecimalBigNum` object — array-indexed 128-bit storage whose
// own toJSON() returns a *pre-quoted* string (`'"300"'`), so JSON.stringify / structuredClone
// mangle it. Its String()/Number()/valueOf() are all clean, so it's downgraded the same way as a
// bigint: an exact number when it round-trips losslessly, otherwise the decimal string.
export function coerceCell(value: unknown): unknown {
  if (typeof value === "bigint") {
    return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  }
  if (value !== null && typeof value === "object" && (value as { constructor?: { name?: string } }).constructor?.name === "DecimalBigNum") {
    const s = String(value);
    const n = Number(s);
    return Number.isFinite(n) && String(n) === s ? n : s;
  }
  return value;
}

// Wraps one arrow.Table column as the light ColumnVector interface — apache-arrow's own Vector
// type never crosses back out of this function.
function wrapColumn(table: QueryResultTable, index: number): ColumnVector {
  const field = table.schema.fields[index];
  const vector = table.getChildAt(index);
  if (!vector) {
    return { name: field.name, type: String(field.type), length: table.numRows, get: () => null, isNull: () => true };
  }
  return {
    name: field.name,
    type: String(field.type),
    length: table.numRows,
    get(row: number): unknown {
      return coerceCell(vector.get(row));
    },
    isNull(row: number): boolean {
      return !vector.isValid(row);
    },
  };
}

/** Opens a new connection against the shared (lazily-instantiated, then memoized) engine
 *  instance. Instantiation compiles a ~36MB wasm module, so callers should hold onto and reuse
 *  the returned handle rather than creating one per query. */
export async function createEngine(): Promise<EngineHandle> {
  const db = await instantiateDb();
  const conn = await db.connect();

  return {
    async query(sql: string): Promise<EngineQueryResult> {
      const table = await conn.query(sql);
      const columns: EngineColumn[] = table.schema.fields.map((f) => ({
        name: f.name,
        type: String(f.type),
      }));
      const rows: unknown[][] = [];
      for (const row of table) {
        // row is a StructRowProxy — numeric indexing isn't defined on it, only name access and
        // toArray()/toJSON(); toArray() preserves column order, matching `columns` above.
        rows.push((row.toArray() as unknown[]).map(coerceCell));
      }
      return { columns, rowCount: table.numRows, rows };
    },
    async queryArrow(sql: string): Promise<ArrowPage> {
      const table = await conn.query(sql);
      const columns = table.schema.fields.map((_field, i) => wrapColumn(table, i));
      return { columns, rowCount: table.numRows };
    },
    async registerFile(name: string, file: File | Blob): Promise<void> {
      await db.registerFileHandle(name, file, duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, true);
    },
    async registerFileURL(name: string, url: string): Promise<void> {
      await db.registerFileURL(name, url, duckdb.DuckDBDataProtocol.HTTP, false);
    },
    async readFile(name: string): Promise<Uint8Array> {
      return db.copyFileToBuffer(name);
    },
    async dropFile(name: string): Promise<void> {
      await db.dropFile(name);
    },
    async close(): Promise<void> {
      await conn.close();
    },
  };
}
