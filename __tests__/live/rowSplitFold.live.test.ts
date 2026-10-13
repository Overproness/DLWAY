// Opt-in: the Split rows step folds into SQL (so a table of any size is split in DuckDB) and gives every row the same part as the in-memory step, for all four ways of splitting,
// on a REAL DuckDB. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { rowSplit } from "../../lib/ml/preprocessing/transforms/mlprep/rowSplit";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import { hash32 } from "../../lib/dataHub/transform/rowSplit";
import { hash32Sql } from "../../lib/dataHub/transform/foldRowSplit";
import { quoteLiteral } from "../../lib/dataHub/engine/sql";
import type { CellValue, ColumnType, DataFrame, PipelineStep } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

type Kind = "VARCHAR" | "BIGINT" | "DOUBLE" | "TIMESTAMP" | "DATE" | "BOOLEAN";
interface Col {
  name: string;
  kind: Kind;
  values: CellValue[];
}

const jsType: Record<Kind, ColumnType> = { VARCHAR: "string", BIGINT: "int64", DOUBLE: "float64", TIMESTAMP: "datetime", DATE: "datetime", BOOLEAN: "boolean" };
const lit = (v: CellValue, kind: Kind): string => (v === null ? "NULL" : kind === "VARCHAR" ? quoteLiteral(String(v)) : kind === "BOOLEAN" ? (v ? "TRUE" : "FALSE") : kind === "TIMESTAMP" || kind === "DATE" ? `${kind} ${quoteLiteral(String(v))}` : String(v));
const ms = (iso: string) => Date.parse(`${iso.replace(" ", "T")}${iso.length === 10 ? "T00:00:00" : ""}Z`);

async function table(engine: EngineHandle, columns: Col[]): Promise<{ name: string; df: DataFrame }> {
  const name = `rs_${Math.random().toString(36).slice(2)}`;
  const rowCount = columns[0].values.length;
  await engine.query(`CREATE TABLE ${name} (${columns.map((c) => `"${c.name}" ${c.kind}`).join(", ")})`);
  for (let from = 0; from < rowCount; from += 200) {
    const slice = Array.from({ length: Math.min(200, rowCount - from) }, (_, k) => from + k);
    await engine.query(`INSERT INTO ${name} VALUES ${slice.map((r) => `(${columns.map((c) => lit(c.values[r], c.kind)).join(", ")})`).join(", ")}`);
  }
  const df: DataFrame = {
    rowCount,
    columns: columns.map((c) => ({ name: c.name, type: jsType[c.kind], values: c.kind === "TIMESTAMP" || c.kind === "DATE" ? c.values.map((v) => (v === null ? null : ms(String(v)))) : c.values })),
  };
  return { name, df };
}

const step = (params: Record<string, unknown>): PipelineStep => ({ id: "s", transformId: "row-split", enabled: true, params });

