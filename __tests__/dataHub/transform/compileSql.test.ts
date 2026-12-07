import { describe, it, expect } from "vitest";
import { compileSteps, isTransformFoldable } from "../../../lib/dataHub/transform/compileSql";
import { booleanCastSql } from "../../../lib/dataHub/transform/castSql";
import type { PipelineStep } from "../../../lib/ml/preprocessing/types";

function step(transformId: string, params: Record<string, unknown>, overrides: Partial<PipelineStep> = {}): PipelineStep {
  return { id: transformId, transformId, params, enabled: true, ...overrides };
}

describe("isTransformFoldable", () => {
  it("reports true for every folded transform and false for others", () => {
    expect(isTransformFoldable("column-select")).toBe(true);
    expect(isTransformFoldable("filter-rows")).toBe(true);
    expect(isTransformFoldable("cast-type")).toBe(true);
    expect(isTransformFoldable("aggregate-group-by")).toBe(true);
    expect(isTransformFoldable("deduplicate-rows")).toBe(true);
    expect(isTransformFoldable("reorder-columns")).toBe(true);
    expect(isTransformFoldable("standardize-values")).toBe(true);
    expect(isTransformFoldable("hash-column")).toBe(true);
    expect(isTransformFoldable("join")).toBe(false);
    expect(isTransformFoldable("union")).toBe(false);
  });
});

