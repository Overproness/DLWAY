// P08 on the semantic model: table-calculation addressing, Excel's "Show values as", visual calculations, DAX window functions, level-of-detail patterns, time intelligence and business patterns (GOLD-05…GOLD-19).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { miniModel } from "./harness/model";
import { gap, near, ok, MONEY, RATIO } from "./harness/parity";
import { SemanticModel } from "../../lib/model/semantic";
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
});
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
