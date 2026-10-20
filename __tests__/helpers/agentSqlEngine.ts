// Real SQLite executes fixture SQL. Only DuckDB-specific readers and the Parquet codec are replaced;
// storage, artifact versions, preprocessing, generated classical training, and agent execution stay real.
import { createRequire } from "node:module";
import type { EngineHandle, EngineQueryResult } from "@/lib/dataHub/engine/types";
type Statement = { all(): Record<string, unknown>[]; columns(): { name: string; type: string | null }[]; run(...values: unknown[]): unknown };
type Database = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Database };
export function agentSqlEngine() {
  const db = new DatabaseSync(":memory:"), files = new Map<string, string>(), outputs = new Map<string, Uint8Array>(), statements: string[] = [];
  let next = 0;
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  function register(name: string, text: string) {
    let headers: string[], rows: unknown[][];
    if (text.startsWith("PAR1")) ({ headers, rows } = JSON.parse(text.slice(4, -4)));
    else {
      const lines = text.trim().split(/\r?\n/).map(line => line.split(",").map(value => value.replace(/^"(.*)"$/, "$1")));
      headers = lines.shift()!; rows = lines.map(row => row.map(value => value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : value));
    }
    const table = `fixture_${next++}`;
    db.exec(`CREATE TABLE ${quote(table)} (${headers.map((header, index) => `${quote(header)} ${rows.some(row => typeof row[index] === "number") ? "REAL" : "TEXT"}`).join(",")})`);
    const insert = db.prepare(`INSERT INTO ${quote(table)} VALUES (${headers.map(() => "?").join(",")})`);
    for (const row of rows) insert.run(...row);
    files.set(name, table);
  }
  function translate(sql: string) {
    return sql.replace(/read_(?:csv_auto|csv|parquet)\('((?:[^']|'')*)'[^)]*\)/gi, (_, name: string) => { const table = files.get(name.replaceAll("''", "'")); if (!table) throw new Error(`Unknown fixture file ${name}`); return quote(table); }).replace(/TRY_CAST\(/g, "CAST(").replace(/CREATE OR REPLACE TEMP VIEW ("[^"]+")/g, (_, name: string) => { db.exec(`DROP VIEW IF EXISTS ${name}`); return `CREATE TEMP VIEW ${name}`; });
  }
  const query = async (sql: string): Promise<EngineQueryResult> => {
    statements.push(sql);
    const copy = /^COPY\s*\(([\s\S]*)\)\s+TO\s+'([^']+)'\s*\(FORMAT/i.exec(sql);
    if (copy) {
      const result = await query(copy[1]); outputs.set(copy[2], new TextEncoder().encode(`PAR1${JSON.stringify({ headers: result.columns.map(column => column.name), rows: result.rows })}PAR1`));
      return { columns: [], rows: [], rowCount: 0 };
    }
    const translated = translate(sql);
    if (/^(?:CREATE|DROP)\b/i.test(translated.trim())) { db.exec(translated); return { columns: [], rows: [], rowCount: 0 }; }
    const statement = db.prepare(translated), rows = statement.all(), columns = statement.columns();
    return { columns: columns.map((column, index) => ({ name: column.name, type: column.type === "REAL" || rows.some(row => typeof row[columns[index].name] === "number") ? "Float64" : "Utf8" })), rows: rows.map(row => columns.map(column => row[column.name])), rowCount: rows.length };
  };
  const engine: EngineHandle = { query, queryArrow: async () => ({ columns: [], rowCount: 0 }), registerFile: async (name, file) => register(name, await file.text()), registerFileURL: async () => { throw new Error("No external data in fixture."); }, readFile: async name => outputs.get(name) ?? new Uint8Array(), dropFile: async name => { files.delete(name); outputs.delete(name); }, close: async () => {} };
  return { engine, statements, dispose: () => db.close() };
}
