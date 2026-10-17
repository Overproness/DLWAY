// P14 — Spreadsheet-grid features. DLWAY's grid is a data grid (a virtual table of a dataset: select, copy, paste, edit a cell, sort, filter, pin columns, a status bar of the selection), not a worksheet of cells that hold formulas, so what
// a worksheet does with cell references, names, spills, fills and protection is listed as missing. What the tool does in the places Excel users look for it — filter and sort a table, the status bar, a calculated column, a PivotTable (the matrix
// visual), conditional formatting, validation rules, number formats — is run on GlobalMart Mini and held to the golden numbers.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { values } from "./harness/golden";
import { runOnFrame, step } from "./harness/recipe";
import { audited, near, ok, MONEY, RATIO, outOfScope } from "./harness/parity";
import { renderChart } from "./harness/chartRender";
import { asMap, calculated, calculatedField, card, chart, chartResult, condition, dataset, dimension, handSum, measure, recordsOf, round, total, widget, type Scene } from "./harness/dashboardScene";
import { dataFrameSource } from "../../components/studio/grid/adapters/dataFrameSource";
import { navigate, selectionStats, parseClipboardText, toClipboardText } from "../../components/studio/grid/selection";
import { checkConstraints } from "../../lib/dataHub/schema/constraints";
import { cellDisplay, formatCellStyled, formatCellValue, type ColumnFormatSpec } from "../../lib/ml/preprocessing/columnFormat";
import { formatSpecFromParams } from "../../lib/ml/preprocessing/transforms/structural/formatColumn";
import * as XLSX from "xlsx";
import { readSheet } from "../../lib/dataHub/parse/importWorkbook";
import { continueSeries } from "../../lib/dataHub/series/fillSeries";
import { criterionTest, parseCriteria } from "../../lib/dataHub/series/criteria";
import { hasWildcard, wildcardSource } from "../../lib/ml/preprocessing/wildcard";
import { consolidateValues } from "../../lib/ml/preprocessing/transforms/combine/consolidate";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { compileSteps } from "../../lib/dataHub/transform/compileSql";
import { formatCell } from "../../components/studio/grid/DataGrid";
import { SPECIAL_KINDS, findSpecialCells, fitsColumn, gridShortcut, nextSpecialCell, pasteSpecialBlock, quickAnalysis, type PasteSpecialOptions } from "../../components/studio/grid/special";
import { quickChartWidget, withQuickChart } from "../../components/studio/grid/quickChart";
import { transformGridMenu } from "../../components/studio/datahub/transform/gridMenu";
import { addRowsEdit, autoSumEdit, columnsByRow, reorderColumnsEdit, repeatLastStepEdit } from "../../lib/dataHub/transform/columnActions";
import { planPaste } from "../../components/studio/grid/special";
import { withNewRow } from "../../components/studio/grid/growSource";
import { BLANK, applyGridView, loadViews, saveViews, slicerPredicates, slicerValues, withSavedView, type GridView } from "../../components/studio/grid/views";
import { changeLog, changeLogCsv } from "../../lib/dataHub/transform/changeLog";
import { aggName, aggOptionsFor, aggregateCells } from "../../components/studio/dashboard/aggFns";
import type { AggFn, Field, FieldGrouping } from "../../components/studio/dashboard/types";
import { miniModel } from "./harness/model";
import { SemanticModel } from "../../lib/model/semantic";
import { modelPivot, splitReference } from "../../components/studio/dashboard/modelPivot";
import { rowKey } from "../../components/studio/dashboard/matrixRows";
import { pivotWidget, readableGrain, recommendPivots, type PivotFieldInput } from "../../components/studio/dashboard/recommendedPivots";
import { contrastRatio, inspectDashboard, readingOrderOf } from "../../components/studio/dashboard/inspect";
import { addThread, badgeFor, commentsAsText, deleteMessage, editMessage, emptyComments, knownPeople, mentionsIn, moveCellComments, openThreads, reply, sameTarget, setResolved, threadsOn, unknownMentions, type CommentStore } from "../../lib/collab/comments";
import { printTable } from "../../lib/export/printTable";
import { textWidth } from "../../lib/export/pdf";
import { TABLE_FORMATS, writeTable } from "../../lib/export/formats";
import { readPdf } from "./harness/pdf";
import { strFromU8, unzipSync } from "fflate";
import { insertAfter, pagesPerValue, valuesToSplitBy } from "../../components/studio/dashboard/pagesPerValue";
import type { DashboardPage, FilterCondition } from "../../components/studio/dashboard/types";
import { MATRIX_STYLES, matrixStyleOf } from "../../components/studio/dashboard/matrixStyles";
import { chartFromPivot } from "../../components/studio/dashboard/interactions";
import { copyFormat, pasteFormat } from "../../components/studio/dashboard/formatPainter";
import { DEFAULT_MARKS } from "../../components/studio/dashboard/types";
import { checkItem, type CalculatedItem } from "../../components/studio/dashboard/calculatedItems";
import { binLabel, describeGrouping, grainLabel, groupedFieldId, groupedValue, parseGroupedFieldId } from "../../components/studio/dashboard/fieldGrouping";
import { evaluateCellRules, describeRule, moveRule, orderByStyle, type CellRule } from "../../components/studio/dashboard/cellRules";
import { checkEntry, columnChoices, decideEntry, dependentMapFromTable, describeEntry, entryChoices, entryRulesFromConstraints, inputMessageFor, type EntryRule } from "../../lib/dataHub/schema/entryRules";
import { stepTitle } from "../../lib/dataHub/transform/stepNames";
import { createSession, addStep as addSessionStep, updateStepParams as updateSessionStep } from "../../lib/dataHub/transform/session";
import type { PipelineStep } from "../../lib/ml/preprocessing/types";
import { RELATIVE_RANGES, relativeRange, type RelativeRange } from "../../lib/ml/preprocessing/transforms/row/filterDates";
import { evalNode, parseExpression } from "../../components/studio/dashboard/calculatedFields";
import { showValuesAs, vizFromRows } from "../../lib/model/tableCalc";
import type { ChartDataRow } from "../../components/studio/dashboard/chartGenerators/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { CellValue, DataFrame } from "../../lib/ml/preprocessing/types";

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
  outOfScope("P14.S001", "A1 and R1C1 reference styles", "Spreadsheet addressing by design: the grid is a view of a dataset's typed columns, so cells have no A1/R1C1 addresses; a formula names columns ([sales]) and is worked out for every row.");
  outOfScope("P14.S002", "Relative, absolute and mixed cell references, F4 cycling", "Spreadsheet addressing by design: a formula is written once per column and applies to every row, so there are no relative, absolute or mixed cell references to cycle with F4.");
  outOfScope("P14.S003", "Cross-sheet and cross-workbook references, 3-D references", "Spreadsheet addressing by design: tables are combined by joins and appends (P05), not by cell references between sheets or workbooks; there are no sheet-to-sheet or 3-D references.");
  ok("P14.S004", "Names: DEFINE VAT = 0.2; names a value and DEFINE Net = [sales] - [profit]; names a formula, a name can use the ones above it, a parameter of a definition hides a name of the same spelling, a column in brackets is never taken for a name, and the SQL and pandas views read the same formula", async () => {
    expect(evaluate("DEFINE VAT = 0.2; 100 * VAT")).toBe(20);
    expect(evaluate("DEFINE VAT = 0.2; DEFINE Gross = 1 + VAT; ROUND(100 * Gross, 2)")).toBe(120);
    expect(evaluate("DEFINE vat = 0.2; 100 * VAT")).toBe(20); // names are not case sensitive
    expect(evaluate("DEFINE x = 5; DEFINE f(x) = x + 1; f(10) + x")).toBe(16); // inside f, x is its parameter
    expect(evaluate('DEFINE Site = "Berlin"; Site & " office"')).toBe("Berlin office");
    // on the columns of a table: every row is worked out with the name in the formula of a Custom column
    const sales = enriched.df.columns.find((c) => c.name === "sales")!.values.map(Number);
    const profit = enriched.df.columns.find((c) => c.name === "profit")!.values.map(Number);
    const out = await runOnFrame(enriched.df, [step("derive-column", { outputName: "net", formulaExpression: "DEFINE Rate = 0.1; DEFINE Net = [sales] * (1 - Rate); ROUND(Net, 2)" })]);
    values(out.df, "net").forEach((v, i) => near(v, Math.round(sales[i] * 0.9 * 100) / 100, 0.0001, `row ${i + 1}`));
    const margin = await runOnFrame(enriched.df, [step("derive-column", { outputName: "m", formulaExpression: "DEFINE Gross = [sales] - [profit]; Gross" })]);
    values(margin.df, "m").forEach((v, i) => near(v, sales[i] - profit[i], 1e-9, `row ${i + 1}`));
    // a column written in brackets stays a column, even when a name is spelt the same
    const tiny = { rowCount: 1, columns: [{ name: "rate", type: "float64" as const, values: [7] }] };
    expect(values((await runOnFrame(tiny, [step("derive-column", { outputName: "o", formulaExpression: "DEFINE rate = 2; [rate] * rate" })])).df, "o")).toEqual([14]);
    // the SQL and Python views read it too, since the name is put in place when the formula is read
    const { formulaToSql } = await import("../../lib/formula/sql");
    const { formulaToPandas } = await import("../../lib/formula/pandas");
    const sql = formulaToSql("DEFINE VAT = 0.2; [qty] * VAT", { qty: { kind: "number", floating: true } });
    expect(sql.ok).toBe(true);
    expect(sql.ok && sql.sql).toContain("0.2");
    expect(formulaToPandas("DEFINE VAT = 0.2; [qty] * VAT").ok).toBe(true);
  });
  audited("P14.S005", "A dataset is a named table of typed columns that other steps refer to by column name — the table side of structured references; [@qty] and [#Totals] forms do not exist", [{ file: "lib/dataHub/types.ts" }], { level: "L1" });
  outOfScope("P14.S006", "Dynamic arrays: =UNIQUE(...) spilling seven customers, the # spill reference", "Spreadsheet behaviour by design: a formula gives one value per row and nothing spills into neighbouring cells; the distinct customers are a Remove duplicates step or a Group by.");
  outOfScope("P14.S007", "Automatic / manual calculation, F9, iterative calculation of circular references", "Spreadsheet behaviour by design: there is no workbook-wide recalculation model to switch to manual; a formula is worked out when its step runs, and a circular reference is reported as an error instead of iterated.");
  outOfScope("P14.S008", "Volatile functions and their recalculation rules (NOW, RAND, OFFSET, INDIRECT)", "Spreadsheet behaviour by design: no cell recalculation rules to be volatile under; NOW, TODAY and RANDBETWEEN are read once when a step runs, and OFFSET and INDIRECT need cell addresses.");
  outOfScope("P14.S012", "Legacy array formulas (Ctrl+Shift+Enter)", "Legacy Excel construct: array formulas (Ctrl+Shift+Enter) need cell ranges; the column-wise formula language already works on whole columns.");
  outOfScope("P14.S013", "External links: edit and break links", "Spreadsheet behaviour by design: data comes in through imports and connections (P01) that can be refreshed, not through links from a cell to another workbook.");

  ok("P14.S010", "Floating point as Excel does it: 0.1 + 0.2 = 0.3 is TRUE (numbers that differ only in the last bits of a double are equal), neither is greater than the other, a real difference still shows, and the sum itself keeps its digits", () => {
    expect(evaluate("0.1 + 0.2 = 0.3")).toBe(true);
    expect(evaluate("0.1 + 0.2 <> 0.3")).toBe(false);
    expect(evaluate("AND(0.1 + 0.2 > 0.3, 0.1 + 0.2 < 0.3)")).toBe(false);
    expect(evaluate("AND(0.1 + 0.2 <= 0.3, 0.1 + 0.2 >= 0.3)")).toBe(true);
    expect(evaluate("1.0000001 = 1")).toBe(false);
    expect(evaluate("1/3*3 = 1")).toBe(true);
    expect(evaluate("0.1 + 0.2")).toBe(0.30000000000000004);
    expect(evaluate("ROUND(0.1 + 0.2, 2) = 0.3")).toBe(true);
  });
  ok("P14.S011", "Date serials count from 1899-12-30 as Excel's modern dates do: 2024-01-05 is 45296, the first of March 1900 is 61, and the serial turns back to the date", () => {
    expect(evaluate("DATESERIAL(DATE(2024, 1, 5))")).toBe(45296);
    expect(evaluate("DATESERIAL(DATE(1900, 3, 1))")).toBe(61);
    expect(evaluate("DATEFROMSERIAL(45296)")).toBe("2024-01-05");
    expect(evaluate("DATEFROMSERIAL(61)")).toBe("1900-03-01");
  }, { level: "L1" });
  ok("P14.S011b", "The 1900 leap-year bug and the 1904 date system: with the system \"excel\" serial 60 is the day that never was (1900-02-29), 59 is 1900-02-28 and 61 is 1900-03-01; with \"1904\" serial 0 is 1904-01-01; a workbook saved in the 1904 system is read in it — the same cell is a date 1,462 days later in the 1900 system", () => {
    expect(evaluate('DATEFROMSERIAL(60, "excel")')).toBe("1900-02-29");
    expect(evaluate('DATEFROMSERIAL(59, "excel")')).toBe("1900-02-28");
    expect(evaluate('DATEFROMSERIAL(61, "excel")')).toBe("1900-03-01");
    expect(evaluate('DATEFROMSERIAL(1, "excel")')).toBe("1900-01-01");
    expect(evaluate('DATESERIAL(DATE(1900, 2, 28), "excel")')).toBe(59);
    expect(evaluate('DATESERIAL("1900-02-29", "excel")')).toBe(60);
    expect(evaluate('DATESERIAL(DATE(1900, 3, 1), "excel")')).toBe(61);
    // after the bug the two agree, and the default is the plain count (59 and 60 are both 1900-02-28 there)
    expect(evaluate('DATESERIAL(DATE(2024, 1, 5), "excel")')).toBe(45296);
    expect(evaluate("DATEFROMSERIAL(60)")).toBe("1900-02-28");
    // the 1904 system counts from 1904-01-01: 1,462 days fewer for the same date
    expect(evaluate('DATEFROMSERIAL(0, "1904")')).toBe("1904-01-01");
    expect(evaluate('DATESERIAL(DATE(2024, 1, 5), "1904")')).toBe(45296 - 1462);
    expect(evaluate('DATEFROMSERIAL(45296 - 1462, "1904")')).toBe("2024-01-05");
    expect(evaluate('DATEFROMSERIAL(-1, "1904")')).toBeNull();
    // a workbook that says it uses the 1904 system is read in it
    const book = (date1904: boolean) => {
      const ws = XLSX.utils.aoa_to_sheet([["day"], [1]]);
      ws["A2"].z = "yyyy-mm-dd";
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "S");
      wb.Workbook = { WBProps: { date1904 } };
      return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    };
    expect(readSheet(book(false)).df.columns[0].values).toEqual(["1900-01-01"]);
    expect(readSheet(book(true)).df.columns[0].values).toEqual(["1904-01-02"]);
  });
});

