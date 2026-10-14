// P08 on the semantic model: table-calculation addressing, Excel's "Show values as", visual calculations, DAX window functions, level-of-detail patterns, time intelligence and business patterns (GOLD-05…GOLD-19).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { miniModel } from "./harness/model";
import { gap, near, ok, MONEY, RATIO } from "./harness/parity";
import { SemanticModel } from "../../lib/model/semantic";
import { parseDate } from "../../lib/model/dax/dates";
import { generateDateTable } from "../../lib/model/dateTable";
import { tableFromRows } from "../../lib/model/fromFrames";
import { lorenz } from "../../lib/stats/survival";
import { runOnFrame, step } from "./harness/recipe";
import { applyTableCalc, applyTableCalcs, hideCells, showValuesAs, vizFromRows, VISUAL_CALCULATIONS, type Viz } from "../../lib/model/tableCalc";
import type { Cell } from "../../lib/model/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let m: SemanticModel;
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  m = await miniModel(engine, t);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const rows = (dax: string) => m.query(dax)[0].objects();
const grid = (viz: Viz) => viz.cells.map((r) => r.map((v) => (v === null ? null : Math.round(v * 1e6) / 1e6)));

/** Region x quarter, all statuses (GOLD-06): the view the addressing tests read. */
const regionQuarter = (): Viz => vizFromRows(rows('EVALUATE SUMMARIZECOLUMNS(Customer[region], \'Date\'[Year-Quarter], "Sales", [Sales])'), { rows: ["region"], columns: ["Year-Quarter"], value: "Sales" });
/** Region x category (GOLD-05). */
const regionCategory = (): Viz => vizFromRows(rows('EVALUATE SUMMARIZECOLUMNS(Customer[region], Product[category], "Sales", [Sales])'), { rows: ["region"], columns: ["category"], value: "Sales" });

describe("P08 Stage A — addressing and partitioning on a matrix", () => {
  ok("P08.S001", "Compute using: table across / down / across-then-down, pane, cell and specific dimensions give different, predictable results", () => {
    const v = regionQuarter();
    // Rows are the regions (blank first), columns 2024-Q1 and 2024-Q2.
    expect(v.rowMembers.map((x) => x[0])).toEqual([null, "Asia", "East", "Europe", "West"]);
    expect(grid(v)).toEqual([[null, 75], [200, 1300], [3530, 370], [200, null], [540, 100]]);
    const run = (using: Parameters<typeof applyTableCalc>[1]["using"]) => grid(applyTableCalc(v, { calc: { fn: "running", agg: "sum" }, using }));
    // Across: along each row, over the quarters.
    expect(run({ kind: "table", direction: "across" })).toEqual([[null, 75], [200, 1500], [3530, 3900], [200, 200], [540, 640]]);
    // Down: along each column, over the regions.
    expect(run({ kind: "table", direction: "down" })).toEqual([[null, 75], [200, 1375], [3730, 1745], [3930, 1745], [4470, 1845]]);
    // Across then down: one run through the whole table in reading order. It ends on the grand total, 6315.
    const reading = run({ kind: "table", direction: "across-then-down" });
    expect(reading[0]).toEqual([null, 75]);
    expect(reading[4]).toEqual([6215, 6315]);
    // Down then across: column by column.
    const columns = run({ kind: "table", direction: "down-then-across" });
    expect(columns[4][0]).toBe(4470);
    expect(columns[4][1]).toBe(6315);
    // Cell: every cell is a run of its own.
    expect(run({ kind: "cell" })).toEqual(grid(v));
    // Specific dimension: the same as table down here.
    expect(run({ kind: "dimensions", dimensions: ["region"] })).toEqual(run({ kind: "table", direction: "down" }));
    expect(run({ kind: "dimensions", dimensions: ["Year-Quarter"] })).toEqual(run({ kind: "table", direction: "across" }));
  });
  ok("P08.S001b", "Pane: with two dimensions down the side, a pane calculation starts over at each member of the outer one", () => {
    const rowsData = rows('EVALUATE SUMMARIZECOLUMNS(Product[category], Customer[region], \'Date\'[Year-Quarter], "Sales", [Sales])');
    const v = vizFromRows(rowsData, { rows: ["category", "region"], columns: ["Year-Quarter"], value: "Sales" });
    const table = applyTableCalc(v, { calc: { fn: "running", agg: "sum" }, using: { kind: "table", direction: "down" } });
    const pane = applyTableCalc(v, { calc: { fn: "running", agg: "sum" }, using: { kind: "pane", direction: "down" } });
    const lastRow = v.rowMembers.length - 1;
    // Table (down) ends each column on its total; pane (down) ends each category on the total of that category.
    near(table.cells[lastRow][0], 4470, MONEY);
    near(table.cells[lastRow][1], 1845, MONEY);
    const furnitureRows = v.rowMembers.map((x, i) => (x[0] === "Furniture" ? i : -1)).filter((i) => i >= 0);
    const lastFurniture = furnitureRows[furnitureRows.length - 1];
    const furnitureQ1 = rows("EVALUATE ROW(\"v\", CALCULATE([Sales], Product[category] = \"Furniture\", 'Date'[Year-Quarter] = \"2024-Q1\"))")[0].v as number;
    near(pane.cells[lastFurniture][0], furnitureQ1, MONEY);
    // The first row of every pane equals its own value.
    for (const first of [0, ...v.rowMembers.map((x, i) => (i > 0 && x[0] !== v.rowMembers[i - 1][0] ? i : -1)).filter((i) => i > 0)]) expect(pane.cells[first][0]).toBe(v.cells[first][0]);
  });
  ok("P08.S003", "Sort order inside the window: addressing quarters newest first runs the other way", () => {
    const v = regionQuarter();
    const desc = applyTableCalc(v, { calc: { fn: "running", agg: "sum" }, using: { kind: "table", direction: "across" }, sort: [{ dimension: "Year-Quarter", direction: "desc" }] });
    // East: Q2 first (370), then Q1 (3530).
    expect(grid(desc)[2]).toEqual([3900, 370]);
  });
  ok("P08.S004", "Nested table calculations, each with its own addressing: a running total across, then the difference down", () => {
    const v = regionQuarter();
    const out = applyTableCalcs(v, [
      { calc: { fn: "running", agg: "sum" }, using: { kind: "table", direction: "across" } },
      { calc: { fn: "difference", from: "previous" }, using: { kind: "table", direction: "down" } },
    ]);
    // Running across: [75] [200, 1500] [3530, 3900] [200, 200] [540, 640]; then the difference from the row above in each column.
    expect(grid(out)).toEqual([[null, null], [null, 1425], [3330, 2400], [-3330, -3700], [340, 440]]);
  });
  ok("P08.S005", "Secondary calculation: percent of total of a running sum", () => {
    const v = regionQuarter();
    const out = applyTableCalcs(v, [
      { calc: { fn: "running", agg: "sum" }, using: { kind: "table", direction: "across" } },
      { calc: { fn: "percent-of-total" }, using: { kind: "table", direction: "across" } },
    ]);
    // East: running 3530, 3900 → shares of 7430.
    const east = out.cells[2];
    near(east[0], 3530 / 7430, RATIO);
    near(east[1], 3900 / 7430, RATIO);
  });
  ok("P08.S006", "Table-calculation filter: hide the first quarter and the second still shows its change from it", () => {
    const v = regionQuarter();
    const change = applyTableCalc(v, { calc: { fn: "percent-difference", from: "previous" }, using: { kind: "table", direction: "across" } });
    const hidden = hideCells(change, (_value, _row, col) => col[0] !== "2024-Q1");
    expect(hidden.visible!.map((r) => r)).toEqual(v.rowMembers.map(() => [false, true]));
    // East Q2 against Q1: (370 - 3530) / 3530. The hidden Q1 cell is still what it is compared with.
    near(hidden.cells[2][1], (370 - 3530) / 3530, RATIO);
  });
  ok("P08.S007", "Visual calculations on the matrix axes: RUNNINGSUM over COLUMNS and ROWS, MOVINGAVERAGE, PREVIOUS, NEXT, FIRST, LAST", () => {
    const v = regionQuarter();
    expect(grid(VISUAL_CALCULATIONS.RUNNINGSUM(v, "COLUMNS"))).toEqual(grid(applyTableCalc(v, { calc: { fn: "running", agg: "sum" }, using: { kind: "table", direction: "across" } })));
    expect(grid(VISUAL_CALCULATIONS.RUNNINGSUM(v, "ROWS"))[4]).toEqual([4470, 1845]);
    expect(grid(VISUAL_CALCULATIONS.RUNNINGSUM(v, "ROWS COLUMNS"))[4][1]).toBe(6315);
    expect(grid(VISUAL_CALCULATIONS.PREVIOUS(v, 1, "ROWS"))[2]).toEqual([200, 1300]);
    expect(grid(VISUAL_CALCULATIONS.NEXT(v, 1, "COLUMNS"))[2]).toEqual([370, null]);
    expect(grid(VISUAL_CALCULATIONS.FIRST(v, "COLUMNS"))[3]).toEqual([200, 200]);
    expect(grid(VISUAL_CALCULATIONS.LAST(v, "COLUMNS"))[1]).toEqual([1300, 1300]);
    // A two-row moving average down the quarters of the first column; strict leaves the first row empty.
    expect(grid(VISUAL_CALCULATIONS.MOVINGAVERAGE(v, 2, "ROWS"))[2][0]).toBe((200 + 3530) / 2);
    expect(grid(VISUAL_CALCULATIONS.MOVINGAVERAGE(v, 2, "ROWS"))[0][0]).toBeNull();
  });
  ok("P08.S008", "PivotTable 'Show Values As': % of grand / column / row / parent total, difference from, running total in, rank, index (GOLD-05)", () => {
    const v = regionCategory();
    expect(v.colMembers.map((x) => x[0])).toEqual(["Furniture", "Office Supplies", "Technology"]);
    const at = (viz: Viz, region: string, category: string): number | null => viz.cells[viz.rowMembers.findIndex((x) => x[0] === region)][viz.colMembers.findIndex((x) => x[0] === category)];
    near(at(showValuesAs(v, { mode: "grand-total" }), "East", "Technology"), 3480 / 6315, RATIO);
    near(at(showValuesAs(v, { mode: "column-total" }), "East", "Technology"), 3480 / 4930, RATIO);
    near(at(showValuesAs(v, { mode: "row-total" }), "East", "Technology"), 3480 / 3900, RATIO);
    near(at(showValuesAs(v, { mode: "index" }), "East", "Technology"), (3480 * 6315) / (3900 * 4930), RATIO);
    // Running total along the categories, and its percent.
    expect(showValuesAs(v, { mode: "running-total-in", field: "category" }).cells[v.rowMembers.findIndex((x) => x[0] === "East")]).toEqual([320, 420, 3900]);
    near(showValuesAs(v, { mode: "percent-running-total-in", field: "category" }).cells[v.rowMembers.findIndex((x) => x[0] === "East")][1], 420 / 3900, RATIO);
    // Differences between neighbouring categories, and from a chosen one.
    expect(showValuesAs(v, { mode: "difference-from", field: "category", item: "previous" }).cells[v.rowMembers.findIndex((x) => x[0] === "East")]).toEqual([null, -220, 3380]);
    expect(showValuesAs(v, { mode: "difference-from", field: "category", item: "Furniture" }).cells[v.rowMembers.findIndex((x) => x[0] === "East")]).toEqual([0, -220, 3160]);
    near(at(showValuesAs(v, { mode: "percent-difference-from", field: "category", item: "Furniture" }), "East", "Technology"), (3480 - 320) / 320, RATIO);
    // Rank of the regions inside a category: Technology is East, Asia, West.
    const rank = showValuesAs(v, { mode: "rank-largest-to-smallest", field: "region" });
    expect([at(rank, "East", "Technology"), at(rank, "Asia", "Technology"), at(rank, "West", "Technology")]).toEqual([1, 2, 3]);
    expect(at(showValuesAs(v, { mode: "rank-smallest-to-largest", field: "region" }), "West", "Technology")).toBe(1);
  });
  ok("P08.S008b", "Show values as with two row fields: % of the parent in the same column", () => {
    const data = rows('EVALUATE SUMMARIZECOLUMNS(Product[category], Product[sub_category], "Sales", [Sales])');
    const v = vizFromRows(data, { rows: ["category", "sub_category"], columns: [], value: "Sales" });
    const parent = showValuesAs(v, { mode: "parent-row-total", field: "sub_category" });
    const computers = v.rowMembers.findIndex((x) => x[1] === "Computers");
    near(parent.cells[computers][0], 4630 / 4930, RATIO);
    const accessories = v.rowMembers.findIndex((x) => x[1] === "Accessories");
    near(parent.cells[accessories][0], 300 / 4930, RATIO);
  });
});

