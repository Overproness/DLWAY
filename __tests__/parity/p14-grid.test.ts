// P14 — Spreadsheet-grid features. DLWAY's grid is a data grid (a virtual table of a dataset: select, copy, paste, edit a cell, sort, filter, pin columns, a status bar of the selection), not a worksheet of cells that hold formulas, so what
// a worksheet does with cell references, names, spills, fills and protection is listed as missing. What the tool does in the places Excel users look for it — filter and sort a table, the status bar, a calculated column, a PivotTable (the matrix
// visual), conditional formatting, validation rules, number formats — is run on GlobalMart Mini and held to the golden numbers.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { runOnFrame, step } from "./harness/recipe";
import { audited, gap, near, ok, MONEY, RATIO } from "./harness/parity";
import { renderChart } from "./harness/chartRender";
import { asMap, calculated, calculatedField, card, chart, condition, dataset, dimension, handSum, measure, recordsOf, round, widget } from "./harness/dashboardScene";
import { dataFrameSource } from "../../components/studio/grid/adapters/dataFrameSource";
import { navigate, selectionStats, parseClipboardText, toClipboardText } from "../../components/studio/grid/selection";
import { checkConstraints } from "../../lib/dataHub/schema/constraints";
import { formatCellValue } from "../../lib/ml/preprocessing/columnFormat";
import { evalNode, parseExpression } from "../../components/studio/dashboard/calculatedFields";
import { showValuesAs, vizFromRows } from "../../lib/model/tableCalc";
import type { ChartDataRow } from "../../components/studio/dashboard/chartGenerators/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { CellValue } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let enriched: Enriched;
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
  dataset.records = recordsOf(enriched.df);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const ordersGrid = () => dataFrameSource("orders", enriched.df);
const columnOf = (name: string): number => enriched.df.columns.findIndex((c) => c.name === name);
const numberOf = (v: CellValue): number | null => (typeof v === "number" ? v : null);
const evaluate = (src: string): unknown => evalNode(parseExpression(src), {});

describe("P14 Stage A — cells, references & recalculation", () => {
  gap("P14.S001", "A1 and R1C1 reference styles", "the grid has no cell addresses; formulas name columns ([sales])");
  gap("P14.S002", "Relative, absolute and mixed cell references, F4 cycling", "no cell references; a formula is written once for a column and applies to every row");
  gap("P14.S003", "Cross-sheet and cross-workbook references, 3-D references", "datasets are joined (P05); there are no sheet-to-sheet cell references");
  gap("P14.S004", "Named ranges, named constants and named formulas", "a parameter or a calculated field holds a name on a dashboard; a Transform formula cannot read a named constant");
  audited("P14.S005", "A dataset is a named table of typed columns that other steps refer to by column name — the table side of structured references; [@qty] and [#Totals] forms do not exist", [{ file: "lib/dataHub/types.ts" }], { level: "L1" });
  gap("P14.S006", "Dynamic arrays: =UNIQUE(...) spilling seven customers, the # spill reference", "a formula gives one value per row; the distinct customers are a Remove duplicates step");
  gap("P14.S007", "Automatic / manual calculation, F9, iterative calculation of circular references", "formulas are evaluated when a step runs; a circular reference is an error");
  gap("P14.S008", "Volatile functions and their recalculation rules (NOW, RAND, OFFSET, INDIRECT)", "no recalculation model; NOW and TODAY are read when a step runs");
  gap("P14.S012", "Legacy array formulas (Ctrl+Shift+Enter)", "no array formulas");
  gap("P14.S013", "External links: edit and break links", "a dataset is imported or connected (P01), not linked from a cell");

  ok("P14.S010", "Floating point: ROUND(0.1 + 0.2, 2) = 0.3 is TRUE and 1/3*3 = 1 is TRUE; 0.1 + 0.2 itself carries the double's last digits", () => {
    expect(evaluate("ROUND(0.1 + 0.2, 2) = 0.3")).toBe(true);
    expect(evaluate("1/3*3 = 1")).toBe(true);
    expect(evaluate("0.1 + 0.2")).toBe(0.30000000000000004);
  }, { level: "L1" });
  gap("P14.S010b", "0.1 + 0.2 = 0.3 is TRUE (Excel's 15-digit comparison)", "comparison is on exact doubles, as in Python and SQL, so it gives FALSE; ROUND makes it TRUE (SEM-12)");

  ok("P14.S011", "Date serials count from 1899-12-30 as Excel's modern dates do: 2024-01-05 is 45296, the first of March 1900 is 61, and the serial turns back to the date", () => {
    expect(evaluate("DATESERIAL(DATE(2024, 1, 5))")).toBe(45296);
    expect(evaluate("DATESERIAL(DATE(1900, 3, 1))")).toBe(61);
    expect(evaluate("DATEFROMSERIAL(45296)")).toBe("2024-01-05");
    expect(evaluate("DATEFROMSERIAL(61)")).toBe("1900-03-01");
  }, { level: "L1" });
  gap("P14.S011b", "The 1900 leap-year bug (serial 60 = 1900-02-29) and the 1904 date system", "the serial 60 is 1900-02-28, as in every other tool; there is no 1904 option (SEM-10)");
});

