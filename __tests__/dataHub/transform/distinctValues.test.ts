import { describe, it, expect, vi } from "vitest";
import { loadDistinctValues, normaliseNumber, sortForDisplay } from "../../../lib/dataHub/transform/distinctValues";
import { churnDataFrame, churnRows } from "../../helpers/churnFixture";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";

describe("sortForDisplay", () => {
  it("orders numbers by size and text A to Z ignoring case", () => {
    const sorted = (values: string[]) => sortForDisplay(values.map((value) => ({ value, count: 1 }))).map((v) => v.value);
    expect(sorted(["10", "9", "100", "2.5"])).toEqual(["2.5", "9", "10", "100"]);
    expect(sorted(["b", "A", "c", "B"])).toEqual(["A", "b", "B", "c"]);
    expect(sorted(["file10", "file2"])).toEqual(["file2", "file10"]);
  });
});

describe("normaliseNumber", () => {
  it("writes a number the way JavaScript does, and leaves other text alone", () => {
    expect([normaliseNumber("1.0"), normaliseNumber("29.85"), normaliseNumber("00123"), normaliseNumber("abc"), normaliseNumber("")]).toEqual(["1", "29.85", "123", "abc", ""]);
  });
});

describe("loadDistinctValues from the preview's rows", () => {
  const df = churnDataFrame(churnRows());

  it("counts each value, blanks apart, and says it read the preview", async () => {
    const out = await loadDistinctValues({ engine: {} as EngineHandle, selectSql: null, df, column: "gender", search: "", numeric: false });
    expect(out.source).toBe("preview");
    expect(out.values.map((v) => v.value)).toEqual(["Female", "Male"]);
    expect(out.values.reduce((s, v) => s + v.count, 0)).toBe(df.rowCount);
    expect(out.blanks).toBe(0);
    expect(out.limitHit).toBe(false);
  });

  it("reports the blank cells of a column with gaps (TotalCharges has 11)", async () => {
    const out = await loadDistinctValues({ engine: {} as EngineHandle, selectSql: null, df, column: "TotalCharges", search: "", numeric: true });
    expect(out.blanks).toBe(11);
  });

  it("filters by what was typed, and cuts a long list at the limit while saying so", async () => {
    const found = await loadDistinctValues({ engine: {} as EngineHandle, selectSql: null, df, column: "Contract", search: "year", numeric: false });
    expect(found.values.map((v) => v.value).sort()).toEqual(["One year", "Two year"]);
    const cut = await loadDistinctValues({ engine: {} as EngineHandle, selectSql: null, df, column: "customerID", search: "", numeric: false, limit: 50 });
    expect(cut.values).toHaveLength(50);
    expect(cut.limitHit).toBe(true);
    expect(cut.totalDistinct).toBe(df.rowCount);
  });
});

describe("loadDistinctValues from the whole table", () => {
  it("asks the engine twice — the values and the totals — and normalises numbers", async () => {
    const queries: string[] = [];
    const engine = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes("GROUP BY")) return { columns: [], rowCount: 3, rows: [["1.0", 5], ["10.0", 2], ["2.5", 1]] };
        return { columns: [], rowCount: 1, rows: [[10, 2, 3]] };
      }),
    } as unknown as EngineHandle;
    const out = await loadDistinctValues({ engine, selectSql: "SELECT * FROM t", df: { columns: [], rowCount: 0 }, column: "n", search: "5%_", numeric: true });
    expect(out.source).toBe("table");
    expect(out.values).toEqual([{ value: "1", count: 5 }, { value: "2.5", count: 1 }, { value: "10", count: 2 }]);
    expect(out).toMatchObject({ blanks: 2, rows: 10, totalDistinct: 3, limitHit: false });
    expect(queries[0]).toContain(`strpos(lower(CAST("n" AS VARCHAR)), lower('5%_')) > 0`); // no LIKE, so % and _ need no escaping
    expect(queries[0]).toContain("LIMIT 1001");
  });
});