async function both(engine: EngineHandle, name: string, df: DataFrame, params: Record<string, unknown>) {
  const compiled = await compileStepsWithMultiInput([step(params)], name, { projectId: "p", engine });
  const js = rowSplit.fitTransform(df, params as never).result.df;
  const jsSplit = js.columns.find((c) => c.name === "split")!.values;
  const sql = compiled.sql ? await engine.query(compiled.sql) : null;
  const at = sql ? sql.columns.findIndex((c) => c.name === "split") : -1;
  return { compiled, jsSplit, sqlSplit: sql ? sql.rows.map((r) => r[at]) : null, columns: sql?.columns.map((c) => c.name) ?? [], jsColumns: js.columns.map((c) => c.name) };
}

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe.skipIf(!DUCKDB_ENABLED)("Split rows as SQL gives the in-memory step's parts", { timeout: 600_000 }, () => {
  it("the hash is the same number, for texts of every kind", async () => {
    const engine = await realEngine();
    for (const seed of [0, 1, 42, 123456789, -5, 2 ** 31 + 7]) {
      for (const text of ["", "0", "7", "customer-17", "Zoë", "a b", "日本語", "x".repeat(300)]) {
        const sql = Number((await engine.query(`SELECT ${hash32Sql(seed, quoteLiteral(text))}`)).rows[0][0]);
        expect(sql, `${seed} ${JSON.stringify(text)}`).toBe(hash32(seed, text));
      }
    }
  });

  it("random: with the position as the key, with a text key, with a whole-number key and with empty keys", async () => {
    const engine = await realEngine();
    const random = seeded(3);
    const n = 137;
    const ids = Array.from({ length: n }, (_, i) => (random() < 0.1 ? null : `c-${i * 7919 % 1000}`));
    const numbers = Array.from({ length: n }, (_, i) => (random() < 0.1 ? null : (i * 31) % 500));
    const { name, df } = await table(engine, [
      { name: "id", kind: "VARCHAR", values: ids },
      { name: "n", kind: "BIGINT", values: numbers },
      { name: "v", kind: "DOUBLE", values: Array.from({ length: n }, (_, i) => i / 3) },
    ]);
    for (const keyColumn of [undefined, "id", "n"]) {
      for (const [trainPercent, valPercent, testPercent] of [[70, 15, 15], [60, 20, 20], [100, 0, 0], [50, 0, 50], [33.3, 33.3, 33.4]]) {
        for (const seed of [42, 7, 0]) {
          const params = { mode: "random", trainPercent, valPercent, testPercent, seed, ...(keyColumn ? { keyColumn } : {}) };
          const { compiled, jsSplit, sqlSplit } = await both(engine, name, df, params);
          expect(compiled.blockedAtStepId, JSON.stringify(params)).toBeNull();
          expect(sqlSplit, JSON.stringify(params)).toEqual(jsSplit);
        }
      }
    }
  });

  it("stratified: by text with empties, by a few numbers, by many numbers (quartiles) and by true or false", async () => {
    const engine = await realEngine();
    const random = seeded(5);
    const n = 160;
    const plans = Array.from({ length: n }, () => (random() < 0.08 ? null : random() < 0.3 ? "" : ["basic", "pro", "team", "free"][Math.floor(random() * 4)]));
    const few = Array.from({ length: n }, () => (random() < 0.1 ? null : Math.floor(random() * 4)));
    const many = Array.from({ length: n }, () => (random() < 0.1 ? null : Math.round(random() * 1000) / 7));
    const flags = Array.from({ length: n }, () => (random() < 0.1 ? null : random() < 0.3));
    const textNumbers = Array.from({ length: n }, () => (random() < 0.1 ? "" : String(Math.floor(random() * 300))));
    const { name, df } = await table(engine, [
      { name: "plan", kind: "VARCHAR", values: plans },
      { name: "few", kind: "BIGINT", values: few },
      { name: "many", kind: "DOUBLE", values: many },
      { name: "flag", kind: "BOOLEAN", values: flags },
      { name: "tn", kind: "VARCHAR", values: textNumbers },
    ]);
    for (const column of ["plan", "few", "many", "flag", "tn"]) {
      for (const seed of [42, 9]) {
        const params = { mode: "stratified", trainPercent: 70, valPercent: 15, testPercent: 15, seed, column };
        const { compiled, jsSplit, sqlSplit } = await both(engine, name, df, params);
        expect(compiled.blockedAtStepId, column).toBeNull();
        expect(sqlSplit, `${column} ${seed}`).toEqual(jsSplit);
      }
    }
  });

  it("grouped: by text with empties and by a whole number, with a key column", async () => {
    const engine = await realEngine();
    const random = seeded(8);
    const n = 150;
    const customers = Array.from({ length: n }, () => (random() < 0.1 ? null : random() < 0.05 ? "  " : `cust-${Math.floor(random() * 40)}`));
    const accounts = Array.from({ length: n }, () => (random() < 0.1 ? null : Math.floor(random() * 30)));
    const { name, df } = await table(engine, [
      { name: "customer", kind: "VARCHAR", values: customers },
      { name: "account", kind: "BIGINT", values: accounts },
      { name: "rid", kind: "BIGINT", values: Array.from({ length: n }, (_, i) => i * 3) },
    ]);
    for (const column of ["customer", "account"]) {
      for (const keyColumn of [undefined, "rid"]) {
        for (const seed of [42, 11]) {
          const params = { mode: "grouped", trainPercent: 70, valPercent: 15, testPercent: 15, seed, column, ...(keyColumn ? { keyColumn } : {}) };
          const { compiled, jsSplit, sqlSplit } = await both(engine, name, df, params);
          expect(compiled.blockedAtStepId, JSON.stringify(params)).toBeNull();
          expect(sqlSplit, JSON.stringify(params)).toEqual(jsSplit);
        }
      }
    }
  });

  it("by time: dates, moments and numbers, with empty ones first", async () => {
    const engine = await realEngine();
    const random = seeded(12);
    const n = 120;
    const day = () => `20${10 + Math.floor(random() * 12)}-${String(1 + Math.floor(random() * 12)).padStart(2, "0")}-${String(1 + Math.floor(random() * 28)).padStart(2, "0")}`;
    const dates = Array.from({ length: n }, () => (random() < 0.1 ? null : day()));
    const moments = Array.from({ length: n }, () => (random() < 0.1 ? null : `${day()} ${String(Math.floor(random() * 24)).padStart(2, "0")}:00:00`));
    const numbers = Array.from({ length: n }, () => (random() < 0.1 ? null : Math.floor(random() * 15)));
    const { name, df } = await table(engine, [
      { name: "d", kind: "DATE", values: dates },
      { name: "t", kind: "TIMESTAMP", values: moments },
      { name: "x", kind: "BIGINT", values: numbers },
    ]);
    for (const column of ["d", "t", "x"]) {
      const params = { mode: "time", trainPercent: 70, valPercent: 15, testPercent: 15, seed: 42, column };
      const { compiled, jsSplit, sqlSplit } = await both(engine, name, df, params);
      expect(compiled.blockedAtStepId, column).toBeNull();
      expect(sqlSplit, column).toEqual(jsSplit);
    }
  });

  it("keeping the test rows already there, and replacing an older split column", async () => {
    const engine = await realEngine();
    const random = seeded(21);
    const n = 130;
    const previous = Array.from({ length: n }, () => (random() < 0.2 ? "test" : random() < 0.05 ? " Test " : random() < 0.5 ? "train" : "val"));
    const plan = Array.from({ length: n }, () => ["a", "b", "c"][Math.floor(random() * 3)]);
    const { name, df } = await table(engine, [
      { name: "plan", kind: "VARCHAR", values: plan },
      { name: "split", kind: "VARCHAR", values: previous },
    ]);
    for (const mode of ["random", "stratified", "grouped"]) {
      for (const lockTest of [true, false]) {
        const params = { mode, trainPercent: 70, valPercent: 15, testPercent: 15, seed: 42, lockTest, ...(mode === "random" ? {} : { column: "plan" }) };
        const { compiled, jsSplit, sqlSplit, columns, jsColumns } = await both(engine, name, df, params);
        expect(compiled.blockedAtStepId, JSON.stringify(params)).toBeNull();
        expect(columns).toEqual(jsColumns);
        expect(sqlSplit, JSON.stringify(params)).toEqual(jsSplit);
      }
    }
  });

  it("stays in memory for a decimal key, a text time column, characters beyond the first 65,536, and a column that is not there", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine, [
      { name: "k", kind: "DOUBLE", values: [1.5, 2.5, 3.5, 4.5] },
      { name: "when", kind: "VARCHAR", values: ["2020-01-01", "2020-02-01", "2020-03-01", "2020-04-01"] },
      { name: "emoji", kind: "VARCHAR", values: ["a", "b", "😀", "d"] },
    ]);
    // (The in-memory step reports an error for a missing column, so only the folding is looked at here.)
    void df;
    const blocked = async (params: Record<string, unknown>, label: string) => {
      const compiled = await compileStepsWithMultiInput([step(params)], name, { projectId: "p", engine });
      expect(compiled.sql, label).toBeNull();
      expect(compiled.blockedAtStepId, label).toBe("s");
    };
    await blocked({ mode: "random", keyColumn: "k" }, "a decimal key");
    await blocked({ mode: "time", column: "when" }, "a time column that is text");
    await blocked({ mode: "random", keyColumn: "emoji" }, "an emoji in a key");
    await blocked({ mode: "grouped", column: "emoji" }, "an emoji in a group");
    await blocked({ mode: "stratified", column: "nope" }, "a column that is not there");
    await blocked({ mode: "random", keyColumn: "nope" }, "a key that is not there");
  });

  it("the screen's preview of a table too big for memory, worked out by DuckDB, equals the in-memory preview", async () => {
    const engine = await realEngine();
    const random = seeded(33);
    const n = 300;
    const { name } = await table(engine, [
      { name: "plan", kind: "VARCHAR", values: Array.from({ length: n }, () => (random() < 0.1 ? null : ["a", "b", "c"][Math.floor(random() * 3)])) },
      { name: "customer", kind: "VARCHAR", values: Array.from({ length: n }, () => `c${Math.floor(random() * 60)}`) },
      { name: "churn", kind: "VARCHAR", values: Array.from({ length: n }, () => (random() < 0.3 ? "Yes" : "No")) },
    ]);
    const columns = (await engine.query(`DESCRIBE ${name}`)).rows.map((r) => ({ name: String(r[0]), type: String(r[1]) }));
    const small = { engine, tableSql: name, columns, rowCount: n, close: async () => {} } as never;
    const { previewRowSplit, previewRowSplitInSql } = await import("../../lib/dataHub/transform/applyRowSplit");
    for (const [mode, column] of [["random", undefined], ["stratified", "churn"], ["grouped", "customer"]] as const) {
      const config = { mode, train: 0.7, val: 0.15, test: 0.15, seed: 42, ...(column ? { column } : {}) };
      const inMemory = await previewRowSplit(small, config, "churn");
      const inSql = await previewRowSplitInSql(small, config, "churn");
      expect(inSql.summary, mode).toEqual(inMemory.summary);
      expect(inSql.balanceColumn, mode).toBe("churn");
      expect(inSql.result.notes, mode).toEqual(inMemory.result.notes);
    }
  });

  it("the table's own order is the position of each row (a guard for the single-threaded DuckDB the app ships)", async () => {
    const engine = await realEngine();
    const n = 5000;
    const { name } = await table(engine, [{ name: "i", kind: "BIGINT", values: Array.from({ length: n }, (_, i) => i) }]);
    const rows = (await engine.query(`SELECT i, row_number() OVER () - 1 AS p FROM ${name}`)).rows;
    expect(rows.every((r) => Number(r[0]) === Number(r[1]))).toBe(true);
  });
});