describe("P14 Stage B — editing productivity", () => {
  gap("P14.S020", "Autofill series: months, dates by day, weekday, month or year, custom lists, growth trends", "no fill handle; a date series is made by a date-range or a formula step");
  gap("P14.S021", "Flash Fill: a pattern learned from examples", "no example-based fill; text is reshaped with Split, Extract and formula steps");

  ok("P14.S022", "Copy and paste between the grid and a spreadsheet: a block copies as tab-separated text with quotes around cells holding a tab, a line break or a quote, and pastes back to the same cells", () => {
    const block = [["O1001", 'a "quoted" note', "two\nlines"], ["O1002", "tab\there", "1200"]];
    const text = toClipboardText(block);
    expect(text.split("\n")).toHaveLength(3); // the quoted cell keeps its own line break
    expect(parseClipboardText(text)).toEqual(block);
    expect(parseClipboardText("a\tb\r\nc\td\r\n")).toEqual([["a", "b"], ["c", "d"]]);
  });
  gap("P14.S022b", "Paste special: formats, formulas, transpose, skip blanks, add / multiply, paste link, column widths", "a paste puts the values in");

  ok("P14.S023", "Find and replace in a column: match case, whole cell or part of a cell", async () => {
    const frame = { rowCount: 4, columns: [{ name: "country", type: "string" as const, values: ["US", "us", "USA", "United Kingdom"] }] };
    const whole = (await runOnFrame(frame, [step("find-replace", { columns: ["country"], find: "us", replaceWith: "United States", matchCase: false, wholeCell: true })])).df;
    expect(whole.columns[0].values).toEqual(["United States", "United States", "USA", "United Kingdom"]);
    const caseSensitive = (await runOnFrame(frame, [step("find-replace", { columns: ["country"], find: "us", replaceWith: "X", matchCase: true, wholeCell: true })])).df;
    expect(caseSensitive.columns[0].values).toEqual(["US", "X", "USA", "United Kingdom"]);
  }, { level: "L1" });
  gap("P14.S023b", "Find and replace with wildcards (* ? ~), in formulas or comments, by format, across the sheet", "Find and replace is a Transform step on chosen columns");
  gap("P14.S024", "Go To Special: select blanks, constants, formulas, errors, visible cells; row differences", "no special selection; empty cells are found by a filter on the column");
  gap("P14.S025", "Insert and delete cells with shift, hide and unhide, group and outline", "rows and columns are removed, added and hidden by Transform steps; no outline");
  audited("P14.S026", "Freeze panes: the header row stays in view and chosen columns are pinned to the left while the rest scrolls; zoom is the browser's", [{ file: "components/studio/grid/DataGrid.tsx", has: ["sticky top-0", 'pinned === "left"'] }], { level: "L1" });

  ok("P14.S027", "Text to Columns: product names split at the spaces into words, and at the positions 3 and 5", async () => {
    const products = await frameOf(engine, t.products);
    const words = (await runOnFrame(products, [step("split-column", { column: "product_name", mode: "delimiter", delimiter: " ", occurrence: "each", into: "columns", resultColumnNames: ["w1", "w2", "w3"] })])).df;
    expect(words.columns.find((c) => c.name === "w1")!.values).toEqual(["Laptop", "Office", "Desk", "Wireless", "Notebook", "Standing"]);
    const fixed = { rowCount: 1, columns: [{ name: "c", type: "string" as const, values: ["ABCDEFG"] }] };
    const parts = (await runOnFrame(fixed, [step("split-column", { column: "c", mode: "fixedPositions", positions: "3, 5", into: "columns", resultColumnNames: ["a", "b", "c2"] })])).df;
    expect(parts.columns.filter((c) => ["a", "b", "c2"].includes(c.name)).map((c) => c.values[0])).toEqual(["ABC", "DE", "FG"]);
  });

  ok("P14.S028", "Remove Duplicates: the customers table goes from 8 rows to 7, and by the key column alone it keeps the first or the last row of a repeated customer", async () => {
    const customers = await frameOf(engine, t.customers);
    expect(customers.rowCount).toBe(8);
    expect((await runOnFrame(customers, [step("deduplicate-rows", {})])).df.rowCount).toBe(7);
    const byKey = (await runOnFrame(customers, [step("deduplicate-rows", { columns: ["cust_id"], keepFirst: true })])).df;
    expect(byKey.columns.find((c) => c.name === "cust_id")!.values).toEqual(["C001", "C002", "C003", "C004", "C005", "C006", "C008"]);
  });

  ok("P14.S029", "Sort by several columns: Region A→Z, then Sales largest first — East's order lines run 2280, 1200, 270, 100, 50", async () => {
    const sorted = ordersGrid().sort([{ column: "region", desc: false }, { column: "sales", desc: true }]);
    expect(sorted).toBeDefined();
    const page = await sorted!.getPage(0, 20);
    const region = columnOf("region");
    const sales = columnOf("sales");
    expect(page.rows.map((r) => r[region])).toEqual(["Asia", "Asia", "Asia", "East", "East", "East", "East", "East", "Europe", "Unknown", "West", "West"]);
    expect(page.rows.filter((r) => r[region] === "East").map((r) => r[sales])).toEqual([2280, 1200, 270, 100, 50]);
  });
  gap("P14.S029b", "Sort by cell colour or icon, left to right, by a custom list", "sort is by column values, ascending or descending");

  ok("P14.S030", "AutoFilter: Ship mode = Express leaves 5 rows and the status bar adds their Sales to 1035; a filter on top of it narrows further (Region contains 'a')", async () => {
    const express = ordersGrid().filter({ column: "ship_mode", op: "eq", value: "Express" });
    expect(express).toBeDefined();
    expect(express!.totalRows).toBe(5);
    const page = await express!.getPage(0, 20);
    const stats = selectionStats(page.rows.map((r) => r[columnOf("sales")]), numberOf);
    expect(stats).toMatchObject({ count: 5, sum: 1035 });
    const narrower = express!.filter({ column: "region", op: "contains", value: "a" });
    expect((await narrower!.getPage(0, 20)).rows.every((r) => String(r[columnOf("region")]).toLowerCase().includes("a"))).toBe(true);
    const bigOnes = ordersGrid().filter({ column: "sales", op: "gt", value: 1000 });
    expect(bigOnes!.totalRows).toBe(dataset.records.filter((r) => Number(r.sales) > 1000).length);
    expect(ordersGrid().filter({ column: "ship_date", op: "isNull" })!.totalRows).toBe(1);
  });
  gap("P14.S030b", "AutoFilter by colour, date filters (this month, between), search box, Top 10, above average", "a column filter is equals, not equal, contains, comparison or empty");
  gap("P14.S031", "Advanced Filter with a criteria range, unique records only, copy to another place", "filters are set on a column at a time (Filter rows step for conditions with AND / OR)");

  ok("P14.S032", "Subtotals: Sales per Ship mode — Express 1035 and Standard 5280 — add up to the grand total 6315", () => {
    const rows = chart(widget("w", "matrix", { columns: [dimension("ship_mode")], rows: [measure("sales")] }));
    expect(asMap(rows, "sales")).toEqual({ Express: 1035, Standard: 5280 });
    expect(card(measure("sales"))).toBe(6315);
  }, { level: "L1" });
  gap("P14.S033", "Consolidate by position or by category across sheets", "tables are appended (Union) and grouped (Aggregate) in two steps, P05 and P04");

  ok("P14.S034", "The status bar of a selection: Sales of the 12 order lines — count 12, sum 6315, average 526.25, min 50, max 2280", () => {
    const stats = selectionStats(enriched.df.columns[columnOf("sales")].values as CellValue[], numberOf);
    expect(stats).toMatchObject({ count: 12, numbers: 12, min: 50, max: 2280 });
    near((stats as { sum: number }).sum, 6315, MONEY);
    near((stats as { average: number }).average, 526.25, MONEY);
    // text cells are counted, not added; a column of text has a count only
    expect(selectionStats(["a", "b", null], numberOf)).toEqual({ count: 2, numbers: 0 });
  });
  gap("P14.S035", "Quick Analysis: formatting, charts, totals, tables, sparklines for a selection", "no selection-driven suggestions");

  ok("P14.S036", "Number formats on a column: 3200000 as 3.2M, −1234.5 as (1,234.50) in currency, 0.3428 as 34.3%, a date as 5 Jan 2024, and a true / false as Yes / No", () => {
    expect(formatCellValue(3_200_000, { kind: "number", units: "M", decimalPlaces: 1 })).toBe("3.2M");
    expect(formatCellValue(-1234.5, { kind: "currency", negativeStyle: "parentheses" })).toBe("($1,234.50)");
    expect(formatCellValue(0.3428, { kind: "percentage", decimalPlaces: 1 })).toBe("34.3%");
    expect(formatCellValue("2024-01-05", { kind: "date", dateFormat: "D MMM YYYY" })).toBe("5 Jan 2024");
    expect(formatCellValue(true, { kind: "boolean" })).toBe("Yes");
    // the number underneath is not changed: sorting, filtering and copying use the real value
    expect(formatCellValue("", { kind: "number" })).toBe("");
  });
  gap("P14.S036b", "Colour and condition sections in a number format ([Red], [>1000]), merge and centre, wrap, orientation, borders, cell styles", "a column has a format kind with decimals, units, symbols and affixes; there are no cell styles");
  gap("P14.S037", "Threaded comments and notes with @mentions on cells (P17)", "no comments on cells");
  gap("P14.S038", "Hyperlinks, images in cells (IMAGE()), checkboxes in cells", "cells show values");
  gap("P14.S039", "Spell check, thesaurus, translate", "no language tools on cells");

  ok("P14.S040", "Keyboard moves: arrows step a cell, Shift extends the selection, Ctrl+Arrow jumps to the edge of the table, Home and End go to the row's ends (with Ctrl, the table's corners), Page Down moves a screenful less one row", () => {
    const opts = { rows: 12, cols: 6, page: 5, extend: false, jump: false };
    const start = { anchor: { row: 2, col: 2 }, focus: { row: 2, col: 2 } };
    expect(navigate(start, "ArrowDown", opts)?.focus).toEqual({ row: 3, col: 2 });
    expect(navigate(start, "ArrowDown", { ...opts, extend: true })).toEqual({ anchor: { row: 2, col: 2 }, focus: { row: 3, col: 2 } });
    expect(navigate(start, "ArrowDown", { ...opts, jump: true })?.focus).toEqual({ row: 11, col: 2 });
    expect(navigate(start, "ArrowRight", { ...opts, jump: true })?.focus).toEqual({ row: 2, col: 5 });
    expect(navigate(start, "PageDown", opts)?.focus.row).toBe(6);
    expect(navigate(start, "Home", { ...opts, jump: true })?.focus).toEqual({ row: 0, col: 0 });
    expect(navigate(start, "End", { ...opts, jump: true })?.focus).toEqual({ row: 11, col: 5 });
    expect(navigate(start, "Home", opts)?.focus.col).toBe(0);
    expect(navigate(start, "End", opts)?.focus.col).toBe(5);
  }, { level: "L1" });
  gap("P14.S040b", "Excel shortcuts: Ctrl+Shift+L filter toggle, Alt+= sum, Ctrl+T table, F2 edit, F4 repeat / absolute", "the grid has selection, copy, paste, delete and type-to-edit; the other shortcuts do not exist");
});

