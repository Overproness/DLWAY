// The time-series folds and the constant fill, without a database: what SQL each writes and when each refuses (the step then runs in memory). That the SQL gives the same table as the
// step is proved on a real DuckDB in __tests__/live/seriesFold.live.test.ts.
import { describe, it, expect } from "vitest";
import "../../../lib/ml/preprocessing/transforms";
import { foldTypedStep } from "../../../lib/dataHub/transform/compileTypedSql";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { PipelineStep } from "../../../lib/ml/preprocessing/types";

const step = (transformId: string, params: Record<string, unknown>): PipelineStep => ({ id: "s", transformId, enabled: true, params });

/** An engine that answers DESCRIBE with a table of id, n (INTEGER), x (DOUBLE), price (DECIMAL), tag (VARCHAR) and flag; the row count; and "none found" to every other check. */
function fakeEngine(asked: string[], rows = 10): EngineHandle {
  return {
    query: async (sql: string) => {
      asked.push(sql);
      if (sql.startsWith("DESCRIBE")) {
        return { columns: [{ name: "column_name" }], rowCount: 6, rows: [["id", "INTEGER"], ["n", "INTEGER"], ["x", "DOUBLE"], ["price", "DECIMAL(12,2)"], ["tag", "VARCHAR"], ["flag", "BOOLEAN"]] };
      }
      return { columns: [], rowCount: 1, rows: [[sql.includes("WHERE") ? 0 : rows]] };
    },
  } as unknown as EngineHandle;
}

const fold = async (s: PipelineStep, rows?: number) => {
  const asked: string[] = [];
  const folded = await foldTypedStep(s, "SELECT * FROM t", fakeEngine(asked, rows));
  return { sql: folded?.sql ?? null, asked };
};

describe("Lag / Lead as SQL", () => {
  it("shifts in the rows' own order, with the fill where there is nothing to shift, and names the columns as the step does", async () => {
    const { sql } = await fold(step("lag-lead", { periods: 2, fillValue: 0, columns: ["n", "x"] }));
    expect(sql).toContain(`(CASE WHEN _rn > 2 THEN lag("n", 2) OVER (ORDER BY _rn) ELSE 0 END) AS "n_lag_2"`);
    expect(sql).toContain(`(CASE WHEN _rn > 2 THEN lag("x", 2) OVER (ORDER BY _rn) ELSE CAST('0' AS DOUBLE) END) AS "x_lag_2"`);
    expect(sql).toMatch(/ORDER BY _rn$/);
  });

  it("a negative period is a lead, counted from the end", async () => {
    const { sql } = await fold(step("lag-lead", { periods: -3, fillValue: null, columns: ["n"] }));
    expect(sql).toContain(`(CASE WHEN _rn <= count(*) OVER () - 3 THEN lead("n", 3) OVER (ORDER BY _rn) ELSE NULL END) AS "n_lead_3"`);
  });

  it("every number column when none is chosen, and no step at all for a table of one row", async () => {
    const every = await fold(step("lag-lead", { periods: 1 }));
    for (const name of ["id", "n", "x", "price"]) expect(every.sql).toContain(`AS "${name}_lag_1"`);
    expect(every.sql).not.toContain(`"tag_lag_1"`);
    const one = await fold(step("lag-lead", { periods: 1 }), 1);
    expect(one.sql).toBe("SELECT * FROM (SELECT * FROM t)");
  });

  it("is refused for a fraction of a row, a fraction into whole numbers, text, a name in use, or a fill that is not a number", async () => {
    expect((await fold(step("lag-lead", { periods: 1.5 }))).sql).toBeNull();
    expect((await fold(step("lag-lead", { periods: 1, fillValue: 0.5, columns: ["n"] }))).sql).toBeNull();
    expect((await fold(step("lag-lead", { periods: 1, fillValue: 0.5, columns: ["x"] }))).sql).not.toBeNull();
    expect((await fold(step("lag-lead", { periods: 1, columns: ["tag"] }))).sql).toBeNull();
    expect((await fold(step("lag-lead", { periods: 1, fillValue: Number.NaN }))).sql).toBeNull();
    expect((await fold(step("lag-lead", { periods: "2" }))).sql).toBeNull();
  });
});

