import { describe, it, expect, beforeAll } from "vitest";
import { fileURLToPath } from "node:url";
import path from "node:path";
import initSqlJs from "sql.js";
import { parseSqlite, resetSqlJsForTests } from "../../lib/dataHub/parse/sqlite";

const wasmDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../node_modules/sql.js/dist/");

async function buildSqliteBuffer(): Promise<ArrayBuffer> {
  const SQL = await initSqlJs({ locateFile: (f) => path.join(wasmDir, f) });
  const db = new SQL.Database();
  db.run("CREATE TABLE people (id INTEGER, name TEXT)");
  db.run("INSERT INTO people VALUES (1, 'Alice'), (2, 'Bob')");
  db.run("CREATE TABLE other (x INTEGER)");
  const bytes = db.export();
  db.close();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe("parseSqlite", () => {
  beforeAll(() => {
    resetSqlJsForTests();
  });

  it("lists all tables and defaults to the alphabetically first one", async () => {
    const buffer = await buildSqliteBuffer();
    const result = await parseSqlite(buffer, { locateFile: (f) => path.join(wasmDir, f) });
    expect(result.tableNames.sort()).toEqual(["other", "people"]);
    // "other" sorts before "people" and has zero rows — headers must still be
    // reported correctly (this is the exact case that breaks a naive db.exec()-only
    // implementation, since sql.js omits the result entirely for zero-row selects).
    expect(result.headers).toEqual(["x"]);
    expect(result.rows).toEqual([]);
  });

  it("reads a specific named table", async () => {
    const buffer = await buildSqliteBuffer();
    const result = await parseSqlite(buffer, {
      tableName: "people",
      locateFile: (f) => path.join(wasmDir, f),
    });
    expect(result.headers).toEqual(["id", "name"]);
    expect(result.rows).toEqual([
      [1, "Alice"],
      [2, "Bob"],
    ]);
  });

  it("runs a read-only SELECT query", async () => {
    const buffer = await buildSqliteBuffer();
    const result = await parseSqlite(buffer, {
      query: "SELECT name FROM people WHERE id = 2",
      locateFile: (f) => path.join(wasmDir, f),
    });
    expect(result.headers).toEqual(["name"]);
    expect(result.rows).toEqual([["Bob"]]);
  });

  it("rejects a non-SELECT query", async () => {
    const buffer = await buildSqliteBuffer();
    await expect(
      parseSqlite(buffer, {
        query: "DROP TABLE people",
        locateFile: (f) => path.join(wasmDir, f),
      }),
    ).rejects.toThrow(/SELECT/);
  });

  it("rejects a multi-statement query", async () => {
    const buffer = await buildSqliteBuffer();
    await expect(
      parseSqlite(buffer, {
        query: "SELECT * FROM people; DROP TABLE people;",
        locateFile: (f) => path.join(wasmDir, f),
      }),
    ).rejects.toThrow(/single statement/);
  });
});