describe("P14 Stage C — Excel Tables", () => {
  audited("P14.S050", "A dataset is a table: it has a name, a header row and typed columns, and opens in the grid; banded rows and table styles are not offered", [{ file: "components/studio/grid/DataGrid.tsx" }, { file: "lib/dataHub/types.ts" }], { level: "L1" });

  ok("P14.S051", "A calculated column fills every row: Sales = qty × unit price × (1 − discount) gives 12 values summing to 6315, and a 13th order line added later gets its value when the step runs again", async () => {
    const orders = await frameOf(engine, t.orders);
    const derive = step("derive-column", { outputName: "sales", formulaExpression: "ROUND([qty] * [unit_price] * (1 - [discount]), 2)" });
    const first = (await runOnFrame(orders, [derive])).df;
    const sales = first.columns.find((c) => c.name === "sales")!.values as number[];
    expect(sales).toHaveLength(12);
    expect(round(sales.reduce((a, b) => a + b, 0))).toBe(6315);
    const longer = { rowCount: orders.rowCount + 1, columns: orders.columns.map((c) => ({ ...c, values: [...c.values, c.name === "qty" ? 2 : c.name === "unit_price" ? 10 : c.name === "discount" ? 0 : c.values[0]] })) };
    const again = (await runOnFrame(longer, [derive])).df.columns.find((c) => c.name === "sales")!.values as number[];
    expect(again).toHaveLength(13);
    expect(again[12]).toBe(20);
  }, { level: "L1" });

  ok("P14.S052", "Total row: Sales totals 6315, and after filtering Ship mode to Express it totals 1035 (what SUBTOTAL gives for the visible rows)", () => {
    expect(card(measure("sales"))).toBe(6315);
    expect(card(measure("sales"), { page: [condition({ field: "ship_mode", op: "in", values: ["Express"] })] })).toBe(1035);
    // each column of a total row can use its own function
    expect([card(measure("sales", "avg")), card(measure("qty", "max")), card(measure("order_id", "distinct"))]).toEqual([526.25, 50, 12]);
  }, { level: "L1" });
  gap("P14.S053", "A table that grows as rows are typed or pasted below it", "a dataset changes by an import, a step or an edit of cells");
  gap("P14.S054", "Slicers attached to a table", "slicers belong to dashboards, where they filter every visual on the page (P13)");
  gap("P14.S055", "Convert a table to a range, resize a table", "no ranges");
});

