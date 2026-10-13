// Opt-in: the everyday wrangling tools fold into the recipe's SQL (lib/dataHub/transform/foldWrangle.ts) and give the same table as the steps in memory, on a REAL DuckDB: reverse rows,
// keep or remove rows by position, keep duplicates, count rows, index column, duplicate column, fill down / up, rank, running total and percent of total. They also stay in memory
// where the SQL would not mean the same. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import type { CellValue, DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const lit = (v: CellValue): string => (v === null ? "NULL" : typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));

// Groups with empty cells, a group of one, a NULL group key, ties, negative numbers, decimals, a repeated whole row, and an all-empty group.
const ROWS: CellValue[][] = [
  ["a", 10, 1.5, "x", true],
  ["a", null, 2.5, null, false],
  ["b", 7, null, "y", true],
  [null, 7, 3.25, "y", null],
  ["a", 10, 1.5, "x", true],
  ["b", -3, 0, null, false],
  ["c", null, null, null, null],
  ["d", 7, 4, "z", true],
  [null, 12, -2.5, "z", false],
  ["a", 5, 1.5, "w", true],
  ["b", 7, 9.75, "y", true],
];

async function table(engine: EngineHandle, rows: CellValue[][] = ROWS): Promise<{ name: string; df: DataFrame }> {
  const name = `wf_${Math.random().toString(36).slice(2)}`;
  await engine.query(`CREATE TABLE ${name} (grp VARCHAR, n INTEGER, x DOUBLE, tag VARCHAR, flag BOOLEAN)`);
  await engine.query(`INSERT INTO ${name} VALUES ${rows.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
  const col = (i: number, field: string, type: "float64" | "string" | "boolean") => ({ name: field, type, values: rows.map((r) => r[i]) });
  return { name, df: { rowCount: rows.length, columns: [col(0, "grp", "string"), col(1, "n", "float64"), col(2, "x", "float64"), col(3, "tag", "string"), col(4, "flag", "boolean")] } as DataFrame };
}

const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });
const step = (transformId: string, params: Record<string, unknown>): PipelineStep => ({ id: "s", transformId, enabled: true, params });

async function both(engine: EngineHandle, name: string, df: DataFrame, transformId: string, params: Record<string, unknown>) {
  const steps = [step(transformId, params)];
  const compiled = await compileStepsWithMultiInput(steps, name, { projectId: "p", engine });
  const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df;
  const sql = compiled.sql ? await engine.query(compiled.sql) : null;
  return { compiled, js, sql };
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" || typeof b === "number" || typeof a === "bigint" || typeof b === "bigint") {
    const [x, y] = [Number(a), Number(b)];
    if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x) || !Number.isFinite(y)) return Object.is(x, y);
    return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x));
  }
  return a === b;
};

async function equal(engine: EngineHandle, name: string, df: DataFrame, transformId: string, params: Record<string, unknown>, label: string) {
  const { compiled, js, sql } = await both(engine, name, df, transformId, params);
  expect(compiled.blockedAtStepId, label).toBeNull();
  expect(sql, label).not.toBeNull();
  expect(sql!.columns.map((c) => c.name), `${label}: columns`).toEqual(js.columns.map((c) => c.name));
  expect(sql!.rowCount, `${label}: rows`).toBe(js.rowCount);
  js.columns.forEach((c, i) => c.values.forEach((v, r) => expect(same(sql!.rows[r][i], v), `${label}: ${c.name} row ${r}: SQL ${String(sql!.rows[r][i])} vs JS ${String(v)}`).toBe(true)));
}

describe.skipIf(!DUCKDB_ENABLED)("the everyday wrangling tools fold into SQL", { timeout: 240_000 }, () => {
  it("reverse rows, count rows, duplicate column and index column", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    await equal(engine, name, df, "reverse-rows", {}, "reverse");
    await equal(engine, name, df, "count-rows", { outputName: "How many" }, "count");
    await equal(engine, name, df, "count-rows", {}, "count, default name");
    await equal(engine, name, df, "duplicate-column", { column: "tag" }, "duplicate");
    await equal(engine, name, df, "duplicate-column", { column: "n", outputName: "grp" }, "duplicate into a name in use");
    for (const position of ["start", "end"]) {
      await equal(engine, name, df, "index-column", { position }, `index ${position}`);
      await equal(engine, name, df, "index-column", { outputName: "No", start: 100, step: 5, position }, `index from 100 by 5 ${position}`);
      await equal(engine, name, df, "index-column", { outputName: "x", start: 0.5, step: 0.25, position }, `index by quarters into a name in use, ${position}`);
      await equal(engine, name, df, "index-column", { start: -3, step: -2, position }, `index counting down, ${position}`);
    }
  });

  it("keep or remove rows by position: the first, the last, a range, every other group", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const action of ["keep", "remove"]) {
      for (const count of [0, 1, 4, 11, 50]) {
        for (const part of ["top", "bottom"]) await equal(engine, name, df, "keep-rows", { action, part, count }, `${action} ${part} ${count}`);
        for (const start of [0, 3, 10, 40]) await equal(engine, name, df, "keep-rows", { action, part: "range", count, start }, `${action} range ${count} from ${start}`);
        for (const skip of [0, 1, 3]) for (const start of [0, 2]) await equal(engine, name, df, "keep-rows", { action, part: "alternate", count, start, skip }, `${action} ${count} in, ${skip} out from ${start}`);
      }
    }
  });

  it("keep duplicates: every copy or only the extra ones, by chosen columns or whole rows", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const keep of ["all", "extra"]) {
      for (const columns of [[], ["grp"], ["n"], ["grp", "n"], ["x"], ["flag"], ["tag", "flag"]]) await equal(engine, name, df, "keep-duplicates", { columns, keep }, `keep ${keep} by ${columns.join(", ") || "every column"}`);
    }
  });

  it("fill down and up: forward, backward, both, over every column or chosen ones", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const direction of ["forward", "backward", "both"]) {
      for (const columns of [[], ["n"], ["tag", "flag"], ["x", "grp"]]) await equal(engine, name, df, "fill-forward-backward", { direction, columns, limit: 0 }, `fill ${direction} ${columns.join(", ") || "all"}`);
    }
  });

  it("rank, running total and percent of total: by a number column, with or without groups, in every way", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const column of ["n", "x"]) {
      for (const groupBy of [[], ["grp"], ["flag"], ["grp", "flag"]]) {
        const tag = `${column} by ${groupBy.join(", ") || "the whole table"}`;
        for (const direction of ["desc", "asc"]) for (const ties of ["competition", "dense", "sequence"]) await equal(engine, name, df, "rank-column", { column, groupBy, direction, ties }, `rank ${tag} ${direction} ${ties}`);
        await equal(engine, name, df, "running-total", { column, groupBy }, `running total ${tag}`);
        for (const asPercent of [true, false]) await equal(engine, name, df, "percent-of-total", { column, groupBy, asPercent }, `percent of total ${tag} ${asPercent}`);
      }
    }
    await equal(engine, name, df, "rank-column", { column: "n", outputName: "x" }, "a rank named like a column gets a free name");
  });

  it("a total of 0 gives empty shares, as in memory", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine, [["a", 1, 5, "x", true], ["a", -1, -5, "x", true], ["b", 2, 3, "y", false], ["b", null, null, "y", null]]);
    await equal(engine, name, df, "percent-of-total", { column: "n", groupBy: ["grp"] }, "shares with a total of 0");
  });

  // Text and numbers with awkward values: capitals, a backslash and a quote, regular-expression characters, empty and missing cells, decimals that round oddly, infinities.
  const TRICKY: CellValue[][] = [
    ["Ann", 1.005, 5, 1.5, true],
    ["ann", 2.675, -5, 2.25, false],
    ["ANN smith", 0.1 + 0.2, 0, -0.125, null],
    ["", 1e-7, 12, 0, true],
    [null, 123456789.125, null, null, false],
    ["a\\b", -0.5, 7, 3.999, true],
    ["O'Brien", 0.5, 1, 100, false],
    ["x.y*z (1)", 2.5, 3, 0.001, null],
    ["the cat; The Cat", -2.5, 99, -7.5, true],
    ["Ann Ann", 1e20, 8, 1.005, false],
  ];
  async function trickyTable(engine: EngineHandle): Promise<{ name: string; df: DataFrame }> {
    const name = `wt_${Math.random().toString(36).slice(2)}`;
    await engine.query(`CREATE TABLE ${name} (t VARCHAR, z DOUBLE, i BIGINT, dec DECIMAL(10,3), flag BOOLEAN)`);
    await engine.query(`INSERT INTO ${name} VALUES ${TRICKY.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}, ('nan text', 'nan'::DOUBLE, 1, 1, true), ('inf text', 'inf'::DOUBLE, 2, 2, false)`);
    const rows = [...TRICKY, ["nan text", Number.NaN, 1, 1, true], ["inf text", Number.POSITIVE_INFINITY, 2, 2, false]];
    const col = (i: number, field: string, type: "float64" | "string" | "boolean" | "int64") => ({ name: field, type, values: rows.map((r) => r[i]) });
    return { name, df: { rowCount: rows.length, columns: [col(0, "t", "string"), col(1, "z", "float64"), col(2, "i", "int64"), col(3, "dec", "float64"), col(4, "flag", "boolean")] } as DataFrame };
  }

  it("merge columns: with or without empty cells left out, replacing a column, removing the originals", async () => {
    const engine = await realEngine();
    const { name, df } = await trickyTable(engine);
    for (const skipEmpty of [true, false]) {
      for (const removeOriginal of [true, false]) {
        for (const separator of [" ", ", ", "", "|"]) await equal(engine, name, df, "merge-columns", { columns: ["t", "i", "flag"], separator, resultColumnName: "joined", skipEmpty, removeOriginal }, `merge ${skipEmpty} ${removeOriginal} "${separator}"`);
        await equal(engine, name, df, "merge-columns", { columns: ["t", "flag"], separator: "-", resultColumnName: "t", skipEmpty, removeOriginal }, `merge into an existing name ${skipEmpty} ${removeOriginal}`);
      }
    }
  });

  it("find and replace: with capitals or without, the whole value or part, text with regular-expression characters, a backslash, an empty replacement", async () => {
    const engine = await realEngine();
    const { name, df } = await trickyTable(engine);
    const cases: [string, string][] = [["ann", "X"], ["Ann", "Y"], ["a", ""], [".", "-"], ["*", "+"], ["(1)", "[1]"], ["\\", "/"], ["'", "''"], ["cat", "\\1"], ["x.y*z (1)", "whole"], ["the cat; The Cat", "tc"]];
    for (const [find, replaceWith] of cases) {
      for (const matchCase of [true, false]) for (const wholeCell of [true, false]) await equal(engine, name, df, "find-replace", { columns: ["t"], find, replaceWith, matchCase, wholeCell }, `replace "${find}" with "${replaceWith}" case ${matchCase} whole ${wholeCell}`);
    }
    await equal(engine, name, df, "find-replace", { find: "n", replaceWith: "N" }, "every text column");
  });

  it("round: to the nearest at any digits (1.005 gives 1.01), up and down to whole numbers, infinities and empties, whole-number and decimal columns", async () => {
    const engine = await realEngine();
    const { name, df } = await trickyTable(engine);
    for (const decimals of [0, 1, 2, 3, 5, 10]) {
      await equal(engine, name, df, "round-numbers", { columns: ["z", "i", "dec"], decimals, mode: "nearest" }, `round nearest ${decimals}`);
      await equal(engine, name, df, "round-numbers", { decimals, mode: "nearest" }, `round every number column to ${decimals}`);
    }
    for (const mode of ["up", "down"]) await equal(engine, name, df, "round-numbers", { columns: ["z", "dec"], decimals: 0, mode }, `round ${mode} to whole numbers`);
  });

  it("arithmetic on a column: every operation, in place or in a new column, several columns at once", async () => {
    const engine = await realEngine();
    const { name, df } = await trickyTable(engine);
    const operations: [string, number[]][] = [["add", [0, 2.5, -3]], ["subtract", [1, 0.1]], ["multiply", [2, 0, -1.5, 1e200]], ["divide", [4, 0, 0.1]], ["power", [2, 0.5, 0, -1]], ["modulo", [3, 0, 2.5, -4]], ["percent-of", [50, 0]], ["abs", [1]], ["negate", [1]], ["sqrt", [1]]];
    for (const [operation, values] of operations) {
      for (const value of values) for (const outputMode of ["replace", "new"]) await equal(engine, name, df, "column-math", { columns: ["z", "i", "dec"], operation, value, outputMode }, `${operation} ${value} ${outputMode}`);
    }
  });

  const WORDS: CellValue[][] = [["a b c", 1], ["a", 2], ["", 3], [null, 4], ["  lead trail  ", 5], ["a,b;c", 6], ["aaa", 7], ["x--y--z", 8], ["ABCDEFGH", 9], ["ab", 10], ["a b c d e f g", 11], ["--", 12], ["aabaab", 13]];
  async function wordsTable(engine: EngineHandle, extra: CellValue[][] = []): Promise<{ name: string; df: DataFrame }> {
    const name = `ws_${Math.random().toString(36).slice(2)}`;
    const rows = [...WORDS, ...extra];
    await engine.query(`CREATE TABLE ${name} (s VARCHAR, k INTEGER)`);
    await engine.query(`INSERT INTO ${name} VALUES ${rows.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
    const col = (i: number, field: string, type: "float64" | "string") => ({ name: field, type, values: rows.map((r) => r[i]) });
    return { name, df: { rowCount: rows.length, columns: [col(0, "s", "string"), col(1, "k", "float64")] } as DataFrame };
  }

  it("split column into columns: at every delimiter, the first or the last, every so many characters, at positions", async () => {
    const engine = await realEngine();
    const { name, df } = await wordsTable(engine);
    const names = ["p1", "p2", "p3", "p4"];
    for (const delimiter of [" ", ",", "--", "aa", "-", "ab"]) {
      for (const occurrence of ["each", "first", "last"]) {
        const params = { column: "s", mode: "delimiter", delimiter, occurrence, resultColumnNames: names };
        if (occurrence === "last" && (delimiter === "aa" || delimiter === "--" || delimiter === "ab" && false)) {
          const { compiled } = await both(engine, name, df, "split-column", params);
          expect(compiled.blockedAtStepId, `overlapping delimiter "${delimiter}" cut at the last`).toBe("s");
        } else await equal(engine, name, df, "split-column", params, `split at ${occurrence} "${delimiter}"`);
      }
    }
    for (const size of [1, 2, 3, 5, 100]) await equal(engine, name, df, "split-column", { column: "s", mode: "everyN", size, resultColumnNames: names }, `split every ${size}`);
    for (const positions of ["2, 4", "3", "1,100", "5 2"]) await equal(engine, name, df, "split-column", { column: "s", mode: "fixedPositions", positions, resultColumnNames: names }, `split at ${positions}`);
  });

  it("split column into rows: one row for each piece, the other cells repeating, an empty cell staying as one row", async () => {
    const engine = await realEngine();
    const { name, df } = await wordsTable(engine);
    for (const [delimiter, occurrence] of [[" ", "each"], [",", "each"], ["--", "each"], [" ", "first"], ["-", "last"]]) {
      await equal(engine, name, df, "split-column", { column: "s", mode: "delimiter", delimiter, occurrence, into: "rows", resultColumnNames: ["piece"] }, `rows at ${occurrence} "${delimiter}"`);
    }
    await equal(engine, name, df, "split-column", { column: "s", mode: "delimiter", delimiter: " ", into: "rows", resultColumnNames: ["k"] }, "rows into a name in use replaces that column");
    for (const size of [1, 3]) await equal(engine, name, df, "split-column", { column: "s", mode: "everyN", size, into: "rows", resultColumnNames: ["piece"] }, `rows of ${size} characters`);
    await equal(engine, name, df, "split-column", { column: "s", mode: "fixedPositions", positions: "2, 4", into: "rows", resultColumnNames: ["piece"] }, "rows at positions");
  });

  it("split column stays in memory for characters outside ASCII where it counts characters, an empty delimiter, a pattern, a name in use and a number column", async () => {
    const engine = await realEngine();
    const { name, df } = await wordsTable(engine, [["αβγ", 14]]);
    const blocked = async (params: Record<string, unknown>, label: string) => {
      const { compiled } = await both(engine, name, df, "split-column", params);
      expect(compiled.blockedAtStepId, label).toBe("s");
    };
    await blocked({ column: "s", mode: "everyN", size: 2, resultColumnNames: ["a", "b"] }, "characters outside ASCII, cut every so many");
    await blocked({ column: "s", mode: "fixedPositions", positions: "2", resultColumnNames: ["a", "b"] }, "characters outside ASCII, cut at positions");
    await blocked({ column: "s", mode: "delimiter", delimiter: "", resultColumnNames: ["a", "b"] }, "an empty delimiter");
    await blocked({ column: "s", mode: "regex", regex: "(a)(b)", resultColumnNames: ["a", "b"] }, "a pattern");
    await blocked({ column: "s", mode: "delimiter", delimiter: " ", resultColumnNames: ["k", "b"] }, "a new name that a column has");
    await blocked({ column: "k", mode: "delimiter", delimiter: " ", resultColumnNames: ["a", "b"] }, "a number column");
    // Cutting at a delimiter does not count characters, so it folds whatever the text holds.
    await equal(engine, name, df, "split-column", { column: "s", mode: "delimiter", delimiter: " ", resultColumnNames: ["a", "b"] }, "a delimiter over text outside ASCII");
  });

  it("stays in memory when the SQL would not mean the same", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    const blocked = async (transformId: string, params: Record<string, unknown>, label: string) => {
      const { compiled } = await both(engine, name, df, transformId, params);
      expect(compiled.blockedAtStepId, label).toBe("s");
    };
    await blocked("rank-column", { column: "tag" }, "a rank of text");
    await blocked("rank-column", { column: "nope" }, "a rank of a column that is not there");
    await blocked("running-total", { column: "n", groupBy: ["nope"] }, "a group column that is not there");
    await blocked("keep-duplicates", { columns: ["nope"] }, "duplicates by a column that is not there");
    await blocked("duplicate-column", { column: "nope" }, "a copy of a column that is not there");
    await blocked("fill-forward-backward", { direction: "forward", limit: 2 }, "a fill with a limit");
    await blocked("merge-columns", { columns: ["grp", "x"], separator: " ", resultColumnName: "m" }, "a merge of a decimal column (its text differs)");
    await blocked("merge-columns", { columns: ["grp", "nope"], separator: " ", resultColumnName: "m" }, "a merge with a column that is not there");
    await blocked("round-numbers", { columns: ["tag"], decimals: 1 }, "rounding text");
    await blocked("round-numbers", { columns: ["x"], decimals: 2, mode: "up" }, "rounding up to decimals");
    await blocked("column-math", { columns: ["tag"], operation: "add", value: 1 }, "arithmetic on text");
    await blocked("find-replace", { columns: ["n"], find: "1", replaceWith: "2" }, "find and replace in a number column");
  });
});
