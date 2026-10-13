import { describe, it, expect, vi } from "vitest";
import {
  detectOutliersSql,
  detectOutliersJs,
  detectIqrOutliersSql,
  detectIqrOutliersJs,
  iqrFences,
  detectConstantColumns,
  detectMixedTypesSql,
  detectMixedTypesJs,
  detectDuplicateRowsSql,
  detectDuplicateRowsJs,
  detectQualityIssues,
} from "../../../lib/dataHub/profile/qualityIssues";
import type { ColumnProfile } from "../../../lib/dataHub/eda";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";

function makeEngine(rows: unknown[][]): EngineHandle {
  const query = vi.fn(async (): Promise<EngineQueryResult> => ({ columns: [], rowCount: rows.length, rows }));
  return {
    query,
    queryArrow: vi.fn(),
    registerFile: vi.fn(async () => {}),
    registerFileURL: vi.fn(async () => {}),
    readFile: vi.fn(async () => new Uint8Array()),
    dropFile: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
}

/** Routes each query by inspecting its SQL(?:, |: |\. | - )the dispatcher fires several distinct queries. */
function makeRoutingEngine(handler: (sql: string) => unknown[][]): EngineHandle {
  const query = vi.fn(async (sql: string): Promise<EngineQueryResult> => {
    const rows = handler(sql);
    return { columns: [], rowCount: rows.length, rows };
  });
  return {
    query,
    queryArrow: vi.fn(),
    registerFile: vi.fn(async () => {}),
    registerFileURL: vi.fn(async () => {}),
    readFile: vi.fn(async () => new Uint8Array()),
    dropFile: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
}

function numericProfile(header: string, mean: number, std: number): ColumnProfile {
  return { header, kind: "numeric", count: 10, missing: 0, distinct: 10, numeric: { min: 0, max: 100, mean, median: mean, std, histogram: [] } };
}

function categoricalProfile(header: string, count: number, missing: number, distinct: number): ColumnProfile {
  return { header, kind: "categorical", count, missing, distinct, categorical: { topValues: [], otherCount: 0 } };
}

describe("detectOutliersSql", () => {
  it("returns no issues and skips the query entirely when there are no numeric columns", async () => {
    const engine = makeEngine([]);
    const profiles = [categoricalProfile("name", 5, 0, 3)];
    const issues = await detectOutliersSql(engine, "t", profiles);
    expect(issues).toEqual([]);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("skips a numeric column with std === 0 (no spread to measure)", async () => {
    const engine = makeEngine([]);
    const profiles = [numericProfile("constant_col", 5, 0)];
    const issues = await detectOutliersSql(engine, "t", profiles);
    expect(issues).toEqual([]);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("reports a real, positive outlier count from the aggregate query", async () => {
    const engine = makeEngine([[12]]);
    const profiles = [numericProfile("age", 47.2, 15.8)];
    const issues = await detectOutliersSql(engine, "t", profiles);
    expect(issues).toEqual([{ kind: "outliers", column: "age", count: 12 }]);
  });

  it("omits a column entirely when its real outlier count is zero", async () => {
    const engine = makeEngine([[0]]);
    const profiles = [numericProfile("age", 47.2, 15.8)];
    const issues = await detectOutliersSql(engine, "t", profiles);
    expect(issues).toEqual([]);
  });

  it("queries every eligible numeric column in one combined aggregate call", async () => {
    const engine = makeEngine([[3, 7]]);
    const profiles = [numericProfile("a", 10, 2), numericProfile("b", 10, 0), numericProfile("c", 5, 1)];
    const issues = await detectOutliersSql(engine, "t", profiles);
    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(issues).toEqual([
      { kind: "outliers", column: "a", count: 3 },
      { kind: "outliers", column: "c", count: 7 },
    ]);
  });
});

describe("detectOutliersJs", () => {
  it("counts real rows beyond 3 standard deviations from the mean", () => {
    const rows = [[10], [11], [9], [20], [10]];
    const issues = detectOutliersJs(["age"], rows, [numericProfile("age", 10, 1)]);
    expect(issues).toEqual([{ kind: "outliers", column: "age", count: 1 }]);
  });

  it("returns no issues when every value is within 3 standard deviations", () => {
    expect(detectOutliersJs(["age"], [[10], [11], [9], [10]], [numericProfile("age", 10, 5)])).toEqual([]);
  });

  it("skips a column with std === 0", () => {
    expect(detectOutliersJs(["age"], [[10], [1000]], [numericProfile("age", 10, 0)])).toEqual([]);
  });

  it("treats a non-numeric or missing cell as not-an-outlier rather than crashing", () => {
    const rows: unknown[][] = [[null], [""], ["not a number"], [10]];
    expect(() => detectOutliersJs(["age"], rows as never, [numericProfile("age", 10, 1)])).not.toThrow();
    expect(detectOutliersJs(["age"], rows as never, [numericProfile("age", 10, 1)])).toEqual([]);
  });

  it("silently ignores a profile whose header isn't actually present in the given headers", () => {
    expect(detectOutliersJs(["age"], [[10]], [numericProfile("missing_col", 10, 1)])).toEqual([]);
  });
});

describe("detectConstantColumns", () => {
  it("flags a column with one distinct value across ≥2 non-null rows", () => {
    const issues = detectConstantColumns([categoricalProfile("country", 100, 0, 1)]);
    expect(issues).toEqual([{ kind: "constant-column", column: "country", count: 100 }]);
  });

  it("skips an all-null (empty-kind) column", () => {
    const issues = detectConstantColumns([{ header: "blank", kind: "empty", count: 100, missing: 100, distinct: 0 }]);
    expect(issues).toEqual([]);
  });

  it("skips a column with only one non-null value (not meaningfully 'constant')", () => {
    expect(detectConstantColumns([categoricalProfile("mostly_null", 100, 99, 1)])).toEqual([]);
  });

  it("skips a column with more than one distinct value", () => {
    expect(detectConstantColumns([categoricalProfile("varied", 100, 0, 4)])).toEqual([]);
  });

  it("flags a constant numeric column too (a zero-variance numeric column)", () => {
    const constantNumeric: ColumnProfile = { header: "x", kind: "numeric", count: 10, missing: 0, distinct: 1, numeric: { min: 5, max: 5, mean: 5, median: 5, std: 0, histogram: [] } };
    expect(detectConstantColumns([constantNumeric])).toEqual([{ kind: "constant-column", column: "x", count: 10 }]);
  });
});

describe("detectMixedTypesSql", () => {
  it("flags a mostly-numeric text column with a minority of non-numeric values", async () => {
    const engine = makeEngine([[9]]); // 9 of 10 non-null values parse as numbers
    const issues = await detectMixedTypesSql(engine, "t", [categoricalProfile("zip", 10, 0, 8)]);
    expect(issues).toEqual([{ kind: "mixed-type", column: "zip", count: 1 }]);
  });

  it("does not flag a column that is entirely numeric text", async () => {
    const engine = makeEngine([[10]]);
    expect(await detectMixedTypesSql(engine, "t", [categoricalProfile("zip", 10, 0, 8)])).toEqual([]);
  });

  it("does not flag a genuinely free-text column with only an incidental number", async () => {
    const engine = makeEngine([[2]]); // 2 of 10 -> below the majority-numeric guard
    expect(await detectMixedTypesSql(engine, "t", [categoricalProfile("notes", 10, 0, 10)])).toEqual([]);
  });

  it("skips a text column with fewer than 2 non-null values and issues no query", async () => {
    const engine = makeEngine([]);
    expect(await detectMixedTypesSql(engine, "t", [categoricalProfile("sparse", 10, 9, 1)])).toEqual([]);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("queries every eligible text column in one call", async () => {
    const engine = makeEngine([[8, 1]]);
    const issues = await detectMixedTypesSql(engine, "t", [
      categoricalProfile("zip", 10, 0, 9),
      categoricalProfile("city", 10, 0, 5),
    ]);
    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(issues).toEqual([{ kind: "mixed-type", column: "zip", count: 2 }]);
  });
});

describe("detectMixedTypesJs", () => {
  it("flags a mostly-numeric text column with sentinel values", () => {
    const rows = [["94103"], ["94104"], ["94105"], ["N/A"]];
    const issues = detectMixedTypesJs(["zip"], rows, [categoricalProfile("zip", 4, 0, 4)]);
    expect(issues).toEqual([{ kind: "mixed-type", column: "zip", count: 1 }]);
  });

  it("does not flag a fully text column", () => {
    const rows = [["red"], ["green"], ["blue"]];
    expect(detectMixedTypesJs(["color"], rows, [categoricalProfile("color", 3, 0, 3)])).toEqual([]);
  });

  it("ignores a numeric-kind column entirely", () => {
    const rows = [[1], [2], ["x"]];
    expect(detectMixedTypesJs(["n"], rows, [numericProfile("n", 1.5, 0.5)])).toEqual([]);
  });
});

describe("detectDuplicateRowsSql", () => {
  it("reports the count of duplicate rows from the one query", async () => {
    const engine = makeEngine([[5]]);
    expect(await detectDuplicateRowsSql(engine, "t")).toEqual([{ kind: "duplicate-rows", count: 5 }]);
    expect(engine.query).toHaveBeenCalledTimes(1);
  });

  it("returns nothing when there are no duplicates", async () => {
    const engine = makeEngine([[0]]);
    expect(await detectDuplicateRowsSql(engine, "t")).toEqual([]);
  });
});

describe("detectDuplicateRowsJs", () => {
  it("counts rows that exactly repeat an earlier row", () => {
    const rows = [
      [1, "a"],
      [1, "a"],
      [2, "b"],
      [1, "a"],
    ];
    expect(detectDuplicateRowsJs(rows)).toEqual([{ kind: "duplicate-rows", count: 2 }]);
  });

  it("returns nothing when every row is unique", () => {
    expect(detectDuplicateRowsJs([[1], [2], [3]])).toEqual([]);
  });
});

describe("detectQualityIssues", () => {
  it("composes every check on the SQL path, routing each query by its shape", async () => {
    const engine = makeRoutingEngine((sql) => {
      if (sql.includes("SELECT DISTINCT")) return [[0]]; // no duplicate rows
      if (sql.includes("ABS(")) return [[3]]; // 3 outliers in "age"
      if (sql.includes("TRY_CAST")) return [[9, 0]]; // "zip": 9/10 numeric -> 1 non-numeric; "country": 0 numeric
      return [[0]];
    });
    const profiles = [
      numericProfile("age", 47.2, 15.8),
      categoricalProfile("zip", 10, 0, 9),
      categoricalProfile("country", 100, 0, 1), // constant
    ];
    const issues = await detectQualityIssues({ kind: "duckdb", engine, tableSql: "t", columns: [] }, profiles);
    expect(issues).toEqual([
      { kind: "constant-column", column: "country", count: 100 },
      { kind: "mixed-type", column: "zip", count: 1 },
      { kind: "outliers", column: "age", count: 3 },
    ]);
  });

  it("surfaces a dataset-level duplicate-rows issue first", async () => {
    const engine = makeRoutingEngine((sql) => (sql.includes("SELECT DISTINCT") ? [[4]] : [[0]]));
    const issues = await detectQualityIssues({ kind: "duckdb", engine, tableSql: "t", columns: [] }, [numericProfile("age", 10, 2)]);
    expect(issues).toEqual([{ kind: "duplicate-rows", count: 4 }]);
  });

  it("composes every check on the JS path from real rows", async () => {
    const headers = ["age", "zip"];
    const rows = [
      [10, "94103"],
      [10, "94103"], // exact duplicate
      [11, "94104"],
      [200, "N/A"], // outlier age + sentinel zip
    ];
    const issues = await detectQualityIssues({ kind: "js", headers, rows }, [numericProfile("age", 12, 1), categoricalProfile("zip", 4, 0, 3)]);
    expect(issues).toContainEqual({ kind: "duplicate-rows", count: 1 });
    expect(issues).toContainEqual({ kind: "outliers", column: "age", count: 1 });
    expect(issues).toContainEqual({ kind: "mixed-type", column: "zip", count: 1 });
  });
});

describe("iqrFences", () => {
  it("builds Tukey fences at 1.5 x IQR from the quartiles", () => {
    expect(iqrFences(10, 20)).toEqual({ q1: 10, q3: 20, lower: -5, upper: 35 });
  });

  it("returns null when the quartiles coincide, because the fences would collapse", () => {
    expect(iqrFences(5, 5)).toBeNull();
  });

  it("returns null for non-finite quartiles (an all-null column)", () => {
    expect(iqrFences(Number.NaN, 3)).toBeNull();
  });
});

describe("detectIqrOutliersJs", () => {
  const headers = ["price"];
  const profile: ColumnProfile = { header: "price", kind: "numeric", count: 11, missing: 0, distinct: 11, numeric: { min: 1, max: 1000, mean: 100, median: 6, std: 300, histogram: [] } };

  it("flags values outside the fences and splits them into below and above", () => {
    const rows = [[-500], [1], [2], [3], [4], [5], [6], [7], [8], [9], [1000]];
    const issues = detectIqrOutliersJs(headers, rows, [profile]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: "outliers-iqr", column: "price", count: 2, below: 1, above: 1, q1: 2.5, q3: 7.5, lower: -5, upper: 15 });
  });

  it("uses the quartiles, not the mean, so a skewed column is judged by where its bulk sits", () => {
    const rows = Array.from({ length: 20 }, (_, i) => [i + 1]).concat([[400]]);
    const issues = detectIqrOutliersJs(headers, rows, [profile]);
    expect(issues[0]).toMatchObject({ above: 1, below: 0 });
  });

  it("reports nothing when every value is inside the fences", () => {
    expect(detectIqrOutliersJs(headers, [[1], [2], [3], [4], [5], [6]], [profile])).toEqual([]);
  });

  it("skips a column whose quartiles coincide", () => {
    expect(detectIqrOutliersJs(headers, [[7], [7], [7], [7], [7], [900]], [profile])).toEqual([]);
  });

  it("ignores missing and non-numeric cells and tiny samples", () => {
    expect(detectIqrOutliersJs(headers, [[null], ["n/a"], [3]], [profile])).toEqual([]);
  });

  it("ignores a profile whose header is not in the rows, and non-numeric profiles", () => {
    expect(detectIqrOutliersJs(["other"], [[1], [2], [3], [4], [100]], [profile])).toEqual([]);
    expect(detectIqrOutliersJs(["name"], [["a"], ["b"]], [categoricalProfile("name", 2, 0, 2)])).toEqual([]);
  });
});

describe("detectIqrOutliersSql", () => {
  const profiles = [numericProfile("price", 100, 20)];

  it("skips the queries entirely when there are no numeric columns", async () => {
    const engine = makeEngine([]);
    expect(await detectIqrOutliersSql(engine, "t", [categoricalProfile("name", 5, 0, 3)])).toEqual([]);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("gets the quartiles in one query, then counts below and above the fences in a second", async () => {
    const engine = makeRoutingEngine((sql) => (sql.includes("quantile_cont") ? [[10, 20]] : [[1, 3]]));
    const issues = await detectIqrOutliersSql(engine, "t", profiles);
    expect(engine.query).toHaveBeenCalledTimes(2);
    expect(issues).toEqual([{ kind: "outliers-iqr", column: "price", count: 4, below: 1, above: 3, q1: 10, q3: 20, lower: -5, upper: 35 }]);
  });

  it("makes no second query when the quartiles have no spread", async () => {
    const engine = makeRoutingEngine(() => [[5, 5]]);
    expect(await detectIqrOutliersSql(engine, "t", profiles)).toEqual([]);
    expect(engine.query).toHaveBeenCalledTimes(1);
  });

  it("omits a column with nothing outside the fences", async () => {
    const engine = makeRoutingEngine((sql) => (sql.includes("quantile_cont") ? [[10, 20]] : [[0, 0]]));
    expect(await detectIqrOutliersSql(engine, "t", profiles)).toEqual([]);
  });
});