describe("P14 Stage D — data validation & protection", () => {
  ok("P14.S060", "Validation rules on a column: a number range (qty 1–1000 holds), not empty (ship_date has one empty), unique (order_id holds), and a custom rule written as a formula (ship mode is Standard or Express holds)", async () => {
    const violations = await checkConstraints(
      { kind: "duckdb", engine, tableSql: t.orders, columns: (await engine.query(`SELECT * FROM ${t.orders} LIMIT 0`)).columns } as never,
      [{ id: "a", kind: "range", column: "qty", min: 1, max: 1000 }, { id: "b", kind: "not-null", column: "ship_date" }, { id: "c", kind: "unique", column: "order_id" }, { id: "d", kind: "range", column: "qty", min: 10 }],
    );
    expect(Object.fromEntries(violations.map((v) => [v.constraint.id, v.count]))).toEqual({ a: 0, b: 1, c: 0, d: expect.any(Number) });
    const custom = dataset.records.filter((r) => !evalNode(parseExpression('[ship_mode] = "Standard" OR [ship_mode] = "Express"'), r));
    expect(custom).toHaveLength(0);
  }, { level: "L1" });
  gap("P14.S060b", "A list type (a dropdown from a list, a range or a spill), date, time and text-length rules in a cell", "a column is checked as a whole after the fact; there is no cell dropdown");
  gap("P14.S061", "An input message and an error alert (stop / warning / information) when typing", "the grid refuses a value that does not fit the column's type and says why");
  audited("P14.S062", "Circle invalid data: cells that do not read as the column's type are drawn in red, and the column header shows their share", [{ file: "components/studio/grid/DataGrid.tsx", has: ["invalid", "text-destructive"] }, { file: "components/studio/grid/types.ts", has: ["invalidFraction"] }], { level: "L1" });
  gap("P14.S063", "Dependent dropdowns: sub-category list by category", "no cell dropdowns; a dashboard slicer can narrow another (cascading, P13.S028)");
  gap("P14.S064", "Protect a sheet, lock cells, allow edit ranges, protect the workbook structure, encrypt the file", "a project can be locked as a whole; there are no cell, sheet or file protections");
  gap("P14.S065", "Hide formulas", "no cell formulas");
  gap("P14.S066", "Sensitivity labels (P17)", "no labels");
});