describe("compileSteps", () => {
  it("returns null sql and foldedCount 0 for an empty pipeline", () => {
    const result = compileSteps([], "t");
    expect(result).toEqual({ sql: null, foldedCount: 0, blockedAtStepId: null });
  });

  it("skips disabled steps without blocking folding", () => {
    const steps = [
      step("column-select", { action: "keep", columns: ["a"] }),
      step("cast-type", { columns: {} }, { enabled: false }),
      step("sort-rows", { columns: [{ column: "a", direction: "asc" }] }),
    ];
    const result = compileSteps(steps, "t");
    expect(result.foldedCount).toBe(2);
    expect(result.blockedAtStepId).toBeNull();
  });

  it("stops at the first unfoldable step and reports its id", () => {
    const steps = [
      step("column-select", { action: "keep", columns: ["a"] }),
      step("aggregate-group-by", {}),
      step("sort-rows", { columns: [{ column: "a", direction: "asc" }] }),
    ];
    const result = compileSteps(steps, "t");
    expect(result.foldedCount).toBe(1);
    expect(result.blockedAtStepId).toBe("aggregate-group-by");
  });

  it("column-select keep produces a plain SELECT list", () => {
    const result = compileSteps([step("column-select", { action: "keep", columns: ["id", "name"] })], "src");
    expect(result.sql).toBe('SELECT "id", "name" FROM (SELECT * FROM src)');
  });

  it("column-select remove produces SELECT * EXCLUDE", () => {
    const result = compileSteps([step("column-select", { action: "remove", columns: ["id"] })], "src");
    expect(result.sql).toBe('SELECT * EXCLUDE ("id") FROM (SELECT * FROM src)');
  });

  it("column-select with an empty column list doesn't fold", () => {
    const result = compileSteps([step("column-select", { action: "keep", columns: [] })], "src");
    expect(result.sql).toBeNull();
    expect(result.blockedAtStepId).toBe("column-select");
  });

  it("rename-column produces SELECT * RENAME", () => {
    const result = compileSteps(
      [step("rename-column", { renames: [{ oldName: "a", newName: "b" }] })],
      "src",
    );
    expect(result.sql).toBe('SELECT * RENAME ("a" AS "b") FROM (SELECT * FROM src)');
  });

  it("sort-rows uses NULLS FIRST for asc keys and NULLS LAST for desc keys", () => {
    const result = compileSteps(
      [step("sort-rows", { columns: [{ column: "a", direction: "asc" }, { column: "b", direction: "desc" }] })],
      "src",
    );
    // Text goes ignoring case and accents first and then exactly (docs/native-port/19 D1); a column that is not text has no first key, because typeof() is a constant for it.
    const text = (c: string) => `(CASE WHEN typeof("${c}") = 'VARCHAR' THEN strip_accents(lower(CAST("${c}" AS VARCHAR))) END)`;
    expect(result.sql).toBe(`SELECT * FROM (SELECT * FROM src) ORDER BY ${text("a")} ASC NULLS FIRST, "a" ASC NULLS FIRST, ${text("b")} DESC NULLS LAST, "b" DESC NULLS LAST`);
  });

  it("drop-missing-rows how=any requires every target column non-missing", () => {
    const result = compileSteps([step("drop-missing-rows", { how: "any", columns: ["a", "b"] })], "src");
    expect(result.sql).toBe(
      "SELECT * FROM (SELECT * FROM src) WHERE NOT (\"a\" IS NULL OR CAST(\"a\" AS VARCHAR) = '') AND NOT (\"b\" IS NULL OR CAST(\"b\" AS VARCHAR) = '')",
    );
  });

  it("drop-missing-rows how=all requires NOT every target column missing", () => {
    const result = compileSteps([step("drop-missing-rows", { how: "all", columns: ["a", "b"] })], "src");
    expect(result.sql).toBe(
      "SELECT * FROM (SELECT * FROM src) WHERE NOT ((\"a\" IS NULL OR CAST(\"a\" AS VARCHAR) = '') AND (\"b\" IS NULL OR CAST(\"b\" AS VARCHAR) = ''))",
    );
  });

  it("drop-missing-rows with no explicit columns doesn't fold (needs live schema for 'all columns')", () => {
    const result = compileSteps([step("drop-missing-rows", { how: "any" })], "src");
    expect(result.sql).toBeNull();
  });

  it("trim-whitespace produces SELECT * REPLACE with the configured trim function", () => {
    const result = compileSteps([step("trim-whitespace", { columns: ["name"], mode: "left" })], "src");
    expect(result.sql).toBe('SELECT * REPLACE (LTRIM(REPLACE("name", chr(160), \' \')) AS "name") FROM (SELECT * FROM src)');
  });

  it("normalize-case folds lowercase and uppercase", () => {
    const lower = compileSteps([step("normalize-case", { columns: ["name"], to: "lowercase" })], "src");
    expect(lower.sql).toBe('SELECT * REPLACE (LOWER("name") AS "name") FROM (SELECT * FROM src)');
    const upper = compileSteps([step("normalize-case", { columns: ["name"], to: "uppercase" })], "src");
    expect(upper.sql).toBe('SELECT * REPLACE (UPPER("name") AS "name") FROM (SELECT * FROM src)');
  });

  it("filter-rows joins multiple conditions with the configured logic", () => {
    const result = compileSteps(
      [
        step("filter-rows", {
          logic: "OR",
          conditions: [
            { column: "age", operator: "gt", value: "18" },
            { column: "vip", operator: "is_not_null" },
          ],
        }),
      ],
      "src",
    );
    expect(result.sql).toContain(" OR ");
    expect(result.sql).toContain("TRY_CAST(CAST(\"age\" AS VARCHAR) AS DOUBLE) > TRY_CAST('18' AS DOUBLE)");
  });

  it("filter-rows between requires both bounds; missing valueTo doesn't fold", () => {
    const withBoth = compileSteps(
      [step("filter-rows", { logic: "AND", conditions: [{ column: "n", operator: "between", value: "1", valueTo: "5" }] })],
      "src",
    );
    expect(withBoth.sql).not.toBeNull();

    const missingTo = compileSteps(
      [step("filter-rows", { logic: "AND", conditions: [{ column: "n", operator: "between", value: "1" }] })],
      "src",
    );
    expect(missingTo.sql).toBeNull();
  });

  it("chains multiple foldable steps into one nested SQL expression", () => {
    const steps = [
      step("column-select", { action: "keep", columns: ["a", "b"] }),
      step("filter-rows", { logic: "AND", conditions: [{ column: "a", operator: "is_not_null" }] }),
      step("sort-rows", { columns: [{ column: "a", direction: "asc" }] }),
    ];
    const result = compileSteps(steps, "src");
    expect(result.foldedCount).toBe(3);
    expect(result.sql).toMatch(/^SELECT \* FROM \(SELECT \* FROM \(SELECT "a", "b" FROM \(SELECT \* FROM src\)\) WHERE/);
    expect(result.sql).toMatch(/, "a" ASC NULLS FIRST$/);
  });

  describe("cast-type", () => {
    it("folds a float64/int64/string/boolean cast with onFailure:null", () => {
      const result = compileSteps(
        [
          step("cast-type", {
            columns: {
              amount: { targetType: "float64", onFailure: "null" },
              qty: { targetType: "int64", onFailure: "null" },
              flag: { targetType: "boolean", onFailure: "null" },
              label: { targetType: "string", onFailure: "null" },
            },
          }),
        ],
        "src",
      );
      expect(result.sql).toContain(`TRY_CAST(REPLACE(CAST("amount" AS VARCHAR), ',', '') AS DOUBLE) AS "amount"`);
      expect(result.sql).toContain(`CAST(TRUNC(TRY_CAST(REPLACE(CAST("qty" AS VARCHAR), ',', '') AS DOUBLE)) AS BIGINT) AS "qty"`);
      expect(result.sql).toContain(`${booleanCastSql('"flag"')} AS "flag"`);
      expect(result.sql).toContain(`'yes'`); // Yes/No convert, not just true/1
      expect(result.sql).toContain(`CAST("label" AS VARCHAR) AS "label"`);
    });

    it("does not fold onFailure:keep_original or onFailure:error", () => {
      expect(compileSteps([step("cast-type", { columns: { a: { targetType: "float64", onFailure: "keep_original" } } })], "src").sql).toBeNull();
      expect(compileSteps([step("cast-type", { columns: { a: { targetType: "float64", onFailure: "error" } } })], "src").sql).toBeNull();
    });

    it("does not fold a datetime target", () => {
      const result = compileSteps([step("cast-type", { columns: { a: { targetType: "datetime", onFailure: "null" } } })], "src");
      expect(result.sql).toBeNull();
    });

    it("does not fold an empty columns spec, nor the text \"{}\" a step used to start with", () => {
      expect(compileSteps([step("cast-type", { columns: {} })], "src").sql).toBeNull();
      expect(compileSteps([step("cast-type", { columns: "{}" })], "src").sql).toBeNull();
    });
  });

  describe("hash-column", () => {
    it("folds to DuckDB's own sha256(), guarding null explicitly", () => {
      const result = compileSteps([step("hash-column", { columns: ["email"] })], "src");
      expect(result.sql).toBe(
        `SELECT * REPLACE ((CASE WHEN "email" IS NULL THEN NULL ELSE sha256(CAST("email" AS VARCHAR)) END) AS "email") FROM (SELECT * FROM src)`,
      );
    });

    it("folds multiple columns in one REPLACE clause", () => {
      const result = compileSteps([step("hash-column", { columns: ["email", "phone"] })], "src");
      expect(result.sql).toContain(`(CASE WHEN "email" IS NULL THEN NULL ELSE sha256(CAST("email" AS VARCHAR)) END) AS "email"`);
      expect(result.sql).toContain(`(CASE WHEN "phone" IS NULL THEN NULL ELSE sha256(CAST("phone" AS VARCHAR)) END) AS "phone"`);
    });

    it("does not fold an empty columns list", () => {
      expect(compileSteps([step("hash-column", { columns: [] })], "src").sql).toBeNull();
    });
  });

  describe("deduplicate-rows", () => {
    it("folds exact-match dedup keeping the first occurrence (ORDER BY _rn ASC)", () => {
      const result = compileSteps([step("deduplicate-rows", { columns: ["a", "b"], keepFirst: true })], "src");
      expect(result.sql).toBe(
        'WITH _numbered AS (SELECT *, row_number() OVER () AS _rn FROM (SELECT * FROM src)) ' +
          'SELECT * EXCLUDE (_rn) FROM _numbered ' +
          'QUALIFY row_number() OVER (PARTITION BY "a", "b" ORDER BY _rn ASC) = 1 ORDER BY _rn',
      );
    });

    it("keeps the row with the largest or smallest value of a column, an empty value never winning, and the table's order", () => {
      const largest = compileSteps([step("deduplicate-rows", { columns: ["id"], keepBy: "largest", orderColumn: "updated" })], "src").sql;
      expect(largest).toContain('ORDER BY "updated" DESC NULLS LAST, _rn ASC) = 1 ORDER BY _rn');
      const smallest = compileSteps([step("deduplicate-rows", { columns: ["id"], keepBy: "smallest", orderColumn: ["updated"] })], "src").sql;
      expect(smallest).toContain('ORDER BY "updated" ASC NULLS LAST, _rn ASC) = 1');
      // Counting the filled cells needs the table's columns, which the folder does not have: that runs in JavaScript.
      expect(compileSteps([step("deduplicate-rows", { columns: ["id"], keepBy: "most-filled" })], "src").sql).toBeNull();
      expect(compileSteps([step("deduplicate-rows", { columns: ["id"], keepBy: "largest" })], "src").sql).toBeNull();
    });

    it("keepFirst:false orders by _rn DESC instead", () => {
      const result = compileSteps([step("deduplicate-rows", { columns: ["a"], keepFirst: false })], "src");
      expect(result.sql).toContain("ORDER BY _rn DESC");
    });

    it("does not fold fuzzy dedup or an empty column list", () => {
      expect(compileSteps([step("deduplicate-rows", { columns: ["a"], fuzzy: true })], "src").sql).toBeNull();
      expect(compileSteps([step("deduplicate-rows", { columns: [], keepFirst: true })], "src").sql).toBeNull();
    });
  });

  describe("aggregate-group-by", () => {
    it("folds a group-by with multiple aggregation functions", () => {
      const result = compileSteps(
        [
          step("aggregate-group-by", {
            groupByColumns: ["city"],
            aggregations: [
              { column: "amount", function: "sum", outputName: "total" },
              { column: "id", function: "count_distinct", outputName: "n" },
            ],
          }),
        ],
        "src",
      );
      expect(result.sql).toBe(
        'SELECT "city", COALESCE(sum("amount"), 0) AS "total", count(DISTINCT "id") AS "n" FROM (SELECT * FROM src) GROUP BY "city"',
      );
    });

    it("std_dev uses stddev_samp with a COALESCE-to-zero fallback", () => {
      const result = compileSteps(
        [step("aggregate-group-by", { groupByColumns: ["g"], aggregations: [{ column: "x", function: "std_dev", outputName: "sd" }] })],
        "src",
      );
      expect(result.sql).toContain('COALESCE(stddev_samp("x"), 0) AS "sd"');
    });

    it("does not fold an unsupported aggregation function or missing group/aggregation lists", () => {
      expect(
        compileSteps(
          [step("aggregate-group-by", { groupByColumns: ["g"], aggregations: [{ column: "x", function: "mode", outputName: "m" }] })],
          "src",
        ).sql,
      ).toBeNull();
      expect(compileSteps([step("aggregate-group-by", { groupByColumns: [], aggregations: [] })], "src").sql).toBeNull();
    });
  });

  describe("reorder-columns", () => {
    it("folds via explicit-columns-first then EXCLUDE for the rest, no schema needed", () => {
      const result = compileSteps([step("reorder-columns", { orderedColumns: ["b", "a"] })], "src");
      expect(result.sql).toBe('SELECT "b", "a", * EXCLUDE ("b", "a") FROM (SELECT * FROM src)');
    });

    it("does not fold an empty order list", () => {
      expect(compileSteps([step("reorder-columns", { orderedColumns: [] })], "src").sql).toBeNull();
    });
  });

  describe("standardize-values", () => {
    it("folds a value-mapping CASE expression with a leave-as-is fallback", () => {
      const result = compileSteps(
        [
          step("standardize-values", {
            column: "city",
            mappings: [{ fromValues: ["NY", "ny"], toValue: "New York" }],
            unmappedBehavior: "leave_as_is",
          }),
        ],
        "src",
      );
      expect(result.sql).toBe(
        `SELECT * REPLACE ((CASE CAST("city" AS VARCHAR) WHEN 'NY' THEN 'New York' WHEN 'ny' THEN 'New York' ELSE CAST("city" AS VARCHAR) END) AS "city") FROM (SELECT * FROM src)`,
      );
    });

    it("unmappedBehavior:set_null replaces the fallback with NULL", () => {
      const result = compileSteps(
        [step("standardize-values", { column: "c", mappings: [{ fromValues: ["x"], toValue: "y" }], unmappedBehavior: "set_null" })],
        "src",
      );
      expect(result.sql).toContain("ELSE NULL END");
    });

    it("does not fold without a column or mappings", () => {
      expect(compileSteps([step("standardize-values", { column: "", mappings: [{ fromValues: ["x"], toValue: "y" }] })], "src").sql).toBeNull();
      expect(compileSteps([step("standardize-values", { column: "c", mappings: [] })], "src").sql).toBeNull();
    });
  });

  describe("normalize-case titlecase", () => {
    it("does not fold titlecase (no SQL equivalent. This DuckDB build has no initcap())", () => {
      const result = compileSteps([step("normalize-case", { columns: ["name"], to: "titlecase" })], "src");
      expect(result.sql).toBeNull();
      expect(result.blockedAtStepId).toBe("normalize-case");
    });
  });
});