// ---- Stage B: the calculations of a monthly series, as DAX measures --------------------------------------------------------------------------------------------------------------------

const MONTHS_SEL = 'FILTER(ALL(\'Date\'[Year-Month]), \'Date\'[Year-Month] >= "2024-01" && \'Date\'[Year-Month] <= "2024-06")';
const REL_MONTHS = "ALLSELECTED('Date'[Year-Month])";
const BY_MONTH = "ORDERBY('Date'[Year-Month], ASC)";
const monthlyMeasures = (measures: Record<string, string>): { month: string; [k: string]: Cell }[] => {
  const defs = Object.entries(measures).map(([n, e]) => ({ name: n, expression: e }));
  const mm = new SemanticModel({ ...m.def, measures: [...(m.def.measures ?? []), ...defs] }, { today: 45473 });
  // [Sales] rides along so a month whose own measure is blank is still listed (a query drops rows where every measure is blank).
  const pairs = ['"_sales", [Sales]', ...Object.keys(measures).map((n) => `"${n}", [${n}]`)].join(", ");
  return mm.query(`EVALUATE SUMMARIZECOLUMNS('Date'[Year-Month], ${MONTHS_SEL}, ${pairs}) ORDER BY 'Date'[Year-Month]`)[0].objects().map((r) => ({ month: r["Year-Month"] as string, ...r })) as never;
};
const col = (r: { [k: string]: Cell }[], name: string): Cell[] => r.map((x) => x[name]);
const round = (v: Cell, d = 4): Cell => (typeof v === "number" ? Math.round(v * 10 ** d) / 10 ** d : v);