describe("P14 Stage E — conditional formatting", () => {
  const keys = (names: string[]) => names;
  /** The background each matrix cell gets, in row order then key order ("" when the cell is left unformatted). */
  const backgrounds = (rows: ChartDataRow[], measureKeys: string[], conditionalFormat: Record<string, unknown>): string[][] => {
    const drawn = renderChart("matrix", rows, { measureKeys, conditionalFormat: conditionalFormat as never });
    expect(drawn.error).toBeUndefined();
    return [...drawn.body.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].slice(1, 1 + measureKeys.length).map((td) => (td as HTMLElement).style.background));
  };
  const orderLines = (): ChartDataRow[] => chart(widget("w", "matrix", { columns: [dimension("order_id")], rows: [measure("sales")] }));
  const RED = "rgb(255, 0, 0)";

  ok("P14.S070", "Highlight cell rules: Sales of 1000 or more is red (O1001 and O1005 among them), and two cut-offs make a 'between' band", () => {
    const rows = orderLines();
    const bg = backgrounds(rows, keys(["sales"]), { rule: "threshold", thresholds: [1000], colors: ["#ffffff", "#ff0000"] });
    const red = rows.filter((_, i) => bg[i][0] === RED).map((r) => r.name);
    expect(red.sort()).toEqual(dataset.records.filter((r) => Number(r.sales) >= 1000).map((r) => String(r.order_id)).sort());
    expect(red).toEqual(expect.arrayContaining(["O1001", "O1005"]));
    const bands = backgrounds(rows, keys(["sales"]), { rule: "threshold", thresholds: [100, 1000], colors: ["#ffffff", "#ffff00", "#ff0000"] });
    const between = rows.filter((_, i) => bands[i][0] === "rgb(255, 255, 0)").map((r) => Number(r.sales));
    expect(between.every((v) => v >= 100 && v < 1000)).toBe(true);
    expect(between.length).toBe(dataset.records.filter((r) => Number(r.sales) >= 100 && Number(r.sales) < 1000).length);
  });
  gap("P14.S070b", "Highlight rules: equal to, text that contains, a date occurring, duplicate and unique values (duplicate cust_id → 2 cells)", "a rule is a threshold, a sign, a gradient or a percentile on numbers; duplicates are found with a profile or a step");

  ok("P14.S071", "Above-average rule: Sales above the column average 526.25 — the order lines O1001, O1002, O1005, O1009 — are red; the others stay white", () => {
    const rows = orderLines();
    const bg = backgrounds(rows, keys(["sales"]), { rule: "threshold", thresholdBasis: "avg", thresholdScope: "column", colors: ["#ffffff", "#ff0000"] });
    const above = rows.filter((_, i) => bg[i][0] === RED).map((r) => String(r.name)).sort();
    expect(above).toEqual(["O1001", "O1002", "O1005", "O1009"]);
    expect(above).toEqual(dataset.records.filter((r) => Number(r.sales) > 526.25).map((r) => String(r.order_id)).sort());
  });
  gap("P14.S071b", "Top / bottom 10 items or percent", "no rank-based rule");

  ok("P14.S072", "Colour scale: the smallest Sales (50) takes the first colour, the largest (2280) the last, and values between blend", () => {
    const rows = orderLines();
    const bg = backgrounds(rows, keys(["sales"]), { rule: "gradient", colors: ["#ff0000", "#00ff00"] });
    const at = (v: number): string => bg[rows.findIndex((r) => Number(r.sales) === v)][0];
    expect(at(50)).toBe(RED);
    expect(at(2280)).toBe("rgb(0, 255, 0)");
    const mid = at(1200);
    expect(mid).not.toBe(RED);
    expect(mid).not.toBe("rgb(0, 255, 0)");
    expect(mid).toMatch(/^rgb\(/);
  });
  gap("P14.S072b", "Data bars (gradient / solid, negative axis) and icon sets with thresholds", "colour rules only");
  gap("P14.S073", "A formula-based rule (=$K2=\"Cancelled\" greys the row)", "no rule by formula, and no row-wide formatting");
  gap("P14.S074", "Rule manager: precedence, stop if true, applies-to ranges", "one rule per visual");
});