describe("P14 Stage B — editing productivity", () => {
  ok("P14.S020", "Autofill series: numbers by the step of the seed, a growth trend, dates by day, weekday, week, month or year (31 January goes on to 29 February), the months and weekdays by name round again, text that ends in a number counting on, your own lists, and the Fill series step that does it down a column", async () => {
    expect(continueSeries([1, 2], 3)).toEqual([3, 4, 5]);
    expect(continueSeries([10], 2)).toEqual([11, 12]);
    expect(continueSeries([10], 2, { step: 5 })).toEqual([15, 20]);
    expect(continueSeries([100, 200, 300], 2)).toEqual([400, 500]);
    expect(continueSeries([5, 3], 2)).toEqual([1, -1]);
    expect(continueSeries([2, 4], 3, { kind: "growth" })).toEqual([8, 16, 32]);
    expect(continueSeries([1, 2, 4], 1, { kind: "growth", step: 3 })).toEqual([12]);
    // dates
    expect(continueSeries(["2024-01-01", "2024-01-02"], 2)).toEqual(["2024-01-03", "2024-01-04"]);
    expect(continueSeries(["2024-01-01", "2024-01-08"], 2)).toEqual(["2024-01-15", "2024-01-22"]);
    expect(continueSeries(["2024-01-01", "2024-02-01"], 2)).toEqual(["2024-03-01", "2024-04-01"]);
    expect(continueSeries(["2023-01-15", "2024-01-15"], 1)).toEqual(["2025-01-15"]);
    expect(continueSeries(["2024-01-31"], 3, { unit: "month" })).toEqual(["2024-02-29", "2024-03-31", "2024-04-30"]);
    expect(continueSeries(["2024-03-01"], 3, { unit: "weekday" })).toEqual(["2024-03-04", "2024-03-05", "2024-03-06"]); // a Friday
    expect(continueSeries(["2024-03-04"], 1, { unit: "year" })).toEqual(["2025-03-04"]);
    expect(continueSeries(["2024-03-04 09:30"], 1, { unit: "day" })).toEqual(["2024-03-05 09:30"]);
    // names that go round
    expect(continueSeries(["Jan"], 3)).toEqual(["Feb", "Mar", "Apr"]);
    expect(continueSeries(["November"], 3)).toEqual(["December", "January", "February"]);
    expect(continueSeries(["Mon", "Tue"], 6)).toEqual(["Wed", "Thu", "Fri", "Sat", "Sun", "Mon"]);
    expect(continueSeries(["mar", "may"], 2)).toEqual(["jul", "sep"]);
    expect(continueSeries(["JAN"], 1)).toEqual(["FEB"]);
    expect(continueSeries(["Medium"], 3, { lists: [["Low", "Medium", "High"]] })).toEqual(["High", "Low", "Medium"]);
    // text that ends in a number
    expect(continueSeries(["Item 8"], 2)).toEqual(["Item 9", "Item 10"]);
    expect(continueSeries(["A-007"], 2)).toEqual(["A-008", "A-009"]);
    expect(continueSeries(["Q1"], 2)).toEqual(["Q2", "Q3"]);
    expect(continueSeries(["Row 2", "Row 4"], 2)).toEqual(["Row 6", "Row 8"]);
    // anything else is repeated
    expect(continueSeries(["North", "South"], 3)).toEqual(["North", "South", "North"]);
    expect(continueSeries([], 2)).toEqual([null, null]);
    expect(continueSeries(["x"], 2, { kind: "copy" })).toEqual(["x", "x"]);
    // the step: a column with a seed at the top and empty cells below
    const frame = (values: CellValue[], type: "string" | "float64" | "int64" = "string") => ({ rowCount: values.length, columns: [{ name: "c", type, values }] });
    const numbers = (await runOnFrame(frame([1, 2, null, null, null], "int64"), [step("fill-series", { column: "c", seedRows: 2 })])).df;
    expect(numbers.columns[0].values).toEqual([1, 2, 3, 4, 5]);
    const months = (await runOnFrame(frame(["2024-01-01", "2024-02-01", null, null]), [step("fill-series", { column: "c", seedRows: 2 })])).df;
    expect(months.columns[0].values).toEqual(["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01"]);
    const names = (await runOnFrame(frame(["Jan", null, null]), [step("fill-series", { column: "c", seedRows: 1 })])).df;
    expect(names.columns[0].values).toEqual(["Jan", "Feb", "Mar"]);
    // a cell that has a value is kept unless asked to be replaced
    const kept = (await runOnFrame(frame([1, 2, 99, null], "int64"), [step("fill-series", { column: "c", seedRows: 2 })])).df;
    expect(kept.columns[0].values).toEqual([1, 2, 99, 4]);
    const replaced = (await runOnFrame(frame([1, 2, 99, null], "int64"), [step("fill-series", { column: "c", seedRows: 2, overwrite: true })])).df;
    expect(replaced.columns[0].values).toEqual([1, 2, 3, 4]);
    const weekdays = (await runOnFrame(frame(["2024-03-01", null, null]), [step("fill-series", { column: "c", seedRows: 1, unit: "weekday" })])).df;
    expect(weekdays.columns[0].values).toEqual(["2024-03-01", "2024-03-04", "2024-03-05"]);
    const mine = (await runOnFrame(frame(["Low", null, null, null]), [step("fill-series", { column: "c", seedRows: 1, lists: "Low, Medium, High" })])).df;
    expect(mine.columns[0].values).toEqual(["Low", "Medium", "High", "Low"]);
    expect(getTransform("fill-series")!.validateParams?.({ column: "" } as never)).toBe("Choose the column to fill.");
  });
ok("P14.S021", "Flash Fill: a pattern learned from examples (Column from examples in the Add column tab)", async () => {
  const { synthesizeFromExamples } = await import("../../lib/dataHub/transform/fromExamples");
  const people = [{ first: "Ada", last: "Lovelace", email: "ada.lovelace@example.com" }, { first: "alan", last: "TURING", email: "alan.turing@maths.org" }, { first: "Grace", last: "Hopper", email: "grace@navy.mil" }, { first: "Katherine", last: "Johnson", email: "k.johnson@nasa.gov" }];
  const columns = ["first", "last", "email"] as const;
  const frame = { rowCount: people.length, columns: columns.map((name) => ({ name, type: "string" as const, values: people.map((p) => p[name]) })) };
  // Two rows typed beside the table are enough to work out the rule…
  const full = synthesizeFromExamples({ columns: ["first", "last"], rows: people, examples: [{ row: 0, output: "Ada Lovelace" }, { row: 2, output: "Grace Hopper" }] });
  expect(full.ok).toBe(true);
  if (!full.ok) return;
  expect(full.formula).toBe('CONCAT([first], " ", [last])');
  // …and the rule is an ordinary formula: added as a Custom column it fills every row, the typed ones included.
  const filled = (async (df: DataFrame, s: ReturnType<typeof step>) => (await runOnFrame(df, [s])).df)(frame, step("derive-column", { outputName: "full name", formulaExpression: full.formula }));
  expect(values(await filled, "full name")).toEqual(["Ada Lovelace", "alan TURING", "Grace Hopper", "Katherine Johnson"]);
  // The part of an e-mail address after the @, from two typed rows.
  const domain = synthesizeFromExamples({ columns: ["email"], rows: people, examples: [{ row: 0, output: "example.com" }, { row: 1, output: "maths.org" }] });
  expect(domain.ok && domain.outputs).toEqual(["example.com", "maths.org", "navy.mil", "nasa.gov"]);
  // A rule that two examples cannot tell apart is not guessed: the tool says so.
  const unclear = synthesizeFromExamples({ columns: ["first"], rows: people, examples: [{ row: 0, output: "zzz" }] });
  expect(unclear.ok).toBe(false);
});

  ok("P14.S022", "Copy and paste between the grid and a spreadsheet: a block copies as tab-separated text with quotes around cells holding a tab, a line break or a quote, and pastes back to the same cells", () => {
    const block = [["O1001", 'a "quoted" note', "two\nlines"], ["O1002", "tab\there", "1200"]];
    const text = toClipboardText(block);
    expect(text.split("\n")).toHaveLength(3); // the quoted cell keeps its own line break
    expect(parseClipboardText(text)).toEqual(block);
    expect(parseClipboardText("a\tb\r\nc\td\r\n")).toEqual([["a", "b"], ["c", "d"]]);
  });
  ok("P14.S022b", "Paste special: a copied block pasted turned (rows to columns), skipping its blanks, or combined with the cells it lands on — added, subtracted, multiplied or divided — and offered in the grid's right-click menu; formats, formulas, paste link and column widths have no place in a grid of values", () => {
    const clip = [["1", "2"], ["3", "4"], ["5", "6"]];
    const here = [[10, 20], [30, 40], [50, 60]];
    const existing = (r: number, c: number): CellValue | undefined => here[r]?.[c];
    expect(pasteSpecialBlock(clip, existing).cells).toEqual(clip);
    expect(pasteSpecialBlock(clip, existing, { transpose: true }).cells).toEqual([["1", "3", "5"], ["2", "4", "6"]]);
    expect(pasteSpecialBlock([["a", ""], ["", "d"]], existing, { skipBlanks: true })).toEqual({ cells: [["a", null], [null, "d"]], unchanged: 2 });
    expect(pasteSpecialBlock([["a", ""], ["", "d"]], existing).cells).toEqual([["a", ""], ["", "d"]]); // without it, blanks are pasted
    expect(pasteSpecialBlock(clip, existing, { operation: "add" }).cells).toEqual([["11", "22"], ["33", "44"], ["55", "66"]]);
    expect(pasteSpecialBlock(clip, existing, { operation: "subtract" }).cells).toEqual([["9", "18"], ["27", "36"], ["45", "54"]]);
    expect(pasteSpecialBlock(clip, existing, { operation: "multiply" }).cells).toEqual([["10", "40"], ["90", "160"], ["250", "360"]]);
    expect(pasteSpecialBlock(clip, existing, { operation: "divide" }).cells).toEqual([["10", "10"], ["10", "10"], ["10", "10"]]);
    // a division by 0 gives an empty cell, text is left as it was, and a rounding slip does not show
    expect(pasteSpecialBlock([["0", "x"]], (r, c) => [8, 8][c], { operation: "divide" })).toEqual({ cells: [["", null]], unchanged: 1 });
    expect(pasteSpecialBlock([["0.2"]], () => 0.1, { operation: "add" }).cells).toEqual([["0.3"]]);
    expect(pasteSpecialBlock([["5"]], () => "text", { operation: "add" }).cells).toEqual([[null]]);
    // turned and combined: each cell meets the cell it lands on
    expect(pasteSpecialBlock([["1", "2", "3"]], (r, c) => [100, 200, 300][r], { transpose: true, operation: "add" }).cells).toEqual([["101"], ["202"], ["303"]]);
    // the right-click menu offers them to the surface, which reads the clipboard
    const seen: PasteSpecialOptions[] = [];
    const range = { r0: 1, r1: 1, c0: 0, c1: 0 };
    const col = { key: "sales", label: "sales", type: "float64" as const };
    const items = transformGridMenu({ kind: "cell", row: 1, column: col, value: 5, range, columns: [col] }, { steps: [], df: enriched.df, atEnd: true, applyEdit: () => {}, startRename: () => {}, pasteSpecial: (_at, options) => void seen.push(options) });
    const pasteItems = items.filter((i) => i.submenu === "Paste special");
    expect(pasteItems.map((i) => i.label)).toEqual(["Values, turned (rows to columns)", "Values, skipping blanks", "Add to the cells", "Subtract from the cells", "Multiply the cells", "Divide the cells"]);
    pasteItems.forEach((i) => i.run());
    expect(seen).toEqual([{ transpose: true }, { skipBlanks: true }, { operation: "add" }, { operation: "subtract" }, { operation: "multiply" }, { operation: "divide" }]);
    expect(transformGridMenu({ kind: "cell", row: 1, column: col, value: 5, range, columns: [col] }, { steps: [], df: enriched.df, atEnd: true, applyEdit: () => {}, startRename: () => {} }).some((i) => i.submenu === "Paste special")).toBe(false);
  }, { level: "L1" });

  ok("P14.S023", "Find and replace in a column: match case, whole cell or part of a cell", async () => {
    const frame = { rowCount: 4, columns: [{ name: "country", type: "string" as const, values: ["US", "us", "USA", "United Kingdom"] }] };
    const whole = (await runOnFrame(frame, [step("find-replace", { columns: ["country"], find: "us", replaceWith: "United States", matchCase: false, wholeCell: true })])).df;
    expect(whole.columns[0].values).toEqual(["United States", "United States", "USA", "United Kingdom"]);
    const caseSensitive = (await runOnFrame(frame, [step("find-replace", { columns: ["country"], find: "us", replaceWith: "X", matchCase: true, wholeCell: true })])).df;
    expect(caseSensitive.columns[0].values).toEqual(["US", "X", "USA", "United Kingdom"]);
  }, { level: "L1" });
  ok("P14.S023b", "Find and replace with wildcards: J*n finds Jon and Joan, ? is one character, ~* is a star, a whole-cell match, and every column — numbers and dates too — when no column is chosen; searching formulas, comments and formats has no place in a table of values", async () => {
    const frame = { rowCount: 5, columns: [
      { name: "name", type: "string" as const, values: ["Jon", "Joan", "Jan", "J*n", "Mr Jones"] },
      { name: "code", type: "string" as const, values: ["A-1", "A-22", "B-3", "A-4", "C-5"] },
      { name: "qty", type: "int64" as const, values: [10, 25, 30, 100, 7] },
    ] };
    const run = async (params: Record<string, unknown>) => (await runOnFrame(frame, [step("find-replace", params)])).df;
    expect((await run({ columns: ["name"], find: "J*n", replaceWith: "X", wildcards: true, wholeCell: true })).columns[0].values).toEqual(["X", "X", "X", "X", "Mr Jones"]);
    expect((await run({ columns: ["name"], find: "J?n", replaceWith: "X", wildcards: true, wholeCell: true })).columns[0].values).toEqual(["X", "Joan", "X", "X", "Mr Jones"]);
    expect((await run({ columns: ["name"], find: "J~*n", replaceWith: "X", wildcards: true, wholeCell: true })).columns[0].values).toEqual(["Jon", "Joan", "Jan", "X", "Mr Jones"]);
    expect((await run({ columns: ["name"], find: "J*n", replaceWith: "X", wildcards: false })).columns[0].values).toEqual(["Jon", "Joan", "Jan", "X", "Mr Jones"]);
    // part of a cell: the matched text is replaced
    expect((await run({ columns: ["code"], find: "A-*", replaceWith: "Z", wildcards: true })).columns[1].values).toEqual(["Z", "Z", "B-3", "Z", "C-5"]);
    expect((await run({ columns: ["code"], find: "?-2?", replaceWith: "Z", wildcards: true })).columns[1].values).toEqual(["A-1", "Z", "B-3", "A-4", "C-5"]);
    // capitals matter only when asked
    expect((await run({ columns: ["name"], find: "j*n", replaceWith: "X", wildcards: true, wholeCell: true, matchCase: true })).columns[0].values).toEqual(["Jon", "Joan", "Jan", "J*n", "Mr Jones"]);
    // no column chosen: the text columns, or every column when asked
    const text = await run({ find: "*0*", replaceWith: "zero", wildcards: true, wholeCell: true });
    expect(text.columns[2].values).toEqual([10, 25, 30, 100, 7]);
    const every = await run({ find: "*0", replaceWith: "9", wildcards: true, wholeCell: true, everyColumn: true });
    expect(every.columns[2].values).toEqual([9, 25, 9, 9, 7]);
    expect(every.columns[1].values).toEqual(["A-1", "A-22", "B-3", "A-4", "C-5"]);
    // the SQL and pandas views leave a wildcard search to the app, so they are never wrong
    expect(compileSteps([step("find-replace", { columns: ["name"], find: "J*", replaceWith: "X", wildcards: true })], "t").sql).toBeNull();
    expect(wildcardSource("a*b?c~*")).toBe("a[\\s\\S]*b[\\s\\S]c\\*");
    expect(hasWildcard("plain")).toBe(false);
    expect(hasWildcard("p*n")).toBe(true);
  });
  ok("P14.S024", "Go To Special: the blank cells of the orders (found by counting them here), the cells that hold typed values, the cells of a calculated column, the cells that do not fit their column, the cells of columns that are not hidden, and the row and column differences against the first cell — each in reading order, and the next one after the one selected", () => {
    const df = enriched.df;
    const blanks = findSpecialCells(df, "blanks");
    let counted = 0;
    df.columns.forEach((c) => c.values.forEach((v) => { if (v === null || v === "" || (typeof v === "number" && Number.isNaN(v))) counted++; }));
    expect(blanks).toHaveLength(counted);
    expect(counted).toBeGreaterThan(0);
    expect(blanks.some((cell) => df.columns[cell.col].name === "ship_date" && cell.row === 5)).toBe(true); // the order O1006 was never shipped
    expect(blanks.every((cell, i) => i === 0 || cell.row > blanks[i - 1].row || (cell.row === blanks[i - 1].row && cell.col > blanks[i - 1].col))).toBe(true);
    expect(findSpecialCells(df, "constants")).toHaveLength(df.rowCount * df.columns.length - counted);
    const calculated = findSpecialCells(df, "calculated", { calculatedColumns: new Set(["sales"]) });
    expect(calculated).toHaveLength(12);
    expect(new Set(calculated.map((c) => df.columns[c.col].name))).toEqual(new Set(["sales"]));
    expect(findSpecialCells(df, "constants", { calculatedColumns: new Set(["sales"]) })).toHaveLength(df.rowCount * df.columns.length - counted - 12);
    // inside a selection only
    const inside = findSpecialCells(df, "blanks", { within: { r0: 0, r1: 5, c0: columnOf("ship_date"), c1: columnOf("ship_date") } });
    expect(inside).toEqual([{ row: 5, col: columnOf("ship_date") }]);
    // cells that do not fit their column
    const odd = { rowCount: 3, columns: [{ name: "n", type: "float64" as const, values: [1, "abc", NaN] as CellValue[] }, { name: "d", type: "datetime" as const, values: ["2024-01-05", "not a date", null] as CellValue[] }, { name: "i", type: "int64" as const, values: [1, "2.5", "7"] as CellValue[] }] };
    expect(findSpecialCells(odd, "errors")).toEqual([{ row: 1, col: 0 }, { row: 1, col: 1 }, { row: 1, col: 2 }]); // abc, not a date, 2.5 in a whole-number column; NaN and empty cells are missing, not wrong
    expect(fitsColumn("12", "int64")).toBe(true);
    expect(fitsColumn(" ", "float64")).toBe(false); // a space is text, not an empty cell
    // visible cells: not in hidden columns
    expect(findSpecialCells(odd, "visible", { hiddenColumns: new Set(["d"]) })).toHaveLength(6);
    // differences against the first column of the selection (rows) or the first row (columns)
    const grid = { rowCount: 3, columns: [{ name: "a", type: "string" as const, values: ["x", "y", "z"] }, { name: "b", type: "string" as const, values: ["x", "q", "z"] }, { name: "c", type: "string" as const, values: ["w", "y", "z"] }] };
    expect(findSpecialCells(grid, "rowDifferences")).toEqual([{ row: 0, col: 2 }, { row: 1, col: 1 }]);
    expect(findSpecialCells(grid, "columnDifferences")).toEqual([{ row: 1, col: 0 }, { row: 1, col: 1 }, { row: 1, col: 2 }, { row: 2, col: 0 }, { row: 2, col: 1 }, { row: 2, col: 2 }]);
    // the next cell after the selected one, going round
    expect(nextSpecialCell(blanks, null)).toEqual(blanks[0]);
    expect(nextSpecialCell(blanks, blanks[0])).toEqual(blanks[1]);
    expect(nextSpecialCell(blanks, blanks[blanks.length - 1])).toEqual(blanks[0]);
    expect(nextSpecialCell([], { row: 0, col: 0 })).toBeNull();
    // the right-click menu offers each kind
    const range = { r0: 0, r1: 0, c0: 0, c1: 0 };
    const col = { key: "region", label: "region", type: "string" as const };
    const asked: string[] = [];
    const items = transformGridMenu({ kind: "cell", row: 0, column: col, value: "East", range, columns: [col] }, { steps: [], df, atEnd: true, applyEdit: () => {}, startRename: () => {}, goToSpecial: (k) => void asked.push(k) });
    const go = items.filter((i) => i.submenu === "Go to special");
    expect(go).toHaveLength(SPECIAL_KINDS.length);
    go.forEach((i) => i.run());
    expect(asked).toEqual(SPECIAL_KINDS.map((k) => k.id));
  });
  outOfScope("P14.S025", "Insert and delete cells with shift, hide and unhide, group and outline", "Spreadsheet behaviour by design: there are no free cells to insert or delete with a shift, and no row outline; rows and columns are added, removed and hidden by Transform steps.");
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
  ok("P14.S029b", "Sort by cell colour or icon, left to right, by a custom list: the rows whose cells a rule coloured, or gave an icon, come first and the rest keep their order; the columns can be sorted left to right by the values of one row; a custom list sorts by the order you give (Low, Medium, High)", async () => {
    const sales = [100, 600, 3000, 40, 900];
    const styles = evaluateCellRules([{ id: "r", kind: "greater", value: 500, style: { background: "red" } }, { id: "i", kind: "iconSet", icons: { set: "arrows3" } }], { columns: [{ name: "sales", values: sales }] });
    expect(orderByStyle(styles, 0, { background: "red" })).toEqual([1, 2, 4, 0, 3]);
    expect(orderByStyle(styles, 0, { glyph: "▲" })).toEqual([2, 0, 1, 3, 4]);
    expect(orderByStyle(styles, 0, { background: "green" })).toEqual([0, 1, 2, 3, 4]);
    // left to right: the columns of the table by the values one row holds
    const df = { columns: [{ name: "b", type: "float64", values: [3, 9] }, { name: "a", type: "float64", values: [1, 8] }, { name: "c", type: "float64", values: [2, 7] }, { name: "gap", type: "float64", values: [null, 5] }] };
    expect(columnsByRow(df, 0, "asc")).toEqual(["a", "c", "b", "gap"]);
    expect(columnsByRow(df, 0, "desc")).toEqual(["b", "c", "a", "gap"]);
    expect(columnsByRow(df, 1, "asc")).toEqual(["gap", "c", "a", "b"]);
    const text = { columns: [{ name: "x", values: ["pear"] }, { name: "y", values: ["Apple"] }, { name: "z", values: [10] }] };
    expect(columnsByRow(text, 0, "asc")).toEqual(["z", "y", "x"]); // numbers before text
    expect(reorderColumnsEdit([], ["a", "b"])).toEqual({ kind: "add", transformId: "reorder-columns", params: { orderedColumns: ["a", "b"] } });
    const range = { r0: 0, r1: 0, c0: 0, c1: 0 };
    const col = { key: "region", label: "region", type: "string" as const };
    const applied: unknown[] = [];
    const menu = transformGridMenu({ kind: "cell", row: 0, column: col, value: "East", range, columns: [col] }, { steps: [], df: enriched.df, atEnd: true, applyEdit: (e) => void applied.push(e), startRename: () => {} });
    menu.filter((i) => i.submenu === "Sort left to right").forEach((i) => i.run());
    expect(applied).toHaveLength(2);
    expect((applied[0] as { params: { orderedColumns: string[] } }).params.orderedColumns).toHaveLength(enriched.df.columns.length);
    // a custom list sorts by the order given
    const levels = { rowCount: 5, columns: [{ name: "level", type: "string" as const, values: ["High", "Low", "Medium", "Low", "High"] }] };
    const sorted = (await runOnFrame(levels, [step("sort-rows", { columns: [{ column: "level", direction: "asc", order: ["Low", "Medium", "High"] }] })])).df;
    expect(sorted.columns[0].values).toEqual(["Low", "Low", "Medium", "High", "High"]);
  }, { level: "L1" });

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
  ok("P14.S030b", "AutoFilter beyond equals: Top 10 (the top 3 by Sales add to 4630), above average, the date filters named by their meaning — this week, last month, this quarter, year to date — and the search box (Region contains 'a'); filtering by cell colour has no place in a table whose cells carry none", async () => {
    const keep = async (conditions: object[]) => (await runOnFrame(enriched.df, [step("filter-rows", { conditions, logic: "AND", action: "keep" })])).df;
    const sales = (df: DataFrame) => (df.columns.find((c) => c.name === "sales")!.values as number[]).reduce((a, b) => a + b, 0);
    const top = await keep([{ column: "sales", operator: "top_n", value: "3" }]);
    expect(top.rowCount).toBe(3);
    expect(sales(top)).toBe(2280 + 1200 + 1150);
    const mean = 6315 / 12;
    const above = await keep([{ column: "sales", operator: "above_average" }]);
    expect(above.rowCount).toBe(dataset.records.filter((r) => Number(r.sales) > mean).length);
    expect((await keep([{ column: "sales", operator: "below_average" }])).rowCount).toBe(dataset.records.filter((r) => Number(r.sales) < mean).length);
    expect(sales(await keep([{ column: "sales", operator: "bottom_n", value: "2" }]))).toBe(50 + 75);
    // the date filters, named by their meaning and counted from a day
    const day = (iso: string) => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)), date: Number(iso.slice(8, 10)) });
    const range = (id: RelativeRange, today: string) => relativeRange(id, day(today));
    expect(range("this-week", "2024-03-14")).toEqual({ from: "2024-03-11", to: "2024-03-17" });
    expect(range("last-week", "2024-03-14")).toEqual({ from: "2024-03-04", to: "2024-03-10" });
    expect(range("next-week", "2024-03-14")).toEqual({ from: "2024-03-18", to: "2024-03-24" });
    expect(range("this-month", "2024-03-14")).toEqual({ from: "2024-03-01", to: "2024-03-31" });
    expect(range("last-month", "2024-03-14")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(range("next-month", "2024-12-14")).toEqual({ from: "2025-01-01", to: "2025-01-31" });
    expect(range("this-quarter", "2024-05-20")).toEqual({ from: "2024-04-01", to: "2024-06-30" });
    expect(range("last-quarter", "2024-02-15")).toEqual({ from: "2023-10-01", to: "2023-12-31" });
    expect(range("next-quarter", "2024-11-15")).toEqual({ from: "2025-01-01", to: "2025-03-31" });
    expect(range("year-to-date", "2024-03-14")).toEqual({ from: "2024-01-01", to: "2024-03-14" });
    expect(range("tomorrow", "2024-02-28")).toEqual({ from: "2024-02-29", to: "2024-02-29" });
    expect(range("next-year", "2024-03-14")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(RELATIVE_RANGES.map((r) => r.id)).toEqual(expect.arrayContaining(["this-week", "last-quarter", "year-to-date"]));
    // a range is a filter: the first quarter of 2024 holds the first six orders, which sold 4470
    const q1 = range("this-quarter", "2024-02-15");
    const inQuarter = await keep([{ column: "order_date", operator: "date_between", value: q1.from, valueTo: q1.to }]);
    expect(inQuarter.rowCount).toBe(6);
    expect(sales(inQuarter)).toBe(4470);
    const april = range("last-month", "2024-05-20");
    expect((await keep([{ column: "order_date", operator: "date_between", value: april.from, valueTo: april.to }])).rowCount).toBe(2);
    // the search box
    const withA = await keep([{ column: "region", operator: "contains", value: "a" }]);
    expect(withA.rowCount).toBe(dataset.records.filter((r) => String(r.region).toLowerCase().includes("a")).length);
  }, { level: "L1" });
  ok("P14.S031", "Advanced Filter with a criteria table: each line is an alternative and the conditions on a line all hold — region = East; sales > 1000 or region = Asia — with wildcards, empty and not-empty tests, unique records only, and only the columns asked for as the copy", async () => {
    const frame = { rowCount: 6, columns: [
      { name: "region", type: "string" as const, values: ["East", "East", "Asia", "West", "East", "Asia"] },
      { name: "customer", type: "string" as const, values: ["Alice", "Bob", "Chen", "Diana", "Alice", "Chen"] },
      { name: "sales", type: "float64" as const, values: [1500, 400, 700, null, 1500, 700] },
    ] };
    const kept = async (criteria: string, extra: Record<string, unknown> = {}) => (await runOnFrame(frame, [step("advanced-filter", { criteria, ...extra })])).df;
    expect((await kept("region = East; sales > 1000")).columns[1].values).toEqual(["Alice", "Alice"]);
    expect((await kept("region = East; sales > 1000\nregion = Asia")).columns[1].values).toEqual(["Alice", "Chen", "Alice", "Chen"]);
    expect((await kept("customer = *a*")).columns[1].values).toEqual(["Alice", "Diana", "Alice"]);
    expect((await kept("customer = ?ob")).columns[1].values).toEqual(["Bob"]);
    expect((await kept("sales >= 700; sales <= 1500")).columns[2].values).toEqual([1500, 700, 1500, 700]);
    expect((await kept("sales =")).columns[1].values).toEqual(["Diana"]);
    expect((await kept("sales <>")).rowCount).toBe(5);
    expect((await kept("region <> East")).columns[1].values).toEqual(["Chen", "Diana", "Chen"]);
    expect((await kept("REGION = east")).rowCount).toBe(3); // columns and text without regard to capitals
    // unique records only, and the copy that keeps some columns
    expect((await kept("region = East\nregion = Asia", { uniqueOnly: true })).rowCount).toBe(3);
    const copy = await kept("region = East", { uniqueOnly: true, keepColumns: ["customer", "sales"] });
    expect(copy.columns.map((c) => c.name)).toEqual(["customer", "sales"]);
    expect(copy.columns[0].values).toEqual(["Alice", "Bob"]);
    // what is wrong is said
    const bad = getTransform("advanced-filter")!.transform(frame, { criteria: "planet = Mars" }, {});
    expect(bad.assertionPassed).toBe(false);
    expect(bad.diagnostics).toEqual(["There is no column called “planet”."]);
    expect(parseCriteria("planet = Mars", ["region"]).errors).toEqual(["There is no column called “planet”."]);
    expect(parseCriteria("nonsense", ["region"]).errors[0]).toContain("is not a condition");
    expect(getTransform("advanced-filter")!.validateParams?.({ criteria: " " } as never)).toBe("Write at least one line of criteria, like region = East.");
    // the criteria are the ones a spreadsheet reads: a number or text to equal, or an operator in front
    expect(criterionTest(">5")(6)).toBe(true);
    expect(criterionTest(">5")("abc")).toBe(false);
    expect(criterionTest("2024-01-31")("2024-01-31")).toBe(true);
    expect(criterionTest("<>x")("X")).toBe(false);
  });

  ok("P14.S032", "Subtotals: Sales per Ship mode — Express 1035 and Standard 5280 — add up to the grand total 6315", () => {
    const rows = chart(widget("w", "matrix", { columns: [dimension("ship_mode")], rows: [measure("sales")] }));
    expect(asMap(rows, "sales")).toEqual({ Express: 1035, Standard: 5280 });
    expect(card(measure("sales"))).toBe(6315);
  }, { level: "L1" });
  ok("P14.S033", "Consolidate by position or by category across sheets: three regional tables of sales added up into one — the same cell of each, or the same row label — with a sum, average, count, minimum, maximum, product, standard deviation or variance, and a count of the tables each label was in", async () => {
    const sheet = (rows: [string, number | null, number | null][]) => ({ rowCount: rows.length, columns: [
      { name: "item", type: "string" as const, values: rows.map((r) => r[0]) },
      { name: "q1", type: "float64" as const, values: rows.map((r) => r[1]) },
      { name: "q2", type: "float64" as const, values: rows.map((r) => r[2]) },
    ] });
    const east = sheet([["Chairs", 10, 20], ["Desks", 30, 40]]);
    const west = sheet([["Chairs", 1, 2], ["Lamps", 5, null]]);
    const asia = sheet([["Desks", 100, 200], ["Chairs", 1000, 2000]]);
    const run = async (params: Record<string, unknown>, tables = [west, asia]) => (await runOnFrame(east, [step("consolidate", params, { id: "c" })], { secondary: { c: tables } })).df;
    const byLabel = await run({ by: "category", fn: "sum" });
    expect(byLabel.columns[0].values).toEqual(["Chairs", "Desks", "Lamps"]);
    expect(byLabel.columns[1].values).toEqual([1011, 130, 5]); // q1: 10 + 1 + 1000, 30 + 100, 5
    expect(byLabel.columns[2].values).toEqual([2022, 240, null]); // q2: Lamps has an empty cell, which stays empty
    // by position: the first row of each table with the first row of the others, whatever its label
    const byPosition = await run({ by: "position", fn: "sum" });
    expect(byPosition.columns[0].values).toEqual(["Chairs", "Desks"]);
    expect(byPosition.columns[1].values).toEqual([10 + 1 + 100, 30 + 5 + 1000]);
    // the other functions
    expect((await run({ by: "category", fn: "average" })).columns[1].values).toEqual([1011 / 3, 65, 5]);
    expect((await run({ by: "category", fn: "count" })).columns[1].values).toEqual([3, 2, 1]);
    expect((await run({ by: "category", fn: "min" })).columns[1].values).toEqual([1, 30, 5]);
    expect((await run({ by: "category", fn: "max" })).columns[1].values).toEqual([1000, 100, 5]);
    expect((await run({ by: "category", fn: "product" })).columns[1].values).toEqual([10 * 1 * 1000, 3000, 5]);
    const spread = (await run({ by: "category", fn: "stdev" })).columns[1].values as (number | null)[];
    expect(spread[1]).toBeCloseTo(Math.sqrt(((30 - 65) ** 2 + (100 - 65) ** 2) / 1), 9);
    expect(spread[2]).toBeNull(); // one value has no spread
    expect((await run({ by: "category", fn: "var" })).columns[1].values[1]).toBeCloseTo(((30 - 65) ** 2 + (100 - 65) ** 2) / 1, 9);
    // how many of the tables a label was in
    expect((await run({ by: "category", fn: "sum", sourceColumnName: "tables" })).columns[3].values).toEqual([3, 2, 1]);
    // columns in another order are matched by their headers, or by position
    const reordered = { rowCount: 1, columns: [{ name: "item", type: "string" as const, values: ["Chairs"] }, { name: "q2", type: "float64" as const, values: [7] }, { name: "q1", type: "float64" as const, values: [3] }] };
    expect((await run({ by: "category", fn: "sum" }, [reordered])).columns[1].values).toEqual([13, 30]);
    expect((await run({ by: "category", fn: "sum", byHeader: false }, [reordered])).columns[1].values).toEqual([17, 30]);
    expect(consolidateValues([], "count")).toBe(0);
    expect(consolidateValues([], "sum")).toBeNull();
  });

  ok("P14.S034", "The status bar of a selection: Sales of the 12 order lines — count 12, sum 6315, average 526.25, min 50, max 2280", () => {
    const stats = selectionStats(enriched.df.columns[columnOf("sales")].values as CellValue[], numberOf);
    expect(stats).toMatchObject({ count: 12, numbers: 12, min: 50, max: 2280 });
    near((stats as { sum: number }).sum, 6315, MONEY);
    near((stats as { average: number }).average, 526.25, MONEY);
    // text cells are counted, not added; a column of text has a count only
    expect(selectionStats(["a", "b", null], numberOf)).toEqual({ count: 2, numbers: 0 });
  });
  ok("P14.S035", "Quick Analysis of a selection: Sales, Cost and Profit of the 12 order lines by Region give the totals (Sales 6315), the formatting worth trying (data bars, colour scale, above average, top 10%), the charts that suit it (columns by Region; a scatter of the first two numbers) and, with three columns of numbers, a trend line per row", () => {
    const pick = (names: string[]): DataFrame => ({ rowCount: 12, columns: names.map((n) => enriched.df.columns[columnOf(n)]) });
    const frame = pick(["region", "sales", "cost", "profit"]);
    const analysis = quickAnalysis(frame, { r0: 0, r1: 11, c0: 0, c1: 3 });
    expect(analysis.numeric).toEqual(["sales", "cost", "profit"]);
    const sales = analysis.totals.find((t) => t.column === "sales")!;
    expect(sales).toMatchObject({ count: 12, sum: 6315, min: 50, max: 2280 });
    near(sales.average, 526.25, MONEY);
    expect(analysis.totals.find((t) => t.column === "profit")!.sum).toBe(handSum("profit"));
    expect(analysis.formatting.map((f) => f.id)).toEqual(["data-bars", "color-scale", "above-average", "top-10"]);
    expect(analysis.charts.map((c) => c.id)).toEqual(["column", "scatter"]);
    expect(analysis.charts[0]).toMatchObject({ chartType: "column", dimension: "region", measures: ["sales", "cost", "profit"] });
    expect(analysis.charts[1].measures).toEqual(["sales", "cost"]);
    expect(analysis.sparklines).toBe(true);
    // a part of the selection: only the rows chosen are totalled
    expect(quickAnalysis(frame, { r0: 0, r1: 1, c0: 1, c1: 1 }).totals[0]).toMatchObject({ count: 2, sum: 1200 + 540 });
    // dates make a line, one column of numbers a histogram, text alone nothing to total
    expect(quickAnalysis(pick(["order_date", "sales"]), { r0: 0, r1: 11, c0: 0, c1: 1 }).charts[0].chartType).toBe("line");
    expect(quickAnalysis(pick(["sales"]), { r0: 0, r1: 11, c0: 0, c1: 0 }).charts.map((c) => c.id)).toEqual(["histogram"]);
    const text = quickAnalysis(pick(["region"]), { r0: 0, r1: 11, c0: 0, c1: 0 });
    expect(text.totals).toEqual([]);
    expect(text.formatting).toEqual([]);
    expect(text.charts).toEqual([]);
    // a chart suggestion becomes a visual of the dashboard, added to the page that is open
    let n = 0;
    const widget = quickChartWidget(analysis.charts[0], "d1", { x: 20, y: 20 }, () => `w${++n}`);
    expect(widget.chartType).toBe("column");
    expect(widget.shelves.columns.map((f) => f.id)).toEqual(["region"]);
    expect(widget.shelves.rows.map((f) => f.id)).toEqual(["sales", "cost", "profit"]);
    expect(asMap(chart(widget), "sales")).toEqual({ East: 3900, West: 640, Asia: 1500, Europe: 200, Unknown: 75 });
    const doc = withQuickChart(null, widget);
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0].widgets.map((w) => w.id)).toEqual(["w1"]);
    const again = withQuickChart(doc, { ...widget, id: "w2" });
    expect(again.pages[0].widgets.map((w) => w.id)).toEqual(["w1", "w2"]);
    expect(again.pages[0].widgets[1].y).toBeGreaterThan(again.pages[0].widgets[0].y);
    // the right-click menu offers it for a block of cells, not for one cell
    const col = { key: "sales", label: "sales", type: "float64" as const };
    const ctx = { steps: [], df: enriched.df, atEnd: true, applyEdit: () => {}, startRename: () => {}, quickAnalysis: () => {} };
    expect(transformGridMenu({ kind: "cell", row: 0, column: col, value: 1, range: { r0: 0, r1: 4, c0: 0, c1: 0 }, columns: [col] }, ctx).some((i) => i.id === "quick-analysis")).toBe(true);
    expect(transformGridMenu({ kind: "cell", row: 0, column: col, value: 1, range: { r0: 0, r1: 0, c0: 0, c1: 0 }, columns: [col] }, ctx).some((i) => i.id === "quick-analysis")).toBe(false);
  }, { level: "L1" });

  ok("P14.S036", "Number formats on a column: 3200000 as 3.2M, −1234.5 as (1,234.50) in currency, 0.3428 as 34.3%, a date as 5 Jan 2024, and a true / false as Yes / No", () => {
    expect(formatCellValue(3_200_000, { kind: "number", units: "M", decimalPlaces: 1 })).toBe("3.2M");
    expect(formatCellValue(-1234.5, { kind: "currency", negativeStyle: "parentheses" })).toBe("($1,234.50)");
    expect(formatCellValue(0.3428, { kind: "percentage", decimalPlaces: 1 })).toBe("34.3%");
    expect(formatCellValue("2024-01-05", { kind: "date", dateFormat: "D MMM YYYY" })).toBe("5 Jan 2024");
    expect(formatCellValue(true, { kind: "boolean" })).toBe("Yes");
    // the number underneath is not changed: sorting, filtering and copying use the real value
    expect(formatCellValue("", { kind: "number" })).toBe("");
  });
  ok("P14.S036b", "Colour and condition sections in a number format: #,##0.00;[Red]-#,##0.00 draws a negative in red, [>=1000]0.0,\"K\";0 writes 2,500 as 2.5K, [Blue][>100]0;[Red][<=100]0 colours by size, 0.0% , \"Total: \"0, 000 and a fourth section for text — the grid draws the colour; merging, orientation, borders and cell styles are not part of a data grid", () => {
    const styled = (value: CellValue, pattern: string) => formatCellStyled(value, { kind: "number", pattern });
    expect(styled(1234.5, "#,##0.00")).toEqual({ text: "1,234.50" });
    expect(styled(-1234.5, "#,##0.00")).toEqual({ text: "-1,234.50" });
    expect(styled(1234.5, "#,##0.00;[Red]-#,##0.00")).toEqual({ text: "1,234.50", color: undefined });
    expect(styled(-1234.5, "#,##0.00;[Red]-#,##0.00")).toEqual({ text: "-1,234.50", color: "#dc2626" });
    expect(styled(2500, '[>=1000]0.0,"K";0').text).toBe("2.5K");
    expect(styled(450, '[>=1000]0.0,"K";0').text).toBe("450");
    expect(styled(150, "[Blue][>100]0;[Red][<=100]0")).toEqual({ text: "150", color: "#2563eb" });
    expect(styled(50, "[Blue][>100]0;[Red][<=100]0")).toEqual({ text: "50", color: "#dc2626" });
    expect(styled(0.256, "0.0%").text).toBe("25.6%");
    expect(styled(7, "000").text).toBe("007");
    expect(styled(12, '"Total: "0').text).toBe("Total: 12");
    expect(styled(1234567, '#,##0,"K"').text).toBe("1,235K");
    expect(styled(2500000, '0.0,,"M"').text).toBe("2.5M");
    expect(styled(1.5, "#.##").text).toBe("1.5");
    expect(styled(0.5, "#.00").text).toBe(".50");
    expect(styled(0, '0;-0;"zero"').text).toBe("zero");
    expect(styled(-3, '0;(0);"zero"').text).toBe("(3)");
    expect(styled(1234.5, "#,##0.00_);(#,##0.00)").text).toBe("1,234.50 ");
    expect(styled(-1234.5, "#,##0.00_);(#,##0.00)").text).toBe("(1,234.50)");
    // text takes the fourth section, or the one that holds @
    expect(styled("abc", '0;0;0;"text: "@').text).toBe("text: abc");
    expect(styled("abc", '@" units"').text).toBe("abc units");
    expect(styled("abc", "0.00").text).toBe("abc");
    // the pattern overrides the kind, and an empty cell stays empty
    expect(formatCellValue(5, { kind: "currency", pattern: "0.00" })).toBe("5.00");
    expect(formatCellValue(null, { kind: "number", pattern: "0.00" })).toBe("");
    expect(formatCellStyled(-5, { kind: "number", pattern: "[Red]0;[Red]-0" }).color).toBe("#dc2626");
    // the data grid draws the colour of the section
    expect(formatCell(-5, { kind: "number", pattern: "[Red][<0]0;0" })).toEqual({ text: "-5", color: "#dc2626", invalid: false });
    expect(formatCell(7, { kind: "number", pattern: "[Red][<0]0;0" })).toEqual({ text: "7", color: undefined, invalid: false });
  }, { level: "L1" });
  ok("P14.S037", "Notes and threaded comments on cells with @mentions: a note on O1005's sales (one text, no replies), a comment thread on the same cell with replies, a mention of Ben (and of \"Ana Ruiz\", the longest name that fits), resolve and reopen, edit and delete, and the comments follow the row when it is named by its id", () => {
    let n = 0;
    const newId = () => `id${++n}`;
    const cell = { kind: "cell" as const, dataset: "orders", column: "sales", row: "O1005" };
    let store: CommentStore = { ...emptyComments(), people: ["Ben", "Ana", "Ana Ruiz"] };
    // a note: one text, by one person; a second note on the same cell is refused
    store = addThread(store, { target: cell, author: "Cy", text: "Why is this 2280? @Ben", style: "note" }, 1000, newId);
    expect(store.threads[0]).toMatchObject({ style: "note", messages: [{ author: "Cy", mentions: ["Ben"], at: 1000 }] });
    expect(() => addThread(store, { target: cell, author: "Cy", text: "another", style: "note" }, 1001, newId)).toThrow(/already has a note/);
    expect(() => reply(store, store.threads[0].id, "Ben", "because", 1002, newId)).toThrow(/no replies/);
    expect(() => setResolved(store, store.threads[0].id, "Ben", 1003)).toThrow(/cannot be resolved/);
    expect(() => addThread(store, { target: cell, author: "Cy", text: "   " }, 1004, newId)).toThrow(/needs some text/);
    // a thread on the same cell: replies, mentions, resolve
    store = addThread(store, { target: cell, author: "Ben", text: "Checking with @Ana Ruiz and @ana" }, 2000, newId);
    const thread = store.threads[1];
    expect(thread.messages[0].mentions).toEqual(["Ana Ruiz", "Ana"]); // the longest name that fits wins, in the order they are written
    store = reply(store, thread.id, "Ana Ruiz", "It is the laptop order, correct. @Ben", 3000, newId);
    expect(store.threads[1].messages.map((m) => m.author)).toEqual(["Ben", "Ana Ruiz"]);
    store = setResolved(store, thread.id, "Ben", 4000);
    expect(store.threads[1]).toMatchObject({ resolvedAt: 4000, resolvedBy: "Ben" });
    expect(openThreads(store).map((t) => t.id)).toEqual([]);
    store = reply(store, thread.id, "Cy", "Thanks — one more thing", 5000, newId); // a reply reopens it
    expect(store.threads[1].resolvedAt).toBeUndefined();
    expect(openThreads(store)).toHaveLength(1);
    store = setResolved(store, thread.id, "Cy", 6000);
    store = setResolved(store, thread.id, null, 6500); // reopened by hand
    expect(store.threads[1].resolvedAt).toBeUndefined();
    // what a cell shows: a note, one open thread, three comments in all
    expect(badgeFor(store, cell)).toEqual({ open: 1, comments: 4, note: true });
    expect(badgeFor(store, { ...cell, row: "O1001" })).toEqual({ open: 0, comments: 0, note: false });
    expect(threadsOn(store, cell)).toHaveLength(2);
    expect(sameTarget(cell, { ...cell })).toBe(true);
    expect(sameTarget(cell, { ...cell, column: "qty" })).toBe(false);
    // people: those listed and everyone who wrote
    expect(knownPeople(store)).toEqual(["Ana", "Ana Ruiz", "Ben", "Cy"]);
    // mentions: not case sensitive, an email address is not one, a word that only starts like a name is not one
    expect(mentionsIn("hi @BEN!", ["Ben"])).toEqual(["Ben"]);
    expect(mentionsIn("write to ben@example.com", ["Ben"])).toEqual([]);
    expect(mentionsIn("@Benjamin is not Ben", ["Ben"])).toEqual([]);
    expect(unknownMentions("@Ben and @Zed", ["Ben"])).toEqual(["Zed"]);
    // edit changes the mentions; delete removes one comment, and the last one removes the thread
    store = editMessage(store, thread.id, thread.messages[0].id, "No need to ask @Ana", 7000);
    expect(store.threads[1].messages[0]).toMatchObject({ mentions: ["Ana"], editedAt: 7000 });
    store = deleteMessage(store, thread.id, thread.messages[0].id);
    expect(store.threads[1].messages).toHaveLength(2);
    store = deleteMessage(deleteMessage(store, thread.id, store.threads[1].messages[0].id), thread.id, store.threads[1].messages[1].id);
    expect(store.threads.map((t) => t.style)).toEqual(["note"]);
    expect(() => reply(store, "gone", "Cy", "hello", 1, newId)).toThrow(/gone/);
    // the cell of a row named by its id: sorting does not move the comment; a row that goes takes it away
    const moved = moveCellComments(store, "orders", new Map([["O1005", "O1005-b"]]));
    expect(moved.threads[0].target).toMatchObject({ row: "O1005-b" });
    expect(moveCellComments(store, "orders", new Map([["O1005", null]])).threads).toEqual([]);
    expect(moveCellComments(store, "returns", new Map([["O1005", null]])).threads).toHaveLength(1);
    // in the grid: the right-click menu has the item, and it opens the cell's comments
    const opened: unknown[] = [];
    const col = { key: "sales", label: "sales", type: "float64" as const };
    const menu = transformGridMenu({ kind: "cell", row: 4, column: col, value: 2280, range: { r0: 4, r1: 4, c0: 5, c1: 5 }, columns: [col] } as never, { steps: [], df: enriched.df, atEnd: true, applyEdit: () => {}, startRename: () => {}, comments: (at) => void opened.push(at) });
    menu.find((i) => i.id === "comments")!.run();
    expect(opened).toEqual([{ row: 4, columnKey: "sales" }]);
    expect(commentsAsText(store)).toContain("orders / sales / row O1005 | Cy |");
  });
  ok("P14.S038", "Links, pictures and check boxes in cells: a column set to show a link makes a web, mail or phone address clickable (with the words you choose), a picture column shows the image at an address, a true/false column shows a check box that edits the cell — and an address that is not safe (javascript:, a file, text with no scheme) stays as the text it is", async () => {
    const link: ColumnFormatSpec = { kind: "text", display: "link" };
    expect(cellDisplay("https://example.com/a?b=1", link)).toEqual({ kind: "link", href: "https://example.com/a?b=1", text: "https://example.com/a?b=1" });
    expect(cellDisplay("https://example.com/a", { ...link, linkLabel: "Open" })).toEqual({ kind: "link", href: "https://example.com/a", text: "Open" });
    expect(cellDisplay("mailto:ana@example.com", link)).toMatchObject({ kind: "link" });
    expect(cellDisplay("tel:+14155550100", link)).toMatchObject({ kind: "link" });
    for (const unsafe of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>alert(1)</script>", "file:///etc/passwd", "//evil.example/x", "example.com", "ftp://example.com"]) {
      expect(cellDisplay(unsafe, link), unsafe).toEqual({ kind: "text", text: unsafe });
    }
    // pictures: a web address, or an image written into the cell; never a page or a script
    const picture: ColumnFormatSpec = { kind: "text", display: "image" };
    expect(cellDisplay("https://cdn.example.com/img/logo.png?v=2#top", picture)).toEqual({ kind: "image", src: "https://cdn.example.com/img/logo.png?v=2#top", alt: "logo.png" });
    expect(cellDisplay("data:image/png;base64,iVBORw0KGgo=", picture)).toMatchObject({ kind: "image", alt: "image" });
    expect(cellDisplay("data:text/html;base64,PGh0bWw+", picture)).toMatchObject({ kind: "text" });
    expect(cellDisplay("javascript:alert(1)", picture)).toMatchObject({ kind: "text" });
    // check boxes: true/false and the usual words; anything else is text
    const box: ColumnFormatSpec = { kind: "boolean", booleanLabels: ["Yes", "No"], display: "checkbox" };
    expect(cellDisplay(true, box)).toEqual({ kind: "checkbox", checked: true, text: "Yes" });
    expect(cellDisplay("false", box)).toEqual({ kind: "checkbox", checked: false, text: "No" });
    expect(cellDisplay("yes", box)).toMatchObject({ kind: "checkbox", checked: true });
    expect(cellDisplay("maybe", box)).toMatchObject({ kind: "text" });
    // empty cells and columns without a display are the text they were
    expect(cellDisplay(null, link)).toEqual({ kind: "text", text: "" });
    expect(cellDisplay("  ", picture)).toEqual({ kind: "text", text: "" });
    expect(cellDisplay(42, undefined)).toEqual({ kind: "text", text: "42" });
    expect(cellDisplay(1234.5, { kind: "currency" })).toEqual({ kind: "text", text: formatCellValue(1234.5, { kind: "currency" }) });
    // set from the Format step; the values are not changed
    const frame = { rowCount: 3, columns: [
      { name: "site", type: "string" as const, values: ["https://a.example", "javascript:x", null] },
      { name: "paid", type: "boolean" as const, values: [true, false, null] },
    ] };
    const out = await runOnFrame(frame, [
      step("format-column", { column: "site", formatKind: "text", displayAs: "link", linkLabel: "Open" }),
      step("format-column", { column: "paid", formatKind: "boolean", displayAs: "checkbox", trueLabel: "Paid", falseLabel: "Open" }),
    ]);
    const formats = out.df.metadata?.columnFormats as Record<string, ColumnFormatSpec>;
    expect(formats.site).toEqual({ kind: "text", display: "link", linkLabel: "Open" });
    expect(formats.paid).toMatchObject({ kind: "boolean", display: "checkbox", booleanLabels: ["Paid", "Open"] });
    expect(values(out.df, "site")).toEqual(["https://a.example", "javascript:x", null]);
    expect(formatSpecFromParams({ formatKind: "text", displayAs: "image", imageHeight: 40 })).toEqual({ kind: "text", display: "image", imageHeight: 40 });
    expect(formatSpecFromParams({ formatKind: "text" })).toBeNull(); // plain text is no format
    expect(formatSpecFromParams({ formatKind: "text", displayAs: "text" })).toBeNull();
    expect(formatCell("https://a.example", formats.site).text).toBe("https://a.example"); // the text is still there for copying and sorting
  });
  outOfScope("P14.S039", "Spell check, thesaurus, translate", "Needs language services (dictionary, thesaurus, translation engine) that a browser tool cannot ship; the text inputs keep the browser's own spell check.");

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
  ok("P14.S040b", "Excel shortcuts the grid has: Ctrl+Shift+L opens a filter, Alt+= totals the column of the cell selected, F4 does the last step again, F2 edits the cell; Ctrl+T (a table) has no meaning where every dataset already is one", () => {
    expect(gridShortcut({ key: "L", ctrlKey: true, shiftKey: true })).toBe("filter");
    expect(gridShortcut({ key: "l", metaKey: true, shiftKey: true })).toBe("filter");
    expect(gridShortcut({ key: "l", ctrlKey: true })).toBeNull();
    expect(gridShortcut({ key: "=", altKey: true })).toBe("autosum");
    expect(gridShortcut({ key: "+", altKey: true })).toBe("autosum");
    expect(gridShortcut({ key: "=" })).toBeNull();
    expect(gridShortcut({ key: "F4" })).toBe("repeat");
    expect(gridShortcut({ key: "F4", ctrlKey: true })).toBeNull();
    expect(gridShortcut({ key: "F2" })).toBeNull(); // F2 is the grid's own (it edits the cell)
    // what they do, as step edits
    const sortStep = { id: "s1", transformId: "sort-rows", enabled: true, params: { columns: [{ column: "sales", direction: "desc" }] } } as never;
    expect(repeatLastStepEdit([sortStep])).toEqual({ kind: "add", transformId: "sort-rows", params: { columns: [{ column: "sales", direction: "desc" }] } });
    const off = { id: "s2", transformId: "filter-rows", enabled: false, params: {} } as never;
    expect(repeatLastStepEdit([sortStep, off])).toEqual({ kind: "add", transformId: "sort-rows", params: { columns: [{ column: "sales", direction: "desc" }] } });
    expect(repeatLastStepEdit([])).toBeNull();
    // a repeated step is a copy: changing one does not change the other
    const edit = repeatLastStepEdit([sortStep])!;
    (edit.params.columns as { direction: string }[])[0].direction = "asc";
    expect((sortStep as { params: { columns: { direction: string }[] } }).params.columns[0].direction).toBe("desc");
    expect(autoSumEdit("sales")).toEqual({ kind: "add", transformId: "derive-column", params: { outputName: "Total sales", formulaExpression: "SUM([sales])" } });
  }, { level: "L1" });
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
  ok("P14.S053", "A table that grows as rows are typed or pasted below it: an empty row waits under the last one, a value typed in it (or a block pasted from there on) adds rows — each an \"Added rows\" step that joins the one before it — and the columns it did not give a value for stay empty", async () => {
    const frame = { rowCount: 2, columns: [{ name: "region", type: "string" as const, values: ["East", "West"] }, { name: "sales", type: "float64" as const, values: [10, 20] }] };
    const grown = (await runOnFrame(frame, [step("add-rows", { rows: [{ values: { region: "Asia", sales: 5 } }, { values: { region: "Europe" } }] })])).df;
    expect(grown.rowCount).toBe(4);
    expect(grown.columns[0].values).toEqual(["East", "West", "Asia", "Europe"]);
    expect(grown.columns[1].values).toEqual([10, 20, 5, null]);
    expect(getTransform("add-rows")!.transform(frame, { rows: [{ values: { planet: "Mars" } }] } as never, {}).diagnostics).toEqual(["Added 1 row", "Skipped values for columns that are no longer there: planet"]);
    expect((await runOnFrame(frame, [step("add-rows", { rows: [] })])).df.rowCount).toBe(2);
    // a second row typed under the first joins the same step; one typed after another step gets a step of its own
    const first = addRowsEdit([], [{ values: { region: "Asia" } }]);
    expect(first).toMatchObject({ kind: "add", transformId: "add-rows" });
    const added = { id: "a", transformId: "add-rows", enabled: true, params: (first as { params: Record<string, unknown> }).params } as never;
    const second = addRowsEdit([added], [{ values: { region: "Europe" } }]);
    expect(second).toMatchObject({ kind: "update", stepId: "a" });
    expect(((second as unknown as { params: { rows: unknown[] } }).params.rows)).toHaveLength(2);
    const after = addRowsEdit([added, { id: "s", transformId: "sort-rows", enabled: true, params: {} } as never], [{ values: { region: "X" } }]);
    expect(after.kind).toBe("add");
    expect(stepTitle({ transformId: "add-rows", params: { rows: [1, 2] } })).toBe("Added 2 rows");
    // the grid draws the empty row below the last one, and only that one
    const source = withNewRow(dataFrameSource("t", frame));
    expect(source.totalRows).toBe(3);
    expect((await source.getPage(0, 10)).rows).toEqual([["East", 10], ["West", 20], [null, null]]);
    expect((await source.getPage(0, 2)).rows).toHaveLength(2);
    expect((await source.getPage(2, 5)).rows).toEqual([[null, null]]);
    expect(source.sort([{ column: "sales", desc: true }])).toBeUndefined();
    // a block pasted from a cell: the rows the table has are edited, the rest are new rows, what falls to the right is left out
    expect(planPaste([["a", "1"], ["b", "2"], ["c", "3"]], { row: 1, columnKey: "region" }, ["region", "sales"], 2)).toEqual({
      changes: [{ row: 1, columnName: "region", text: "a" }, { row: 1, columnName: "sales", text: "1" }],
      grown: [{ region: "b", sales: "2" }, { region: "c", sales: "3" }],
      outside: 0,
    });
    expect(planPaste([["a", "1", "extra"]], { row: 5, columnKey: "region" }, ["region", "sales"], 2)).toEqual({ changes: [], grown: [{ region: "a", sales: "1" }], outside: 1 });
    expect(planPaste([["", "  "]], { row: 2, columnKey: "region" }, ["region", "sales"], 2)!.grown).toEqual([]); // a blank row adds nothing
    expect(planPaste([["a"]], { row: 0, columnKey: "nope" }, ["region"], 2)).toBeNull();
  }, { level: "L1" });
  ok("P14.S054", "Slicers attached to a table: tick East and Asia on Region and the grid shows their 8 order lines (Sales 5400); a second slicer on Category narrows further; the empty value can be ticked; the recipe is not touched", async () => {
    const df = enriched.df;
    const values = slicerValues(df.columns[columnOf("region")].values);
    expect(values).toEqual([{ value: "East", count: 5 }, { value: "Asia", count: 3 }, { value: "West", count: 2 }, { value: "Europe", count: 1 }, { value: "Unknown", count: 1 }]);
    const salesOf = async (source: ReturnType<typeof ordersGrid>) => {
      const page = await source.getPage(0, 50);
      return page.rows.reduce((s, r) => s + Number(r[columnOf("sales")]), 0);
    };
    const region = applyGridView(ordersGrid(), { filters: slicerPredicates([{ column: "region", selected: ["East", "Asia"] }]) });
    expect(region.active).toBe(true);
    expect(region.source.totalRows).toBe(8);
    expect(await salesOf(region.source)).toBe(3900 + 1500);
    const both = applyGridView(ordersGrid(), { filters: slicerPredicates([{ column: "region", selected: ["East"] }, { column: "category", selected: ["Technology"] }]) });
    expect(await salesOf(both.source)).toBe(3480);
    // nothing ticked shows every row, and the view is not active
    const none = applyGridView(ordersGrid(), { filters: slicerPredicates([{ column: "region", selected: [] }]) });
    expect(none.active).toBe(false);
    expect(none.source.totalRows).toBe(12);
    // the empty value is a value of its own
    const blankCountries = df.columns[columnOf("country")].values.filter((v) => v === null).length;
    expect(slicerValues(df.columns[columnOf("country")].values).slice(-1)[0]).toEqual({ value: BLANK, count: blankCountries });
    expect(applyGridView(ordersGrid(), { filters: slicerPredicates([{ column: "country", selected: [BLANK] }]) }).source.totalRows).toBe(blankCountries);
    expect(applyGridView(ordersGrid(), { filters: slicerPredicates([{ column: "country", selected: [BLANK, "USA"] }]) }).source.totalRows).toBe(blankCountries + df.columns[columnOf("country")].values.filter((v) => v === "USA").length);
    // numbers match by their text
    expect(applyGridView(ordersGrid(), { filters: [{ column: "qty", op: "in", values: [1, "2"] }] }).source.totalRows).toBe(df.columns[columnOf("qty")].values.filter((v) => v === 1 || v === 2).length);
    expect(applyGridView(ordersGrid(), { filters: slicerPredicates([{ column: "region", selected: ["Nowhere"] }]) }).source.totalRows).toBe(0);
    // laid over the table, not made of steps: the table itself is as it was
    expect(ordersGrid().totalRows).toBe(12);
    expect(slicerValues(df.columns[columnOf("order_id")].values, 3)).toHaveLength(3);
  }, { level: "L1" });
  outOfScope("P14.S055", "Convert a table to a range, resize a table", "Spreadsheet behaviour by design: a dataset is always a table of typed columns; there is no range to convert it to, and its size follows the data.");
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
  ok("P14.S060b", "Validation rules in a cell: a list of choices (typed, or the values of a column — a dropdown), a whole number or decimal in limits, a date, a time of day, a text length, or a formula over the row; an empty cell is allowed unless the rule says not, and the rules a dataset keeps as constraints apply at entry too", () => {
    const df = enriched.df;
    const row = (i: number): Record<string, CellValue> => Object.fromEntries(df.columns.map((c) => [c.name, (c.values[i] ?? null) as CellValue]));
    const rule = (r: Partial<EntryRule> & Pick<EntryRule, "column" | "kind">): EntryRule => ({ id: "r", ...r });
    const ok1 = (r: EntryRule, text: string, i = 0) => checkEntry(r, text, row(i), df).ok;
    // a list typed in, with and without regard to capitals
    const modes = rule({ column: "ship_mode", kind: "list", values: ["Standard", "Express", "Same day"] });
    expect(ok1(modes, "Express")).toBe(true);
    expect(ok1(modes, "express")).toBe(false);
    expect(ok1({ ...modes, ignoreCase: true }, "express")).toBe(true);
    expect(ok1(modes, "Drone")).toBe(false);
    expect(entryChoices(modes, row(0), df)).toEqual(["Standard", "Express", "Same day"]);
    // a list taken from a column of the table: the dropdown is the distinct values it holds
    const fromColumn = rule({ column: "bill_region", kind: "list", fromColumn: "region" });
    expect(entryChoices(fromColumn, row(0), df)).toEqual(["East", "West", "Asia", "Europe", "Unknown"]);
    expect(ok1(fromColumn, "Asia")).toBe(true);
    expect(ok1(fromColumn, "Mars")).toBe(false);
    expect(columnChoices(df, "category")).toEqual(["Technology", "Furniture", "Office Supplies"]);
    // numbers: whole, decimal, the operators
    const qty = rule({ column: "qty", kind: "number", whole: true, operator: "between", min: 1, max: 100 });
    expect([ok1(qty, "5"), ok1(qty, "100"), ok1(qty, "0"), ok1(qty, "101"), ok1(qty, "2.5"), ok1(qty, "abc"), ok1(qty, "1,000")]).toEqual([true, true, false, false, false, false, false]);
    const discount = rule({ column: "discount", kind: "number", operator: "lte", min: 0.5 });
    expect([ok1(discount, "0.25"), ok1(discount, "0.5"), ok1(discount, "0.6")]).toEqual([true, true, false]);
    expect([ok1({ ...discount, operator: "gt", min: 0 }, "0"), ok1({ ...discount, operator: "neq", min: 0 }, "0"), ok1({ ...discount, operator: "notBetween", min: 0, max: 1 }, "0.5")]).toEqual([false, false, false]);
    // dates, times and lengths
    const dates = rule({ column: "order_date", kind: "date", operator: "between", min: "2024-01-01", max: "2024-12-31" });
    expect([ok1(dates, "2024-03-05"), ok1(dates, "2025-01-01"), ok1(dates, "not a date"), ok1({ ...dates, operator: "gte", min: "2024-06-01" }, "2024-05-31")]).toEqual([true, false, false, false]);
    const hours = rule({ column: "opens", kind: "time", operator: "between", min: "09:00", max: "17:30" });
    expect([ok1(hours, "09:00"), ok1(hours, "17:31"), ok1(hours, "8:59"), ok1(hours, "12:15:30"), ok1(hours, "25:00")]).toEqual([true, false, false, true, false]);
    const idLength = rule({ column: "order_id", kind: "length", operator: "eq", min: 5 });
    expect([ok1(idLength, "O1001"), ok1(idLength, "O10"), ok1({ ...idLength, operator: "lte", min: 3 }, "ab")]).toEqual([true, false, true]);
    // a formula over the row: the cell holds what is typed, the other cells are the row's
    const rowRule = rule({ column: "discount", kind: "custom", formula: "[discount] * [qty] <= 10" });
    expect(checkEntry(rowRule, "2", { qty: 4, discount: 0 }, df).ok).toBe(true);
    expect(checkEntry(rowRule, "3", { qty: 4, discount: 0 }, df).ok).toBe(false);
    expect(checkEntry(rule({ column: "x", kind: "custom", formula: "[x" }), "1", {}, df).ok).toBe(false);
    // an empty cell is allowed unless the rule says not
    expect(ok1(qty, "")).toBe(true);
    expect(ok1(qty, "  ")).toBe(true);
    expect(ok1({ ...qty, ignoreBlank: false }, "")).toBe(false);
    // what the rule says, when it gives no words
    expect(checkEntry(qty, "0", row(0), df).message).toBe("qty must be a whole number between 1 and 100.");
    expect(describeEntry(dates)).toBe("order_date must be a date between 2024-01-01 and 2024-12-31");
    expect(describeEntry(idLength)).toBe("order_id must be equal to 5 characters long");
    // the constraints a dataset keeps apply at entry
    const fromConstraints = entryRulesFromConstraints([
      { id: "a", kind: "in-list", column: "status", values: ["Delivered", "Returned"], severity: "warn" },
      { id: "b", kind: "range", column: "qty", min: 1, max: 50 },
      { id: "c", kind: "length", column: "order_id", max: 6, severity: "info" },
      { id: "d", kind: "unique", column: "order_id" },
    ]);
    expect(fromConstraints.map((r) => [r.kind, r.alert?.style])).toEqual([["list", "warning"], ["number", "stop"], ["length", "information"]]);
    expect(decideEntry(fromConstraints, "status", "Lost", row(0), df).action).toBe("confirm");
    expect(decideEntry(fromConstraints, "qty", "51", row(0), df).action).toBe("refuse");
    expect(decideEntry(fromConstraints, "order_id", "O1000001", row(0), df).action).toBe("inform");
    expect(decideEntry(fromConstraints, "qty", "7", row(0), df).action).toBe("accept");
  });
  ok("P14.S061", "An input message and an error alert when typing: a message shows while the cell is edited, and a value that breaks the rule is stopped (not taken), warned about (taken if you say so) or noted (taken, with the note); the alert can have its own title and words, and the strictest of the rules broken decides", () => {
    const df = enriched.df;
    const qty: EntryRule = { id: "q", column: "qty", kind: "number", whole: true, operator: "between", min: 1, max: 100, inputMessage: { title: "Quantity", message: "A whole number from 1 to 100." } };
    expect(inputMessageFor([qty], "qty")).toEqual({ title: "Quantity", message: "A whole number from 1 to 100." });
    expect(inputMessageFor([qty], "sales")).toBeNull();
    expect(inputMessageFor([{ ...qty, inputMessage: undefined }], "qty")).toBeNull();
    // stop is the default: the value is not taken
    expect(decideEntry([qty], "qty", "500", {}, df)).toEqual({ action: "refuse", message: "qty must be a whole number between 1 and 100.", title: undefined });
    expect(decideEntry([qty], "qty", "50", {}, df)).toEqual({ action: "accept", message: null });
    // a title and words of the rule's own
    const worded: EntryRule = { ...qty, alert: { style: "stop", title: "Too many", message: "Orders are limited to 100 units." } };
    expect(decideEntry([worded], "qty", "500", {}, df)).toEqual({ action: "refuse", message: "Orders are limited to 100 units.", title: "Too many" });
    // a warning asks first, information takes the value and says why
    expect(decideEntry([{ ...qty, alert: { style: "warning" } }], "qty", "500", {}, df)).toEqual({ action: "confirm", message: "qty must be a whole number between 1 and 100. Keep it anyway?", title: undefined });
    expect(decideEntry([{ ...qty, alert: { style: "information", message: "That is a big order." } }], "qty", "500", {}, df)).toEqual({ action: "inform", message: "That is a big order.", title: undefined });
    // several rules on a column: the strictest broken one decides, a rule on another column is not asked
    const warn: EntryRule = { id: "w", column: "qty", kind: "number", operator: "lte", min: 10, alert: { style: "warning" } };
    expect(decideEntry([warn, { ...qty, alert: { style: "information" } }], "qty", "50", {}, df).action).toBe("confirm");
    expect(decideEntry([warn, qty], "qty", "500", {}, df).action).toBe("refuse");
    expect(decideEntry([warn, qty], "sales", "500", {}, df).action).toBe("accept");
    expect(decideEntry([], "qty", "anything", {}, df).action).toBe("accept");
  });
  audited("P14.S062", "Circle invalid data: cells that do not read as the column's type are drawn in red, and the column header shows their share", [{ file: "components/studio/grid/DataGrid.tsx", has: ["invalid", "text-destructive"] }, { file: "components/studio/grid/types.ts", has: ["invalidFraction"] }], { level: "L1" });
  ok("P14.S063", "Dependent dropdowns: the Sub-category list depends on the Category in the row — Computers and Accessories for Technology, Chairs and Lighting for Furniture, Paper for Office Supplies — made from the table itself, refusing a sub-category that belongs to another category, and following the row when its Category changes", () => {
    const df = enriched.df;
    const map = dependentMapFromTable(df, "category", "sub_category");
    expect(Object.keys(map).sort()).toEqual(["Furniture", "Office Supplies", "Technology"]);
    expect([...map.Technology].sort()).toEqual([...new Set(dataset.records.filter((r) => r.category === "Technology").map((r) => String(r.sub_category)))].sort());
    expect([...map.Furniture].sort()).toEqual(["Chairs", "Lighting"]);
    expect(map["Office Supplies"]).toEqual(["Paper"]);
    const rule: EntryRule = { id: "d", column: "sub_category", kind: "list", dependsOn: { column: "category", map }, alert: { style: "stop", message: "Pick a sub-category of the category." } };
    // the dropdown of a row is the list of its own category
    expect(entryChoices(rule, { category: "Furniture" }, df)).toEqual(map.Furniture);
    expect(entryChoices(rule, { category: "Technology" }, df)).toEqual(map.Technology);
    expect(entryChoices(rule, { category: "Toys" }, df)).toEqual([]);
    expect(entryChoices(rule, {}, df)).toEqual([]);
    // what is typed is checked against it
    expect(decideEntry([rule], "sub_category", "Chairs", { category: "Furniture" }, df).action).toBe("accept");
    expect(decideEntry([rule], "sub_category", "Chairs", { category: "Technology" }, df)).toEqual({ action: "refuse", message: "Pick a sub-category of the category.", title: undefined });
    expect(decideEntry([rule], "sub_category", "Paper", { category: "Office Supplies" }, df).action).toBe("accept");
    expect(decideEntry([rule], "sub_category", "Paper", { category: "Toys" }, df).action).toBe("refuse");
    expect(decideEntry([rule], "sub_category", "", { category: "Toys" }, df).action).toBe("accept"); // an empty cell is allowed
    expect(describeEntry({ ...rule, alert: undefined })).toBe("sub_category must be one of the choices for the category in the row");
    // every row of the table passes its own rule
    for (let i = 0; i < df.rowCount; i++) {
      const r = Object.fromEntries(df.columns.map((c) => [c.name, (c.values[i] ?? null) as CellValue]));
      expect(decideEntry([rule], "sub_category", String(r.sub_category), r, df).action, `row ${i + 1}`).toBe("accept");
    }
    // the choices show as a dropdown in the cell being edited
    expect(entryChoices({ id: "x", column: "c", kind: "number" }, {}, df)).toBeNull();
  });
  outOfScope("P14.S064", "Protect a sheet, lock cells, allow edit ranges, protect the workbook structure, encrypt the file", "Spreadsheet protection model by design: access is by project role and project lock (P17), not by locking cells, sheets or ranges; a project file is not encrypted by the app.");
  outOfScope("P14.S065", "Hide formulas", "Spreadsheet behaviour by design: there are no per-cell formulas to hide; a calculated column's formula is shown in its step, which a role can be kept from editing (P17).");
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
    // The choice: a cell exactly on the cut-off is coloured by default (at least), and is not when the rule is set to strictly above.
    const edge = Number(dataset.records[0].sales);
    const onEdge = dataset.records.filter((r) => Number(r.sales) === edge).length;
    const count = (extra: Record<string, unknown>) => backgrounds(rows, keys(["sales"]), { rule: "threshold", thresholds: [edge], colors: ["#ffffff", "#ff0000"], ...extra }).filter((c) => c[0] === RED).length;
    expect(count({})).toBe(dataset.records.filter((r) => Number(r.sales) >= edge).length);
    expect(count({ thresholdCompare: "at-least" })).toBe(count({}));
    expect(count({ thresholdCompare: "above" })).toBe(count({}) - onEdge);
  });
  ok("P14.S070b", "Highlight rules: cells equal to a value (status Cancelled → 1), text that contains (product 'lap' → the laptops), a date occurring (this week, this month, last month, yesterday — counted from a day), duplicate and unique values (customers who ordered more than once), between, greater, less and blank — each drawn on the cells it holds for, in a table", () => {
    const rows = dataset.records;
    const table = { columns: ["order_id", "cust_id", "status", "product_name", "sales", "qty", "order_date", "ship_date"].map((name) => ({ name, values: rows.map((r) => r[name] as string | number | null) })) };
    const mark = (rule: Partial<CellRule> & Pick<CellRule, "kind">, column: string, now?: Date): number[] => {
      const styles = evaluateCellRules([{ id: "r", columns: [column], style: { background: "#fde68a" }, ...rule }], table, now);
      const at = table.columns.findIndex((c) => c.name === column);
      return styles.map((row, r) => (row[at].background === "#fde68a" ? r : -1)).filter((r) => r >= 0);
    };
    const indexes = (test: (r: Record<string, unknown>) => boolean) => rows.map((r, i) => (test(r) ? i : -1)).filter((i) => i >= 0);
    expect(mark({ kind: "equals", value: "Cancelled" }, "status")).toEqual(indexes((r) => r.status === "Cancelled"));
    expect(mark({ kind: "equals", value: "cancelled" }, "status")).toHaveLength(1); // without regard to capitals
    expect(mark({ kind: "equals", value: "cancelled", ignoreCase: false }, "status")).toEqual([]);
    expect(mark({ kind: "notEquals", value: "Delivered" }, "status")).toEqual(indexes((r) => r.status !== "Delivered"));
    expect(mark({ kind: "equals", value: 50 }, "sales")).toEqual(indexes((r) => Number(r.sales) === 50));
    expect(mark({ kind: "contains", value: "lap" }, "product_name")).toEqual(indexes((r) => String(r.product_name).toLowerCase().includes("lap")));
    expect(mark({ kind: "beginsWith", value: "Of" }, "product_name")).toEqual(indexes((r) => String(r.product_name).startsWith("Of")));
    expect(mark({ kind: "endsWith", value: "Pack" }, "product_name")).toEqual(indexes((r) => String(r.product_name).endsWith("Pack")));
    // duplicates and unique values: the customers who ordered more than once, and once only
    const counts = new Map<string, number>();
    rows.forEach((r) => counts.set(String(r.cust_id), (counts.get(String(r.cust_id)) ?? 0) + 1));
    expect(mark({ kind: "duplicate" }, "cust_id")).toEqual(indexes((r) => (counts.get(String(r.cust_id)) ?? 0) > 1));
    expect(mark({ kind: "unique" }, "cust_id")).toEqual(indexes((r) => counts.get(String(r.cust_id)) === 1));
    expect(mark({ kind: "duplicate" }, "cust_id").length + mark({ kind: "unique" }, "cust_id").length).toBe(12);
    expect(mark({ kind: "unique" }, "order_id")).toHaveLength(12);
    // numbers
    expect(mark({ kind: "between", value: 100, value2: 300 }, "sales")).toEqual(indexes((r) => Number(r.sales) >= 100 && Number(r.sales) <= 300));
    expect(mark({ kind: "greater", value: 1000 }, "sales")).toEqual(indexes((r) => Number(r.sales) > 1000));
    expect(mark({ kind: "less", value: 100 }, "sales")).toEqual(indexes((r) => Number(r.sales) < 100));
    expect(mark({ kind: "blank" }, "ship_date")).toEqual(indexes((r) => r.ship_date === null));
    expect(mark({ kind: "notBlank" }, "ship_date")).toHaveLength(11);
    // dates occurring, counted from a day (Wednesday 12 June 2024): orders were placed on 10 June and 25 June
    const today = new Date(Date.UTC(2024, 5, 12));
    const onDay = (iso: string) => indexes((r) => new Date(Number(r.order_date)).toISOString().slice(0, 10) === iso);
    expect(mark({ kind: "dateOccurring", occurring: "this-week" }, "order_date", today)).toEqual(onDay("2024-06-10"));
    expect(mark({ kind: "dateOccurring", occurring: "this-month" }, "order_date", today)).toEqual([...onDay("2024-06-10"), ...onDay("2024-06-25")].sort((a, b) => a - b));
    expect(mark({ kind: "dateOccurring", occurring: "last-month" }, "order_date", today)).toEqual([...onDay("2024-05-15"), ...onDay("2024-05-28")].sort((a, b) => a - b));
    expect(mark({ kind: "dateOccurring", occurring: "yesterday" }, "order_date", today)).toEqual([]);
    expect(mark({ kind: "dateOccurring", occurring: "last-7-days" }, "order_date", today)).toEqual(onDay("2024-06-10"));
    // the rule only touches the column it names
    const wrongColumn = evaluateCellRules([{ id: "r", kind: "equals", value: "Cancelled", columns: ["status"], style: { background: "red" } }], table);
    expect(wrongColumn.every((row) => row.filter((s) => s.background).length <= 1)).toBe(true);
    // drawn in a table: the cells it holds for carry the colour
    const names = rows.map((r) => String(r.order_id));
    const drawn = renderChart("table", names.map((n, i) => ({ name: n, sales: Number(rows[i].sales) })), { measureKeys: ["sales"], cellRules: [{ id: "g", kind: "greater", value: 1000, columns: ["sales"], style: { background: "#fde68a", color: "#111827" } }] });
    const colored = Array.from(drawn.body.querySelectorAll("td[data-rule-background]")).map((td) => td.textContent);
    expect(colored).toHaveLength(rows.filter((r) => Number(r.sales) > 1000).length);
  });

  ok("P14.S071", "Above-average rule: Sales above the column average 526.25 — the order lines O1001, O1002, O1005, O1009 — are red; the others stay white", () => {
    const rows = orderLines();
    const bg = backgrounds(rows, keys(["sales"]), { rule: "threshold", thresholdBasis: "avg", thresholdScope: "column", colors: ["#ffffff", "#ff0000"] });
    const above = rows.filter((_, i) => bg[i][0] === RED).map((r) => String(r.name)).sort();
    expect(above).toEqual(["O1001", "O1002", "O1005", "O1009"]);
    expect(above).toEqual(dataset.records.filter((r) => Number(r.sales) > 526.25).map((r) => String(r.order_id)).sort());
  });
  ok("P14.S071b", "Top / bottom items or percent: the top 3 of Sales are 2280, 1200 and 1150; the top 10% of 12 is 1 cell; the bottom 2 are 50 and 75; ties with the last one that fits are in; above and below average; each rule keeps to the column it names", () => {
    const sales = dataset.records.map((r) => Number(r.sales));
    const table = { columns: [{ name: "sales", values: sales }, { name: "tied", values: [5, 5, 3, 1, 5, 2] }] };
    const hit = (rule: Partial<CellRule> & Pick<CellRule, "kind">, column = "sales"): number[] => {
      const styles = evaluateCellRules([{ id: "r", columns: [column], style: { background: "red" }, ...rule }], table);
      const at = table.columns.findIndex((c) => c.name === column);
      return styles.map((row, i) => (row[at].background === "red" ? i : -1)).filter((i) => i >= 0);
    };
    const values = (indexes: number[], column = sales) => indexes.map((i) => column[i]).sort((a, b) => b - a);
    expect(values(hit({ kind: "top", n: 3 }))).toEqual([2280, 1200, 1150]);
    expect(values(hit({ kind: "top", n: 10, percent: true }))).toEqual([2280]);
    // half of 12 is 6 cells; the 6th and 7th largest are both 200, and a tie with the last cell that fits is in
    const byValue = [...sales].sort((a, b) => b - a);
    expect(byValue[5]).toBe(byValue[6]);
    expect(values(hit({ kind: "top", n: 50, percent: true }))).toEqual(byValue.slice(0, 7));
    expect(values(hit({ kind: "bottom", n: 2 }))).toEqual([75, 50]);
    expect(values(hit({ kind: "bottom", n: 25, percent: true }))).toEqual([100, 100, 75, 50]); // a quarter is 3 cells; the second 100 ties with the third
    expect(hit({ kind: "top", n: 1 }, "tied")).toEqual([0, 1, 4]); // three cells share the top value
    expect(hit({ kind: "bottom", n: 2 }, "tied")).toEqual([3, 5]);
    expect(hit({ kind: "top", n: 100 })).toHaveLength(12); // more than there are
    const mean = 6315 / 12;
    expect(values(hit({ kind: "aboveAverage" }))).toEqual(sales.filter((v) => v > mean).sort((a, b) => b - a));
    expect(values(hit({ kind: "belowAverage" }))).toEqual(sales.filter((v) => v < mean).sort((a, b) => b - a));
    // text and empty cells are never in the top
    const mixed = { columns: [{ name: "v", values: ["a", null, 4, 9, ""] }] };
    const styles = evaluateCellRules([{ id: "r", kind: "top", n: 1, style: { background: "red" } }], mixed);
    expect(styles.map((r) => !!r[0].background)).toEqual([false, false, false, true, false]);
  });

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
  ok("P14.S072b", "Data bars and icon sets: a bar from the zero axis to the value, solid or gradient, red to the left for negatives (−50, 100, 0 put the axis a third of the way across); an icon set with thresholds by percent, number or percentile, reversed or alone — Sales 2280 gets the up arrow, 1200 and 1150 the sideways one — drawn in a table and a matrix", () => {
    const sales = dataset.records.map((r) => Number(r.sales));
    const bars = evaluateCellRules([{ id: "b", kind: "dataBar", bar: { color: "#3b82f6" } }], { columns: [{ name: "sales", values: sales }] });
    const biggest = bars[sales.indexOf(2280)][0].bar!;
    expect(biggest).toMatchObject({ from: 0, to: 1, negative: false, color: "#3b82f6", gradient: false, axis: 0 });
    expect(bars[sales.indexOf(1200)][0].bar!.to).toBeCloseTo(1200 / 2280, 9);
    // negatives: the axis is where zero is, and a negative bar runs from the axis to the left
    const mixed = evaluateCellRules([{ id: "b", kind: "dataBar", bar: { color: "#3b82f6", negativeColor: "#dc2626", gradient: true, hideValue: true } }], { columns: [{ name: "v", values: [-50, 100, 0] }] });
    expect(mixed[0][0].bar).toMatchObject({ negative: true, color: "#dc2626", gradient: true, hideValue: true });
    expect(mixed[0][0].bar!.axis).toBeCloseTo(1 / 3, 9);
    expect(mixed[0][0].bar!.from).toBe(0);
    expect(mixed[0][0].bar!.to).toBeCloseTo(1 / 3, 9);
    expect(mixed[1][0].bar).toMatchObject({ negative: false });
    expect(mixed[1][0].bar!.from).toBeCloseTo(1 / 3, 9);
    expect(mixed[1][0].bar!.to).toBe(1);
    expect(evaluateCellRules([{ id: "b", kind: "dataBar", bar: { color: "red" } }], { columns: [{ name: "t", values: ["a", null] }] }).flat().every((s) => !s.bar)).toBe(true); // text has no bar
    // icons by percent: the top third of the range of values, the middle third, the rest
    const arrows = evaluateCellRules([{ id: "i", kind: "iconSet", icons: { set: "arrows3" } }], { columns: [{ name: "sales", values: sales }] });
    const high = 50 + (2280 - 50) * 0.67, low = 50 + (2280 - 50) * 0.33;
    const expectedGlyph = (v: number) => (v >= high ? "▲" : v >= low ? "▶" : "▼");
    expect(arrows.map((r) => r[0].icon!.glyph)).toEqual(sales.map(expectedGlyph));
    expect(arrows[sales.indexOf(2280)][0].icon).toMatchObject({ glyph: "▲", color: "#16a34a" });
    expect(arrows[sales.indexOf(1200)][0].icon!.glyph).toBe("▶");
    // by number, by percentile, reversed, icons alone, five icons
    const byNumber = evaluateCellRules([{ id: "i", kind: "iconSet", icons: { set: "traffic3", thresholds: [1000, 200], thresholdType: "number" } }], { columns: [{ name: "sales", values: sales }] });
    expect(byNumber.map((r) => r[0].icon!.color)).toEqual(sales.map((v) => (v >= 1000 ? "#16a34a" : v >= 200 ? "#ca8a04" : "#dc2626")));
    const byRank = evaluateCellRules([{ id: "i", kind: "iconSet", icons: { set: "arrows3", thresholdType: "percentile" } }], { columns: [{ name: "sales", values: sales }] });
    expect(byRank.map((r) => r[0].icon!.glyph).filter((g) => g === "▲").length).toBeGreaterThanOrEqual(3);
    expect(evaluateCellRules([{ id: "i", kind: "iconSet", icons: { set: "arrows3", reverse: true, iconOnly: true } }], { columns: [{ name: "v", values: [1, 10] }] }).map((r) => [r[0].icon!.glyph, r[0].icon!.only])).toEqual([["▲", true], ["▼", true]]);
    expect(evaluateCellRules([{ id: "i", kind: "iconSet", icons: { set: "arrows5" } }], { columns: [{ name: "v", values: [0, 25, 50, 75, 100] }] }).map((r) => r[0].icon!.glyph)).toEqual(["▼", "↘", "▶", "↗", "▲"]);
    // drawn: the bar is behind the number in a table cell, and the icon beside it in a matrix
    const rows = dataset.records.map((r) => ({ name: String(r.order_id), sales: Number(r.sales) }));
    const table = renderChart("table", rows, { measureKeys: ["sales"], cellRules: [{ id: "b", kind: "dataBar", bar: { color: "#3b82f6" } }] });
    const barCells = Array.from(table.body.querySelectorAll("td[data-bar]"));
    expect(barCells).toHaveLength(12);
    expect(barCells.every((td) => (td as HTMLElement).style.backgroundImage.includes("linear-gradient"))).toBe(true);
    expect(barCells.map((td) => td.getAttribute("data-bar-to")).sort()).toContain("100.0");
    const matrix = renderChart("matrix", rows, { measureKeys: ["sales"], cellRules: [{ id: "i", kind: "iconSet", icons: { set: "arrows3" } }] });
    const icons = Array.from(matrix.body.querySelectorAll("span.rule-icon")).map((s) => s.textContent);
    expect(icons).toHaveLength(12);
    expect(icons.filter((g) => g === "▲")).toHaveLength(sales.filter((v) => v >= high).length);
    const gone = renderChart("table", rows, { measureKeys: ["sales"], cellRules: [{ id: "b", kind: "dataBar", bar: { color: "#3b82f6", hideValue: true } }] });
    expect(Array.from(gone.body.querySelectorAll("td[data-bar]")).every((td) => td.textContent === "")).toBe(true);
  });
  ok("P14.S073", "A formula-based rule: [status] = \"Cancelled\" greys the whole row of the cancelled order (every cell of it), the same formula without the whole row greys only the cells of the columns it names, a formula over two columns works, and one that cannot be read colours nothing", () => {
    const rows = dataset.records;
    const table = { columns: ["order_id", "status", "qty", "unit_price", "sales"].map((name) => ({ name, values: rows.map((r) => r[name] as string | number | null) })) };
    const grey = { background: "#e5e7eb", color: "#6b7280" };
    const cancelled = rows.findIndex((r) => r.status === "Cancelled");
    const whole = evaluateCellRules([{ id: "r", kind: "formula", formula: '[status] = "Cancelled"', wholeRow: true, style: grey }], table);
    whole.forEach((row, i) => expect(row.every((s) => s.background === grey.background), `row ${i + 1}`).toBe(i === cancelled));
    const cellsOnly = evaluateCellRules([{ id: "r", kind: "formula", formula: '[status] = "Cancelled"', columns: ["sales", "status"], style: grey }], table);
    expect(cellsOnly[cancelled].map((s) => !!s.background)).toEqual([false, true, false, false, true]);
    expect(cellsOnly.flat().filter((s) => s.background)).toHaveLength(2);
    // two columns of the row
    const big = evaluateCellRules([{ id: "r", kind: "formula", formula: "[qty] * [unit_price] > 1000", wholeRow: true, style: { background: "#fecaca" } }], table);
    expect(big.map((row) => !!row[0].background)).toEqual(rows.map((r) => Number(r.qty) * Number(r.unit_price) > 1000));
    // a formula that cannot be read, or names nothing, colours nothing
    expect(evaluateCellRules([{ id: "r", kind: "formula", formula: "[status", wholeRow: true, style: grey }], table).flat().some((s) => s.background)).toBe(false);
    expect(evaluateCellRules([{ id: "r", kind: "formula", formula: "[nothing] = 1", wholeRow: true, style: grey }], table).flat().some((s) => s.background)).toBe(false);
    // drawn: the whole row of the table is grey
    const data = rows.map((r) => ({ name: String(r.order_id), sales: Number(r.sales), qty: Number(r.qty) }));
    const drawn = renderChart("table", data, { measureKeys: ["sales", "qty"], cellRules: [{ id: "r", kind: "formula", formula: '[name] = "O1007"', wholeRow: true, style: grey }] });
    expect(Array.from(drawn.body.querySelectorAll("td[data-rule-background]"))).toHaveLength(3); // the order's name, sales and quantity
  });
  ok("P14.S074", "Rule manager: rules are read from the top and the higher one wins where two set the same colour, a rule lower down still adds what the higher one left unset (bold, a bar, an icon), \"stop if true\" ends the list for a cell, a rule can be turned off, moved up or down, and applies only to the columns it names", () => {
    const table = { columns: [{ name: "sales", values: [100, 600, 3000, 40] }, { name: "qty", values: [1, 2, 3, 4] }] };
    const red = { id: "red", kind: "greater" as const, value: 500, columns: ["sales"], style: { background: "red" } };
    const blue = { id: "blue", kind: "greater" as const, value: 50, columns: ["sales"], style: { background: "blue", bold: true } };
    const first = evaluateCellRules([red, blue], table);
    expect(first.map((r) => r[0].background)).toEqual(["blue", "red", "red", undefined]); // 600 and 3000 meet both: the red rule is higher
    expect(first.map((r) => r[0].bold)).toEqual([true, true, true, undefined]); // red does not set bold, so blue's bold still shows
    // moved: blue is read first
    const moved = moveRule([red, blue], "blue", -1);
    expect(moved.map((r) => r.id)).toEqual(["blue", "red"]);
    expect(evaluateCellRules(moved, table).map((r) => r[0].background)).toEqual(["blue", "blue", "blue", undefined]);
    expect(moveRule([red, blue], "red", -1).map((r) => r.id)).toEqual(["red", "blue"]); // already first
    expect(moveRule([red, blue], "nope", 1).map((r) => r.id)).toEqual(["red", "blue"]);
    // stop if true: nothing below is looked at for the cell
    const stopped = evaluateCellRules([{ ...red, stopIfTrue: true }, blue], table);
    expect(stopped.map((r) => [r[0].background, r[0].bold])).toEqual([["blue", true], ["red", undefined], ["red", undefined], [undefined, undefined]]);
    // turned off
    expect(evaluateCellRules([{ ...red, disabled: true }, blue], table).map((r) => r[0].background)).toEqual(["blue", "blue", "blue", undefined]);
    // applies to the columns it names, and to all of them when it names none
    expect(evaluateCellRules([{ id: "q", kind: "greater", value: 2, columns: ["qty"], style: { background: "green" } }], table).map((r) => [r[0].background, r[1].background])).toEqual([[undefined, undefined], [undefined, undefined], [undefined, "green"], [undefined, "green"]]);
    // (every sales value is above 2, only the quantities 3 and 4 are)
    expect(evaluateCellRules([{ id: "q", kind: "greater", value: 2, style: { background: "green" } }], table).map((r) => [!!r[0].background, !!r[1].background])).toEqual([[true, false], [true, false], [true, true], [true, true]]);
    // a bar and an icon do not fight over a colour
    const together = evaluateCellRules([red, { id: "bar", kind: "dataBar", columns: ["sales"], bar: { color: "navy" } }, { id: "ic", kind: "iconSet", columns: ["sales"], icons: { set: "arrows3" } }], table);
    expect(together[2][0].background).toBe("red");
    expect(together[2][0].bar).toBeDefined();
    expect(together[2][0].icon).toBeDefined();
    // the list reads in words
    expect(describeRule({ ...red, stopIfTrue: true })).toBe("greater than 500 in sales, then stop");
    expect(describeRule({ id: "x", kind: "top", n: 10, percent: true })).toBe("the top 10%");
    expect(describeRule({ id: "x", kind: "formula", formula: "[a] > 1", wholeRow: true })).toBe("where [a] > 1 (whole row)");
    expect(describeRule({ id: "x", kind: "dateOccurring", occurring: "last-month" })).toBe("dates last month");
    expect(evaluateCellRules([], table).flat().every((s) => Object.keys(s).length === 0)).toBe(true);
  });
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
  ok("P14.S082b", "More value field settings: Product (East's quantities multiplied), Count Numbers (the cells that are numbers), StdDev and StdDevp, Var and Varp — each computed on the cells of a region the way a sample (n − 1) or the whole group (n) asks, and 0 for a group too small to have a spread", () => {
    const by = (agg: AggFn, field = "qty"): Record<string, number> => asMap(chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure(field, agg)] })), field);
    const of = (region: string, field = "qty"): number[] => dataset.records.filter((r) => r.region === region).map((r) => Number(r[field]));
    const east = of("East");
    expect(east.length).toBe(5);
    expect(by("product").East).toBe(east.reduce((p, v) => p * v, 1));
    expect(by("countNumbers").East).toBe(5);
    // sample and population, by the textbook sum of squares (the cells are not sorted or centred first)
    const n = east.length;
    const sumSquares = east.reduce((s, v) => s + v * v, 0);
    const sum = east.reduce((s, v) => s + v, 0);
    const sampleVariance = (sumSquares - (sum * sum) / n) / (n - 1);
    const populationVariance = (sumSquares - (sum * sum) / n) / n;
    near(by("var").East, sampleVariance, 1e-9, "VAR");
    near(by("varp").East, populationVariance, 1e-9, "VAR.P");
    near(by("stdev").East, Math.sqrt(sampleVariance), 1e-9, "STDEV");
    near(by("stdevp").East, Math.sqrt(populationVariance), 1e-9, "STDEV.P");
    expect(by("stdev").East).toBeGreaterThan(by("stdevp").East);
    // a group of one customer: no sample spread, and the whole group has none either
    const lonely = by("stdev", "sales");
    const unknown = of("Unknown", "sales");
    expect(unknown.length).toBe(1);
    expect(lonely.Unknown).toBe(0);
    expect(by("stdevp", "sales").Unknown).toBe(0);
    // Count Numbers leaves out what is not a number: text, true/false words and empty cells
    expect(aggregateCells([1, "2", "x", null, "", true, "3,000"], "countNumbers")).toBe(3);
    expect(aggregateCells([1, "2", "x", null, "", true, "3,000"], "count")).toBe(5);
    expect(aggregateCells([2, 3, 4], "product")).toBe(24);
    expect(aggregateCells([], "product")).toBe(0);
    expect(aggregateCells([2, 4, 4, 4, 5, 5, 7, 9], "stdevp")).toBe(2); // the classic population example
    near(aggregateCells([2, 4, 4, 4, 5, 5, 7, 9], "stdev"), Math.sqrt(32 / 7), 1e-12);
    // offered on a field's menu, named the way a person reads them
    expect(aggOptionsFor({})).toEqual(expect.arrayContaining(["product", "countNumbers", "stdev", "stdevp", "var", "varp"]));
    expect(["product", "countNumbers", "stdev", "stdevp", "var", "varp"].map((a) => aggName(a as AggFn))).toEqual(["Product", "Count (numbers only)", "Standard deviation (sample)", "Standard deviation (population)", "Variance (sample)", "Variance (population)"]);
  });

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
  ok("P14.S084b", "Grouping in the pivot: a date field by years, quarters, months, weeks, days, weekday or month of the year (each one summing to 6315); numbers into bins of 500; items by hand into named groups (East and West as Americas) with the rest kept or renamed; a mark picked in a grouped visual narrows the other visuals to the rows of the group", () => {
    const grouped = (grouping: FieldGrouping, id = "order_date"): Field => ({ ...dimension(id), grouping });
    const by = (field: Field, scene: Scene = {}): ChartDataRow[] => chart(widget("w", "matrix", { columns: [field], rows: [measure("sales")] }), scene);
    const when = (r: Record<string, unknown>): Date => new Date(Number(r.order_date));
    const sumBy = (key: (r: Record<string, unknown>) => string): Record<string, number> => {
      const out: Record<string, number> = {};
      for (const r of dataset.records) out[key(r)] = (out[key(r)] ?? 0) + Number(r.sales);
      return out;
    };
    const isoWeekOf = (d: Date): string => {
      // the Thursday of the week decides its year, and the week counts the Thursdays of that year
      const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      const thursday = new Date(day.getTime() + (3 - ((day.getUTCDay() + 6) % 7)) * 864e5);
      const dayOfYear = (thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 864e5;
      return `${thursday.getUTCFullYear()}-W${String(Math.floor(dayOfYear / 7) + 1).padStart(2, "0")}`;
    };
    const pad2 = (n: number) => String(n).padStart(2, "0");
    // years, quarters, months, days: summed by hand from the dates
    expect(asMap(by(grouped({ grain: "year" })), "sales")).toEqual({ "2024": 6315 });
    expect(asMap(by(grouped({ grain: "quarter" })), "sales")).toEqual(sumBy((r) => `${when(r).getUTCFullYear()} Q${Math.floor(when(r).getUTCMonth() / 3) + 1}`));
    expect(Object.keys(asMap(by(grouped({ grain: "quarter" })), "sales"))).toEqual(["2024 Q1", "2024 Q2"]);
    expect(asMap(by(grouped({ grain: "month" })), "sales")).toEqual(sumBy((r) => `${when(r).getUTCFullYear()}-${pad2(when(r).getUTCMonth() + 1)}`));
    expect(Object.values(asMap(by(grouped({ grain: "month" })), "sales"))).toEqual([1740, 250, 2480, 250, 1225, 370]); // the same six months the month column gave
    expect(asMap(by(grouped({ grain: "day" })), "sales")).toEqual(sumBy((r) => when(r).toISOString().slice(0, 10)));
    // the ISO week: the week with the year's first Thursday is week 1 (10 June 2024 is in week 24, 1 January 2024 in week 1, 31 December 2023 in week 52)
    const weeks = by(grouped({ grain: "week" }));
    expect(weeks.map((r) => r.name)).toEqual([...new Set(dataset.records.map((r) => isoWeekOf(when(r))))].sort());
    expect(total(weeks, "sales")).toBe(6315);
    expect(isoWeekOf(new Date(Date.UTC(2024, 5, 10)))).toBe("2024-W24");
    expect(grainLabel("2024-01-01", "week")).toBe("2024-W01");
    expect(grainLabel("2023-12-31", "week")).toBe("2023-W52");
    expect(grainLabel("2021-01-03", "week")).toBe("2020-W53");
    // the parts of a date that repeat: in the order of the week and of the year, not alphabetical
    const weekdays = by(grouped({ grain: "weekday" })).map((r) => r.name as string);
    expect(weekdays).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].filter((d) => weekdays.includes(d)));
    expect(weekdays.length).toBeGreaterThan(1);
    expect(by(grouped({ grain: "month-of-year" })).map((r) => r.name)).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun"]);
    expect(by(grouped({ grain: "quarter-of-year" })).map((r) => r.name)).toEqual(["Q1", "Q2"]);
    expect(grainLabel("2024-03-05T14:45:00", "hour")).toBe("2024-03-05 14:00");
    expect(grainLabel("not a date", "year")).toBeNull();
    expect(groupedValue("not a date", { grain: "year" })).toBe("not a date"); // text that is no date keeps its own name
    expect(groupedValue(null, { grain: "year" })).toBe("");
    // numbers into bins of 500, counted from 0
    const bins = by(grouped({ binSize: 500 }, "sales"));
    expect(asMap(bins, "sales")).toEqual(sumBy((r) => { const lo = Math.floor(Number(r.sales) / 500) * 500; return `${lo}-${lo + 499}`; }));
    expect(bins.map((r) => r.name)).toEqual(["0-499", "500-999", "1000-1499", "2000-2499"].filter((n) => bins.some((r) => r.name === n)));
    expect(binLabel(1250.5, 500)).toBe("1000-1499"); // a number with a fraction is placed in the bin it falls in
    expect(binLabel(7, 5, 2)).toBe("7-11");
    expect(binLabel(0.3, 0.25)).toBe("0.25 to <0.5");
    expect(binLabel("12", 10)).toBe("10-19");
    expect(binLabel("x", 10)).toBeNull();
    // groups made by hand: East and West are one group; the rest keep their own names, or are put together
    const americas: FieldGrouping = { groups: [{ name: "Americas", members: ["East", "West"] }] };
    const regionSums = sumBy((r) => String(r.region));
    expect(asMap(by(grouped(americas, "region")), "sales")).toEqual({ Americas: regionSums.East + regionSums.West, Asia: regionSums.Asia, Europe: regionSums.Europe, Unknown: regionSums.Unknown });
    const withRest = asMap(by(grouped({ ...americas, rest: "Other" }, "region")), "sales");
    expect(withRest).toEqual({ Americas: regionSums.East + regionSums.West, Other: regionSums.Asia + regionSums.Europe + regionSums.Unknown });
    expect(by(grouped({ groups: [{ name: "Far", members: ["Asia"] }, { name: "Near", members: ["East"] }], rest: "Rest" }, "region")).map((r) => r.name)).toEqual(["Far", "Near", "Rest"]); // in the order the groups were made
    // a few months grouped into a season on top of the months
    const seasons = asMap(by(grouped({ grain: "month", groups: [{ name: "Winter", members: ["2024-01", "2024-02"] }] })), "sales");
    expect(seasons.Winter).toBe(1740 + 250);
    expect(seasons["2024-03"]).toBe(2480);
    // a mark picked in a grouped visual is a filter on the field itself: the other visuals narrow to the rows of the group
    const quarterField = `order_date::group::${JSON.stringify({ grain: "quarter" })}`;
    expect(groupedFieldId("order_date", { grain: "quarter" })).toBe(quarterField);
    expect(parseGroupedFieldId(quarterField)).toEqual({ field: "order_date", grouping: { grain: "quarter" } });
    const pick = { field: quarterField, value: "2024 Q2", sourceWidgetId: "w" };
    const secondQuarter = dataset.records.filter((r) => when(r).getUTCMonth() >= 3);
    const regionsAfter = asMap(chart(widget("other", "column", { columns: [dimension("region")], rows: [measure("sales")] }), { crossFilter: pick }), "sales");
    const expectedRegions: Record<string, number> = {};
    for (const r of secondQuarter) expectedRegions[String(r.region)] = (expectedRegions[String(r.region)] ?? 0) + Number(r.sales);
    expect(regionsAfter).toEqual(expectedRegions);
    expect(card(measure("sales"), { crossFilter: pick })).toBe(secondQuarter.reduce((s, r) => s + Number(r.sales), 0));
    // the visual itself, picked in, keeps all of its groups when it is told to highlight or is the source
    expect(asMap(by(grouped({ grain: "quarter" }), { crossFilter: pick }), "sales")).toEqual(sumBy((r) => `${when(r).getUTCFullYear()} Q${Math.floor(when(r).getUTCMonth() / 3) + 1}`));
    // a group is also a column (colour) of the visual
    const split = chart(widget("w", "matrix", { columns: [grouped({ grain: "quarter" })], rows: [measure("sales")], color: [dimension("region")] }));
    expect(split.map((r) => r.name)).toEqual(["2024 Q1", "2024 Q2"]);
    expect(describeGrouping({ grain: "month", groups: [{ name: "W", members: ["a"] }] })).toBe("by months, 1 group");
    expect(describeGrouping({ binSize: 100 })).toBe("in bins of 100");
    expect(describeGrouping({})).toBe("not grouped");
  });

  ok("P14.S085", "Calculated field Margin = profit / sales is worked out on the sums: 34.28% in total and, for East, East's profit over East's sales — not the average of the lines' ratios", () => {
    const margin = calculated("m", "Margin", "DIVIDE(SUM([profit]), SUM([sales]))");
    near(card(calculatedField(margin), { calcs: [margin] }), 0.3428, RATIO, "total");
    const byRegion = asMap(chart(widget("w", "matrix", { columns: [dimension("region")], rows: [calculatedField(margin)] }), { calcs: [margin] }), "__calc_m");
    near(byRegion.East, handSum("profit", (r) => r.region === "East") / 3900, RATIO, "East");
    const lineAverage = dataset.records.filter((r) => r.region === "East").reduce((s, r) => s + Number(r.margin), 0) / 5;
    expect(Math.abs(byRegion.East - lineAverage)).toBeGreaterThan(0.001);
  });
  ok("P14.S085b", "Calculated items: Americas = [East] + [West] is one more row of the Region field, worked out for every value field; a ratio of items, an item built on an earlier item, items on the Color field as series, and an item that names something that is not there is left out and reported", () => {
    const sums = (key: string): Record<string, number> => {
      const out: Record<string, number> = {};
      for (const r of dataset.records) out[String(r.region)] = (out[String(r.region)] ?? 0) + Number(r[key]);
      return out;
    };
    const sales = sums("sales");
    const profit = sums("profit");
    const withItems = (items: CalculatedItem[]): Field => ({ ...dimension("region"), calculatedItems: items });
    const americas = { id: "a", name: "Americas", formula: "[East] + [West]" };
    const rows = chart(widget("w", "matrix", { columns: [withItems([americas, { id: "b", name: "East share", formula: "[East] / [Americas]" }])], rows: [measure("sales"), measure("profit")] }));
    // the members come first, as the visual draws them, and the calculated items after them in the order they were made
    expect(rows.map((r) => r.name)).toEqual(["East", "West", "Asia", "Europe", "Unknown", "Americas", "East share"]);
    const row = (name: string) => rows.find((r) => r.name === name)!;
    near(row("Americas").sales as number, sales.East + sales.West, 1e-9, "sales");
    near(row("Americas").profit as number, profit.East + profit.West, 1e-9, "profit");
    near(row("East share").sales as number, sales.East / (sales.East + sales.West), 1e-12, "share of sales");
    near(row("East share").profit as number, profit.East / (profit.East + profit.West), 1e-12, "share of profit");
    expect(row("East").sales).toBe(sales.East); // the members are as they were
    // the formula reads the numbers shown: an average of the items, not the average of the rows of two items together
    const averages = chart(widget("w", "matrix", { columns: [withItems([{ id: "m", name: "Mean of E and W", formula: "([East] + [West]) / 2" }])], rows: [measure("sales", "avg")] }));
    const avgOf = (region: string) => { const v = dataset.records.filter((r) => r.region === region).map((r) => Number(r.sales)); return v.reduce((s, x) => s + x, 0) / v.length; };
    near(averages.find((r) => r.name === "Mean of E and W")!.sales as number, (avgOf("East") + avgOf("West")) / 2, 1e-9);
    // items in the Color well are series: Americas is one more column of every row
    const split = chartResult(widget("w", "matrix", { columns: [dimension("category")], rows: [measure("sales")], color: [withItems([americas])] }));
    expect(split.measureKeys).toContain("Americas");
    for (const r of split.chartData) {
      const inCategory = (region: string) => dataset.records.filter((x) => x.category === r.name && x.region === region).reduce((s, x) => s + Number(x.sales), 0);
      near(r.Americas as number, inCategory("East") + inCategory("West"), 1e-9, String(r.name));
    }
    // a name that is not an item, a formula that cannot be read and a duplicate name are left out, with the reason
    const broken = chartResult(widget("w", "matrix", { columns: [withItems([{ id: "x", name: "Ghost", formula: "[East] + [Mars]" }, { id: "y", name: "Bad", formula: "[East] +" }, { id: "z", name: "East", formula: "[West]" }, americas])], rows: [measure("sales")] }));
    expect(broken.chartData.map((r) => r.name)).toEqual(["East", "West", "Asia", "Europe", "Unknown", "Americas"]);
    expect(broken.itemProblems).toHaveLength(3);
    expect(broken.itemProblems![0]).toMatch(/Ghost names \[Mars\], which is not an item of this field/);
    expect(broken.itemProblems![2]).toMatch(/East is already an item/);
    expect(checkItem({ name: "", formula: "[East]" }, ["East"])).toBe("The item has no name.");
    expect(checkItem({ name: "Both", formula: "[East] * 2" }, ["East"])).toBeNull();
    // with the field grouped as well, the formula names the groups
    const grouped = chart(widget("w", "matrix", { columns: [{ ...dimension("region"), grouping: { groups: [{ name: "Americas", members: ["East", "West"] }] }, calculatedItems: [{ id: "r", name: "Americas and Asia", formula: "[Americas] + [Asia]" }] }], rows: [measure("sales")] }));
    near(grouped.find((r) => r.name === "Americas and Asia")!.sales as number, sales.East + sales.West + sales.Asia, 1e-9);
  });

  ok("P14.S086", "Totals: a matrix shows a grand-total row and column that can be switched off", () => {
    const rows = regionCategory();
    const keys3 = ["Furniture", "Office Supplies", "Technology"];
    expect(renderChart("matrix", rows, { measureKeys: keys3, showTotals: true }).body.querySelector("tfoot")).not.toBeNull();
    expect(renderChart("matrix", rows, { measureKeys: keys3, showTotals: false }).body.querySelector("tfoot")).toBeNull();
  }, { level: "L1" });
  ok("P14.S086b", "Report layouts: compact (levels in one column), outline (a column for each level, the item above its rows), tabular (the subtotal under the rows, the item named on its first row); repeat item labels, a blank row after each item, subtotals above, under or off — on Region > Category, whose East has three categories adding up to 3900", () => {
    const rows = chart(widget("w", "matrix", { columns: [dimension("region"), dimension("category")], rows: [measure("sales")] }, { expandedRows: "all" }));
    const regions = [...new Set(dataset.records.map((r) => String(r.region)))];
    const categoriesOf = (region: string) => [...new Set(dataset.records.filter((r) => r.region === region).map((r) => String(r.category)))];
    const children = regions.reduce((n, region) => n + categoriesOf(region).length, 0);
    expect(rows).toHaveLength(regions.length + children);
    const draw = (options: Record<string, unknown> = {}) => renderChart("matrix", rows, { measureKeys: ["sales"], levelFields: ["region", "category"], ...options });
    const cells = (tr: Element): string[] => Array.from(tr.querySelectorAll("td")).map((td) => (td.textContent ?? "").replace(/^[▾▸]/, ""));
    const body = (options: Record<string, unknown> = {}): string[][] => Array.from(draw(options).body.querySelectorAll("tbody tr:not(.blank-row)")).map(cells);
    // compact: one label column, the rows under an item indented
    const compact = body();
    expect(compact[0]).toHaveLength(2);
    expect(compact.map((r) => r[0])).toEqual(rows.map((r) => r.name));
    const eastTotal = compact[0][1];
    expect(draw().body.querySelectorAll("thead th")).toHaveLength(2);
    // outline: a column for each level; East's own row says East and nothing else, its rows say their category in the second column
    const outline = body({ matrixLayout: "outline" });
    expect(draw({ matrixLayout: "outline" }).body.querySelectorAll("thead th")).toHaveLength(3);
    expect(Array.from(draw({ matrixLayout: "outline" }).body.querySelectorAll("thead th")).map((th) => th.textContent)).toEqual(["region", "category", "sales"]);
    expect(outline[0].slice(0, 2)).toEqual(["East", ""]);
    expect(outline[0][2]).toBe(eastTotal);
    expect(outline[1].slice(0, 2)).toEqual(["", categoriesOf("East")[0]]);
    expect(outline.filter((r) => r[0] !== "")).toHaveLength(regions.length);
    // repeat item labels: every row names its item
    const repeated = body({ matrixLayout: "outline", repeatLabels: true });
    expect(repeated[1].slice(0, 2)).toEqual(["East", categoriesOf("East")[0]]);
    expect(repeated.every((r) => r[0] !== "")).toBe(true);
    // tabular: the subtotal is under the rows it adds up, named Total, and the first row under an item names it
    const tabular = body({ matrixLayout: "tabular" });
    const eastRows = categoriesOf("East").length;
    expect(tabular[0].slice(0, 2)).toEqual(["East", categoriesOf("East")[0]]);
    expect(tabular[1][0]).toBe("");
    expect(tabular[eastRows].slice(0, 2)).toEqual(["East Total", ""]);
    expect(tabular[eastRows][2]).toBe(eastTotal);
    expect(tabular).toHaveLength(compact.length);
    // the subtotal is the same row the other layouts have above, with the same number
    const tabularTop = body({ matrixLayout: "tabular", subtotals: "top" });
    expect(tabularTop[0].slice(0, 2)).toEqual(["East", ""]);
    // subtotals off: the item is a heading with no number, and its rows keep theirs
    const headings = body({ matrixLayout: "outline", subtotals: "off" });
    expect(headings[0].slice(0, 3)).toEqual(["East", "", ""]);
    expect(headings[1][2]).not.toBe("");
    // subtotals under the rows in the compact form too
    const under = body({ subtotals: "bottom" });
    expect(under[eastRows][0]).toBe("East");
    expect(under[0][0]).toBe(categoriesOf("East")[0]);
    // a blank row after each item of the top level
    expect(draw({ blankRows: true }).body.querySelectorAll("tr.blank-row")).toHaveLength(regions.length);
    expect(draw().body.querySelectorAll("tr.blank-row")).toHaveLength(0);
    // the grand total spans the label columns; the totals are of the top level only
    const outlined = draw({ matrixLayout: "outline" });
    expect(outlined.body.querySelector("tfoot td")?.getAttribute("colspan")).toBe("2");
    expect(outlined.body.querySelector("tfoot td:last-child")?.textContent).toBe(draw().body.querySelector("tfoot td:last-child")?.textContent);
    // only the rows that are open show a level: a closed matrix has one label column in every layout
    const closed = renderChart("matrix", chart(widget("w", "matrix", { columns: [dimension("region"), dimension("category")], rows: [measure("sales")] })), { measureKeys: ["sales"], matrixLayout: "outline" });
    expect(closed.body.querySelectorAll("thead th")).toHaveLength(2);
  });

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
  ok("P14.S089", "Show report filter pages: one copy of the dashboard for each region (East, West, Asia, Europe, Unknown), each filtered to its region with the filter locked — East's page shows 3900 and the pages add up to 6315 — with visuals that have ids of their own and keep their links, and blank values left out", () => {
    const card1 = widget("card", "card", { rows: [measure("sales")] }, { tooltipWidgetId: "bars", groupId: "g1" });
    const bars = widget("bars", "column", { columns: [dimension("category")], rows: [measure("sales")] }, { groupId: "g1", slicerExclusions: ["card"] });
    const pivot = widget("pivot", "matrix", { columns: [dimension("category")], rows: [measure("sales")] });
    const linked = { ...chartFromPivot(pivot, "pivot-chart"), pivotSource: "pivot" };
    const source: DashboardPage = {
      id: "p1", name: "Sales", widgets: [card1, bars, pivot, linked], filters: { segments: {}, regions: {}, dateRange: [0, 0] } as never, crossFilter: { field: "category", value: "Technology", sourceWidgetId: "bars" },
      filterConditions: [condition({ id: "keep", field: "status", op: "not_in", values: ["Cancelled"], scope: "visual", widgetId: "bars" })],
    };
    const { values, total } = valuesToSplitBy(dataset.records, "region");
    expect(values).toEqual(["East", "West", "Asia", "Europe", "Unknown"]);
    expect(total).toBe(5);
    expect(valuesToSplitBy(dataset.records, "ship_date", 3)).toMatchObject({ total: 11 }); // the blank one is not a value
    expect(valuesToSplitBy(dataset.records, "ship_date", 3).values).toHaveLength(3);
    let n = 0;
    const pages = pagesPerValue(source, "region", values, { newId: () => `id${++n}` });
    expect(pages.map((p) => p.name)).toEqual(["Sales: East", "Sales: West", "Sales: Asia", "Sales: Europe", "Sales: Unknown"]);
    // each page sees only its region: the numbers are the region's own
    const salesOf = (page: DashboardPage): number => card(measure("sales"), { page: page.filterConditions }, page.widgets[0].id);
    expect(pages.map(salesOf)).toEqual(values.map((region) => handSum("sales", (r) => r.region === region)));
    expect(salesOf(pages[0])).toBe(3900);
    expect(pages.reduce((s, p) => s + salesOf(p), 0)).toBe(6315);
    // the filter is the region's and cannot be taken off; the page's own filters come along, tied to the copy of their visual
    const east = pages[0];
    expect(east.filterConditions.at(-1)).toMatchObject({ field: "region", op: "in", values: ["East"], scope: "page", locked: true });
    expect(east.filterConditions[0]).toMatchObject({ field: "status", op: "not_in", widgetId: east.widgets[1].id });
    expect(pagesPerValue(source, "region", ["East"], { lockFilter: false, newId: () => `x${++n}` })[0].filterConditions.at(-1)?.locked).toBeUndefined();
    expect(east.crossFilter).toBeNull();
    // every visual of every page has an id of its own, and the links between visuals point inside the copy
    const ids = pages.flatMap((p) => [p.id, ...p.widgets.map((w) => w.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(east.widgets[0].tooltipWidgetId).toBe(east.widgets[1].id);
    expect(east.widgets[1].slicerExclusions).toEqual([east.widgets[0].id]);
    expect(east.widgets[3].pivotSource).toBe(east.widgets[2].id);
    expect(east.widgets[0].groupId).toBe(east.widgets[1].groupId);
    expect(east.widgets[0].groupId).not.toBe("g1");
    expect(east.widgets[0].groupId).not.toBe(pages[1].widgets[0].groupId);
    // the source page is left as it was, and the copies go in after it
    expect(source.widgets.map((w) => w.id)).toEqual(["card", "bars", "pivot", "pivot-chart"]);
    expect(insertAfter([{ id: "a" }, { id: "p1" }, { id: "z" }], "p1", [{ id: "n1" }, { id: "n2" }]).map((p) => p.id)).toEqual(["a", "p1", "n1", "n2", "z"]);
  });
  audited("P14.S090", "Refresh: a dashboard follows its dataset when a pipeline publishes a new version, and can be held on a version", [{ file: "components/studio/dashboard/PipelineRefreshBanner.tsx" }, { file: "components/studio/dashboard/DashboardDataVersions.tsx" }], { level: "L1" });
  outOfScope("P14.S091", "GETPIVOTDATA references to pivot cells", "Spreadsheet addressing by design: pivot cells are not addressable from other cells; a measure is read in a formula by name, and a visual's numbers are drilled to, not referenced.");
  ok("P14.S092", "A pivot on the semantic model: Region down and the model's measures Sales and Orders in the cells (East 3900), Category across (East / Technology 3480), a hierarchy opened level by level, a KPI with its target and status (East at 78% of 5000 is amber), a filter, and a role that narrows every cell", async () => {
    const base = await miniModel(engine, t);
    const model = new SemanticModel({
      ...base.def,
      measures: [...(base.def.measures ?? []), { name: "Sales vs Target", expression: "[Sales]", kpi: { target: "Target", thresholds: [0.75, 0.95] } }],
      hierarchies: [{ table: "Product", name: "Product", levels: ["category", "sub_category", "product_name"] }],
      roles: [{ name: "East region", tableFilters: [{ table: "Region", expression: 'Region[region] = "East"' }] }],
    }, { today: 45473 });
    const handBy = (key: string, where: (r: Record<string, unknown>) => boolean = () => true) => {
      const out: Record<string, number> = {};
      for (const r of dataset.records.filter(where)) out[String(r.region)] = (out[String(r.region)] ?? 0) + Number(r[key]);
      return out;
    };
    // the measures in the cells, by the model's own definitions
    const flat = modelPivot(model, { rows: ["Customer[region]"], measures: ["Sales", "Orders"] });
    expect(flat.measureKeys).toEqual(["Sales", "Orders"]);
    const sales = handBy("sales");
    const orders: Record<string, number> = {};
    for (const r of dataset.records) orders[String(r.region)] = (orders[String(r.region)] ?? 0) + 1;
    const rowOf = (name: string) => flat.chartData.find((r) => r.name === name)!;
    expect(rowOf("East")).toMatchObject({ Sales: 3900, Orders: orders.East });
    for (const [region, value] of Object.entries(sales)) {
      const row = flat.chartData.find((r) => r.name === region || (region === "Unknown" && r.name === "(blank)"));
      expect(row, region).toBeDefined();
      near(row!.Sales as number, value, 1e-9, region);
    }
    expect(flat.formats.Sales).toBe("$#,0");
    expect(flat.dax[0]).toMatch(/SUMMARIZECOLUMNS\(Customer\[region\], "v0", \[Sales\], "v1", \[Orders\]\)/);
    // the Matrix visual draws what the model gives
    const drawn = renderChart("matrix", flat.chartData, { measureKeys: flat.measureKeys });
    expect(drawn.body.querySelectorAll("tbody tr")).toHaveLength(flat.chartData.length);
    // Category across the top: one measure, the series are the categories
    const across = modelPivot(model, { rows: ["Customer[region]"], columns: "Product[category]", measures: ["Sales"] });
    expect(across.measureKeys.slice().sort()).toEqual(["Furniture", "Office Supplies", "Technology"]);
    expect(across.chartData.find((r) => r.name === "East")).toMatchObject({ Furniture: 320, "Office Supplies": 100, Technology: 3480 }); // GOLD-05
    expect(() => modelPivot(model, { rows: ["Customer[region]"], columns: "Product[category]", measures: ["Sales", "Orders"] })).toThrow(/one measure/);
    // a filter narrows every cell
    const technology = modelPivot(model, { rows: ["Customer[region]"], measures: ["Sales"], filters: [{ column: "Product[category]", values: ["Technology"] }] });
    expect(technology.chartData.find((r) => r.name === "East")!.Sales).toBe(3480);
    expect(technology.chartData.reduce((s, r) => s + (r.Sales as number), 0)).toBe(4930);
    // a hierarchy: the top level closed, then Technology opened, then everything
    const closed = modelPivot(model, { hierarchy: "Product", measures: ["Sales"] });
    expect(closed.chartData.map((r) => [r.name, r.Sales])).toEqual([["Furniture", 1085], ["Office Supplies", 300], ["Technology", 4930]]);
    expect(closed.chartData.every((r) => r.__depth === 0 && r.__expandable === 1 && r.__open === 0)).toBe(true);
    const opened = modelPivot(model, { hierarchy: "Product", measures: ["Sales"], expandedRows: [rowKey([], "Technology")] });
    const names = opened.chartData.map((r) => r.name);
    expect(names.slice(names.indexOf("Technology"), names.indexOf("Technology") + 3)).toEqual(["Technology", "Accessories", "Computers"]); // the sub-categories under it, in order
    expect(opened.chartData.find((r) => r.name === "Computers")).toMatchObject({ __depth: 1, Sales: 4630 });
    expect(opened.chartData.find((r) => r.name === "Chairs")).toBeUndefined(); // Furniture is still closed
    const everything = modelPivot(model, { hierarchy: "Product", measures: ["Sales"], expandedRows: "all" });
    expect(everything.chartData.find((r) => r.name === "Laptop Pro 14")).toMatchObject({ __depth: 2, Sales: 4630 });
    expect(everything.chartData.find((r) => r.name === "Laptop Pro 14")!.__expandable).toBeUndefined(); // the last level has nothing under it
    // the Matrix draws the hierarchy with its arrows, like a pivot of a dataset
    const tree = renderChart("matrix", opened.chartData, { measureKeys: ["Sales"], levelFields: ["category", "sub_category", "product_name"] });
    expect(tree.body.querySelectorAll(".row-toggle").length).toBeGreaterThan(0);
    // KPI: the value against its target, with the status of the two thresholds
    const kpi = modelPivot(model, { rows: ["Region[region]"], measures: ["Sales vs Target"], kpi: true });
    expect(kpi.measureKeys).toEqual(["Sales vs Target", "Sales vs Target target", "Sales vs Target status"]);
    const east = kpi.chartData.find((r) => r.name === "East")!;
    expect([east["Sales vs Target"], east["Sales vs Target target"], east["Sales vs Target status"]]).toEqual([3900, 5000, 0]);
    expect(model.kpi("Sales vs Target", { roles: ["East region"] }).status).toBe(east["Sales vs Target status"]); // the same status the KPI itself gives
    // the person's role: a row filter that narrows every cell
    const asEast = modelPivot(model, { rows: ["Region[region]"], measures: ["Sales"] }, { roles: ["East region"] });
    expect(asEast.chartData.map((r) => [r.name, r.Sales])).toEqual([["East", 3900]]);
    // mistakes are said
    expect(() => modelPivot(model, { rows: ["Customer[region]"], measures: ["Nope"] })).toThrow(/no measure \[Nope\]/);
    expect(() => modelPivot(model, { rows: ["region"], measures: ["Sales"] })).toThrow(/Table\[Column\]/);
    expect(() => modelPivot(model, { measures: ["Sales"] })).toThrow(/rows/);
    expect(splitReference("'Order lines'[sku]")).toEqual({ table: "Order lines", column: "sku" });
  });
  outOfScope("P14.S093", "Convert a pivot to CUBE formulas", "Excel-specific: converting a pivot to CUBE formulas needs an OLAP cube connection; the semantic model answers DAX queries (P07) instead.");
  ok("P14.S094", "Recommended pivots: a handful of pivots over the orders, each with its reason — Sales by Region (East is 62% of the sales), Sales over the order date by month (6 months), two small fields crossed — never an order id or a column that does not vary, in the same order every time, and each builds into a matrix with the right numbers", () => {
    const fields: PivotFieldInput[] = enriched.df.columns.map((c) => ({ id: c.name, name: c.name, type: c.type === "float64" || c.type === "int64" ? "measure" : "dimension" }));
    const list = recommendPivots(dataset.records, fields);
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list.length).toBeLessThanOrEqual(6);
    expect(list.map((s) => s.score)).toEqual([...list.map((s) => s.score)].sort((a, b) => b - a)); // best first
    expect(list.every((s) => s.title !== "" && s.why !== "")).toBe(true);
    expect(recommendPivots(dataset.records, fields)).toEqual(list); // the same data gives the same list
    expect(recommendPivots(dataset.records, fields, { limit: 2 })).toHaveLength(2);
    // an id says nothing: no suggestion is a pivot by order id or customer id
    expect(list.some((s) => s.rowField === "order_id" || s.columnField === "order_id" || s.rowField === "cust_id")).toBe(false);
    // the order date, grouped by the part that gives a readable number of periods: six months
    const overTime = list.find((s) => s.rowField === "order_date");
    expect(overTime?.grouping).toEqual({ grain: "month" });
    expect(overTime?.why).toMatch(/^6 months;/);
    // the reasons are true: the share of the East in the sales, and the range of the sales by region
    const byRegion = list.find((s) => s.rowField === "region" && !s.columnField && s.measure.id === "sales");
    if (byRegion) {
      const east = handSum("sales", (r) => r.region === "East") / handSum("sales");
      expect(byRegion.why).toBe(east >= 0.5 ? `East is ${Math.round(east * 100)}% of sales` : byRegion.why);
    }
    // each suggestion builds into a matrix whose numbers add up to the total of the measure
    list.forEach((s, i) => {
      const built = pivotWidget(s, fields, { id: `w${i}`, datasetId: "d1" });
      expect(built.chartType).toBe("matrix");
      expect(built.shelves.columns[0].id).toBe(s.rowField);
      const rows = chart(built);
      expect(rows.length, s.title).toBeGreaterThan(1);
      if (!s.columnField && s.measure.agg === "sum") near(total(rows, s.measure.id), handSum(s.measure.id), 1e-6, s.title);
    });
    // two fields crossed put the second in the colour well
    const crossed = list.find((s) => s.columnField);
    if (crossed) expect(pivotWidget(crossed, fields, { id: "x", datasetId: "d1" }).shelves.color[0].id).toBe(crossed.columnField);
    // a column that does not vary is not a number to add up, and nothing is suggested from a single row
    const withConstant = dataset.records.map((r) => ({ ...r, flat: 5 }));
    expect(recommendPivots(withConstant, [...fields, { id: "flat", name: "flat", type: "measure" }]).some((s) => s.measure.id === "flat")).toBe(false);
    expect(recommendPivots(dataset.records.slice(0, 1), fields)).toEqual([]);
    // nothing to add up: the rows are counted
    const dimensionsOnly = recommendPivots(dataset.records, fields.filter((f) => f.type === "dimension"), { limit: 20 });
    expect(dimensionsOnly.length).toBeGreaterThan(0);
    expect(dimensionsOnly.every((s) => s.measure.id === "__rows__")).toBe(true);
    const counted = chart(pivotWidget(dimensionsOnly.find((s) => s.rowField === "region")!, fields, { id: "c", datasetId: "d1" }));
    expect(Object.fromEntries(counted.map((r) => [r.name, Object.values(r).find((v) => typeof v === "number")]))).toEqual(Object.fromEntries([...new Set(dataset.records.map((r) => String(r.region)))].map((region) => [region, dataset.records.filter((r) => r.region === region).length])));
    // the part of a date that reads well
    const days = (n: number, step: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2020, 0, 1) + i * step * 864e5).toISOString().slice(0, 10));
    expect(readableGrain(days(8, 365))).toBe("year");
    expect(readableGrain(days(10, 91))).toBe("quarter");
    expect(readableGrain(days(10, 30))).toBe("month");
    expect(readableGrain(days(12, 7))).toBe("week");
    expect(readableGrain(days(10, 1))).toBe("day");
    expect(readableGrain(["2024-01-05", "2024-01-05"])).toBeNull();
    expect(readableGrain(["not a date"])).toBeNull();
  });
  ok("P14.S095", "Pivot styles: seven styles change the header, the total row, the bands and the lines (Light blue has a blue header, Grid lines draws every cell), banded rows and columns can be switched, an unknown style falls back to the default, and a chart made from the pivot leaves the style behind", () => {
    const rows = regionCategory();
    const keys3 = ["Furniture", "Office Supplies", "Technology"];
    const draw = (options: Record<string, unknown> = {}) => renderChart("matrix", rows, { measureKeys: keys3, ...options });
    expect(MATRIX_STYLES.map((s) => s.id)).toEqual(["default", "light-blue", "medium-green", "warm", "dark", "minimal", "gridlines"]);
    expect(new Set(MATRIX_STYLES.map((s) => `${s.headerBg}|${s.rowBand}|${s.line}|${s.cellLine}`)).size).toBe(MATRIX_STYLES.length); // each style looks different
    const header = (options: Record<string, unknown>) => (draw(options).body.querySelector("thead th") as HTMLElement).getAttribute("style") ?? "";
    expect(header({ matrixStyle: "light-blue" })).toMatch(/#dbeafe|rgb\(219, 234, 254\)/);
    expect(header({ matrixStyle: "medium-green" })).toMatch(/#15803d|rgb\(21, 128, 61\)/);
    expect(header({})).toBe(header({ matrixStyle: "no-such-style" })); // unknown: the default
    expect(matrixStyleOf("no-such-style").id).toBe("default");
    expect(draw({ matrixStyle: "dark" }).body.querySelector("table")?.getAttribute("data-style")).toBe("dark");
    // banded rows are on unless switched off; banded columns tint every other value column
    const rowBackgrounds = (options: Record<string, unknown>) => Array.from(draw(options).body.querySelectorAll("tbody tr")).map((tr) => (tr as HTMLElement).style.background);
    expect(rowBackgrounds({}).some((b) => b !== "transparent" && b !== "")).toBe(true);
    expect(rowBackgrounds({ bandedRows: false }).every((b) => b === "transparent" || b === "")).toBe(true);
    const columnTint = (options: Record<string, unknown>) => Array.from(draw(options).body.querySelectorAll("tbody tr:first-child td")).map((td) => (td as HTMLElement).style.background);
    expect(columnTint({}).slice(1, 4).every((b) => b === "")).toBe(true);
    const banded = columnTint({ bandedColumns: true });
    expect(banded[1]).toBe(""); // the first value column is not tinted, the second is
    expect(banded[2]).not.toBe("");
    // the lines: a style with grid lines draws a line between cells
    expect(Array.from(draw({ matrixStyle: "gridlines" }).body.querySelectorAll("tbody td")).every((td) => (td as HTMLElement).style.borderRight !== "")).toBe(true);
    expect(Array.from(draw({}).body.querySelectorAll("tbody td")).some((td) => (td as HTMLElement).style.borderRight !== "")).toBe(false);
    // a chart made from the pivot keeps its fields and title but not the styles of a table
    const pivot = widget("m", "matrix", { columns: [dimension("region")], rows: [measure("sales")] });
    pivot.marks = { ...pivot.marks, title: "Sales by region", matrixStyle: "warm", bandedColumns: true, matrixLayout: "outline", subtotals: "bottom", repeatLabels: true, blankRows: true, showTotals: false };
    const made = chartFromPivot(pivot, "c");
    expect(made.marks.matrixStyle).toBeUndefined();
    expect(made.marks.bandedColumns).toBeUndefined();
    expect(made.marks.matrixLayout).toBeUndefined();
    expect(made.marks.subtotals).toBeUndefined();
    expect(made.marks.title).toBe("Sales by region");
    // the format painter carries the look of a pivot to another
    const painted = pasteFormat({ ...DEFAULT_MARKS }, copyFormat({ ...DEFAULT_MARKS, matrixStyle: "dark", bandedColumns: true }));
    expect(painted.matrixStyle).toBe("dark");
    expect(painted.bandedColumns).toBe(true);
  });
});

