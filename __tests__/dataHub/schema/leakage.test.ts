import { describe, it, expect, vi } from "vitest";
import { checkLeakageSql, checkLeakageJs, checkLeakage } from "../../../lib/dataHub/schema/leakage";
import type { ColumnProfile } from "../../../lib/dataHub/eda";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";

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

const numProfile = (header: string, mean: number, std: number): ColumnProfile => ({
  header,
  kind: "numeric",
  count: 100,
  missing: 0,
  distinct: 50,
  numeric: { min: 0, max: 1000, mean, median: mean, std, histogram: [] },
});

describe("checkLeakageSql, categorical target (majority-accuracy)", () => {
  it("flags a feature whose per-value majority class matches the target almost every time", async () => {
    const engine = makeRoutingEngine(() => [[98, 100]]); // 98/100 correct
    const findings = await checkLeakageSql(engine, "t", "outcome", true, [{ name: "leaky_code", uniqueRatio: 0.3, isNumeric: false }], []);
    expect(findings).toEqual([{ column: "leaky_code", method: "majority-accuracy", score: 0.98 }]);
  });

  it("does not flag a feature below the accuracy threshold", async () => {
    const engine = makeRoutingEngine(() => [[60, 100]]);
    const findings = await checkLeakageSql(engine, "t", "outcome", true, [{ name: "weak", uniqueRatio: 0.3, isNumeric: false }], []);
    expect(findings).toEqual([]);
  });

  it("skips a near-unique feature entirely. No query issued for it", async () => {
    const engine = makeRoutingEngine(() => [[100, 100]]);
    const findings = await checkLeakageSql(engine, "t", "outcome", true, [{ name: "row_uuid", uniqueRatio: 0.99, isNumeric: false }], []);
    expect(engine.query).not.toHaveBeenCalled();
    expect(findings).toEqual([]);
  });

  it("checks every eligible feature (one query each) and sorts strongest first", async () => {
    let call = 0;
    const engine = makeRoutingEngine(() => {
      call++;
      return call === 1 ? [[96, 100]] : [[99, 100]];
    });
    const findings = await checkLeakageSql(
      engine,
      "t",
      "outcome",
      true,
      [
        { name: "a", uniqueRatio: 0.2, isNumeric: false },
        { name: "b", uniqueRatio: 0.2, isNumeric: false },
      ],
      [],
    );
    expect(engine.query).toHaveBeenCalledTimes(2);
    expect(findings.map((f) => f.column)).toEqual(["b", "a"]); // b (0.99) before a (0.96)
  });
});

describe("checkLeakageSql, numeric target (correlation)", () => {
  it("flags a feature whose correlation with the target exceeds the threshold, via correlations.ts", async () => {
    const engine = makeRoutingEngine((sql) => (sql.includes("corr(") ? [[0.995]] : []));
    const profiles = [numProfile("target", 50, 10), numProfile("almost_the_target", 50, 10)];
    const findings = await checkLeakageSql(engine, "t", "target", false, [{ name: "almost_the_target", uniqueRatio: 0.9, isNumeric: true }], profiles);
    expect(findings).toEqual([{ column: "almost_the_target", method: "correlation", score: 0.995 }]);
  });

  it("does not flag a feature below the correlation threshold", async () => {
    const engine = makeRoutingEngine(() => [[0.5]]);
    const profiles = [numProfile("target", 50, 10), numProfile("weak", 50, 10)];
    const findings = await checkLeakageSql(engine, "t", "target", false, [{ name: "weak", uniqueRatio: 0.9, isNumeric: true }], profiles);
    expect(findings).toEqual([]);
  });

  it("skips a non-numeric target entirely. No correlation query", async () => {
    const engine = makeRoutingEngine(() => [[0.99]]);
    const findings = await checkLeakageSql(engine, "t", "target", false, [{ name: "x", uniqueRatio: 0.5, isNumeric: true }], []);
    expect(engine.query).not.toHaveBeenCalled();
    expect(findings).toEqual([]);
  });
});

describe("checkLeakageJs", () => {
  it("categorical: real groupby-majority accuracy over actual rows", () => {
    // "code" perfectly determines "outcome": code A -> always 1, code B -> always 0
    const headers = ["code", "outcome"];
    const rows = [
      ["A", 1], ["A", 1], ["A", 1], ["A", 1],
      ["B", 0], ["B", 0], ["B", 0], ["B", 0],
    ];
    const findings = checkLeakageJs(headers, rows as never, "outcome", true, [{ name: "code", uniqueRatio: 0.25, isNumeric: false }], []);
    expect(findings).toEqual([{ column: "code", method: "majority-accuracy", score: 1 }]);
  });

  it("categorical: a genuinely weak feature isn't flagged", () => {
    const headers = ["coinflip", "outcome"];
    const rows = [
      ["H", 1], ["H", 0], ["T", 1], ["T", 0],
      ["H", 1], ["H", 0], ["T", 1], ["T", 0],
    ];
    const findings = checkLeakageJs(headers, rows as never, "outcome", true, [{ name: "coinflip", uniqueRatio: 0.25, isNumeric: false }], []);
    expect(findings).toEqual([]);
  });

  it("numeric: a near-duplicate column correlates almost perfectly and is flagged", () => {
    const headers = ["target", "shadow"];
    const rows = [[1, 1.01], [2, 2.02], [3, 2.99], [4, 4.03], [5, 4.98]];
    const profiles = [numProfile("target", 3, 1.4), numProfile("shadow", 3, 1.4)];
    const findings = checkLeakageJs(headers, rows, "target", false, [{ name: "shadow", uniqueRatio: 1, isNumeric: true }], profiles);
    expect(findings.length).toBe(1);
    expect(findings[0].column).toBe("shadow");
    expect(findings[0].score).toBeGreaterThan(0.99);
  });
});

describe("checkLeakage dispatcher", () => {
  it("routes to the SQL path for a duckdb source", async () => {
    const engine = makeRoutingEngine(() => [[100, 100]]);
    const findings = await checkLeakage(
      { kind: "duckdb", engine, tableSql: "t", columns: [] },
      "outcome",
      true,
      [{ name: "x", uniqueRatio: 0.2, isNumeric: false }],
      [],
    );
    expect(findings).toEqual([{ column: "x", method: "majority-accuracy", score: 1 }]);
  });

  it("routes to the JS path for a js source", async () => {
    const headers = ["code", "outcome"];
    const rows = [["A", 1], ["A", 1], ["B", 0], ["B", 0]];
    const findings = await checkLeakage(
      { kind: "js", headers, rows: rows as never },
      "outcome",
      true,
      [{ name: "code", uniqueRatio: 0.5, isNumeric: false }],
      [],
    );
    expect(findings).toEqual([{ column: "code", method: "majority-accuracy", score: 1 }]);
  });
});