describe("P08 Stage B — window calculations in DAX on monthly sales (GOLD-08)", () => {
  ok("P08.S020", "Running total with WINDOW: 1740, 1990, 4470, 4720, 5945, 6315", () => {
    const r = monthlyMeasures({ Running: `CALCULATE([Sales], WINDOW(1, ABS, 0, REL, ${REL_MONTHS}, ${BY_MONTH}))` });
    expect(col(r, "Running")).toEqual([1740, 1990, 4470, 4720, 5945, 6315]);
  });
  ok("P08.S021", "Difference from the previous month with OFFSET: blank, −1490, 2230, −2230, 975, −855", () => {
    const r = monthlyMeasures({ Diff: `VAR prev = CALCULATE([Sales], OFFSET(-1, ${REL_MONTHS}, ${BY_MONTH})) RETURN IF(ISBLANK(prev), BLANK(), [Sales] - prev)` });
    expect(col(r, "Diff")).toEqual([null, -1490, 2230, -2230, 975, -855]);
  });
  ok("P08.S022", "Percent difference (MoM %): −85.63%, 892.00%, −89.92%, 390.00%, −69.80%", () => {
    const r = monthlyMeasures({ MoM: `VAR prev = CALCULATE([Sales], OFFSET(-1, ${REL_MONTHS}, ${BY_MONTH})) RETURN DIVIDE([Sales] - prev, prev)` });
    expect(col(r, "MoM").map((v) => (v === null ? null : Math.round((v as number) * 10000) / 100))).toEqual([null, -85.63, 892, -89.92, 390, -69.8]);
  });
  ok("P08.S023", "Percent of total over the selected months: 27.55%, 3.96%, 39.27%, 3.96%, 19.40%, 5.86%", () => {
    const r = monthlyMeasures({ Share: `DIVIDE([Sales], CALCULATE([Sales], ${REL_MONTHS}))` });
    expect(col(r, "Share").map((v) => Math.round((v as number) * 10000) / 100)).toEqual([27.55, 3.96, 39.27, 3.96, 19.4, 5.86]);
  });
  ok("P08.S024", "Moving average of 3, strict (blank until three months exist): 1490.00, 993.33, 1318.33, 615.00", () => {
    const r = monthlyMeasures({
      MA3: `IF(ROWNUMBER(${REL_MONTHS}, ${BY_MONTH}) >= 3, AVERAGEX(WINDOW(-2, REL, 0, REL, ${REL_MONTHS}, ${BY_MONTH}), [Sales]), BLANK())`,
    });
    expect(col(r, "MA3").map((v) => round(v, 2))).toEqual([null, null, 1490, 993.33, 1318.33, 615]);
  });
  ok("P08.S025", "Moving average allowing a partial window (WINDOW): 1740, 995, 1490, 993.33, 1318.33, 615", () => {
    const r = monthlyMeasures({ MA3: `AVERAGEX(WINDOW(-2, REL, 0, REL, ${REL_MONTHS}, ${BY_MONTH}), [Sales])` });
    expect(col(r, "MA3").map((v) => round(v, 2))).toEqual([1740, 995, 1490, 993.33, 1318.33, 615]);
  });
  ok("P08.S026", "Rank of the order sales (GOLD-09): competition, dense, row number, percentile", () => {
    const pm = new SemanticModel({
      ...m.def,
      measures: [
        ...(m.def.measures ?? []),
        { name: "Order Sales", expression: "[Sales]" },
        { name: "Competition", expression: "RANKX(ALLSELECTED(Orders[order_id]), [Sales])" },
        { name: "Dense", expression: "RANKX(ALLSELECTED(Orders[order_id]), [Sales], , DESC, DENSE)" },
        { name: "Unique", expression: "ROWNUMBER(ALLSELECTED(Orders[order_id]), ORDERBY([Sales], DESC, Orders[order_id], ASC))" },
        { name: "Percentile", expression: "DIVIDE(RANKX(ALLSELECTED(Orders[order_id]), [Sales]) - 1, COUNTROWS(ALLSELECTED(Orders[order_id])) - 1)" },
      ],
    }, { today: 45473 });
    const r = Object.fromEntries(pm.query('EVALUATE SUMMARIZECOLUMNS(Orders[order_id], "c", [Competition], "d", [Dense], "u", [Unique], "p", [Percentile])')[0].rows.map((x) => [x[0], x.slice(1).map((v) => round(v, 4))]));
    expect(r.O1005).toEqual([1, 1, 1, 0]);
    expect(r.O1003).toEqual([6, 6, 6, 0.4545]);
    expect(r.O1006).toEqual([6, 6, 7, 0.4545]);
    expect(r.O1007).toEqual([8, 7, 8, 0.6364]);
    expect(r.O1004).toEqual([12, 10, 12, 1]);
  });
  ok("P08.S027", "Percentile rank of a month's sales among the months (PERCENTRANK-style)", () => {
    const r = monthlyMeasures({ Pct: `DIVIDE(RANKX(${REL_MONTHS}, [Sales], , ASC) - 1, COUNTROWS(${REL_MONTHS}) - 1)` });
    // Ascending ranks of 1740, 250, 2480, 250, 1225, 370: 5, 1, 6, 1, 4, 3 → (rank − 1) / 5.
    expect(col(r, "Pct")).toEqual([0.8, 0, 1, 0, 0.6, 0.4]);
  });
  ok("P08.S029", "Year-to-date total with TOTALYTD (all statuses): 1740, 1990, 4470, 4720, 5945, 6315", () => {
    const r = monthlyMeasures({ YTD: "TOTALYTD([Sales], 'Date'[Date])" });
    expect(col(r, "YTD")).toEqual([1740, 1990, 4470, 4720, 5945, 6315]);
  });
  ok("P08.S030", "First / Last / Index / Size: INDEX(1), INDEX(−1), ROWNUMBER and the count of the months", () => {
    const r = monthlyMeasures({
      First: `CALCULATE([Sales], INDEX(1, ${REL_MONTHS}, ${BY_MONTH}))`,
      Last: `CALCULATE([Sales], INDEX(-1, ${REL_MONTHS}, ${BY_MONTH}))`,
      Index: `ROWNUMBER(${REL_MONTHS}, ${BY_MONTH})`,
      Size: `COUNTROWS(${REL_MONTHS})`,
    });
    expect(new Set(col(r, "First"))).toEqual(new Set([1740]));
    expect(new Set(col(r, "Last"))).toEqual(new Set([370]));
    expect(col(r, "Index")).toEqual([1, 2, 3, 4, 5, 6]);
    expect(new Set(col(r, "Size"))).toEqual(new Set([6]));
  });
  ok("P08.S031", "Lookup offset per customer: the previous order's sales and the days since it (GOLD-07a)", () => {
    const rel = "ALLSELECTED(Orders[order_id], Orders[order_date], Orders[cust_id])";
    const by = "ORDERBY(Orders[order_date], ASC)";
    const part = "PARTITIONBY(Orders[cust_id])";
    const pm = new SemanticModel({
      ...m.def,
      measures: [
        ...(m.def.measures ?? []),
        { name: "Prev Sales", expression: `CALCULATE([Sales], OFFSET(-1, ${rel}, ${by}, ${part}))` },
        { name: "Days Since", expression: `VAR prev = CALCULATE(MAX(Orders[order_date]), OFFSET(-1, ${rel}, ${by}, ${part})) RETURN IF(ISBLANK(prev), BLANK(), MAX(Orders[order_date]) - prev)` },
        { name: "Running", expression: `CALCULATE([Sales], WINDOW(1, ABS, 0, REL, ${rel}, ${by}, ${part}))` },
      ],
    }, { today: 45473 });
    const r = Object.fromEntries(pm.query('EVALUATE SUMMARIZECOLUMNS(Orders[cust_id], Orders[order_id], "prev", [Prev Sales], "days", [Days Since], "run", [Running])')[0].rows.map((x) => [x[1], [x[0], x[2], x[3], x[4]]]));
    expect(r.O1001).toEqual(["C001", null, null, 1200]);
    expect(r.O1004).toEqual(["C001", 1200, 40, 1250]);
    expect(r.O1012).toEqual(["C001", 50, 132, 1520]);
    expect(r.O1008).toEqual(["C002", 540, 104, 640]);
    expect(r.O1009).toEqual(["C003", 200, 103, 1350]);
  });
  ok("P08.S032", "PREVIOUS_VALUE recursion: a balance that grows 1% and takes 100 every month", () => {
    const monthlyDeposit = vizFromRows(["2024-01", "2024-02", "2024-03", "2024-04"].map((x) => ({ month: x, v: 100 })), { rows: ["month"], columns: [], value: "v" });
    const out = applyTableCalc(monthlyDeposit, { calc: { fn: "previous-value", initial: 0, step: (prev, cur) => prev * 1.01 + (cur ?? 0) }, using: { kind: "table", direction: "down" } });
    expect(grid(out).map((r) => r[0])).toEqual([100, 201, 303.01, 406.0401]);
  });
  ok("P08.S033", "Window median and percentile over a rolling three months", () => {
    const r = monthlyMeasures({ Sales3: "[Sales]" });
    const v = vizFromRows(r.map((x) => ({ month: x.month, v: x.Sales3 })), { rows: ["month"], columns: [], value: "v" });
    const med = applyTableCalc(v, { calc: { fn: "window", agg: "median", from: -2, to: 0 }, using: { kind: "table", direction: "down" } });
    expect(grid(med).map((x) => x[0])).toEqual([1740, 995, 1740, 250, 1225, 370]);
    const p90 = applyTableCalc(v, { calc: { fn: "window", agg: "percentile", percentile: 0.9, from: -2, to: 0 }, using: { kind: "table", direction: "down" } });
    expect(grid(p90).map((x) => round(x[0])).slice(0, 3)).toEqual([1740, 1591, 2332]);
    const dax = monthlyMeasures({ Med: `MEDIANX(WINDOW(-2, REL, 0, REL, ${REL_MONTHS}, ${BY_MONTH}), [Sales])` });
    expect(col(dax, "Med")).toEqual([1740, 995, 1740, 250, 1225, 370]);
  });
  ok("P08.S035", "Running distinct customers: new per month 2, 1, 2, 1, 1, 0 and cumulative 2, 3, 5, 6, 7, 7 (GOLD-16)", () => {
    const r = monthlyMeasures({
      Cumulative: "CALCULATE(DISTINCTCOUNT(Orders[cust_id]), FILTER(ALL('Date'), 'Date'[Date] <= MAX('Date'[Date])))",
      New: "COUNTROWS(FILTER(VALUES(Orders[cust_id]), CALCULATE(MIN(Orders[order_date]), ALL('Date'), ALLEXCEPT(Orders, Orders[cust_id])) >= MIN('Date'[Date])))",
    });
    expect(col(r, "Cumulative")).toEqual([2, 3, 5, 6, 7, 7]);
    // A month without a new customer (June) has no row for New: blank.
    expect(col(r, "New")).toEqual([2, 1, 2, 1, 1, null]);
  });
  ok("P08.S036", "Cumulative distribution, Lorenz curve and Gini coefficient of the customer sales (the Lorenz step and the model)", async () => {
    const sales = rows('EVALUATE SUMMARIZECOLUMNS(Orders[cust_id], "s", [Sales])').map((x) => x.s as number);
    const l = lorenz(sales);
    expect(l.points.map((p) => [Math.round(p.population * 1e4) / 1e4, Math.round(p.share * 1e4) / 1e4])).toEqual([[0, 0], [0.1429, 0.0119], [0.2857, 0.0356], [0.4286, 0.0673], [0.5714, 0.1686], [0.7143, 0.3824], [0.8571, 0.6231], [1, 1]]);
    near(l.gini, 0.4889, 5e-5);
    // A perfectly equal group has a Gini of 0; one holding everything has (n − 1) / n.
    near(lorenz([5, 5, 5, 5]).gini, 0, 1e-12);
    near(lorenz([0, 0, 0, 10]).gini, 0.75, 1e-12);
    // The same through the Transform step.
    const frame = { rowCount: sales.length, columns: [{ name: "sales", type: "float64" as const, values: sales }] };
    const curve = (await runOnFrame(frame, [step("lorenz-curve", { valueColumn: ["sales"], output: "curve" })])).df;
    expect(curve.columns.map((c) => c.name)).toEqual(["rank", "amount", "cumulative_population", "cumulative_share", "equality_line"]);
    expect(curve.columns[3].values.map((v) => Math.round((v as number) * 1e4) / 1e4)).toEqual([0.0119, 0.0356, 0.0673, 0.1686, 0.3824, 0.6231, 1]);
    const summary = (await runOnFrame(frame, [step("lorenz-curve", { valueColumn: ["sales"], output: "summary" })])).df;
    near(summary.columns.find((c) => c.name === "gini")!.values[0], 0.4889, 5e-5);
    near(summary.columns.find((c) => c.name === "top_10_share")!.values[0], 2380 / 6315, 1e-9);
    near(summary.columns.find((c) => c.name === "bottom_50_share")!.values[0], (75 + 150 + 200 + 640) / 6315, 1e-9);
    // The cumulative distribution down the sorted list is a running share.
    const v = vizFromRows([...sales].sort((a, b) => b - a).map((x, i) => ({ k: String(i).padStart(2, "0"), x })), { rows: ["k"], columns: [], value: "x" });
    expect(grid(applyTableCalc(v, { calc: { fn: "cumulative-share" }, using: { kind: "table", direction: "down" } })).map((r) => round(r[0], 4))).toEqual([0.3769, 0.6176, 0.8314, 0.9327, 0.9644, 0.9881, 1]);
  });
  ok("P08.S037", "The top order of every customer: rank inside the customer, then keep rank 1", () => {
    const pm = new SemanticModel({
      ...m.def,
      measures: [...(m.def.measures ?? []), { name: "Rank in customer", expression: "RANKX(FILTER(ALLSELECTED(Orders[order_id], Orders[cust_id]), Orders[cust_id] = SELECTEDVALUE(Orders[cust_id])), [Sales])" }],
    }, { today: 45473 });
    const r = pm.query('EVALUATE FILTER(SUMMARIZECOLUMNS(Orders[cust_id], Orders[order_id], "rank", [Rank in customer]), [rank] = 1) ORDER BY Orders[cust_id]')[0].rows.map((x) => [x[0], x[1]]);
    expect(r).toEqual([["C001", "O1001"], ["C002", "O1002"], ["C003", "O1009"], ["C004", "O1005"], ["C005", "O1006"], ["C006", "O1007"], ["C009", "O1010"]]);
  });
});