describe("Rolling window as SQL", () => {
  it("is the last N numbers: a count of the numbers so far and a range over it", async () => {
    const { sql } = await fold(step("rolling-window", { columns: ["x"], window: 3, fn: "mean", minPeriods: 2 }));
    expect(sql).toContain(`CAST("x" AS DOUBLE) AS _v0_0`);
    expect(sql).toContain("count(_v0_0) OVER (ORDER BY _rn ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS _k0_0");
    expect(sql).toContain("avg(_v0_0) OVER (ORDER BY _k0_0 RANGE BETWEEN 2 PRECEDING AND CURRENT ROW)");
    expect(sql).toContain(`AS "x_rolling_3_mean"`);
    expect(sql).toContain("< 2 THEN NULL");
  });

  it("is refused for a span of time, a window that is not a whole number or is empty, no least count, or text", async () => {
    expect((await fold(step("rolling-window", { fn: "mean", windowBy: "time", timeColumn: "id", span: 3 }))).sql).toBeNull();
    expect((await fold(step("rolling-window", { fn: "mean", window: 2.5 }))).sql).toBeNull();
    expect((await fold(step("rolling-window", { fn: "mean", window: 0 }))).sql).toBeNull();
    expect((await fold(step("rolling-window", { fn: "mean", minPeriods: 0 }))).sql).toBeNull();
    expect((await fold(step("rolling-window", { fn: "mode" }))).sql).toBeNull();
    expect((await fold(step("rolling-window", { fn: "mean", columns: ["tag"] }))).sql).toBeNull();
  });
});

describe("Difference as SQL", () => {
  it("subtracts the value a season earlier first, then the one before, as many times as asked, columns in the order chosen", async () => {
    const { sql } = await fold(step("difference-series", { columns: ["x", "n"], order: 2, seasonalPeriod: 4 }));
    expect(sql).toContain("lag(_d0_0, 4)");
    expect(sql).toContain("lag(_d1_0, 1)");
    expect(sql).toContain("lag(_d2_1, 1)");
    expect(sql).toContain(`_d3_0 AS "x_diff", _d3_1 AS "n_diff"`);
  });

  it("a new column that has a column's name takes its place, at the end", async () => {
    const { sql } = await fold(step("difference-series", { columns: ["x"], suffix: "" }));
    expect(sql).toContain(`SELECT "id", "n", "price", "tag", "flag", _d1_0 AS "x" FROM`);
  });

  it("is refused for text, a column that is not there, or one column twice", async () => {
    expect((await fold(step("difference-series", { columns: ["tag"] }))).sql).toBeNull();
    expect((await fold(step("difference-series", { columns: ["nothing"] }))).sql).toBeNull();
    expect((await fold(step("difference-series", { columns: ["x", "x"] }))).sql).toBeNull();
  });
});

describe("The constant fill as SQL", () => {
  it("fills each column with the value as the column's own kind of value", async () => {
    const { sql } = await fold(step("impute-constant", { fillValue: "0" }));
    expect(sql).toContain(`COALESCE("n", 0) AS "n"`);
    expect(sql).toContain(`COALESCE(CAST("x" AS DOUBLE), CAST('0' AS DOUBLE)) AS "x"`);
    expect(sql).toContain(`COALESCE("tag", '0') AS "tag"`);
    // "0" is not true or false: the true/false column is left as it was.
    expect(sql).toMatch(/, "flag" FROM/);
  });

  it("a fraction into whole numbers makes the column decimal; text is left alone by a number's column and the other way round", async () => {
    const { sql } = await fold(step("impute-constant", { fillValue: "2.5", columns: ["n", "tag"] }));
    expect(sql).toContain(`COALESCE(CAST("n" AS DOUBLE), CAST('2.5' AS DOUBLE)) AS "n"`);
    expect(sql).toContain(`COALESCE("tag", '2.5') AS "tag"`);
  });

  it("is refused for no fill, a number given as a number into text, or one that is not finite", async () => {
    expect((await fold(step("impute-constant", { columns: ["n"] }))).sql).toBeNull();
    expect((await fold(step("impute-constant", { fillValue: 5, columns: ["tag"] }))).sql).toBeNull();
    expect((await fold(step("impute-constant", { fillValue: Number.NaN, columns: ["n"] }))).sql).toBeNull();
  });
});

describe("Explode a delimited column as SQL", () => {
  it("cuts the text, trims and drops the empty pieces, and writes one row for each piece in the rows' order", async () => {
    const { sql } = await fold(step("explode-to-rows", { column: "tag", delimiter: ";", trimWhitespace: true, dropEmpty: true }));
    expect(sql).toContain(`string_split("tag", ';')`);
    expect(sql).toContain("regexp_replace(s,");
    expect(sql).toContain("list_filter(");
    expect(sql).toContain("ORDER BY _rn, _i");
  });

  it("is refused for a number column, no such column, or a setting that is not true or false", async () => {
    expect((await fold(step("explode-to-rows", { column: "n", delimiter: ";" }))).sql).toBeNull();
    expect((await fold(step("explode-to-rows", { column: "nothing", delimiter: ";" }))).sql).toBeNull();
    expect((await fold(step("explode-to-rows", { column: "tag", delimiter: ";", trimWhitespace: "yes" }))).sql).toBeNull();
  });
});