describe("P14 Stage G — collaboration & file behaviour", () => {
  outOfScope("P14.S100", "Real-time co-authoring with presence", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  audited("P14.S101", "Version history: datasets keep versions that can be opened and restored, and a project can be committed to Git", [{ file: "components/studio/dashboard/DashboardDataVersions.tsx" }, { file: "components/studio/SourceControl.tsx" }], { level: "L1" });
  ok("P14.S102", "Sheet views: a sort and a filter laid over the grid that are the viewer's own — Sales above 1000, highest first, gives 2280, 1200, 1150 — kept by name in this browser, applied again later, and never a step of the recipe; a source that cannot sort or filter says so", () => {
    const shown = applyGridView(ordersGrid(), { filters: [{ column: "sales", op: "gt", value: 1000 }], sort: [{ column: "sales", desc: true }] });
    expect(shown.active).toBe(true);
    expect(shown.skipped).toEqual([]);
    expect(shown.source.totalRows).toBe(3);
    return shown.source.getPage(0, 10).then((page) => {
      expect(page.rows.map((r) => r[columnOf("sales")])).toEqual([2280, 1200, 1150]);
      // a source that cannot do it is left as it was, and the view says what it skipped
      const unable = { ...ordersGrid(), sort: () => undefined, filter: () => undefined };
      const skipped = applyGridView(unable, { filters: [{ column: "sales", op: "gt", value: 1 }], sort: [{ column: "sales", desc: false }] });
      expect(skipped.active).toBe(false);
      expect(skipped.skipped).toEqual(["filter on sales", "sort"]);
      // views are kept by name, a view of the same name replaces it, and a table's views are its own
      const store = new Map<string, string>();
      const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
      const big: GridView = { id: "v1", name: "Big orders", sort: [{ column: "sales", desc: true }], filters: [{ column: "sales", op: "gt", value: 1000 }] };
      expect(saveViews("orders", withSavedView([], big), storage)).toBe(true);
      expect(loadViews("orders", storage)).toEqual([big]);
      expect(loadViews("customers", storage)).toEqual([]);
      const replaced = withSavedView([big], { ...big, id: "v2", name: "big ORDERS", filters: [] });
      expect(replaced).toHaveLength(1);
      expect(replaced[0].id).toBe("v2");
      // a saved view applied later gives the same rows
      const again = applyGridView(ordersGrid(), loadViews("orders", storage)[0]);
      expect(again.source.totalRows).toBe(3);
      store.set("dlway:grid-views:orders", "not json");
      expect(loadViews("orders", storage)).toEqual([]);
      expect(saveViews("orders", [big], null)).toBe(false);
      expect(loadViews("orders", null)).toEqual([]);
      // the table itself is untouched
      expect(ordersGrid().totalRows).toBe(12);
    });
  }, { level: "L1" });
  ok("P14.S103", "Show changes: the cells edited by hand are listed one by one — ship_date of order_id O1006: (empty) → 2024-03-24 — the added rows and every other step in the order they were done, with when; a step turned off is marked, and the list is a CSV file; a step added now carries the time", () => {
    const steps = [
      { id: "s1", transformId: "filter-rows", params: { conditions: [{ column: "status", operator: "neq", value: "Cancelled" }], logic: "AND", action: "keep" }, enabled: true, changedAt: Date.UTC(2024, 6, 1, 9, 30) },
      { id: "s2", transformId: "edit-cells", params: { edits: [{ column: "ship_date", row: 5, key: { column: "order_id", value: "O1006" }, from: null, to: "2024-03-24" }, { column: "qty", row: 7, from: 3, to: 4 }] }, enabled: true, changedAt: Date.UTC(2024, 6, 1, 9, 45) },
      { id: "s3", transformId: "add-rows", params: { rows: [{ values: { order_id: "O2001", qty: 2 } }] }, enabled: true },
      { id: "s4", transformId: "sort-rows", params: { columns: [{ column: "sales", direction: "desc" }] }, enabled: false, label: "Biggest first" },
    ] as never as PipelineStep[];
    const log = changeLog(steps);
    expect(log.map((e) => [e.kind, e.text])).toEqual([
      ["step", expect.stringContaining("status")],
      ["cell", "ship_date of order_id O1006: (empty) → 2024-03-24"],
      ["cell", "qty of row 8: 3 → 4"],
      ["row", "Row added: order_id = O2001, qty = 2"],
      ["step", "Biggest first"],
    ]);
    expect(log[1]).toMatchObject({ column: "ship_date", row: 6, key: { column: "order_id", value: "O1006" }, from: null, to: "2024-03-24", at: Date.UTC(2024, 6, 1, 9, 45), stepId: "s2" });
    expect(log[3].at).toBeNull(); // a step saved before steps were dated
    expect(log[4].disabled).toBe(true);
    expect(log.slice(0, 4).every((e) => !e.disabled)).toBe(true);
    const csv = changeLogCsv(log).split("\n");
    expect(csv[0]).toBe("when,kind,column,row,before,after,change");
    expect(csv[2]).toBe("2024-07-01T09:45:00.000Z,cell,ship_date,6,(empty),2024-03-24,ship_date of order_id O1006: (empty) → 2024-03-24");
    expect(csv[5]).toContain("Biggest first (off)");
    expect(changeLog([])).toEqual([]);
    // a step carries the time it was added or last changed
    const before = Date.now();
    const session = createSession({ recipeId: "r", datasetId: "d", baseVersionId: "v" });
    const { session: withStep, stepId } = addSessionStep(session, "sort-rows", { columns: [] });
    const added = withStep.pipeline.steps.find((s) => s.id === stepId)!;
    expect(added.changedAt).toBeGreaterThanOrEqual(before);
    const changed = updateSessionStep(withStep, stepId, { columns: [{ column: "sales", direction: "asc" }] }).pipeline.steps[0];
    expect(changed.changedAt).toBeGreaterThanOrEqual(added.changedAt!);
    expect(changeLog(withStep.pipeline.steps)[0].at).toBe(added.changedAt);
  }, { level: "L1" });
  ok("P14.S104", "Inspect document and accessibility checker: visuals with no title or description, an image without alternative text, text under 10px or under 4.5:1 contrast, overlapping visuals, series told apart by colour alone, hidden visuals, a visual whose dataset or field is gone, parameters and calculated fields nothing uses, picks that are email addresses — and a clean dashboard says so", () => {
    const at = (w: ReturnType<typeof widget>, x: number, y: number, width = 300, height = 200) => ({ ...w, x, y, width, height });
    const titled = (id: string, type: string, shelves: Parameters<typeof widget>[2], x: number, y: number, marks: Record<string, unknown> = {}) => {
      const w = at(widget(id, type, shelves), x, y);
      w.marks = { ...w.marks, title: `Title of ${id}`, ...marks } as typeof w.marks;
      return w;
    };
    const page = (id: string, widgets: ReturnType<typeof widget>[], filterConditions: FilterCondition[] = []): DashboardPage => ({ id, name: id, widgets, filters: {} as never, filterConditions, crossFilter: null });
    const datasets = [{ id: "d1", name: "Orders", headers: Object.keys(dataset.records[0]) }];
    const ids = (report: ReturnType<typeof inspectDashboard>) => report.issues.map((i) => i.id);

    // a clean dashboard
    const clean = inspectDashboard({ pages: [page("p", [titled("a", "column", { columns: [dimension("region")], rows: [measure("sales")] }, 0, 0), titled("b", "card", { rows: [measure("sales")] }, 400, 0)])], datasets });
    expect(clean.issues).toEqual([]);
    expect(clean.summary).toMatchObject({ pages: 1, visuals: 2, hiddenVisuals: 0, datasetsUsed: 1 });

    // accessibility: no title and no description, an image with no alternative text, small and pale text
    const bare = { ...at(widget("bare", "column", { columns: [dimension("region")], rows: [measure("sales")] }), 0, 0) };
    const picture = { ...at(widget("pic", "image", {}), 400, 0) };
    const small = titled("small", "column", { columns: [dimension("region")], rows: [measure("sales")] }, 0, 300, { fontSize: 8, titleColor: "#bbbbbb" });
    const report = inspectDashboard({ pages: [page("p", [bare, picture, small])], datasets, background: "#ffffff" });
    expect(ids(report)).toEqual(expect.arrayContaining(["alt:pic", "title:bare", "font:small", "contrast:title:small"]));
    expect(report.issues.find((i) => i.id === "alt:pic")!.severity).toBe("error");
    expect(report.issues.find((i) => i.id === "contrast:title:small")!.message).toMatch(/1\.9:1 against the background/);
    // a description or a title is enough; a description on the image clears its error
    const described = inspectDashboard({ pages: [page("p", [{ ...bare, altText: "Sales by region" }, { ...picture, altText: "The company logo" }])], datasets });
    expect(ids(described)).toEqual([]);
    // contrast by WCAG: black on white is 21, #767676 is the palest grey that passes on white, #777777 does not
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#767676", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#777777", "#ffffff")).toBeLessThan(4.5);
    expect(contrastRatio("#fff", "#000")).toBeCloseTo(21, 5);
    expect(contrastRatio("red", "#fff")).toBeNull();
    // overlapping visuals, and series told apart by colour alone
    const lower = titled("lower", "column", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] }, 50, 50);
    const upper = titled("upper", "line", { columns: [dimension("month")], rows: [measure("sales")] }, 0, 0);
    const crowded = inspectDashboard({ pages: [page("p", [upper, lower])], datasets });
    expect(ids(crowded)).toEqual(expect.arrayContaining(["overlap:upper:lower", "colour:lower"]));
    expect(ids(inspectDashboard({ pages: [page("p", [upper, { ...lower, x: 400 }])], datasets }))).not.toContain("overlap:upper:lower");
    expect(ids(inspectDashboard({ pages: [page("p", [upper, { ...lower, marks: { ...lower.marks, showLabels: true } }])], datasets }))).not.toContain("colour:lower"); // labels tell the series apart too

    // reading order: the order given first, then rows from the top, left to right
    const a = at(widget("a", "card", {}), 400, 0), b = at(widget("b", "card", {}), 0, 0), c = at(widget("c", "card", {}), 0, 300), d = { ...at(widget("d", "card", {}), 800, 600), readingOrder: 1 };
    expect(readingOrderOf([a, b, c, d])).toEqual(["d", "b", "a", "c"]);
    expect(inspectDashboard({ pages: [page("p", [a, b, c, d])], datasets }).readingOrder).toEqual([{ pageId: "p", widgetIds: ["d", "b", "a", "c"] }]);
    expect(ids(inspectDashboard({ pages: [page("p", [{ ...a, readingOrder: 2 }, { ...b, readingOrder: 2 }])], datasets }))).toContain("order:p");

    // what is hidden, broken or personal
    const hidden = { ...titled("hid", "column", { columns: [dimension("region")], rows: [measure("sales")] }, 0, 0), hidden: true };
    const orphan = { ...titled("orphan", "column", { columns: [dimension("region")], rows: [measure("sales")] }, 400, 0), datasetId: "gone" };
    const lostField = { ...titled("lost", "column", { columns: [dimension("not_a_column")], rows: [measure("sales")] }, 0, 300), datasetId: "d1" };
    const emails = { ...titled("who", "slicer", { columns: [dimension("cust_id")] }, 400, 300), datasetId: "d1", sliceSelection: ["ana@example.com"] };
    const withFilters = inspectDashboard({
      pages: [page("p", [hidden, orphan, lostField, emails], [condition({ id: "f1", field: "no_such_field", op: "in", values: ["x"] }), condition({ id: "f2", field: "cust_id", op: "in", values: ["+1 415 555 0100"] })])],
      datasets: [...datasets, { id: "d2", name: "Returns", headers: ["order_id"] }],
    });
    expect(ids(withFilters)).toEqual(expect.arrayContaining(["hidden:hid", "dataset:orphan", "fields:lost", "personal-slicer:who", "filter:f1", "personal:f2", "dataset-unused:d2"]));
    expect(withFilters.issues.find((i) => i.id === "dataset:orphan")!.severity).toBe("error");
    expect(withFilters.summary.hiddenVisuals).toBe(1);
    expect(withFilters.readingOrder[0].widgetIds).not.toContain("hid"); // a hidden visual is not read
    expect(inspectDashboard({ pages: [page("p", [])], datasets }).issues.map((i) => i.id)).toContain("empty:p");
    // the issues come with the errors first, each with what to do about it
    expect(withFilters.issues.map((i) => i.severity)).toEqual([...withFilters.issues.map((i) => i.severity)].sort((x, y) => ({ error: 0, warning: 1, tip: 2 })[x] - ({ error: 0, warning: 1, tip: 2 })[y]));
    expect(withFilters.issues.filter((i) => i.severity !== "tip").every((i) => !!i.fix)).toBe(true);

    // parameters and calculated fields nothing uses
    const usedParameter = { id: "p1", name: "Rate", kind: "number", currentValue: 1 } as never;
    const idleParameter = { id: "p2", name: "Idle", kind: "number", currentValue: 1 } as never;
    const margin = { id: "m", name: "Margin", expression: "SUM([profit]) / SUM([sales]) * [Rate]", resultType: "measure", datasetId: "d1" } as never;
    const idleCalc = { id: "z", name: "Unused calc", expression: "SUM([qty])", resultType: "measure", datasetId: "d1" } as never;
    const onShelf = titled("calc", "card", { rows: [{ ...calculatedField(margin), name: "Margin" }] }, 0, 0);
    const parametersReport = inspectDashboard({ pages: [page("p", [onShelf])], datasets, parameters: [usedParameter, idleParameter], calculatedFields: [margin, idleCalc] });
    expect(ids(parametersReport)).toEqual(expect.arrayContaining(["parameter:p2", "calc:z"]));
    expect(ids(parametersReport)).not.toContain("parameter:p1"); // read by a formula
    expect(ids(parametersReport)).not.toContain("calc:m"); // on a visual
    expect(parametersReport.summary).toMatchObject({ parameters: 2, calculatedFields: 2 });
  });
  ok("P14.S105", "Print setup and PDF of the grid: 60 orders print on 2 A4 pages with the column names repeated on the second, a print area of 5 rows prints only those, a page break after row 5 starts a new page, header and footer text with the page number, the date and the title, a wide table is narrowed to the page or continued on pages across, row numbers and grid lines, and the file reads back in a PDF reader", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => [`O${1000 + i}`, ["East", "West", "Asia"][i % 3], 100 + i * 10, 1 + (i % 5)] as (string | number)[]);
    const cols = [{ name: "order_id" }, { name: "region" }, { name: "sales", type: "float64" as const, format: { kind: "currency", currencySymbol: "$", decimalPlaces: 0 } as ColumnFormatSpec }, { name: "qty", type: "float64" as const }];
    const now = new Date(Date.UTC(2024, 5, 30));
    const base = { title: "Orders", header: { left: "&T", right: "&D" }, footer: { center: "Page &P of &N" }, now };
    const printed = printTable(cols, rows, base);
    // pages: as many rows as fit under the margins, one line of each page kept for the column names
    const rowHeight = 9 * 1.5 + 2;
    const perPage = Math.floor((841.89 - 54 - 54) / rowHeight) - 1;
    expect(printed.pages).toBe(Math.ceil(60 / perPage));
    expect(printed.grid).toEqual({ down: 2, across: 1 });
    const pdf = await readPdf(printed.bytes);
    expect(pdf.pages).toBe(2);
    expect(pdf.sizes[0]).toEqual([595.28, 841.89]);
    expect(pdf.text[0]).toEqual(expect.arrayContaining(["order_id", "region", "sales", "qty", "O1000", "East", "$100", "Orders", "2024-06-30", "Page 1 of 2"]));
    expect(pdf.text[1]).toEqual(expect.arrayContaining(["order_id", "O1059", "$690", "Page 2 of 2"])); // the column names come again
    expect(pdf.text[0]).not.toContain("O1059");
    expect(pdf.text[0].filter((s) => /^O10\d\d$/.test(s))).toHaveLength(perPage);
    expect(pdf.info.Title).toBe("Orders");
    // without the repeated header the second page begins with data
    const plain = await readPdf(printTable(cols, rows, { ...base, repeatHeader: false }).bytes);
    expect(plain.text[1]).not.toContain("order_id");
    expect(plain.text[0]).toContain("order_id");
    // the print area: rows 10 to 14 of the first two columns
    const area = await readPdf(printTable(cols, rows, { ...base, area: { r0: 10, r1: 14, c0: 0, c1: 1 } }).bytes);
    expect(area.pages).toBe(1);
    expect(area.text[0].filter((s) => /^O10\d\d$/.test(s))).toEqual(["O1010", "O1011", "O1012", "O1013", "O1014"]);
    expect(area.text[0]).not.toContain("sales");
    // a page break after row 5 (index 4): the first page has five rows
    const broken = await readPdf(printTable(cols, rows, { ...base, area: { r0: 0, r1: 11, c0: 0, c1: 3 }, pageBreaks: [4] }).bytes);
    expect(broken.pages).toBe(2);
    expect(broken.text[0].filter((s) => /^O10\d\d$/.test(s))).toEqual(["O1000", "O1001", "O1002", "O1003", "O1004"]);
    expect(broken.text[1].filter((s) => /^O10\d\d$/.test(s))[0]).toBe("O1005");
    // a wide table: continued on pages across, or narrowed to the page
    const wide = Array.from({ length: 12 }, (_, i) => ({ name: `column_${i + 1}` }));
    const wideRows = Array.from({ length: 5 }, (_, r) => wide.map((_c, c) => `value ${r}-${c} with some words`));
    const across = printTable(wide, wideRows, { ...base, orientation: "portrait" });
    expect(across.grid.across).toBeGreaterThan(1);
    expect(across.pages).toBe(across.grid.down * across.grid.across);
    const fitted = printTable(wide, wideRows, { ...base, orientation: "portrait", fitToWidth: true });
    expect(fitted.grid.across).toBe(1);
    expect(fitted.notes.join(" ")).toMatch(/narrowed to \d+%/);
    expect((await readPdf(fitted.bytes)).text[0].filter((s) => s.startsWith("col"))).toHaveLength(12); // all twelve columns are on the page, their names cut to the room they have
    // paper and orientation: a wide table prints on its side by itself; Letter is Letter
    expect((await readPdf(printTable(wide, wideRows, base).bytes)).sizes[0]).toEqual([841.89, 595.28]);
    expect((await readPdf(printTable(cols, rows, { ...base, paper: "Letter" }).bytes)).sizes[0]).toEqual([612, 792]);
    // row numbers, the label on every page, and the information
    const labelled = await readPdf(printTable(cols, rows, { ...base, rowNumbers: true, label: "CONFIDENTIAL", info: { author: "Ana", keywords: "Sensitivity: Confidential" } }).bytes);
    expect(labelled.text.every((page) => page.includes("CONFIDENTIAL"))).toBe(true);
    expect(labelled.text[1]).toContain("60");
    expect(labelled.info).toMatchObject({ Author: "Ana", Keywords: "Sensitivity: Confidential" });
    // text that does not fit is cut with dots; characters the PDF fonts lack are marked
    const cut = await readPdf(printTable([{ name: "t" }], [["x".repeat(400)], ["Zoë – “quoted” — 日本"]], { fitToWidth: true }).bytes);
    expect(cut.text[0].some((s) => s.endsWith("..."))).toBe(true);
    expect(cut.text[0]).toContain("Zoë – “quoted” — ??");
    expect(textWidth("iii", 10)).toBeLessThan(textWidth("WWW", 10));
    expect(textWidth("abc", 10, true)).toBeGreaterThan(textWidth("abc", 10, false));
    // an empty table still prints its column names
    const empty = printTable(cols, [], base);
    expect(empty.notes.join(" ")).toContain("no rows");
    expect((await readPdf(empty.bytes)).text[0]).toContain("order_id");
    // the file is well formed: every object is where the table says, and the table where startxref says
    const raw = Array.from(printed.bytes, (b) => String.fromCharCode(b)).join("");
    const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(raw)![1]);
    expect(raw.slice(startxref, startxref + 4)).toBe("xref");
    const offsets = [...raw.slice(startxref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    offsets.forEach((offset, i) => expect(raw.slice(offset).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`).toBe(true));
  });
  ok("P14.S106", "File formats (see P16): the orders are written as .xlsx, .xlsm, .xlsb, .xls, .ods, .pdf and .html, and each opens in a reader other than the one that wrote it; XPS, the closed format, is not written", async () => {
    const df: DataFrame = { rowCount: 3, columns: [
      { name: "order_id", type: "string", values: ["O1001", "O1002", "O1003"] },
      { name: "sales", type: "float64", values: [1200, 300, 75] },
      { name: "order_date", type: "datetime", values: [Date.UTC(2024, 0, 5), Date.UTC(2024, 1, 14), Date.UTC(2024, 0, 20)] },
    ] };
    const written = await Promise.all((["xlsx", "xlsm", "xlsb", "xls", "ods"] as const).map(async (format) => [format, await writeTable(df, format, { excel: { sheetName: "Orders" } })] as const));
    for (const [format, file] of written) {
      const book = XLSX.read(file.bytes, { type: "array" });
      expect(book.SheetNames, format).toEqual(["Orders"]);
      expect([book.Sheets.Orders.A2.v, book.Sheets.Orders.B2.v, book.Sheets.Orders.B4.v], format).toEqual(["O1001", 1200, 75]);
      expect(file.extension).toBe(`.${format}`);
    }
    // each is the kind of file its name says: a zip for the Office Open formats and OpenDocument, a compound file for .xls
    const magic = (bytes: Uint8Array) => Array.from(bytes.slice(0, 2)).map((b) => String.fromCharCode(b)).join("");
    expect(written.filter(([f]) => f !== "xls").every(([, file]) => magic(file.bytes) === "PK")).toBe(true);
    expect(Array.from(written.find(([f]) => f === "xls")![1].bytes.slice(0, 4))).toEqual([0xd0, 0xcf, 0x11, 0xe0]);
    expect(strFromU8(unzipSync(written.find(([f]) => f === "xlsm")![1].bytes)["[Content_Types].xml"])).toContain("macroEnabled");
    // PDF opens in a PDF reader with the text on it; HTML is a table
    const pdf = await readPdf((await writeTable(df, "pdf", { name: "Orders" })).bytes);
    expect(pdf.pages).toBe(1);
    expect(pdf.text[0]).toEqual(expect.arrayContaining(["order_id", "O1001", "1200", "2024-01-05"]));
    const html = (await writeTable(df, "html", { name: "Orders" })).text!;
    expect(html.match(/<tr>/g)).toHaveLength(4);
    expect(html).toContain("<td style=\"text-align:right\">1200</td>");
    // XPS is a closed format of one vendor: there is no writer, and the list does not offer it
    expect(TABLE_FORMATS.map((f) => f.id)).toEqual(expect.arrayContaining(["xlsx", "xlsm", "xlsb", "xls", "ods", "pdf", "html"]));
    expect(TABLE_FORMATS.some((f) => f.extension === ".xps")).toBe(false);
    await expect(writeTable(df, "xps" as never)).rejects.toThrow(/no writer for "xps"/);
  });
});