describe("P08 Stage C — level of detail as DAX (GOLD-10)", () => {
  const withMeasures = (measures: Record<string, string>): SemanticModel => new SemanticModel({ ...m.def, measures: [...(m.def.measures ?? []), ...Object.entries(measures).map(([name, expression]) => ({ name, expression }))] }, { today: 45473 });

  ok("P08.S050", "FIXED at a dimension: the first order date of the customer on every order row", () => {
    const lm = withMeasures({ First: "CALCULATE(MIN(Orders[order_date]), ALL('Date'), ALLEXCEPT(Orders, Orders[cust_id]))" });
    const r = Object.fromEntries(lm.query('EVALUATE SUMMARIZECOLUMNS(Orders[cust_id], Orders[order_id], "first", [First])')[0].rows.map((x) => [x[1], x[2]]));
    expect(r.O1001).toBe(parseDate("2024-01-05"));
    expect(r.O1012).toBe(parseDate("2024-01-05"));
    expect(r.O1011).toBe(parseDate("2024-03-03"));
    expect(r.O1010).toBe(parseDate("2024-05-28"));
  });
  ok("P08.S051", "FIXED with no dimension: the grand total on every row (6315), whatever the row", () => {
    const lm = withMeasures({ Grand: "CALCULATE([Sales], ALL(Orders), ALL(Customer), ALL(Product), ALL('Date'))" });
    const r = lm.query('EVALUATE SUMMARIZECOLUMNS(Orders[order_id], "g", [Grand])')[0].rows;
    expect(new Set(r.map((x) => x[1]))).toEqual(new Set([6315]));
  });
  ok("P08.S052", "INCLUDE: the average over customers of each customer's sales, by region (Asia 750, East 1950, Europe 200, West 640, Unknown 75)", () => {
    const lm = withMeasures({ "Avg per customer": "AVERAGEX(VALUES(Customer[cust_id]), [Sales])" });
    const r = Object.fromEntries(lm.query('EVALUATE SUMMARIZECOLUMNS(Customer[region], "v", [Avg per customer])')[0].rows.map((x) => [x[0] ?? "Unknown", x[1]]));
    expect(r).toEqual({ Asia: 750, East: 1950, Europe: 200, West: 640, Unknown: 75 });
  });
  ok("P08.S053", "EXCLUDE a dimension: the region's sales over the grand total (ALL of the column), East = 61.76%", () => {
    const lm = withMeasures({ "Share of all regions": "DIVIDE([Sales], CALCULATE([Sales], ALL(Customer[region])))" });
    const r = Object.fromEntries(lm.query('EVALUATE SUMMARIZECOLUMNS(Customer[region], "v", [Share of all regions])')[0].rows.map((x) => [x[0] ?? "Unknown", x[1]]));
    near(r.East, 0.6176, 5e-5);
  });
  ok("P08.S054", "Nested LOD: {FIXED region : AVG({FIXED customer : SUM(sales)})} shown on every customer, the same as the INCLUDE by region", () => {
    const lm = withMeasures({ "Region avg of customers": "CALCULATE(AVERAGEX(VALUES(Customer[cust_id]), [Sales]), ALLEXCEPT(Customer, Customer[region]))" });
    const r = Object.fromEntries(lm.query('EVALUATE SUMMARIZECOLUMNS(Customer[region], Customer[cust_id], "v", [Region avg of customers])')[0].rows.map((x) => [x[1], x[2]]));
    expect(r).toMatchObject({ C001: 1950, C004: 1950, C003: 750, C006: 750, C005: 200, C002: 640 });
  });
  ok("P08.S055", "Order of operations: a slicer is ignored by a FIXED measure unless it is kept as a context filter, and a security filter is never ignored", () => {
    const lm = new SemanticModel({
      ...m.def,
      measures: [
        ...(m.def.measures ?? []),
        { name: "Fixed (ignores the slicer)", expression: "CALCULATE([Sales], REMOVEFILTERS(Orders[ship_mode]))" },
        { name: "Fixed (slicer kept: a context filter)", expression: "CALCULATE([Sales], ALLEXCEPT(Orders, Orders[ship_mode]))" },
      ],
      roles: [{ name: "East", tableFilters: [{ table: "Customer", expression: 'Customer[region] = "East"' }] }],
    }, { today: 45473 });
    const slicer = (measure: string, session = {}) => lm.scalar(`CALCULATE([${measure}], Orders[ship_mode] = "Express")`, session);
    expect(slicer("Sales")).toBe(540 + 50 + 100 + 75 + 270);
    expect(slicer("Fixed (ignores the slicer)")).toBe(6315);
    expect(slicer("Fixed (slicer kept: a context filter)")).toBe(1035);
    // The data-source (security) filter acts before everything: even the measure that ignores the slicer only sees East.
    expect(slicer("Fixed (ignores the slicer)", { roles: ["East"] })).toBe(3900);
  });
  ok("P08.S058", "Proportional brushing: the share of each category that the highlighted customers account for", () => {
    const sel = tableFromRows("Selection", [{ cust_id: "C001" }, { cust_id: "C004" }]);
    const bm = new SemanticModel({
      ...m.def,
      tables: [...m.def.tables, sel],
      measures: [...(m.def.measures ?? []), { name: "Highlighted", expression: "CALCULATE([Sales], TREATAS(VALUES(Selection[cust_id]), Customer[cust_id]))" }, { name: "% highlighted", expression: "DIVIDE([Highlighted], [Sales])" }],
    }, { today: 45473 });
    const r = Object.fromEntries(bm.query('EVALUATE SUMMARIZECOLUMNS(Product[category], "h", [Highlighted], "p", [% highlighted])')[0].rows.map((x) => [x[0], [x[1], round(x[2], 4)]]));
    // C001 and C004 bought: Technology 1200 + 2280, Furniture 50 + 270 (C001's lamp and chair).
    expect(r.Technology).toEqual([3480, round(3480 / 4930, 4)]);
    expect(r.Furniture).toEqual([320, round(320 / 1085, 4)]);
    expect(r["Office Supplies"]).toEqual([100, round(100 / 300, 4)]);
  });
});

// ---- Stage D: time intelligence ------------------------------------------------------------------------------------------------------------------------------------------------

/** Two years of monthly sales (the 15th of each month): 2023 is made up, 2024 are GOLD-17's months (non-cancelled), so a year-over-year has something to compare. */
function twoYearModel(extra: { retail?: boolean } = {}): SemanticModel {
  const y23 = [1500, 300, 2000, 200, 1000, 400, 500, 600, 700, 800, 900, 1000];
  const y24 = [1740, 250, 2280, 250, 1225, 370];
  const facts = [...y23.map((a, i) => ({ day: `2023-${String(i + 1).padStart(2, "0")}-15`, amount: a })), ...y24.map((a, i) => ({ day: `2024-${String(i + 1).padStart(2, "0")}-15`, amount: a }))];
  const date = generateDateTable({ start: "2022-01-01", end: "2025-12-31", retail: extra.retail ? { pattern: "4-4-5", yearEnd: { month: 1, weekday: 6, mode: "nearest" } } : undefined });
  return new SemanticModel({
    tables: [tableFromRows("Fact", facts, { dates: ["day"] }), date],
    relationships: [{ many: { table: "Fact", column: "day" }, one: { table: "Date", column: "Date" } }],
    dateTable: { table: "Date", column: "Date" },
    measures: [
      { name: "Sales", expression: "SUM(Fact[amount])" },
      { name: "PY", expression: "CALCULATE([Sales], SAMEPERIODLASTYEAR('Date'[Date]))" },
      { name: "YoY", expression: "[Sales] - [PY]" },
      { name: "YoY %", expression: "DIVIDE([Sales] - [PY], [PY])" },
      { name: "3 months back", expression: "CALCULATE([Sales], DATEADD('Date'[Date], -3, MONTH))" },
      { name: "Rolling 12", expression: "CALCULATE([Sales], DATESINPERIOD('Date'[Date], MAX('Date'[Date]), -12, MONTH))" },
      { name: "Trailing 30 days", expression: "CALCULATE([Sales], DATESINPERIOD('Date'[Date], MAX('Date'[Date]), -30, DAY))" },
      { name: "Sales YTD", expression: "TOTALYTD([Sales], 'Date'[Date])" },
      { name: "YTD PY", expression: "CALCULATE([Sales YTD], SAMEPERIODLASTYEAR('Date'[Date]))" },
      { name: "YTD growth", expression: "DIVIDE([Sales YTD] - [YTD PY], [YTD PY])" },
    ],
  }, { today: 45473 });
}
const MONTH_2024 = "FILTER(ALL('Date'[Year-Month]), 'Date'[Year-Month] >= \"2024-01\" && 'Date'[Year-Month] <= \"2024-06\")";

