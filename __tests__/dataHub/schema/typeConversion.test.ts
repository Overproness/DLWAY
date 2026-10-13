import { describe, it, expect, vi } from "vitest";
import {
  previewTypeConversionSql,
  previewTypeConversionJs,
  previewTypeConversion,
} from "../../../lib/dataHub/schema/typeConversion";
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

describe("previewTypeConversionJs", () => {
  it("float64: counts real parse failures, using the real castType transform", () => {
    const rows = [["5"], ["abc"], ["10.5"], [null], ["1,234"]];
    const p = previewTypeConversionJs(["x"], rows as never, "x", "float64");
    // non-null: "5","abc","10.5","1,234" -> 4; "abc" fails, the rest (incl. comma-stripped) succeed
    expect(p).toEqual({ column: "x", targetType: "float64", totalNonNull: 4, cleanCount: 3, failCount: 1, unavailable: false });
  });

  it("int64: shares float64's exact failure condition", () => {
    const rows = [["5"], ["not a number"], ["3.9"]];
    const p = previewTypeConversionJs(["x"], rows as never, "x", "int64");
    expect(p).toEqual({ column: "x", targetType: "int64", totalNonNull: 3, cleanCount: 2, failCount: 1, unavailable: false });
  });

  it("boolean: Yes/No and the other usual spellings convert; only a value that is none of them fails", () => {
    const rows = [["true"], ["Yes"], ["n"], ["1"], ["nonsense"], [null]];
    const p = previewTypeConversionJs(["x"], rows as never, "x", "boolean");
    expect(p).toEqual({ column: "x", targetType: "boolean", totalNonNull: 5, cleanCount: 4, failCount: 1, unavailable: false });
  });

  it("string: always succeeds", () => {
    const rows = [[5], ["anything"], [null]];
    const p = previewTypeConversionJs(["x"], rows as never, "x", "string");
    expect(p).toEqual({ column: "x", targetType: "string", totalNonNull: 2, cleanCount: 2, failCount: 0, unavailable: false });
  });

  it("datetime: unavailable, no false confidence", () => {
    expect(previewTypeConversionJs(["x"], [["2020-01-01"]] as never, "x", "datetime")).toEqual({
      column: "x",
      targetType: "datetime",
      totalNonNull: 0,
      cleanCount: 0,
      failCount: 0,
      unavailable: true,
    });
  });

  it("a column not present in headers reports zero rather than crashing", () => {
    expect(previewTypeConversionJs(["x"], [[1]] as never, "missing", "float64")).toEqual({
      column: "missing",
      targetType: "float64",
      totalNonNull: 0,
      cleanCount: 0,
      failCount: 0,
      unavailable: false,
    });
  });
});

describe("previewTypeConversionSql", () => {
  it("float64/int64: one query with both a count and a fail-count expression", async () => {
    const engine = makeEngine([[10, 3]]); // 10 non-null, 3 fail
    const p = await previewTypeConversionSql(engine, "t", "age", "float64");
    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(p).toEqual({ column: "age", targetType: "float64", totalNonNull: 10, cleanCount: 7, failCount: 3, unavailable: false });
  });

  it("boolean: counts the values that are none of yes/no, y/n, t/f, 1/0, on/off, true/false", async () => {
    const engine = makeEngine([[10, 2]]); // 10 non-null, 2 fit neither
    const p = await previewTypeConversionSql(engine, "t", "flag", "boolean");
    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(String((engine.query as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain("'yes'");
    expect(p).toEqual({ column: "flag", targetType: "boolean", totalNonNull: 10, cleanCount: 8, failCount: 2, unavailable: false });
  });

  it("string: a single COUNT query, no fail expression needed", async () => {
    const engine = makeEngine([[10]]);
    const p = await previewTypeConversionSql(engine, "t", "label", "string");
    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(p).toEqual({ column: "label", targetType: "string", totalNonNull: 10, cleanCount: 10, failCount: 0, unavailable: false });
  });

  it("datetime: unavailable, and issues no query at all", async () => {
    const engine = makeEngine([]);
    const p = await previewTypeConversionSql(engine, "t", "dob", "datetime");
    expect(engine.query).not.toHaveBeenCalled();
    expect(p.unavailable).toBe(true);
  });
});

describe("previewTypeConversion dispatcher", () => {
  it("routes to the SQL path for a duckdb source", async () => {
    const engine = makeEngine([[5]]);
    const p = await previewTypeConversion({ kind: "duckdb", engine, tableSql: "t", columns: [] }, "x", "string");
    expect(p.cleanCount).toBe(5);
  });

  it("routes to the JS path for a js source", async () => {
    const p = await previewTypeConversion({ kind: "js", headers: ["x"], rows: [["1"], ["a"]] }, "x", "float64");
    expect(p).toEqual({ column: "x", targetType: "float64", totalNonNull: 2, cleanCount: 1, failCount: 1, unavailable: false });
  });
});
