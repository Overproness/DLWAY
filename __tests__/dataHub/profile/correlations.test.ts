import { describe, it, expect, vi } from "vitest";
import {
  computeCorrelationsSql,
  computeCorrelationsJs,
  computeCorrelations,
  MAX_CORRELATION_COLUMNS,
} from "../../../lib/dataHub/profile/correlations";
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

const num = (header: string, std = 5): ColumnProfile => ({
  header,
  kind: "numeric",
  count: 10,
  missing: 0,
  distinct: 10,
  numeric: { min: 0, max: 100, mean: 50, median: 50, std, histogram: [] },
});

describe("computeCorrelationsJs", () => {
  it("finds a near-perfect positive correlation (y = 2x)", () => {
    const rows = [[1, 2], [2, 4], [3, 6], [4, 8], [5, 10]];
    const [pair] = computeCorrelationsJs(["x", "y"], rows, [num("x"), num("y")]);
    expect(pair.a).toBe("x");
    expect(pair.b).toBe("y");
    expect(pair.r).toBeCloseTo(1, 5);
  });

  it("finds a near-perfect negative correlation (y = -x)", () => {
    const rows = [[1, -1], [2, -2], [3, -3], [4, -4], [5, -5]];
    const [pair] = computeCorrelationsJs(["x", "y"], rows, [num("x"), num("y")]);
    expect(pair.r).toBeCloseTo(-1, 5);
  });

  it("returns a near-zero r for uncorrelated columns", () => {
    const rows = [[1, 3], [2, 1], [3, 4], [4, 1], [5, 3], [6, 2], [7, 4], [8, 1]];
    const pairs = computeCorrelationsJs(["x", "y"], rows, [num("x"), num("y")]);
    expect(Math.abs(pairs[0].r)).toBeLessThan(0.5);
  });

  it("needs at least two numeric columns with real variance", () => {
    expect(computeCorrelationsJs(["x"], [[1], [2]], [num("x")])).toEqual([]);
    expect(computeCorrelationsJs(["x", "c"], [[1, 5], [2, 5]], [num("x"), num("c", 0)])).toEqual([]);
  });

  it("skips rows where either cell is null or non-numeric", () => {
    const rows: unknown[][] = [[1, 2], [2, null], ["x", 6], [4, 8], [5, 10]];
    const [pair] = computeCorrelationsJs(["x", "y"], rows as never, [num("x"), num("y")]);
    // the 3 clean rows (1,2),(4,8),(5,10) are still perfectly linear
    expect(pair.r).toBeCloseTo(1, 5);
  });

  it("sorts strongest-magnitude first", () => {
    const rows = [
      [1, 2, 9],
      [2, 4, 1],
      [3, 6, 8],
      [4, 8, 2],
      [5, 10, 7],
    ];
    const pairs = computeCorrelationsJs(["x", "y", "noise"], rows, [num("x"), num("y"), num("noise")]);
    expect(Math.abs(pairs[0].r)).toBeGreaterThanOrEqual(Math.abs(pairs[1].r));
    expect(pairs[0].a).toBe("x");
    expect(pairs[0].b).toBe("y");
  });
});

describe("computeCorrelationsSql", () => {
  it("one query, one corr() expression per distinct pair, drops null results", async () => {
    const engine = makeEngine([[0.9, -0.4, null]]); // a-b, a-c, b-c
    const pairs = await computeCorrelationsSql(engine, "t", [num("a"), num("b"), num("c")]);
    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(pairs).toEqual([
      { a: "a", b: "b", r: 0.9 },
      { a: "a", b: "c", r: -0.4 },
    ]);
  });

  it("returns nothing (no query) with fewer than two numeric columns", async () => {
    const engine = makeEngine([]);
    expect(await computeCorrelationsSql(engine, "t", [num("a"), { header: "s", kind: "categorical", count: 3, missing: 0, distinct: 3 }])).toEqual([]);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("caps the column set to the highest-variance MAX_CORRELATION_COLUMNS", async () => {
    const many = Array.from({ length: MAX_CORRELATION_COLUMNS + 5 }, (_, i) => num(`c${i}`, i + 1));
    const nPairs = (MAX_CORRELATION_COLUMNS * (MAX_CORRELATION_COLUMNS - 1)) / 2;
    const engine = makeEngine([Array(nPairs).fill(0.1)]);
    const pairs = await computeCorrelationsSql(engine, "t", many);
    expect(pairs).toHaveLength(nPairs);
    // the 5 lowest-variance columns (c0..c4) must not appear
    const named = new Set(pairs.flatMap((p) => [p.a, p.b]));
    for (let i = 0; i < 5; i++) expect(named.has(`c${i}`)).toBe(false);
  });
});

describe("computeCorrelations dispatcher", () => {
  it("routes duckdb sources to the SQL path", async () => {
    const engine = makeEngine([[0.75]]);
    const pairs = await computeCorrelations({ kind: "duckdb", engine, tableSql: "t", columns: [] }, [num("a"), num("b")]);
    expect(pairs).toEqual([{ a: "a", b: "b", r: 0.75 }]);
  });

  it("routes js sources to the in-memory path", async () => {
    const pairs = await computeCorrelations({ kind: "js", headers: ["x", "y"], rows: [[1, 1], [2, 2], [3, 3]] }, [num("x"), num("y")]);
    expect(pairs[0].r).toBeCloseTo(1, 5);
  });
});