describe("P14 Stage F — PivotTables", () => {
  const regionCategory = (): ChartDataRow[] => chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] }));

  audited("P14.S080", "A pivot (the Matrix visual) is built from a dataset of the project, a Data Hub table or a model's results", [{ file: "components/studio/dashboard/chartGenerators/matrix/render.ts" }, { file: "components/studio/dashboard/liveModelSources.ts" }], { level: "L1" });

  ok("P14.S081", "Rows, Columns and Values: Region down, Category across, Sales in the cells — East is Furniture 320, Office Supplies 100, Technology 3480 (GOLD-05) — and two value fields sit side by side", () => {
    const rows = regionCategory();
    expect(rows.find((r) => r.name === "East")).toMatchObject({ Furniture: 320, "Office Supplies": 100, Technology: 3480 });
    expect(rows.reduce((s, r) => s + ["Furniture", "Office Supplies", "Technology"].reduce((a, k) => a + Number(r[k] ?? 0), 0), 0)).toBe(6315);
    const two = chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure("sales"), measure("profit")] }));
    expect(Object.keys(two[0]).filter((k) => k !== "name").sort()).toEqual(["profit", "sales"]);
    // a filter field: the page's filter plays the part of a report filter
    const eastOnly = chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure("sales")] }), { page: [condition({ field: "region", op: "in", values: ["East"] })] });
    expect(asMap(eastOnly, "sales")).toEqual({ East: 3900 });
  });

  ok("P14.S082", "Value field settings: for East, Sum 3900, Count 5, Average 780, Max 2280, Min 50, Median 270, and Distinct count of customers by region 2, 2, 1, 1, 1 (GOLD-04)", () => {
    const east = (agg: "sum" | "count" | "avg" | "max" | "min" | "median"): number => asMap(chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure("sales", agg)] })), "sales").East;
    expect(["sum", "count", "avg", "max", "min", "median"].map((a) => east(a as never))).toEqual([3900, 5, 780, 2280, 50, 270]);
    const distinct = asMap(chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure("cust_id", "distinct")] })), "cust_id");
    expect(distinct).toEqual({ East: 2, West: 1, Asia: 2, Europe: 1, Unknown: 1 });
  });
  gap("P14.S082b", "Value field settings Product, Count Numbers, StdDev and Var", "the functions are sum, average, count, distinct count, minimum, maximum and median");

  ok("P14.S083", "Show Values As on the pivot: East / Technology (3480) is 55.1% of the grand total, 70.6% of its column (Technology 4930) and 89.2% of its row (East 3900)", () => {
    const flat = regionCategory().flatMap((r) => ["Furniture", "Office Supplies", "Technology"].filter((k) => r[k] !== undefined).map((k) => ({ region: String(r.name), category: k, Sales: Number(r[k]) })));
    const viz = vizFromRows(flat as never, { rows: ["region"], columns: ["category"], value: "Sales" });
    const at = (v: typeof viz, region: string, category: string): number | null => v.cells[v.rowMembers.findIndex((x) => x[0] === region)][v.colMembers.findIndex((x) => x[0] === category)];
    near(at(showValuesAs(viz, { mode: "grand-total" }), "East", "Technology") as number, 3480 / 6315, RATIO);
    near(at(showValuesAs(viz, { mode: "column-total" }), "East", "Technology") as number, 3480 / 4930, RATIO);
    near(at(showValuesAs(viz, { mode: "row-total" }), "East", "Technology") as number, 3480 / 3900, RATIO);
  });

  ok("P14.S084", "Grouping: the order date grouped by month gives 6 rows (2024-01 … 2024-06); numbers can be grouped into bins by size", () => {
    const rows = chart(widget("w", "matrix", { columns: [dimension("month")], rows: [measure("sales")] }));
    expect(rows.map((r) => r.name)).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    expect(rows.map((r) => r.sales)).toEqual([1740, 250, 2480, 250, 1225, 370]);
  }, { level: "L1" });
  gap("P14.S084b", "Grouping a date field in the pivot by years, quarters, days; manual groups from selected items", "a date is grouped by a month, quarter or year column made in Transform");

  ok("P14.S085", "Calculated field Margin = profit / sales is worked out on the sums: 34.28% in total and, for East, East's profit over East's sales — not the average of the lines' ratios", () => {
    const margin = calculated("m", "Margin", "DIVIDE(SUM([profit]), SUM([sales]))");
    near(card(calculatedField(margin), { calcs: [margin] }), 0.3428, RATIO, "total");
    const byRegion = asMap(chart(widget("w", "matrix", { columns: [dimension("region")], rows: [calculatedField(margin)] }), { calcs: [margin] }), "__calc_m");
    near(byRegion.East, handSum("profit", (r) => r.region === "East") / 3900, RATIO, "East");
    const lineAverage = dataset.records.filter((r) => r.region === "East").reduce((s, r) => s + Number(r.margin), 0) / 5;
    expect(Math.abs(byRegion.East - lineAverage)).toBeGreaterThan(0.001);
  });
  gap("P14.S085b", "A calculated item (a new member of a field, such as East + West)", "a calculated field adds a measure; there are no calculated members");

  ok("P14.S086", "Totals: a matrix shows a grand-total row and column that can be switched off", () => {
    const rows = regionCategory();
    const keys3 = ["Furniture", "Office Supplies", "Technology"];
    expect(renderChart("matrix", rows, { measureKeys: keys3, showTotals: true }).body.querySelector("tfoot")).not.toBeNull();
    expect(renderChart("matrix", rows, { measureKeys: keys3, showTotals: false }).body.querySelector("tfoot")).toBeNull();
  }, { level: "L1" });
  gap("P14.S086b", "Report layouts (compact / outline / tabular), repeat item labels, blank rows, subtotals at top or bottom", "one layout");

  ok("P14.S087", "Sort and filter in a pivot: a label filter (product contains 'mouse'), a value filter (customers above 1000) and Top 10 (top 2 regions) — and a sort by value", () => {
    const byProduct = chart(widget("w", "matrix", { columns: [dimension("product_name")], rows: [measure("sales")] }), { page: [condition({ field: "product_name", op: "contains", values: ["mouse"] })] });
    expect(asMap(byProduct, "sales")).toEqual({ "Wireless Mouse": 300 });
    const customers = chart(widget("w", "matrix", { columns: [dimension("cust_id")], rows: [measure("sales")] }), { page: [condition({ field: "sales", fieldType: "measure", op: "gt", numValue: 1000 })] });
    expect(Object.keys(asMap(customers, "sales")).sort()).toEqual(["C001", "C003", "C004"]);
    const top2 = chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure("sales")] }), { page: [condition({ field: "region", op: "top_n", topN: 2, topNMeasure: "sales" })] });
    expect(top2.map((r) => r.name)).toEqual(["East", "Asia"]);
  });

  ok("P14.S088", "Drill-down to the records: the East / Technology cell (3480) opens its 2 order lines, O1001 and O1005", () => {
    const detail = chart(widget("w", "column", { columns: [dimension("order_id")], rows: [measure("sales")] }), { page: [condition({ field: "region", op: "in", values: ["East"] }), condition({ field: "category", op: "in", values: ["Technology"] })] });
    expect(asMap(detail, "sales")).toEqual({ O1001: 1200, O1005: 2280 });
  }, { level: "L1" });
  gap("P14.S089", "Show report filter pages: one sheet per region", "no per-value copies of a view");
  audited("P14.S090", "Refresh: a dashboard follows its dataset when a pipeline publishes a new version, and can be held on a version", [{ file: "components/studio/dashboard/PipelineRefreshBanner.tsx" }, { file: "components/studio/dashboard/DashboardDataVersions.tsx" }], { level: "L1" });
  gap("P14.S091", "GETPIVOTDATA references to pivot cells", "no cell references");
  gap("P14.S092", "A PivotTable on a model with DAX measures, KPIs and hierarchies", "the semantic model answers DAX queries (P07, P08); the Matrix visual draws a dataset's fields, not the model's measures");
  gap("P14.S093", "Convert a pivot to CUBE formulas", "no cube formulas");
  gap("P14.S094", "Recommended PivotTables", "no suggestions of pivots");
  gap("P14.S095", "Pivot styles", "a matrix has a banded style and colour rules only");
});

describe("P14 Stage G — collaboration & file behaviour", () => {
  gap("P14.S100", "Real-time co-authoring with presence", "one person edits a project at a time (P17)");
  audited("P14.S101", "Version history: datasets keep versions that can be opened and restored, and a project can be committed to Git", [{ file: "components/studio/dashboard/DashboardDataVersions.tsx" }, { file: "components/studio/SourceControl.tsx" }], { level: "L1" });
  gap("P14.S102", "Sheet views: a personal filter and sort that do not affect others", "a sort or filter in the grid is a view of the open table");
  gap("P14.S103", "Track changes / show changes", "edits to a dataset are steps in a recipe; cell-level changes are not tracked");
  gap("P14.S104", "Inspect document, accessibility checker", "no document inspector");
  gap("P14.S105", "Print setup (areas, titles, page breaks, headers and footers) and PDF export of the grid", "dashboards export as images; a table is exported as a file (P16)");
  gap("P14.S106", "File formats xlsm, xlsb, xls, ods, pdf, xps, html (P16)", "see P16 for the formats written");
});
