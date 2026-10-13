import { describe, it, expect } from "vitest";
import { SemanticModel } from "../../lib/model/semantic";
import { tableFromRows } from "../../lib/model/fromFrames";
import { parseExpression, parseQuery } from "../../lib/model/dax/parser";
import { formatNumber, formatDate } from "../../lib/model/format";
import type { ModelDefinition } from "../../lib/model/types";

const customers = tableFromRows("Customer", [
  { cust_id: "C1", name: "Ann", region: "East" },
  { cust_id: "C2", name: "Bob", region: "West" },
  { cust_id: "C3", name: "Cy", region: "East" },
]);
const orders = tableFromRows(
  "Orders",
  [
    { id: 1, cust_id: "C1", qty: 2, price: 10, day: "2024-01-05", status: "ok" },
    { id: 2, cust_id: "C2", qty: 1, price: 50, day: "2024-01-20", status: "ok" },
    { id: 3, cust_id: "C1", qty: 5, price: 4, day: "2024-02-10", status: "cancelled" },
    { id: 4, cust_id: "C9", qty: 3, price: 5, day: "2024-03-01", status: "ok" },
    { id: 5, cust_id: "C3", qty: 1, price: 100, day: "2024-03-15", status: "ok" },
  ],
  { dates: ["day"] },
);

const def: ModelDefinition = {
  tables: [customers, orders],
  relationships: [{ many: { table: "Orders", column: "cust_id" }, one: { table: "Customer", column: "cust_id" } }],
  measures: [
    { name: "Sales", expression: "SUMX(Orders, Orders[qty] * Orders[price])" },
    { name: "Orders Count", expression: "COUNTROWS(Orders)" },
    { name: "Sales ok", expression: 'CALCULATE([Sales], Orders[status] <> "cancelled")' },
    { name: "Share", expression: "DIVIDE([Sales], CALCULATE([Sales], ALL(Customer)))" },
  ],
  calculatedColumns: [{ table: "Orders", name: "Line", expression: "Orders[qty] * Orders[price]" }],
};

describe("DAX parser", () => {
  it("reads names, calls and operators", () => {
    expect(parseExpression("CALCULATE([Sales], 'My Table'[Col] = \"x\")")).toMatchObject({ t: "call", name: "CALCULATE" });
    expect(parseExpression("1 + 2 * 3")).toMatchObject({ t: "bin", op: "+" });
    expect(() => parseExpression("1 +")).toThrow();
    const q = parseQuery("DEFINE MEASURE T[x] = 1 EVALUATE ROW(\"a\", [x]) ORDER BY [a] DESC");
    expect(q.defines).toHaveLength(1);
    expect(q.statements[0].orderBy[0].desc).toBe(true);
  });
});

describe("DAX engine on a small model", () => {
  const m = new SemanticModel(def);
  it("evaluates measures and aggregations", () => {
    expect(m.diagnostics).toEqual([]);
    expect(m.scalar("[Sales]")).toBe(20 + 50 + 20 + 15 + 100);
    expect(m.scalar("SUM(Orders[Line])")).toBe(205);
    expect(m.scalar("[Orders Count]")).toBe(5);
    expect(m.scalar("[Sales ok]")).toBe(185);
    expect(m.scalar("DISTINCTCOUNT(Orders[cust_id])")).toBe(4);
  });
  it("filters by a dimension and puts unmatched rows under the blank member", () => {
    expect(m.scalar('CALCULATE([Sales], Customer[region] = "East")')).toBe(20 + 20 + 100);
    const rows = m.query('EVALUATE SUMMARIZECOLUMNS(Customer[region], "Sales", [Sales]) ORDER BY Customer[region]')[0].objects();
    expect(rows).toEqual([
      { region: null, Sales: 15 },
      { region: "East", Sales: 140 },
      { region: "West", Sales: 50 },
    ]);
  });
  it("ALL ignores the filter, so a share of total works", () => {
    const rows = m.query('EVALUATE SUMMARIZECOLUMNS(Customer[region], "Share", ROUND([Share], 4)) ORDER BY Customer[region]')[0].objects();
    expect(rows.map((r) => r.Share)).toEqual([0.0732, 0.6829, 0.2439]);
  });
  it("runs row context and EARLIER", () => {
    const rank = m.table('ADDCOLUMNS(Orders, "rank", COUNTROWS(FILTER(Orders, Orders[Line] > EARLIER(Orders[Line]))) + 1)').objects();
    // Lines are 20, 50, 20, 15, 100: ranks 3, 2, 3, 5, 1.
    expect(rank.map((r) => r.rank)).toEqual([3, 2, 3, 5, 1]);
  });
  it("context transition in an iterator", () => {
    // The blank member (C9 has no customer) is a row of Customer too, so nothing is lost.
    expect(m.scalar("SUMX(Customer, [Sales])")).toBe(205);
    expect(m.scalar("SUMX(VALUES(Customer[region]), [Sales])")).toBe(205);
  });
});

describe("format strings", () => {
  it("formats numbers", () => {
    expect(formatNumber(1234.5, "#,0.00")).toBe("1,234.50");
    expect(formatNumber(0.1234, "0.0%")).toBe("12.3%");
    expect(formatNumber(1234567, "$#,0.0,K")).toBe("$1,234.6K");
    expect(formatNumber(-5, "0;(0)")).toBe("(5)");
    expect(formatNumber(1234567, "$#,0.0,,M")).toBe("$1.2M");
  });
  it("formats dates", () => {
    const d = 45296; // 2024-01-05
    expect(formatDate(d, "yyyy-MM-dd")).toBe("2024-01-05");
    expect(formatDate(d, "MMM yyyy")).toBe("Jan 2024");
    expect(formatDate(d, "dddd")).toBe("Friday");
  });
});
