// Opt-in (DLWAY_LIVE_DUCKDB=wasm): a result too big to be written into a query as values is written into a table of a REAL DuckDB (lib/dataHub/transform/foldStore.ts, D-64), and what the
// query reads out of it is what the step made, cell for cell: numbers to the last digit (a NaN, the infinities, a negative zero, the sums that are not exact), a text as itself (an empty text is not
// an empty cell), a table of more than one file, the same result once, a run that stops half way leaving nothing under the name, the oldest tables dropped past the budget, and a result of more than
// 20,000,000 values (D-66: the values go in as CSV files the engine reads with every type given, 0.14 s for every million values where the INSERTs of literals took 3 to 7 s).
import { afterAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import { MAX_TABLE_CELLS, dropStoredTables, storeColumns, type StoredColumn } from "../../lib/dataHub/transform/foldStore";
import { MAX_REPORT_CELLS, columnsQuery, reportQuery } from "../../lib/dataHub/transform/foldReport";
import type { CellValue, Column, DataFrame } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const column = (name: string, type: Column["type"], values: CellValue[]): Column => ({ name, type, values });
const frame = (...columns: Column[]): DataFrame => ({ columns, rowCount: columns[0]?.values.length ?? 0 });
const tables = async (engine: EngineHandle): Promise<string[]> => (await engine.query(`SELECT table_name FROM duckdb_tables() WHERE table_name LIKE 'fold\\_%' ESCAPE '\\' ORDER BY 1`)).rows.map((r) => String(r[0]));

describe.skipIf(!DUCKDB_ENABLED)("a result written into a table of the engine is what the step made", { timeout: 600_000 }, () => {
  afterAll(async () => dropStoredTables(await realEngine()));

  it("numbers to the last digit, a text as itself, an empty cell apart from an empty text", async () => {
    const engine = await realEngine();
    const numbers: CellValue[] = [0.1 + 0.2, 1 / 3, 5e-324, 1.7976931348623157e308, -1e-7, 123456789.123456789, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0, 0, null, 2 ** 52 + 0.5, 1e21];
    const n = numbers.length;
    const df = frame(
      column("f", "float64", numbers),
      column("i", "int64", numbers.map((_, r) => (r % 5 === 4 ? null : r % 2 ? -(2 ** 53 - 1) + r : 9_007_199_254_740_000 + r))),
      column("b", "boolean", numbers.map((_, r) => (r % 4 === 3 ? null : r % 2 === 0))),
      column("s", "string", numbers.map((_, r) => ["", null, "it's", 'say "hi"', "line\nbreak", "😀 emoji", "ünï", "\\back", "a,b", " pad ", "NULL", "'", "x", "tab\t"][r % 14])),
    );
    const query = await reportQuery({ ...df, rowCount: n }, engine);
    // few values: the query holds them (nothing is written)
    expect(query).not.toMatch(/fold_/);
    // the same through a table
    const name = await storeColumns(engine, df.columns as StoredColumn[], n);
    expect(name).toMatch(/^fold_p_[0-9a-f]+$/);
    const read = await engine.query(`SELECT * FROM "${name}"`);
    expect(read.columns.map((c) => c.name)).toEqual(["f", "i", "b", "s"]);
    expect(read.rows.length).toBe(n);
    df.columns.forEach((c, ci) =>
      c.values.forEach((v, r) => {
        const got = read.rows[r][ci];
        if (typeof v === "number" && ci === 0) {
          expect(Object.is(Number(got), v), `f row ${r}: ${String(v)} got ${String(got)}`).toBe(true);
        } else if (v === null) {
          expect(got, `${c.name} row ${r}`).toBeNull();
        } else if (typeof v === "number") {
          expect(Number(got), `${c.name} row ${r}`).toBe(v);
        } else {
          expect(got, `${c.name} row ${r}`).toBe(v);
        }
      }),
    );
  });

  it("the same result is the same table, written once; another result is another table", async () => {
    const engine = await realEngine();
    const make = (v: number): StoredColumn[] => [{ name: "x", type: "float64", values: Array.from({ length: 50 }, (_, i) => i * v) }];
    const a = await storeColumns(engine, make(1), 50);
    const again = await storeColumns(engine, make(1), 50);
    const other = await storeColumns(engine, make(2), 50);
    const numbered = await storeColumns(engine, make(1), 50, { numbered: true });
    expect(again).toBe(a);
    expect(other).not.toBe(a);
    expect(numbered, "a table with the rows' numbers is not the table without").not.toBe(a);
    const list = await tables(engine);
    expect(list.filter((t) => t === a)).toHaveLength(1);
    // the rows are numbered from 1 in their order
    const read = await engine.query(`SELECT _rn, x FROM "${numbered}" ORDER BY _rn`);
    expect(read.rows.map((r) => [Number(r[0]), Number(r[1])])).toEqual(Array.from({ length: 50 }, (_, i) => [i + 1, i]));
  });

  it("a table of many files: every row, in its order", async () => {
    const engine = await realEngine();
    // 150,000 texts of 30 characters in files of 300,000 characters: twenty files
    const rows = 150_000;
    const values = Array.from({ length: rows }, (_, i) => `row ${i} ${"y".repeat(20 - (i % 7))}`);
    const name = await storeColumns(engine, [{ name: "t", type: "string", values }, { name: "n", type: "int64", values: values.map((_, i) => i) }], rows, { chunkChars: 300_000 });
    expect(name).not.toBeNull();
    const read = await engine.query(`SELECT count(*), min(n), max(n), sum(n) FROM "${name}"`);
    expect(Number(read.rows[0][0])).toBe(rows);
    expect(Number(read.rows[0][1])).toBe(0);
    expect(Number(read.rows[0][2])).toBe(rows - 1);
    expect(Number(read.rows[0][3])).toBe((rows * (rows - 1)) / 2);
    const first = await engine.query(`SELECT t, n FROM "${name}" LIMIT 3`);
    expect(first.rows.map((r) => [r[0], Number(r[1])])).toEqual([0, 1, 2].map((i) => [values[i], i]));
    // the order the engine reads the table in is the order it was written in
    const inOrder = await engine.query(`SELECT count(*) FROM (SELECT n, row_number() OVER () - 1 AS r FROM "${name}") WHERE n <> r`);
    expect(Number(inOrder.rows[0][0])).toBe(0);
  });

  it("a cell that cannot be written leaves no table: not under the name, and not under the name it was written to", async () => {
    const engine = await realEngine();
    const before = await tables(engine);
    // the last row is the one that cannot be written (a NUL): the rows before it were written already
    const values: CellValue[] = Array.from({ length: 5000 }, (_, i) => `v${i}`);
    values.push("bad\u0000cell");
    expect(await storeColumns(engine, [{ name: "t", type: "string", values }], values.length, { chunkChars: 4000 })).toBeNull();
    // a number in a column of text, a fraction in a whole-number column, a negative zero in whole numbers
    expect(await storeColumns(engine, [{ name: "t", type: "string", values: ["a", 3] }], 2)).toBeNull();
    expect(await storeColumns(engine, [{ name: "t", type: "int64", values: [1, 2.5] }], 2)).toBeNull();
    expect(await storeColumns(engine, [{ name: "t", type: "int64", values: [1, -0] }], 2)).toBeNull();
    expect(await storeColumns(engine, [{ name: "t", type: "datetime", values: ["2024-01-01", "not a date"] }], 2), "a text in a column of dates that is no date").toBeNull();
    expect(await storeColumns(engine, [{ name: "t", type: "datetime", values: [1.5] }], 1), "a moment with a fraction of a millisecond").toBeNull();
    expect(await storeColumns(engine, [{ name: "t", type: "string", values: ["a"] }, { name: "t", type: "string", values: ["b"] }], 1), "two columns of a name").toBeNull();
    expect(await storeColumns(engine, [], 0), "no column").toBeNull();
    expect(await storeColumns(engine, [{ name: "t", type: "string", values: [] }], 0), "no row").toBeNull();
    expect(await tables(engine)).toEqual(before);
  });

  it("past the budget of values the oldest tables are dropped, the newest never", async () => {
    const engine = await realEngine();
    const make = (k: number): StoredColumn[] => [{ name: "x", type: "int64", values: Array.from({ length: 100 }, (_, i) => i + k * 1000) }];
    const budget = 250;
    const names: string[] = [];
    for (let k = 0; k < 4; k++) names.push((await storeColumns(engine, make(k + 100), 100, { budget }))!);
    const list = await tables(engine);
    expect(list, "the two oldest are gone").not.toContain(names[0]);
    expect(list).not.toContain(names[1]);
    expect(list).toContain(names[2]);
    expect(list, "the newest stays").toContain(names[3]);
    // a result bigger than the whole budget is still written: it is the newest
    const huge = await storeColumns(engine, [{ name: "x", type: "int64", values: Array.from({ length: 400 }, (_, i) => i) }], 400, { budget });
    const afterHuge = await tables(engine);
    expect(afterHuge).toContain(huge);
    expect(afterHuge, "the others this handle wrote are gone").not.toContain(names[2]);
    expect(afterHuge).not.toContain(names[3]);
    // a result that is asked for again is the newest again
    const a = (await storeColumns(engine, make(1), 100, { budget: 250 }))!;
    const b = (await storeColumns(engine, make(2), 100, { budget: 250 }))!;
    expect(await storeColumns(engine, make(1), 100, { budget: 250 })).toBe(a);
    await storeColumns(engine, make(3), 100, { budget: 250 });
    const left = await tables(engine);
    expect(left, "the one asked for again is kept").toContain(a);
    expect(left, "the one that was not is dropped").not.toContain(b);
  });

  it("a text that is the file's mark for an empty cell, a quote, a line break, an empty text and an empty cell stay what they are", async () => {
    const engine = await realEngine();
    const texts: CellValue[] = ["\\N", "<<empty cell>>", "\u0001NULL\u0001", "", null, '"', '""', 'a"b', "line1\r\nline2", "\n", ",", " ", "NULL", "null", "\\N ", "😀", "ü"];
    const name = await storeColumns(engine, [{ name: "t", type: "string", values: texts }, { name: "n", type: "float64", values: texts.map((_, i) => (i % 3 === 0 ? null : i / 4)) }], texts.length);
    expect(name).not.toBeNull();
    const read = await engine.query(`SELECT t, n FROM "${name}"`);
    expect(read.rows.map((r) => r[0])).toEqual(texts);
    expect(read.rows.map((r) => (r[1] === null ? null : Number(r[1])))).toEqual(texts.map((_, i) => (i % 3 === 0 ? null : i / 4)));
    // every mark a text of the result is: the result is not written, rather than an empty cell read where a text was
    const marks = ["\\N", "\u0001NULL\u0001", "<<empty cell>>", "\u0001\u0001"];
    expect(await storeColumns(engine, [{ name: "t", type: "string", values: marks }], marks.length)).toBeNull();
  });

  it("a row of more than the engine's default line length (2 MB) is written whole: one text of 3,000,000 characters, one of 17,000,000 with quotes, commas and line breaks, and a row of many cells that is long together", async () => {
    const engine = await realEngine();
    const pattern = 'ab"c,d\ne\r\nf ü😀 ';
    // whole repeats of the pattern: a text cut in the middle of an emoji is no text the engine can be handed back (`unsafeText`)
    const long = (n: number): string => pattern.repeat(Math.round(n / pattern.length));
    const texts: CellValue[] = ["short", long(3_000_000), null, long(17_000_000), ""];
    const wide = Array.from({ length: 40 }, (_, i) => ({ name: `w${i}`, type: "string" as const, values: texts.map((v, r) => (typeof v === "string" && v.length > 1_000 ? pattern.repeat(6_000 + i) : `${i}-${r}`)) as CellValue[] }));
    const name = await storeColumns(engine, [{ name: "t", type: "string", values: texts }, ...wide], texts.length);
    expect(name, "a line of 17 MB is written").not.toBeNull();
    const md5 = (v: string): string => createHash("md5").update(v, "utf8").digest("hex");
    const got = await engine.query(`SELECT md5(t) AS h FROM "${name}" WHERE t IS NOT NULL`);
    expect(new Set(got.rows.map((r) => r[0])), "every text is what it was, to the last byte").toEqual(new Set(texts.filter((v) => v !== null).map((v) => md5(v as string))));
    const rows = await engine.query(`SELECT count(*) AS n FROM "${name}"`);
    expect(Number(rows.rows[0][0])).toBe(texts.length);
  });

  it("a result of more than 20,000,000 values is written, and is what the step made (D-66)", async () => {
    const engine = await realEngine();
    // 1,000,000 rows of 25 columns of every kind: 25,000,000 values, more than the 20,000,000 a result could have before
    const rows = 1_000_000;
    const kinds: Column["type"][] = ["float64", "int64", "string", "boolean", "datetime"];
    const columns: StoredColumn[] = Array.from({ length: 25 }, (_, c) => {
      const type = kinds[c % 5];
      return {
        name: `c${c}`,
        type,
        values: Array.from({ length: rows }, (_, r) => (type === "float64" ? (r % 97 === 0 ? null : (r * (c + 1)) / 7) : type === "int64" ? r * 3 + c : type === "string" ? (r % 89 === 0 ? null : `t${r % 1000}`) : type === "boolean" ? r % 2 === 0 : (r % 83 === 0 ? null : 1_700_000_000_000 - (r % 5000) * 86_400_000))),
      };
    });
    const started = Date.now();
    const name = await storeColumns(engine, columns, rows, { budget: 10 });
    const seconds = (Date.now() - started) / 1000;
    console.log(`D-66: ${rows * 25} values written in ${seconds.toFixed(1)} s (${(seconds / 25).toFixed(2)} s for every million)`);
    expect(name).toMatch(/^fold_p_[0-9a-f]+$/);
    const count = await engine.query(`SELECT count(*), sum(c1), sum(CAST(c3 AS INTEGER)), count(c0), count(c2), count(c4) FROM "${name}"`);
    const expectSum = (c: number) => Array.from({ length: rows }, (_, r) => r * 3 + c).reduce((x, y) => x + y, 0);
    expect(Number(count.rows[0][0])).toBe(rows);
    expect(Number(count.rows[0][1])).toBe(expectSum(1));
    expect(Number(count.rows[0][2])).toBe(rows / 2);
    expect(Number(count.rows[0][3])).toBe(rows - Math.ceil(rows / 97));
    expect(Number(count.rows[0][4])).toBe(rows - Math.ceil(rows / 89));
    expect(Number(count.rows[0][5])).toBe(rows - Math.ceil(rows / 83));
    // the rows are in the order they were written in, and the first, a middle and the last are what they were
    const spot = [0, 1, 96, 97, 499_999, rows - 1];
    for (const r of spot) {
      const got = (await engine.query(`SELECT * FROM (SELECT *, row_number() OVER () - 1 AS _r FROM "${name}") WHERE _r = ${r}`)).rows[0];
      columns.forEach((c, ci) => {
        const v = c.values[r];
        if (v === null) expect(got[ci], `row ${r} ${c.name}`).toBeNull();
        else if (c.type === "float64") expect(Object.is(Number(got[ci]), v), `row ${r} ${c.name}: ${String(got[ci])} vs ${String(v)}`).toBe(true);
        else if (c.type === "boolean" || c.type === "string") expect(got[ci], `row ${r} ${c.name}`).toBe(v);
        else expect(Number(got[ci]), `row ${r} ${c.name}`).toBe(v);
      });
    }
    expect(await tables(engine)).toContain(name);
  });

  it("a result no engine could hold is not written: more than MAX_TABLE_CELLS values (nothing is allocated to say so), and the values of the columns joined to a table count with the rows' numbers", async () => {
    const engine = await realEngine();
    const before = await tables(engine);
    const rows = Math.floor(MAX_TABLE_CELLS / 2) + 1;
    expect(await storeColumns(engine, [{ name: "x", type: "float64", values: [] }, { name: "y", type: "float64", values: [] }], rows)).toBeNull();
    const read = frame(column("a", "float64", new Array<number>(10).fill(0)));
    const written = frame(column("a", "float64", new Array<number>(10).fill(0)), column("z", "float64", new Array<number>(10).fill(2)));
    const ok = await columnsQuery(written, read, [{ name: "a", type: "float64" }], "SELECT 0.0 AS a FROM range(10)", "end", engine);
    expect(ok).toBeTruthy();
    expect(await tables(engine)).toEqual(before);
    expect(MAX_REPORT_CELLS).toBeLessThan(MAX_TABLE_CELLS);
  });
});