describe("P08 Stage D — time intelligence", () => {
  const ti = twoYearModel();
  const byMonth = (...measures: string[]) => ti.query(`EVALUATE SUMMARIZECOLUMNS('Date'[Year-Month], ${MONTH_2024}, ${measures.map((x) => `"${x}", [${x}]`).join(", ")}) ORDER BY 'Date'[Year-Month]`)[0].objects();

  ok("P08.S028", "Year-over-year growth and compound growth rate on an annual series", () => {
    const yearly = vizFromRows([{ y: "2020", s: 100 }, { y: "2021", s: 120 }, { y: "2022", s: 150 }, { y: "2023", s: 165 }, { y: "2024", s: 198 }], { rows: ["y"], columns: [], value: "s" });
    const yoy = applyTableCalc(yearly, { calc: { fn: "year-over-year", periodsPerYear: 1 }, using: { kind: "table", direction: "down" } });
    expect(grid(yoy).map((r) => round(r[0], 4))).toEqual([null, 0.2, 0.25, 0.1, 0.2]);
    const cagr = applyTableCalc(yearly, { calc: { fn: "compound-growth" }, using: { kind: "table", direction: "down" } });
    near(cagr.cells[4][0], Math.pow(198 / 100, 1 / 4) - 1, 1e-12);
    // As measures over the months of the two-year model: June against June, and the YTD against the YTD a year before.
    const r = Object.fromEntries(byMonth("Sales", "YoY %", "YTD growth").map((x) => [x["Year-Month"], x]));
    near(r["2024-06"]["YoY %"], (370 - 400) / 400, RATIO);
    near(r["2024-03"]["YoY %"], (2280 - 2000) / 2000, RATIO);
    near(r["2024-06"]["YTD growth"], (6115 - 5400) / 5400, RATIO);
  });
  ok("P08.S070", "YTD, QTD and fiscal YTD, with MTD on a day (Mini, non-cancelled)", () => {
    expect(m.scalar("CALCULATE([Sales YTD], 'Date'[Year-Month] = \"2024-06\")")).toBe(6115);
    expect(m.scalar("CALCULATE([Sales QTD], 'Date'[Year-Month] = \"2024-05\")")).toBe(1475);
    expect(m.scalar("CALCULATE([Sales FYTD], 'Date'[Year-Month] = \"2024-06\")")).toBe(1845);
  });
  ok("P08.S072", "MTD at daily grain: on 2024-05-20 it is 1150 (the order of 15 May only, not the one of 30 April)", () => {
    const r = Object.fromEntries(m.query("EVALUATE SUMMARIZECOLUMNS('Date'[Date], FILTER(ALL('Date'[Date]), 'Date'[Date] >= DATE(2024, 5, 14) && 'Date'[Date] <= DATE(2024, 5, 29)), \"mtd\", [Sales MTD])")[0].rows.map((x) => [x[0], x[1]]));
    expect(r[parseDate("2024-05-14") as number]).toBeUndefined();
    expect(r[parseDate("2024-05-15") as number]).toBe(1150);
    expect(r[parseDate("2024-05-20") as number]).toBe(1150);
    expect(r[parseDate("2024-05-28") as number]).toBe(1225);
  });
  ok("P08.S073", "Prior period: the previous month, quarter and the same quarter a year before", () => {
    expect(m.scalar("CALCULATE([Sales PQ], 'Date'[Year-Quarter] = \"2024-Q2\")")).toBe(4270);
    expect(m.scalar("CALCULATE([Sales PM], 'Date'[Year-Month] = \"2024-06\")")).toBe(1225);
    expect(ti.scalar("CALCULATE([PY], 'Date'[Year-Quarter] = \"2024-Q2\")")).toBe(200 + 1000 + 400);
  });
  ok("P08.S074", "Same period last year and the year-over-year change, by month", () => {
    const r = byMonth("Sales", "PY", "YoY", "YoY %");
    expect(r.map((x) => x.PY)).toEqual([1500, 300, 2000, 200, 1000, 400]);
    expect(r.map((x) => x.YoY)).toEqual([240, -50, 280, 50, 225, -30]);
    expect(r.map((x) => round(x["YoY %"], 4))).toEqual([0.16, -0.1667, 0.14, 0.25, 0.225, -0.075]);
  });
  ok("P08.S075", "Parallel period: three months back, and the same month a quarter or a year earlier", () => {
    const r = byMonth("3 months back");
    expect(r.map((x) => x["3 months back"])).toEqual([800, 900, 1000, 1740, 250, 2280].map((v, i) => (i < 3 ? [800, 900, 1000][i] : v)));
    // The shifted dates are worked out in the context the formula is in, so the quarter has to be chosen outside of it.
    expect(ti.scalar("CALCULATE(CALCULATE(SUM(Fact[amount]), PARALLELPERIOD('Date'[Date], -1, QUARTER)), 'Date'[Year-Quarter] = \"2024-Q2\")")).toBe(1740 + 250 + 2280);
  });
  ok("P08.S076", "Rolling 12 months and trailing 30 days", () => {
    const r = byMonth("Rolling 12", "Trailing 30 days");
    expect(r.map((x) => x["Rolling 12"])[5]).toBe(500 + 600 + 700 + 800 + 900 + 1000 + 1740 + 250 + 2280 + 250 + 1225 + 370);
    // A 30-day window ending 15 June holds the 15th of June only (15 May is 31 days before)… but the last day of the month: the month of June.
    expect(r.map((x) => x["Trailing 30 days"])[5]).toBe(370);
    expect(ti.scalar("CALCULATE([Trailing 30 days], 'Date'[Date] = DATE(2024, 6, 14))")).toBeNull(); // 16 May to 14 June holds no 15th
    expect(ti.scalar("CALCULATE([Trailing 30 days], 'Date'[Date] = DATE(2024, 5, 20))")).toBe(1225); // 21 April to 20 May holds 15 May
    expect(ti.scalar("CALCULATE([Trailing 30 days], 'Date'[Date] = DATE(2024, 6, 15))")).toBe(370);
  });
  ok("P08.S077", "Fiscal YTD (the year starts in April): 1845 on 2024-06-30", () => {
    expect(m.scalar("CALCULATE([Sales FYTD], 'Date'[Date] = DATE(2024, 6, 30))")).toBe(1845);
    expect(m.scalar("CALCULATE([Sales FYTD], 'Date'[Date] = DATE(2024, 3, 31))")).toBe(4270);
  });
  ok("P08.S078", "Week-to-date with ISO weeks", () => {
    const wm = new SemanticModel({ ...m.def, measures: [...(m.def.measures ?? []), { name: "WTD", expression: "CALCULATE([Sales (excl. cancelled)], FILTER(ALL('Date'), 'Date'[ISO Year] = MAX('Date'[ISO Year]) && 'Date'[ISO Week] = MAX('Date'[ISO Week]) && 'Date'[Date] <= MAX('Date'[Date])))" }] }, { today: 45473 });
    const at = (d: string) => wm.scalar(`CALCULATE([WTD], 'Date'[Date] = DATE(${d}))`);
    expect(at("2024, 5, 27")).toBeNull(); // Monday of week 22: nothing yet
    expect(at("2024, 5, 28")).toBe(75);
    expect(at("2024, 6, 2")).toBe(75); // Sunday, the last day of the ISO week
    expect(at("2024, 6, 10")).toBe(100); // Monday of week 24: the order of that day
  });
  ok("P08.S079", "Incomplete period: month to date against the same number of days a month earlier", () => {
    const same = "CALCULATE([Sales MTD], DATEADD('Date'[Date], -1, MONTH))";
    expect(m.scalar("CALCULATE([Sales MTD], 'Date'[Date] = DATE(2024, 6, 25))")).toBe(370);
    expect(m.scalar(`CALCULATE(${same}, 'Date'[Date] = DATE(2024, 6, 25))`)).toBe(1150);
    // The whole of May would be 1225: the like-for-like comparison is on 25 days.
    expect(m.scalar("CALCULATE([Sales (excl. cancelled)], 'Date'[Year-Month] = \"2024-05\")")).toBe(1225);
  });
  ok("P08.S080", "Semi-additive: opening balance, closing balance and the average of the closing balances", () => {
    const inv = tableFromRows("Inventory", ["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30", "2024-05-31", "2024-06-30"].flatMap((d, i) => [{ date: d, stock: 100 - i * 10 }, { date: d, stock: 50 - i * 5 }]), { dates: ["date"] });
    const dt = generateDateTable({ start: "2024-01-01", end: "2024-12-31" });
    const sm = new SemanticModel({
      tables: [inv, dt],
      relationships: [{ many: { table: "Inventory", column: "date" }, one: { table: "Date", column: "Date" } }],
      dateTable: { table: "Date", column: "Date" },
      measures: [
        { name: "Closing", expression: "CLOSINGBALANCEMONTH(SUM(Inventory[stock]), 'Date'[Date])" },
        { name: "Opening", expression: "OPENINGBALANCEMONTH(SUM(Inventory[stock]), 'Date'[Date])" },
        { name: "Average closing", expression: "AVERAGEX(VALUES('Date'[Year-Month]), [Closing])" },
      ],
    });
    const r = Object.fromEntries(sm.query("EVALUATE SUMMARIZECOLUMNS('Date'[Year-Month], \"c\", [Closing], \"o\", [Opening]) ORDER BY 'Date'[Year-Month]")[0].rows.map((x) => [x[0], [x[1], x[2]]]));
    expect(r["2024-03"]).toEqual([120, 135]);
    expect(r["2024-01"]).toEqual([150, null]);
    near(sm.scalar("CALCULATE([Average closing], 'Date'[Year-Quarter] = \"2024-Q1\")"), (150 + 135 + 120) / 3, 1e-9);
  });
  ok("P08.S081", "Relative date filter anchored to a date: the last 3 months, and the last 3 complete months", () => {
    expect(m.scalar("CALCULATE([Sales (excl. cancelled)], DATESINPERIOD('Date'[Date], DATE(2024, 6, 30), -3, MONTH))")).toBe(250 + 1225 + 370);
    // Anchored on 15 June the last 3 complete months are March, April and May.
    expect(m.scalar("CALCULATE([Sales (excl. cancelled)], DATESINPERIOD('Date'[Date], EOMONTH(DATE(2024, 6, 15), -1), -3, MONTH))")).toBe(2280 + 250 + 1225);
  });
  ok("P08.S082", "A 4-4-5 retail calendar: sales by retail period, and the retail year to date", () => {
    const retail = generateDateTable({ start: "2022-01-01", end: "2026-12-31", retail: { pattern: "4-4-5", yearEnd: { month: 1, weekday: 6, mode: "nearest" } } });
    const rm = new SemanticModel({
      ...m.def,
      tables: [...m.def.tables, retail].filter((x, i, all) => all.findIndex((y) => y.name === x.name) === i),
      calculatedTables: (m.def.calculatedTables ?? []).filter((x) => x.name !== "Date"),
      calculatedColumns: (m.def.calculatedColumns ?? []).filter((c) => c.table !== "Date"),
      measures: [...(m.def.measures ?? []), { name: "Retail YTD", expression: "CALCULATE([Sales], FILTER(ALL('Date'), 'Date'[Retail Year] = MAX('Date'[Retail Year]) && 'Date'[Date] <= MAX('Date'[Date])))" }],
    }, { today: 45473 });
    expect(rm.diagnostics).toEqual([]);
    const r = Object.fromEntries(rm.query('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Retail Year], \'Date\'[Retail Period], "s", [Sales], "ytd", [Retail YTD]) ORDER BY \'Date\'[Retail Year], \'Date\'[Retail Period]')[0].rows.map((x) => [`${x[0]}-P${x[1]}`, [x[2], x[3]]]));
    // 2023's year ends on 3 February 2024 (53 weeks): January and 2 February are in its last period.
    expect(r["2023-P12"]).toEqual([1940, 1940]);
    expect(r["2024-P1"]).toEqual([50, 50]);
    expect(r["2024-P2"]).toEqual([2480, 2530]);
    expect(r["2024-P3"]).toEqual([250, 2780]);
    expect(r["2024-P4"]).toEqual([1225, 4005]);
    expect(r["2024-P5"]).toEqual([370, 4375]);
  });
});

