import { describe, it, expect, vi } from "vitest";
import {
  checkConstraintsSql,
  checkConstraintsJs,
  checkConstraints,
  describeConstraint,
  newConstraintId,
  type Constraint,
} from "../../../lib/dataHub/schema/constraints";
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

const range = (column: string, min?: number, max?: number): Constraint => ({ id: `r-${column}`, kind: "range", column, min, max });
const unique = (column: string): Constraint => ({ id: `u-${column}`, kind: "unique", column });
const notNull = (column: string): Constraint => ({ id: `n-${column}`, kind: "not-null", column });

describe("describeConstraint", () => {
  it("describes each kind readably", () => {
    expect(describeConstraint(range("age", 0, 120))).toBe("age in 0-120");
    expect(describeConstraint(range("age", 0))).toBe("age ≥ 0");
    expect(describeConstraint(range("age", undefined, 120))).toBe("age ≤ 120");
    expect(describeConstraint(unique("patient_id"))).toBe("unique(patient_id)");
    expect(describeConstraint(notNull("email"))).toBe("not null(email)");
  });

  it("names an unbounded range rather than mislabeling it", () => {
    expect(describeConstraint(range("age"))).toBe("age (unbounded range, add a min or max)");
  });
});

describe("newConstraintId", () => {
  it("produces distinct ids", () => {
    expect(newConstraintId()).not.toBe(newConstraintId());
  });
});

describe("checkConstraintsSql", () => {
  it("checks range and not-null in one combined query", async () => {
    const engine = makeEngine([[3, 1]]); // age: 3 out-of-range; email: 1 null
    const violations = await checkConstraintsSql(engine, "t", [range("age", 0, 120), notNull("email")]);
    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(violations).toEqual([
      { constraint: range("age", 0, 120), count: 3 },
      { constraint: notNull("email"), count: 1 },
    ]);
  });

  it("checks a unique constraint via its own COUNT - COUNT(DISTINCT) query", async () => {
    const engine = makeEngine([[4]]);
    const violations = await checkConstraintsSql(engine, "t", [unique("patient_id")]);
    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(violations).toEqual([{ constraint: unique("patient_id"), count: 4 }]);
  });

  it("runs one range/not-null query plus one query per unique constraint, not one per constraint overall", async () => {
    const engine = makeRoutingEngine((sql) => (sql.includes("COUNT(DISTINCT") ? [[2]] : [[5]]));
    const violations = await checkConstraintsSql(engine, "t", [range("age", 0, 120), unique("id")]);
    expect(engine.query).toHaveBeenCalledTimes(2); // one combined range/not-null query + one unique query
    expect(violations).toEqual([
      { constraint: range("age", 0, 120), count: 5 },
      { constraint: unique("id"), count: 2 },
    ]);
  });

  it("an unbounded range constraint (no min or max) reports zero violations without a bogus condition", async () => {
    const engine = makeEngine([[0]]);
    const violations = await checkConstraintsSql(engine, "t", [range("age")]);
    expect(violations).toEqual([{ constraint: range("age"), count: 0 }]);
  });
});

describe("checkConstraintsJs", () => {
  it("counts real out-of-range values, ignoring nulls", () => {
    const rows = [[10], [200], [null], [50]];
    const violations = checkConstraintsJs(["age"], rows as never, [range("age", 0, 120)]);
    expect(violations).toEqual([{ constraint: range("age", 0, 120), count: 1 }]);
  });

  it("counts real nulls for a not-null constraint", () => {
    const rows = [["a@x.com"], [null], [""], ["b@x.com"]];
    const violations = checkConstraintsJs(["email"], rows as never, [notNull("email")]);
    expect(violations).toEqual([{ constraint: notNull("email"), count: 1 }]); // "" is present, not null
  });

  it("counts real duplicate rows for a unique constraint (dupes beyond the first)", () => {
    const rows = [[1], [2], [2], [2], [3]]; // value 2 appears 3x -> 2 duplicates beyond the first
    const violations = checkConstraintsJs(["id"], rows, [unique("id")]);
    expect(violations).toEqual([{ constraint: unique("id"), count: 2 }]);
  });

  it("reports zero for a column that isn't actually in the headers, rather than crashing", () => {
    expect(checkConstraintsJs(["x"], [[1]], [range("missing", 0, 10)])).toEqual([{ constraint: range("missing", 0, 10), count: 0 }]);
  });
});

describe("checkConstraints dispatcher", () => {
  it("skips the query entirely when there are no constraints", async () => {
    const engine = makeEngine([]);
    expect(await checkConstraints({ kind: "duckdb", engine, tableSql: "t", columns: [] }, [])).toEqual([]);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("routes to the SQL path for a duckdb source", async () => {
    const engine = makeEngine([[7]]);
    const violations = await checkConstraints({ kind: "duckdb", engine, tableSql: "t", columns: [] }, [notNull("x")]);
    expect(violations).toEqual([{ constraint: notNull("x"), count: 7 }]);
  });

  it("routes to the JS path for a js source", async () => {
    const violations = await checkConstraints({ kind: "js", headers: ["x"], rows: [[1], [null]] as never }, [notNull("x")]);
    expect(violations).toEqual([{ constraint: notNull("x"), count: 1 }]);
  });
});
