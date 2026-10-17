import { describe, it, expect, vi } from "vitest";
import { profileTableSql } from "../../../lib/dataHub/engine/profile";
import type { EngineColumn, EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";

/** Routes canned responses by matching a substring of the SQL — enough to distinguish the
 *  aggregate query from the per-column follow-up queries without hand-parsing real SQL. */
function makeEngine(responses: { match: string | RegExp; result: EngineQueryResult }[]): EngineHandle {
  const query = vi.fn(async (sql: string): Promise<EngineQueryResult> => {
    for (const r of responses) {
      const matches = typeof r.match === "string" ? sql.includes(r.match) : r.match.test(sql);
      if (matches) return r.result;
    }
    throw new Error(`No mock response configured for SQL: ${sql}`);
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

describe("profileTableSql", () => {
  it("returns an empty array for zero columns without querying", async () => {
    const engine = makeEngine([]);
    const result = await profileTableSql(engine, "t", []);
    expect(result).toEqual([]);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("profiles a numeric column with summaries in the aggregate scan and a histogram query", async () => {
    const columns: EngineColumn[] = [{ name: "amount", type: "Float64" }];
    const engine = makeEngine([
      { match: "SELECT count(*) AS \"total\"", result: { columns: [], rowCount: 1, rows: [[3, 3, 3, 9.99, 29.99, 19.99, 8.16, 19.99, 0.12, null]] } },
      {
        match: /FLOOR/,
        result: { columns: [], rowCount: 3, rows: [[0, 1], [3, 1], [7, 1]] },
      },
    ]);

    const [profile] = await profileTableSql(engine, "t", columns);
    expect(profile.header).toBe("amount");
    expect(profile.kind).toBe("numeric");
    expect(profile.count).toBe(3);
    expect(profile.missing).toBe(0);
    expect(profile.distinct).toBe(3);
    expect(profile.numeric).toBeDefined();
    expect(profile.numeric!.min).toBe(9.99);
    expect(profile.numeric!.max).toBe(29.99);
    expect(profile.numeric!.mean).toBe(19.99);
    // Skewness and kurtosis follow the median in the aggregate row; one the engine cannot work out (too few values) is empty, not 0.
    expect(profile.numeric!.skewness).toBe(0.12);
    expect(profile.numeric!.kurtosis).toBeNull();
    expect(profile.numeric!.histogram.reduce((sum, b) => sum + b.count, 0)).toBe(3);
    expect(engine.query).toHaveBeenCalledTimes(2);
  });

  it("profiles a categorical column: top values + otherCount", async () => {
    const columns: EngineColumn[] = [{ name: "name", type: "Utf8" }];
    const engine = makeEngine([
      { match: "SELECT count(*) AS \"total\"", result: { columns: [], rowCount: 1, rows: [[10, 8, 5]] } },
      {
        match: "GROUP BY v",
        result: {
          columns: [],
          rowCount: 4,
          rows: [
            ["Widget", 3],
            ["Gadget", 2],
            ["Gizmo", 1],
            ["Doohickey", 1],
          ],
        },
      },
    ]);

    const [profile] = await profileTableSql(engine, "t", columns);
    expect(profile.kind).toBe("categorical");
    expect(profile.count).toBe(10);
    expect(profile.missing).toBe(2); // total 10, non-null 8
    expect(profile.categorical!.topValues).toEqual([
      { value: "Widget", count: 3 },
      { value: "Gadget", count: 2 },
      { value: "Gizmo", count: 1 },
      { value: "Doohickey", count: 1 },
    ]);
    expect(profile.categorical!.otherCount).toBe(1); // 8 non-null - 7 shown
  });

  it("detects a boolean column from top values (all in the boolean token set, <=2 distinct)", async () => {
    const columns: EngineColumn[] = [{ name: "active", type: "Utf8" }];
    const engine = makeEngine([
      { match: "SELECT count(*) AS \"total\"", result: { columns: [], rowCount: 1, rows: [[5, 5, 2]] } },
      {
        match: "GROUP BY v",
        result: { columns: [], rowCount: 2, rows: [["true", 3], ["false", 2]] },
      },
    ]);

    const [profile] = await profileTableSql(engine, "t", columns);
    expect(profile.kind).toBe("boolean");
  });

  it("marks a column with zero non-null values as empty without any follow-up query", async () => {
    const columns: EngineColumn[] = [{ name: "notes", type: "Utf8" }];
    const engine = makeEngine([
      { match: "SELECT count(*) AS \"total\"", result: { columns: [], rowCount: 1, rows: [[5, 0, 0]] } },
    ]);

    const [profile] = await profileTableSql(engine, "t", columns);
    expect(profile).toEqual({ header: "notes", kind: "empty", count: 5, missing: 5, distinct: 0 });
    expect(engine.query).toHaveBeenCalledTimes(1); // only the aggregate query, no follow-up
  });

  it("profiles multiple columns of mixed kinds in one call, reading the flat aggregate row positionally", async () => {
    const columns: EngineColumn[] = [
      { name: "id", type: "Int64" },
      { name: "label", type: "Utf8" },
    ];
    const engine = makeEngine([
      {
        match: "SELECT count(*) AS \"total\"",
        // total, id count/distinct/summaries (min, max, mean, std, median, skewness, kurtosis), label count/distinct
        result: { columns: [], rowCount: 1, rows: [[2, 2, 2, 1, 2, 1.5, 0.5, 1.5, null, null, 2, 2]] },
      },
      { match: /FLOOR/, result: { columns: [], rowCount: 2, rows: [[0, 1], [7, 1]] } },
      { match: "GROUP BY v", result: { columns: [], rowCount: 2, rows: [["a", 1], ["b", 1]] } },
    ]);

    const profiles = await profileTableSql(engine, "t", columns);
    expect(profiles).toHaveLength(2);
    expect(profiles[0].kind).toBe("numeric");
    expect(profiles[1].kind).toBe("categorical");
  });
});