// ---- Stage E: business patterns ---------------------------------------------------------------------------------------------------------------------------------------------------

const withMeasures = (measures: Record<string, string>, extra: Partial<SemanticModel["def"]> = {}): SemanticModel =>
  new SemanticModel({ ...m.def, ...extra, measures: [...(m.def.measures ?? []), ...Object.entries(measures).map(([name, expression]) => ({ name, expression }))] }, { today: 45473 });

describe("P08 Stage E — business patterns as DAX", () => {
  ok("P08.S100", "Pareto / ABC by customer: A = C004, C001; B = C003, C002; C = the rest (GOLD-15)", () => {
    const pm = withMeasures({
      "Cum %": "DIVIDE(CALCULATE([Sales], WINDOW(1, ABS, 0, REL, ALLSELECTED(Orders[cust_id]), ORDERBY([Sales], DESC))), CALCULATE([Sales], ALLSELECTED(Orders[cust_id])))",
      ABC: 'SWITCH(TRUE(), [Cum %] <= 0.8, "A", [Cum %] <= 0.95, "B", "C")',
    });
    const r = pm.query('EVALUATE SUMMARIZECOLUMNS(Orders[cust_id], "s", [Sales], "cum", [Cum %], "abc", [ABC]) ORDER BY [s] DESC')[0].rows.map((x) => [x[0], x[1], round(x[2], 4), x[3]]);
    expect(r).toEqual([["C004", 2380, 0.3769, "A"], ["C001", 1520, 0.6176, "A"], ["C003", 1350, 0.8314, "B"], ["C002", 640, 0.9327, "B"], ["C005", 200, 0.9644, "C"], ["C006", 150, 0.9881, "C"], ["C009", 75, 1, "C"]]);
  });
  ok("P08.S101", "Top 3 products and an 'Others' bucket (GOLD-18)", () => {
    const top = "TOPN(3, ALL(Product[product_name]), [Sales], DESC, Product[product_name], ASC)";
    const r = m.query(`EVALUATE UNION(SELECTCOLUMNS(${top}, "bucket", Product[product_name], "sales", [Sales]), ROW("bucket", "Others", "sales", CALCULATE([Sales], EXCEPT(ALL(Product[product_name]), ${top}))))`)[0].rows;
    expect(r).toEqual([["Laptop Pro 14", 4630], ["Office Chair", 960], ["Notebook A5 Pack", 300], ["Others", 425]]);
  });
  ok("P08.S103", "RFM scoring as of 2024-06-30, cancelled orders left out (GOLD-19)", () => {
    const pm = withMeasures({
      R: 'IF(ISBLANK([Sales (excl. cancelled)]), BLANK(), DATE(2024, 6, 30) - CALCULATE(MAX(Orders[order_date]), Orders[status] <> "Cancelled"))',
      F: 'IF(ISBLANK([Sales (excl. cancelled)]), BLANK(), CALCULATE(DISTINCTCOUNT(Orders[order_id]), Orders[status] <> "Cancelled"))',
      M: "[Sales (excl. cancelled)]",
      RFM: "IF(ISBLANK([M]), BLANK(), (IF([R] <= 30, 3, IF([R] <= 60, 2, 1))) & (IF([F] >= 3, 3, IF([F] = 2, 2, 1))) & (IF([M] >= 1500, 3, IF([M] >= 500, 2, 1))))",
    });
    const r = pm.query('EVALUATE SUMMARIZECOLUMNS(Orders[cust_id], "r", [R], "f", [F], "m", [M], "rfm", [RFM]) ORDER BY Orders[cust_id]')[0].rows;
    expect(r).toEqual([["C001", 5, 3, 1520, "333"], ["C002", 61, 2, 640, "122"], ["C003", 46, 2, 1350, "222"], ["C004", 20, 2, 2380, "323"], ["C006", 82, 1, 150, "111"], ["C009", 33, 1, 75, "211"]]);
  });
  ok("P08.S104", "Customer lifetime value: average order value × purchase frequency × margin × lifespan", () => {
    const pm = withMeasures({
      "Customers (excl. cancelled)": 'CALCULATE(DISTINCTCOUNT(Orders[cust_id]), Orders[status] <> "Cancelled")',
      AOV2: 'DIVIDE([Sales (excl. cancelled)], [Orders excl. cancelled])',
      Frequency: "DIVIDE([Orders excl. cancelled], [Customers (excl. cancelled)])",
      "Margin (excl. cancelled)": 'DIVIDE([Sales (excl. cancelled)] - CALCULATE([Cost], Orders[status] <> "Cancelled"), [Sales (excl. cancelled)])',
      CLV: "[AOV2] * [Frequency] * [Margin (excl. cancelled)] * 3",
    });
    near(pm.scalar("[AOV2]"), 6115 / 11, 1e-9);
    near(pm.scalar("[Frequency]"), 11 / 6, 1e-9);
    near(pm.scalar("[Margin (excl. cancelled)]"), (6115 - 4050) / 6115, 1e-9);
    near(pm.scalar("[CLV]"), (6115 / 11) * (11 / 6) * ((6115 - 4050) / 6115) * 3, 1e-6);
  }, { level: "L1" });
  ok("P08.S106", "New, returning and lost customers per month (June: 0 new, 2 returning)", () => {
    const pm = withMeasures({
      Active: "DISTINCTCOUNT(Orders[cust_id])",
      New: "COUNTROWS(FILTER(VALUES(Orders[cust_id]), CALCULATE(MIN(Orders[order_date]), ALL('Date'), ALLEXCEPT(Orders, Orders[cust_id])) >= MIN('Date'[Date])))",
      Returning: "[Active] - COALESCE([New], 0)",
      Lost: "COUNTROWS(EXCEPT(CALCULATETABLE(VALUES(Orders[cust_id]), ALL('Date'), PREVIOUSMONTH('Date'[Date])), VALUES(Orders[cust_id])))",
    });
    const r = pm.query(`EVALUATE SUMMARIZECOLUMNS('Date'[Year-Month], ${MONTHS_SEL}, "active", [Active], "new", [New], "returning", [Returning], "lost", [Lost]) ORDER BY 'Date'[Year-Month]`)[0].rows;
    // [month, active, new, returning, lost]: June has no new customer, so the cell is blank.
    expect(r.map((x) => x.slice(0, 5))).toEqual([["2024-01", 2, 2, 0, null], ["2024-02", 2, 1, 1, 1], ["2024-03", 2, 2, 0, 2], ["2024-04", 2, 1, 1, 2], ["2024-05", 2, 1, 1, 2], ["2024-06", 2, null, 2, 2]]);
  });
  ok("P08.S107", "Budget against actual with variance and variance % by region and quarter (GOLD-06)", () => {
    const pm = withMeasures({ Variance: "[Sales] - [Target]", "Variance %": "DIVIDE([Sales] - [Target], [Target])" });
    const r = pm.query('EVALUATE SUMMARIZECOLUMNS(Region[region], Quarters[Year-Quarter], "s", [Sales], "t", [Target], "v", [Variance], "p", [Variance %]) ORDER BY Quarters[Year-Quarter], Region[region]')[0].objects();
    const cell = (reg: string, q: string) => r.find((x) => x.region === reg && x["Year-Quarter"] === q)!;
    expect([cell("East", "2024-Q1").v, round(cell("East", "2024-Q1").p, 4)]).toEqual([530, 0.1767]);
    expect([cell("West", "2024-Q1").v, round(cell("West", "2024-Q1").p, 4)]).toEqual([-60, -0.1]);
    expect([cell("Asia", "2024-Q2").v, round(cell("Asia", "2024-Q2").p, 4)]).toEqual([300, 0.3]);
    expect(cell("Europe", "2024-Q2").v).toBe(-200);
  });
  ok("P08.S108", "Price–volume–mix bridge: the change in revenue split into price, volume and mix (the three add up)", () => {
    const fact = tableFromRows("Fact", [
      { period: "P0", product: "A", qty: 100, rev: 1000 }, { period: "P0", product: "B", qty: 50, rev: 1000 },
      { period: "P1", product: "A", qty: 90, rev: 990 }, { period: "P1", product: "B", qty: 80, rev: 1680 },
    ]);
    const pvm = new SemanticModel({
      tables: [fact],
      relationships: [],
      measures: [
        { name: "Rev0", expression: 'CALCULATE(SUM(Fact[rev]), Fact[period] = "P0")' },
        { name: "Rev1", expression: 'CALCULATE(SUM(Fact[rev]), Fact[period] = "P1")' },
        { name: "Q0", expression: 'CALCULATE(SUM(Fact[qty]), Fact[period] = "P0")' },
        { name: "Q1", expression: 'CALCULATE(SUM(Fact[qty]), Fact[period] = "P1")' },
        { name: "P0 price", expression: "DIVIDE([Rev0], [Q0])" },
        { name: "P1 price", expression: "DIVIDE([Rev1], [Q1])" },
        { name: "Total Q0", expression: "CALCULATE([Q0], ALL(Fact[product]))" },
        { name: "Total Q1", expression: "CALCULATE([Q1], ALL(Fact[product]))" },
        { name: "Change", expression: "[Rev1] - [Rev0]" },
        { name: "Price effect", expression: "SUMX(VALUES(Fact[product]), ([P1 price] - [P0 price]) * [Q1])" },
        { name: "Volume effect", expression: "([Total Q1] - [Total Q0]) * DIVIDE(CALCULATE([Rev0], ALL(Fact[product])), [Total Q0])" },
        { name: "Mix effect", expression: "SUMX(VALUES(Fact[product]), ([Q1] - [Total Q1] * DIVIDE([Q0], [Total Q0])) * [P0 price])" },
      ],
    });
    const total = pvm.query('EVALUATE ROW("change", [Change], "price", [Price effect], "volume", [Volume effect], "mix", [Mix effect])')[0].objects()[0];
    near(total.change, 670, 1e-9);
    near(total.price, 170, 1e-9);
    near(total.volume, 266.6667, 1e-3);
    near(total.mix, 233.3333, 1e-3);
    near((total.price as number) + (total.volume as number) + (total.mix as number), total.change as number, 1e-9);
  }, { level: "L1" });
  ok("P08.S109", "Contribution decomposition: what drove the change from Q1 to Q2 (East is more than the whole decline)", () => {
    const pm = withMeasures({ Change: 'CALCULATE([Sales], \'Date\'[Year-Quarter] = "2024-Q2") - CALCULATE([Sales], \'Date\'[Year-Quarter] = "2024-Q1")', "Share of change": "DIVIDE([Change], CALCULATE([Change], ALL(Customer[region])))" });
    const r = Object.fromEntries(pm.query('EVALUATE SUMMARIZECOLUMNS(Customer[region], "c", [Change], "s", [Share of change])')[0].rows.map((x) => [x[0] ?? "Unknown", [x[1], round(x[2] as number, 4)]]));
    expect(r).toEqual({ East: [-3160, round(3160 / 2625, 4)], West: [-440, round(440 / 2625, 4)], Asia: [1100, round(-1100 / 2625, 4)], Europe: [-200, round(200 / 2625, 4)], Unknown: [75, round(-75 / 2625, 4)] });
    expect(pm.scalar("[Change]")).toBe(-2625);
    // Ranked by the size of the move, East is first.
    const ranked = Object.entries(r as Record<string, number[]>).sort((a, b) => Math.abs(b[1][0]) - Math.abs(a[1][0])).map(([k]) => k);
    expect(ranked[0]).toBe("East");
  }, { level: "L1" });
  ok("P08.S110", "Weighted average: margin = total profit / total sales (34.28%), not the simple average of row margins (44.52%)", () => {
    const pm = withMeasures({ "Simple average margin": "AVERAGEX(Orders, DIVIDE(Orders[Profit Line], Orders[qty] * Orders[unit_price] * (1 - Orders[discount])))" });
    near(pm.scalar("[Margin %]"), 0.3428, 5e-5);
    near(pm.scalar("[Simple average margin]"), 0.4452, 5e-5);
  });
  ok("P08.S111", "The ratio of sums against the sum of ratios: the margin of a group is not the average of the margins of its rows (SEM-11)", () => {
    const pm = withMeasures({ "Average of row margins": "AVERAGEX(Orders, DIVIDE(Orders[Profit Line], Orders[qty] * Orders[unit_price] * (1 - Orders[discount])))" });
    const byCategory: Record<string, unknown[]> = Object.fromEntries(pm.query('EVALUATE SUMMARIZECOLUMNS(Product[category], "ratio", [Margin %], "avg", [Average of row margins])')[0].rows.map((x) => [x[0], [x[1], x[2]]]));
    // The ratio of the sums stays tied to the totals; the average of the ratios moves with how many rows each has.
    const total = pm.scalar("[Margin %]") as number;
    const weights = Object.fromEntries(pm.query('EVALUATE SUMMARIZECOLUMNS(Product[category], "s", [Sales])')[0].rows.map((x) => [x[0], x[1]]));
    const recombined = Object.entries(byCategory).reduce((a, [k, v]) => a + (v[0] as number) * (weights[k] as number), 0) / 6315;
    near(recombined, total, 1e-9);
    expect(Math.abs((pm.scalar("[Average of row margins]") as number) - total)).toBeGreaterThan(0.05);
  });
  ok("P08.S112", "Dynamic segmentation: customers in High / Mid / Low by their sales, counted again when a filter changes who is in which", () => {
    const seg = tableFromRows("Segment", [{ band: "Low", low: 0, high: 500 }, { band: "Mid", low: 500, high: 1500 }, { band: "High", low: 1500, high: 1e9 }]);
    const sm = new SemanticModel({
      ...m.def,
      tables: [...m.def.tables, seg],
      measures: [...(m.def.measures ?? []), { name: "Customers in band", expression: "COUNTROWS(FILTER(ALL(Customer[cust_id]), VAR s = [Sales] RETURN NOT ISBLANK(s) && s >= MIN(Segment[low]) && s < MAX(Segment[high])))" }],
    }, { today: 45473 });
    const bands = (filter = "") => Object.fromEntries(sm.query(`EVALUATE SUMMARIZECOLUMNS(Segment[band], ${filter}"n", [Customers in band])`)[0].rows.map((x) => [x[0], x[1]]));
    expect(bands()).toEqual({ Low: 3, Mid: 2, High: 2 });
    // Only technology products: C004 is High, C001 and C003 are Mid, C002 is Low.
    expect(bands('TREATAS({"Technology"}, Product[category]), ')).toEqual({ Low: 1, Mid: 2, High: 1 });
  }, { level: "L1" });
  ok("P08.S113", "Events in progress: orders open on 2024-03-05 (ordered 03-03, shipped 03-08) → 1", () => {
    const pm = withMeasures({ "Open on": "COUNTROWS(FILTER(Orders, Orders[order_date] <= DATE(2024, 3, 5) && Orders[ship_date] >= DATE(2024, 3, 5)))" });
    expect(pm.scalar("[Open on]")).toBe(1);
    expect(pm.query("EVALUATE SELECTCOLUMNS(FILTER(Orders, Orders[order_date] <= DATE(2024, 3, 5) && Orders[ship_date] >= DATE(2024, 3, 5)), \"id\", Orders[order_id])")[0].rows).toEqual([["O1005"]]);
  });
  ok("P08.S114", "Funnel conversion: sessions at each stage, the step rate and the overall rate", () => {
    const events = tableFromRows("Events", [
      ...Array.from({ length: 10 }, (_, i) => ({ session: `s${i}`, stage: "Visit" })),
      ...Array.from({ length: 8 }, (_, i) => ({ session: `s${i}`, stage: "View product" })),
      ...Array.from({ length: 5 }, (_, i) => ({ session: `s${i}`, stage: "Add to cart" })),
      ...Array.from({ length: 3 }, (_, i) => ({ session: `s${i}`, stage: "Checkout" })),
      ...Array.from({ length: 2 }, (_, i) => ({ session: `s${i}`, stage: "Purchase" })),
    ]);
    const stages = tableFromRows("Stage", ["Visit", "View product", "Add to cart", "Checkout", "Purchase"].map((s, i) => ({ stage: s, step: i + 1 })));
    const fm = new SemanticModel({
      tables: [events, stages],
      relationships: [{ many: { table: "Events", column: "stage" }, one: { table: "Stage", column: "stage" } }],
      measures: [
        { name: "Sessions", expression: "DISTINCTCOUNT(Events[session])" },
        { name: "Step rate", expression: "DIVIDE([Sessions], CALCULATE([Sessions], OFFSET(-1, ALLSELECTED(Stage[stage], Stage[step]), ORDERBY(Stage[step]))))" },
        { name: "Overall rate", expression: "DIVIDE([Sessions], CALCULATE([Sessions], INDEX(1, ALLSELECTED(Stage[stage], Stage[step]), ORDERBY(Stage[step]))))" },
      ],
    });
    const r = fm.query('EVALUATE SUMMARIZECOLUMNS(Stage[step], Stage[stage], "n", [Sessions], "step", [Step rate], "overall", [Overall rate]) ORDER BY Stage[step]')[0].rows;
    expect(r.map((x) => [x[1], x[2], x[3], x[4]])).toEqual([["Visit", 10, null, 1], ["View product", 8, 0.8, 0.8], ["Add to cart", 5, 0.625, 0.5], ["Checkout", 3, 0.6, 0.3], ["Purchase", 2, 2 / 3, 0.2]]);
  }, { level: "L1" });
  ok("P08.S116", "Currency conversion with the as-of rate: O1006 200 EUR × 1.08 = 216 USD (GOLD-13)", async () => {
    const fx = (await import("./harness/engine")).frameOf;
    const { tableFromFrame } = await import("../../lib/model/fromFrames");
    const rates = tableFromFrame("FX", await fx(engine, t.fx_rates));
    const cm = new SemanticModel({
      ...m.def,
      tables: [...m.def.tables, rates],
      calculatedColumns: [
        ...(m.def.calculatedColumns ?? []),
        { table: "Orders", name: "Currency", expression: 'IF(RELATED(Store[country]) IN {"France", "Germany"}, "EUR", "USD")' },
        { table: "Orders", name: "Rate", expression: 'IF(Orders[Currency] = "USD", 1, LOOKUPVALUE(FX[eur_usd], FX[rate_date], MAXX(FILTER(FX, FX[rate_date] <= Orders[order_date]), FX[rate_date])))' },
        { table: "Orders", name: "Sales USD", expression: "Orders[qty] * Orders[unit_price] * (1 - Orders[discount]) * Orders[Rate]" },
      ],
    }, { today: 45473 });
    expect(cm.diagnostics).toEqual([]);
    const r = Object.fromEntries(cm.query('EVALUATE SELECTCOLUMNS(Orders, "id", Orders[order_id], "rate", Orders[Rate], "usd", Orders[Sales USD])')[0].rows.map((x) => [x[0], [x[1], x[2]]]));
    expect(r.O1006).toEqual([1.08, 216]);
    expect(r.O1001).toEqual([1, 1200]);
    near(cm.scalar("SUM(Orders[Sales USD])"), 6315 - 200 + 216, MONEY);
  });
  ok("P08.S117", "Allocation: East's Q1 target of 3000 split over the categories by their share of sales", () => {
    const pm = withMeasures({ "Allocated target": "[Target] * DIVIDE([Sales], CALCULATE([Sales], ALLSELECTED(Product[category])))" });
    const r = pm.query('EVALUATE SUMMARIZECOLUMNS(Region[region], Quarters[Year-Quarter], Product[category], FILTER(ALL(Region[region]), Region[region] = "East"), FILTER(ALL(Quarters[Year-Quarter]), Quarters[Year-Quarter] = "2024-Q1"), "a", [Allocated target])')[0].rows;
    const alloc = Object.fromEntries(r.map((x) => [x[2], x[3]]));
    near(alloc.Technology, (3000 * 3480) / 3530, 1e-9);
    near(alloc.Furniture, (3000 * 50) / 3530, 1e-9);
    near(Object.values(alloc).reduce((a: number, b) => a + (b as number), 0), 3000, 1e-9);
  });
  ok("P08.S118", "Statistical process control: the mean and the 3-sigma limits of monthly sales", () => {
    const pm = withMeasures({
      "Mean line": `CALCULATE(AVERAGEX(VALUES('Date'[Year-Month]), [Sales]), ALL('Date'), ${MONTHS_SEL})`,
      "Sigma": `CALCULATE(STDEVX.P(VALUES('Date'[Year-Month]), [Sales]), ALL('Date'), ${MONTHS_SEL})`,
      UCL: "[Mean line] + 3 * [Sigma]",
      LCL: "[Mean line] - 3 * [Sigma]",
    });
    const monthly = [1740, 250, 2480, 250, 1225, 370];
    const mean = monthly.reduce((a, b) => a + b, 0) / 6;
    const sigma = Math.sqrt(monthly.reduce((a, b) => a + (b - mean) ** 2, 0) / 6);
    near(pm.scalar("[Mean line]"), mean, 1e-9);
    near(pm.scalar("[Sigma]"), sigma, 1e-9);
    near(pm.scalar("[UCL]"), mean + 3 * sigma, 1e-9);
    near(pm.scalar("[LCL]"), mean - 3 * sigma, 1e-9);
    // No month is outside the limits.
    expect(monthly.every((x) => x < mean + 3 * sigma && x > mean - 3 * sigma)).toBe(true);
  });
  ok("P08.S119", "Time to event: days to the second order, with the customers who have not had one yet kept as censored (Kaplan–Meier)", async () => {
    const orders = rows("EVALUATE SELECTCOLUMNS(Orders, \"c\", Orders[cust_id], \"d\", Orders[order_date])").map((x) => [x.c as string, parseDate(x.d as string) ?? (x.d as number)]);
    const asOf = parseDate("2024-06-30") as number;
    const byCustomer = new Map<string, number[]>();
    for (const [c, d] of orders as [string, number][]) byCustomer.set(c, [...(byCustomer.get(c) ?? []), d].sort((a, b) => a - b));
    const customers = [...byCustomer.entries()].map(([c, ds]) => ({ c, t: ds.length > 1 ? ds[1] - ds[0] : asOf - ds[0], e: ds.length > 1 }));
    const frame = { rowCount: customers.length, columns: [{ name: "days", type: "float64" as const, values: customers.map((x) => x.t) }, { name: "second_order", type: "boolean" as const, values: customers.map((x) => x.e) }] };
    const km = (await runOnFrame(frame, [step("kaplan-meier", { durationColumn: ["days"], eventColumn: ["second_order"], groupColumn: [] })])).df;
    const at = (name: string) => km.columns.find((c) => c.name === name)!.values;
    expect(at("time")).toEqual([33, 40, 82, 99, 101, 103, 104].filter((x) => customers.some((c) => c.t === x)));
    // 7 customers; the survival falls to 5/6 at day 40, 5/8 at day 99, 5/16 at day 103 and 0 at day 104.
    const survival = Object.fromEntries((at("time") as number[]).map((tm, i) => [tm, at("survival")[i] as number]));
    near(survival[40], 5 / 6, 1e-12);
    near(survival[99], (5 / 6) * (3 / 4), 1e-12);
    near(survival[103], (5 / 6) * (3 / 4) * (1 / 2), 1e-12);
    near(survival[104], 0, 1e-12);
    near((at("std_error") as number[])[(at("time") as number[]).indexOf(40)], (5 / 6) * Math.sqrt(1 / (6 * 5)), 1e-12);
    expect(at("at_risk")[1]).toBe(6);
  }, { level: "L1" });
  ok("P08.S120", "Sessionization: a gap of more than 30 minutes between a user's events starts a new session", async () => {
    const events = { rowCount: 8, columns: [{ name: "user", type: "string" as const, values: ["u1", "u1", "u1", "u1", "u1", "u2", "u2", "u2"] }, { name: "minute", type: "float64" as const, values: [0, 10, 50, 55, 200, 5, 20, 100] }] };
    const out = (await runOnFrame(events, [step("sessionize", { userColumns: ["user"], timeColumn: ["minute"], gap: 30, unit: "minutes", sessionColumn: "session" })])).df;
    const col = (n: string) => out.columns.find((c) => c.name === n)!.values;
    expect(col("session")).toEqual([1, 1, 2, 2, 3, 1, 1, 2]);
    expect(col("event_in_session")).toEqual([1, 2, 1, 2, 1, 1, 2, 1]);
    expect(col("minutes_since_previous")).toEqual([null, 10, 40, 5, 145, null, 15, 80]);
    // The same through DAX on a table: a session starts where the gap before is above the limit, and the session number counts the starts so far.
    const evt = tableFromRows("Events", events.columns[0].values.map((u, i) => ({ user: u as string, minute: events.columns[1].values[i] as number })));
    const sm = new SemanticModel({
      tables: [evt],
      relationships: [],
      calculatedColumns: [
        { table: "Events", name: "Starts", expression: "VAR before = CALCULATE(MAX(Events[minute]), FILTER(ALL(Events), Events[user] = EARLIER(Events[user]) && Events[minute] < EARLIER(Events[minute]))) RETURN IF(ISBLANK(before) || Events[minute] - before > 30, 1, 0)" },
        { table: "Events", name: "Session", expression: "SUMX(FILTER(ALL(Events), Events[user] = EARLIER(Events[user]) && Events[minute] <= EARLIER(Events[minute])), Events[Starts])" },
      ],
    });
    expect(sm.diagnostics).toEqual([]);
    expect(sm.query("EVALUATE SELECTCOLUMNS(Events, \"s\", Events[Session])")[0].rows.map((r) => r[0])).toEqual([1, 1, 2, 2, 3, 1, 1, 2]);
  });
});
