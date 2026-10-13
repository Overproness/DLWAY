import { describe, it, expect } from "vitest";
import { parseSqlToSteps, type JoinDatasetResolver } from "../../../lib/dataHub/transform/parseSqlToSteps";

function steps(sql: string, resolveDatasetId?: JoinDatasetResolver) {
  const r = parseSqlToSteps(sql, resolveDatasetId);
  if ("error" in r) throw new Error(`expected steps, got error: ${r.error}`);
  return r.steps;
}
function err(sql: string, resolveDatasetId?: JoinDatasetResolver) {
  const r = parseSqlToSteps(sql, resolveDatasetId);
  if (!("error" in r)) throw new Error("expected an error");
  return r.error;
}

/** A tiny fixture resolver: "orders"/"customers" resolve to real ids, anything else is "not found". */
const resolveFixture: JoinDatasetResolver = (name) => ({ orders: "ds-orders", customers: "ds-customers" })[name.toLowerCase()] ?? null;

describe("lib/dataHub/transform/parseSqlToSteps.ts", () => {
  it("SELECT col list → a column-select keep step", () => {
    const s = steps("SELECT id, name, amount FROM t");
    expect(s).toEqual([{ transformId: "column-select", params: { action: "keep", columns: ["id", "name", "amount"] }, label: "Keep 3 columns" }]);
  });

  it("SELECT * → no column-select step", () => {
    expect(err("SELECT * FROM t")).toMatch(/nothing to convert/i);
    const s = steps("SELECT * FROM t WHERE age > 21");
    expect(s.map((x) => x.transformId)).toEqual(["filter-rows"]);
  });

  it("quoted identifiers are unquoted", () => {
    expect(steps('SELECT "first name", "id" FROM t')[0].params).toEqual({ action: "keep", columns: ["first name", "id"] });
  });

  it("WHERE with comparison operators maps each to the right FilterOperator", () => {
    const s = steps("SELECT * FROM t WHERE age >= 18 AND score < 100 AND status = 'active' AND rank != 3");
    expect(s[0].transformId).toBe("filter-rows");
    expect(s[0].params).toEqual({
      logic: "AND",
      conditions: [
        { column: "age", operator: "gte", value: "18" },
        { column: "score", operator: "lt", value: "100" },
        { column: "status", operator: "eq", value: "active" },
        { column: "rank", operator: "neq", value: "3" },
      ],
    });
  });

  it("WHERE LIKE patterns map to contains / starts_with / ends_with", () => {
    expect((steps("SELECT * FROM t WHERE name LIKE '%foo%'")[0].params as { conditions: unknown[] }).conditions).toEqual([
      { column: "name", operator: "contains", value: "foo" },
    ]);
    expect((steps("SELECT * FROM t WHERE name LIKE 'foo%'")[0].params as { conditions: unknown[] }).conditions).toEqual([
      { column: "name", operator: "starts_with", value: "foo" },
    ]);
    expect((steps("SELECT * FROM t WHERE name LIKE '%foo'")[0].params as { conditions: unknown[] }).conditions).toEqual([
      { column: "name", operator: "ends_with", value: "foo" },
    ]);
  });

  it("WHERE IS [NOT] NULL", () => {
    expect((steps("SELECT * FROM t WHERE email IS NOT NULL")[0].params as { conditions: unknown[] }).conditions).toEqual([
      { column: "email", operator: "is_not_null" },
    ]);
    expect((steps("SELECT * FROM t WHERE email IS NULL")[0].params as { conditions: unknown[] }).conditions).toEqual([
      { column: "email", operator: "is_null" },
    ]);
  });

  it("an all-OR WHERE uses logic: OR", () => {
    const s = steps("SELECT * FROM t WHERE a = '1' OR b = '2'");
    expect(s[0].params).toMatchObject({ logic: "OR" });
  });

  it("a mixed AND/OR WHERE is rejected (filter-rows has one logic for the whole set)", () => {
    expect(err("SELECT * FROM t WHERE a = '1' AND b = '2' OR c = '3'")).toMatch(/mixed AND\/OR/i);
  });

  it("a string literal containing AND/OR/commas is not split", () => {
    const conds = (steps("SELECT * FROM t WHERE note = 'cats and dogs, etc'")[0].params as { conditions: { value: string }[] }).conditions;
    expect(conds).toEqual([{ column: "note", operator: "eq", value: "cats and dogs, etc" }]);
  });

  it("ORDER BY → a sort-rows step with per-key direction", () => {
    const s = steps("SELECT * FROM t ORDER BY amount DESC, name");
    expect(s).toEqual([
      {
        transformId: "sort-rows",
        params: { columns: [{ column: "amount", direction: "desc" }, { column: "name", direction: "asc" }] },
        label: "Sort (2)",
      },
    ]);
  });

  it("produces steps in filter → sort → column-select order", () => {
    const s = steps("SELECT id, name FROM t WHERE amount > 5 ORDER BY amount DESC");
    expect(s.map((x) => x.transformId)).toEqual(["filter-rows", "sort-rows", "column-select"]);
  });

  it("rejects non-SELECT input", () => {
    expect(err("UPDATE t SET x = 1")).toMatch(/plain SELECT/i);
    expect(err("")).toMatch(/nothing to convert/i);
  });

  it("rejects SQL beyond the grammar (subquery / LIMIT / window). JOIN has its own dedicated grammar and tests below", () => {
    expect(err("SELECT a FROM (SELECT * FROM t)")).toMatch(/no visual-step equivalent/i);
    expect(err("SELECT a FROM t LIMIT 10")).toMatch(/no visual-step equivalent/i);
    expect(err("SELECT a, row_number() OVER (ORDER BY x) FROM t")).toMatch(/no visual-step equivalent/i);
  });

  it("GROUP BY → aggregate-group-by, mapping each aggregate function", () => {
    const s = steps("SELECT dept, SUM(salary) AS total, AVG(age), COUNT(id), COUNT(DISTINCT team), MIN(salary), MAX(salary) FROM t GROUP BY dept");
    expect(s.map((x) => x.transformId)).toEqual(["aggregate-group-by"]);
    expect(s[0].params.groupByColumns).toEqual(["dept"]);
    expect(s[0].params.aggregations).toEqual([
      { column: "salary", function: "sum", outputName: "total" },
      { column: "age", function: "avg", outputName: "avg_age" },
      { column: "id", function: "count", outputName: "count_id" },
      { column: "team", function: "count_distinct", outputName: "count_distinct_team" },
      { column: "salary", function: "min", outputName: "min_salary" },
      { column: "salary", function: "max", outputName: "max_salary" },
    ]);
  });

  it("GROUP BY with WHERE and ORDER BY → filter → aggregate-group-by → sort", () => {
    const s = steps("SELECT region, dept, SUM(rev) FROM t WHERE rev > 0 GROUP BY region, dept ORDER BY region");
    expect(s.map((x) => x.transformId)).toEqual(["filter-rows", "aggregate-group-by", "sort-rows"]);
    expect(s[1].params.groupByColumns).toEqual(["region", "dept"]);
  });

  it("COUNT(*) is rejected (no column to count)", () => {
    expect(err("SELECT a, COUNT(*) FROM t GROUP BY a")).toMatch(/COUNT\(\*\) has no column/i);
  });

  it("a GROUP BY with no aggregate points the user at DISTINCT", () => {
    expect(err("SELECT dept FROM t GROUP BY dept")).toMatch(/use SELECT DISTINCT instead/i);
  });

  it("a non-aggregate SELECT column that isn't in GROUP BY is rejected", () => {
    expect(err("SELECT dept, name, SUM(x) FROM t GROUP BY dept")).toMatch(/neither an aggregate nor a GROUP BY column/i);
  });

  it("rejects a function-call expression in SELECT", () => {
    expect(err("SELECT upper(name) FROM t")).toMatch(/function-call expression|no visual-step equivalent/i);
  });

  it("SELECT DISTINCT * → a deduplicate-rows step", () => {
    expect(steps("SELECT DISTINCT * FROM t")).toEqual([
      { transformId: "deduplicate-rows", params: { columns: [], keepFirst: true }, label: "Deduplicate rows" },
    ]);
  });

  it("SELECT DISTINCT col-list → column-select then deduplicate-rows", () => {
    const s = steps("SELECT DISTINCT id, name FROM t WHERE amount > 5");
    expect(s.map((x) => x.transformId)).toEqual(["filter-rows", "column-select", "deduplicate-rows"]);
    expect(s[1].params).toEqual({ action: "keep", columns: ["id", "name"] });
  });

  it("a `col AS alias` in SELECT → a rename-column step after column-select", () => {
    const s = steps('SELECT id, name AS full_name, "old col" AS renamed FROM t');
    expect(s.map((x) => x.transformId)).toEqual(["column-select", "rename-column"]);
    expect(s[0].params).toEqual({ action: "keep", columns: ["id", "name", "old col"] });
    expect(s[1].params).toEqual({
      renames: [
        { oldName: "name", newName: "full_name" },
        { oldName: "old col", newName: "renamed" },
      ],
    });
  });

  it("DISTINCT + alias together, in filter → sort → select → dedup → rename order", () => {
    const s = steps("SELECT DISTINCT id, amount AS amt FROM t WHERE amount > 0 ORDER BY amount DESC");
    expect(s.map((x) => x.transformId)).toEqual(["filter-rows", "sort-rows", "column-select", "deduplicate-rows", "rename-column"]);
  });

  it("rejects an unparseable filter condition rather than guessing", () => {
    expect(err("SELECT * FROM t WHERE a + b > 5")).toMatch(/couldn't parse this filter/i);
  });

  it("handles a query with no FROM clause (the drawer's data is implicit)", () => {
    expect(steps("SELECT id WHERE amount > 5").map((x) => x.transformId)).toEqual(["filter-rows", "column-select"]);
  });

  it("is case-insensitive on keywords and tolerant of extra whitespace / trailing semicolon", () => {
    const s = steps("  select   id\n  from t\n  where  amount  >  5  ;  ");
    expect(s.map((x) => x.transformId)).toEqual(["filter-rows", "column-select"]);
  });

  describe("CAST(...)", () => {
    it("CAST(col AS DOUBLE) with no outer alias → a cast-type step, column keeps its name", () => {
      const s = steps("SELECT CAST(amount AS DOUBLE) FROM t");
      expect(s).toEqual([
        { transformId: "cast-type", params: { columns: { amount: { targetType: "float64", onFailure: "null" } } }, label: "Cast: amount" },
        { transformId: "column-select", params: { action: "keep", columns: ["amount"] }, label: "Keep 1 column" },
      ]);
    });

    it("every SQL type name maps to the right CastTargetType", () => {
      const cases: [string, string][] = [
        ["DOUBLE", "float64"], ["FLOAT", "float64"], ["REAL", "float64"], ["NUMERIC", "float64"], ["DECIMAL", "float64"],
        ["INT", "int64"], ["INTEGER", "int64"], ["BIGINT", "int64"], ["SMALLINT", "int64"],
        ["BOOLEAN", "boolean"], ["BOOL", "boolean"],
        ["VARCHAR", "string"], ["TEXT", "string"], ["STRING", "string"], ["CHAR", "string"],
        ["DATE", "datetime"], ["TIMESTAMP", "datetime"], ["DATETIME", "datetime"],
      ];
      for (const [sqlType, targetType] of cases) {
        const s = steps(`SELECT CAST(x AS ${sqlType}) FROM t`);
        expect((s[0].params as { columns: Record<string, { targetType: string }> }).columns.x.targetType).toBe(targetType);
      }
    });

    it("is case-insensitive on both CAST/AS keywords and the type name", () => {
      const s = steps("select cast(amount as double) from t");
      expect((s[0].params as { columns: unknown }).columns).toEqual({ amount: { targetType: "float64", onFailure: "null" } });
    });

    it("CAST(col AS type) AS alias is a cast plus a separate rename, in cast → select → rename order", () => {
      const s = steps("SELECT CAST(amount AS DOUBLE) AS amount_num FROM t");
      expect(s.map((x) => x.transformId)).toEqual(["cast-type", "column-select", "rename-column"]);
      expect(s[0].params).toEqual({ columns: { amount: { targetType: "float64", onFailure: "null" } } });
      expect(s[1].params).toEqual({ action: "keep", columns: ["amount"] });
      expect(s[2].params).toEqual({ renames: [{ oldName: "amount", newName: "amount_num" }] });
    });

    it("a self-referential alias (CAST(x AS T) AS x) casts without adding a no-op rename", () => {
      const s = steps("SELECT CAST(amount AS DOUBLE) AS amount FROM t");
      expect(s.map((x) => x.transformId)).toEqual(["cast-type", "column-select"]);
    });

    it("a plain column alongside a cast: both appear in column-select, only the cast gets a cast-type entry", () => {
      const s = steps("SELECT id, CAST(amount AS DOUBLE) AS amt FROM t");
      const castStep = s.find((x) => x.transformId === "cast-type")!;
      const selectStep = s.find((x) => x.transformId === "column-select")!;
      expect(Object.keys((castStep.params as { columns: object }).columns)).toEqual(["amount"]);
      expect((selectStep.params as { columns: string[] }).columns).toEqual(["id", "amount"]);
    });

    it("multiple CAST(...) items collapse into one cast-type step with one entry each", () => {
      const s = steps("SELECT CAST(a AS INT), CAST(b AS BOOLEAN) FROM t");
      const castStep = s.find((x) => x.transformId === "cast-type")!;
      expect(castStep.params).toEqual({
        columns: { a: { targetType: "int64", onFailure: "null" }, b: { targetType: "boolean", onFailure: "null" } },
      });
      expect(castStep.label).toBe("Cast (2)");
    });

    it("an unsupported CAST target type is rejected rather than guessed", () => {
      expect(err("SELECT CAST(x AS JSON) FROM t")).toMatch(/unsupported cast target type/i);
    });

    it("filter/sort still run before the cast, matching the established step order", () => {
      const s = steps("SELECT CAST(amount AS DOUBLE) FROM t WHERE amount > 0 ORDER BY amount DESC");
      expect(s.map((x) => x.transformId)).toEqual(["filter-rows", "sort-rows", "cast-type", "column-select"]);
    });

    it("CAST inside a GROUP BY's own SELECT list is still rejected (not attempted). The GROUP BY branch never calls parseCastItem, and parseAggregate's own alias-detection regex misreads CAST's inner AS first", () => {
      expect(err("SELECT CAST(dept AS VARCHAR), SUM(amount) FROM t GROUP BY dept")).toMatch(/couldn't parse the alias/i);
    });
  });

  describe("complex aggregates, a simple arithmetic expression argument becomes a derive-column step", () => {
    it("SUM(a * b) → derive-column then aggregate-group-by reading the derived column", () => {
      const s = steps("SELECT dept, SUM(price * qty) AS total FROM t GROUP BY dept");
      expect(s.map((x) => x.transformId)).toEqual(["derive-column", "aggregate-group-by"]);
      expect(s[0].params).toEqual({ outputName: "_calc_1", formulaExpression: "price * qty" });
      expect(s[1].params).toEqual({
        groupByColumns: ["dept"],
        aggregations: [{ column: "_calc_1", function: "sum", outputName: "total" }],
      });
    });

    it("index-based synthetic names stay unique across two expression-argument aggregates", () => {
      const s = steps("SELECT dept, SUM(price * qty) AS rev, AVG(price - discount) AS avg_net FROM t GROUP BY dept");
      const deriveSteps = s.filter((x) => x.transformId === "derive-column");
      expect(deriveSteps.map((d) => (d.params as { outputName: string }).outputName)).toEqual(["_calc_1", "_calc_2"]);
      const agg = s.find((x) => x.transformId === "aggregate-group-by")!;
      expect((agg.params as { aggregations: { column: string }[] }).aggregations.map((a) => a.column)).toEqual(["_calc_1", "_calc_2"]);
    });

    it("a double-quoted identifier inside the expression converts to derive-column's own [Field Name] bracket syntax", () => {
      const s = steps('SELECT dept, SUM("unit price" * qty) FROM t GROUP BY dept');
      expect((s[0].params as { formulaExpression: string }).formulaExpression).toBe("[unit price] * qty");
    });

    it("COUNT(DISTINCT a - b) and plain COUNT(a + b) both resolve through the same expression path", () => {
      const s1 = steps("SELECT dept, COUNT(DISTINCT a - b) FROM t GROUP BY dept");
      expect(s1.map((x) => x.transformId)).toEqual(["derive-column", "aggregate-group-by"]);
      expect((s1[1].params as { aggregations: { function: string }[] }).aggregations[0].function).toBe("count_distinct");

      const s2 = steps("SELECT dept, COUNT(a + b) FROM t GROUP BY dept");
      expect(s2.map((x) => x.transformId)).toEqual(["derive-column", "aggregate-group-by"]);
      expect((s2[1].params as { aggregations: { function: string }[] }).aggregations[0].function).toBe("count");
    });

    it("derive-column steps run after filter and before aggregate-group-by, matching the documented step order", () => {
      const s = steps("SELECT dept, SUM(price * qty) FROM t WHERE price > 0 GROUP BY dept ORDER BY dept");
      expect(s.map((x) => x.transformId)).toEqual(["filter-rows", "derive-column", "aggregate-group-by", "sort-rows"]);
    });

    it("a plain bare-column aggregate argument still resolves with no derive-column step at all (unchanged behavior)", () => {
      const s = steps("SELECT dept, SUM(amount) FROM t GROUP BY dept");
      expect(s.map((x) => x.transformId)).toEqual(["aggregate-group-by"]);
    });

    it("rejects an aggregate argument that isn't a bare column or simple arithmetic (a string literal, a nested call, CASE)", () => {
      expect(err("SELECT dept, SUM(price || 'x') FROM t GROUP BY dept")).toMatch(/couldn't parse|no visual-step equivalent/i);
      // Also a regression guard for splitTopLevel's own paren-nesting fix below: before that fix,
      // this SELECT list's top-level comma splitter didn't track paren depth, so the nested
      // ROUND(price, 2) call's own inner comma tore this one item into two ("SUM(ROUND(price" /
      // "2))") — the error named a truncated fragment, not the real, whole expression. Asserting
      // the full text appears is what actually catches a regression back to that broken split.
      const message = err("SELECT dept, SUM(ROUND(price, 2)) FROM t GROUP BY dept");
      expect(message).toMatch(/couldn't parse|no visual-step equivalent/i);
      expect(message).toContain("SUM(ROUND(price, 2))");
    });

    it("splitTopLevel's paren-nesting fix: a nested call's own comma doesn't corrupt a later, otherwise-valid SELECT item", () => {
      // Before the fix, the SELECT list's top-level comma splitter (also used for GROUP BY/ORDER
      // BY lists) didn't track paren depth, so "dept, SUM(ROUND(price, 2)), region" would have
      // split into FOUR pieces instead of three — "region" would then be checked against
      // groupByColumns as its own item, which it still is here, so this specifically proves the
      // real column-count/positions survive the nested call unharmed, not just that SOME error
      // eventually surfaces.
      const message = err("SELECT dept, SUM(ROUND(price, 2)), region FROM t GROUP BY dept, region");
      expect(message).toContain("SUM(ROUND(price, 2))");
      expect(message).not.toMatch(/region.*is neither an aggregate/i);
    });
  });

  describe("JOIN", () => {
    it("with no resolver supplied, a JOIN is a clear, specific rejection, not the generic BLOCKED message", () => {
      const message = err("SELECT a FROM customers JOIN orders ON customers.id = orders.customer_id");
      expect(message).toMatch(/no dataset lookup available/i);
      expect(message).toContain("orders");
    });

    it("a plain JOIN with a resolver → a real join step, defaulting to inner", () => {
      const s = steps("SELECT * FROM customers JOIN orders ON customers.id = orders.customer_id", resolveFixture);
      expect(s).toEqual([{
        transformId: "join",
        params: {
          secondaryDatasetId: "ds-orders",
          keyPairs: [{ left: "id", right: "customer_id" }],
          joinType: "inner",
          fuzzyMatch: false,
          fuzzyMethod: "levenshtein",
          fuzzyThreshold: 2,
          columnConflictResolution: "suffix_both",
          manualRenames: {},
        },
        label: "Join: orders",
      }]);
    });

    it("every JOIN type keyword maps correctly (LEFT / RIGHT / FULL / FULL OUTER / bare INNER)", () => {
      const cases: [string, string][] = [
        ["LEFT JOIN", "left"],
        ["RIGHT JOIN", "right"],
        ["FULL JOIN", "outer"],
        ["FULL OUTER JOIN", "outer"],
        ["INNER JOIN", "inner"],
      ];
      for (const [keyword, expected] of cases) {
        const s = steps(`SELECT * FROM customers ${keyword} orders ON customers.id = orders.customer_id`, resolveFixture);
        expect((s[0].params as { joinType: string }).joinType).toBe(expected);
      }
    });

    it("an unqualified ON clause assumes left-of-= is the primary table's key, right-of-= is the secondary's", () => {
      const s = steps("SELECT * FROM customers JOIN orders ON id = customer_id", resolveFixture);
      expect((s[0].params as { keyPairs: unknown }).keyPairs).toEqual([{ left: "id", right: "customer_id" }]);
    });

    it("a reversed table-qualified ON clause (secondary.col = primary.col) is correctly re-oriented", () => {
      const s = steps("SELECT * FROM customers JOIN orders ON orders.customer_id = customers.id", resolveFixture);
      expect((s[0].params as { keyPairs: unknown }).keyPairs).toEqual([{ left: "id", right: "customer_id" }]);
    });

    it("a JOIN against a dataset the resolver can't find is a clear, named rejection", () => {
      const message = err("SELECT * FROM customers JOIN nonexistent ON customers.id = nonexistent.customer_id", resolveFixture);
      expect(message).toMatch(/couldn't find a dataset named "nonexistent"/i);
    });

    it("a JOIN shape this grammar doesn't recognize (a multi-condition ON) is rejected, not silently mis-parsed", () => {
      const message = err(
        "SELECT * FROM customers JOIN orders ON customers.id = orders.customer_id AND customers.region = orders.region",
        resolveFixture,
      );
      expect(message).toMatch(/single "a\.col = b\.col" equality/i);
    });

    it("a double-JOIN query (outside the single-join grammar) is rejected, not silently mis-parsed as one join with a mangled ON clause", () => {
      // The outer shape regex still matches (its `.+` ON-clause capture is greedy enough to
      // swallow the second JOIN entirely) — it's the ON clause's own single-equality check that
      // catches this: two real `=` signs now split it into three parts, not two.
      const message = err("SELECT * FROM a JOIN b ON a.id = b.id JOIN c ON b.id = c.id", resolveFixture);
      expect(message).toMatch(/single "a\.col = b\.col" equality/i);
    });

    it("a JOIN with no ON clause at all doesn't match the recognized shape and is rejected", () => {
      const message = err("SELECT * FROM customers JOIN orders WHERE customers.id = orders.customer_id", resolveFixture);
      expect(message).toMatch(/isn't in a recognized/i);
    });

    it("join is always the first step, ahead of filter/sort/column-select", () => {
      const s = steps(
        "SELECT id, name FROM customers JOIN orders ON customers.id = orders.customer_id WHERE amount > 5 ORDER BY amount DESC",
        resolveFixture,
      );
      expect(s.map((x) => x.transformId)).toEqual(["join", "filter-rows", "sort-rows", "column-select"]);
    });

    it("join composes with GROUP BY too, landing before filter/derive/aggregate", () => {
      const s = steps(
        "SELECT dept, SUM(amount) AS total FROM customers JOIN orders ON customers.id = orders.customer_id GROUP BY dept",
        resolveFixture,
      );
      expect(s.map((x) => x.transformId)).toEqual(["join", "aggregate-group-by"]);
    });

    it("a quoted column name (with a space) in the JOIN's ON clause is unquoted correctly. The table qualifier itself is always a bare identifier", () => {
      const s = steps('SELECT * FROM customers JOIN orders ON customers.id = orders."customer id"', resolveFixture);
      expect((s[0].params as { keyPairs: unknown }).keyPairs).toEqual([{ left: "id", right: "customer id" }]);
    });
  });
});
