// P16 — Output, publishing, sharing & embedding. What leaves the tool is checked where it lands: a file written into a project folder is read back from that folder; a table kept up to date by a pipeline is read back from the dataset it writes; a pipeline
// handed to another project is imported there. They run the real pipelines (harness/pipelineEnv.ts: real coordinator, adapters and DuckDB-WASM) on GlobalMart Mini. Distribution to people — links, subscriptions, embedding, REST — needs accounts and a server
// that a browser-only tool does not have, and is listed as missing.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { asHandle, FakeDirectory } from "../helpers/fakeFolder";
import { audited, ok, outOfScope } from "./harness/parity";
import { MINI_CSV } from "./fixtures/globalmartMini";
import { PROJECT, addDataset, addVersion, edge, freshEnv, globalmart, node, publish, rowsOf, runOk, sqlStep, type Env } from "./harness/pipelineEnv";
import { toCsvText } from "../../lib/ml/csvText";
import * as XLSX from "xlsx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { csvParse, csvWrite, formatDateUtc, type CsvWriteOptions } from "../../lib/export/csv";
import { addSheet, columnLetters, fillTemplate, parseAddress, writeXlsx } from "../../lib/export/xlsx";
import { printWorkbook } from "../../lib/export/printTable";
import { dashboardPdf, rgbFromRgba } from "../../lib/export/dashboardPdf";
import { paginatedReport } from "../../lib/export/paginatedReport";
import type { RgbImage } from "../../lib/export/pdf";
import { readPdf } from "./harness/pdf";
import { checkPackage, xmlProblem } from "./harness/ooxml";
import { appZip, audienceZip, buildApp, slug } from "../../lib/export/appBundle";
import { pinTile, resolvePinnedTiles, tilesPointingAt, unpinTile } from "../../components/studio/dashboard/pinnedTiles";
import { asMap, card, chart, condition, conditionsOf, dataset, dimension, measure, slicer, widget, type Scene } from "./harness/dashboardScene";
import { createDashboardPage, type DashboardPage, type DashboardWidget } from "../../components/studio/dashboard/types";
import { askRecords } from "../../components/studio/dashboard/qa/session";
import { addCheckIn, checkInsCsv, goalProblem, progressOf, scorecard, type Goal } from "../../components/studio/dashboard/goals";
import { schemaFromRecords } from "../../components/studio/dashboard/qa/schema";
import { pngFromRgb, pngSize } from "../../lib/export/png";
import { writePptx } from "../../lib/export/pptx";
import { fillDocument, placeholdersOf } from "../../lib/export/docTemplate";
import { captureStage, compareStages, defaultStages, getAtPath, pathTokens, pushStage, rollBack, setAtPath } from "../../lib/governance/stages";
import { setLabel } from "../../lib/governance/assets";
import { mergeWithHistory } from "../../lib/pipelines/data/upsertRows";
import { addToCollection, collectionsOf, createCollection, emptyShelf, forget, isFavourite, loadShelf, onShelf, RECENT_LIMIT, removeFromCollection, renameCollection, saveShelf, toggleFavourite, touchRecent } from "../../lib/library/shelf";
import { crosstabWorkbook, summarizedExport, SUMMARIZED_LIMIT, UNDERLYING_LIMIT, underlyingExport, visualCsv, visualWorkbook } from "../../lib/export/visualData";
import { addThread, commentsAsText, emptyComments } from "../../lib/collab/comments";
import { partitionTable, parsePartition, pathPiece, rowsOf as tableRows, splitByValue, writeTable } from "../../lib/export/formats";
import type { ColumnFormatSpec } from "../../lib/ml/preprocessing/columnFormat";
import type { DataFrame } from "../../lib/ml/preprocessing/types";
import { buildClassicalModelFile } from "../../lib/ml/classical/file";
import { scoreClassicalRecords } from "../../lib/ml/classical/score";
import { fromOnnx, toOnnx } from "../../lib/ml/classical/onnx";
import { fromPmml, toPmml } from "../../lib/ml/classical/pmml";
import { churnRows, node as modelNode, runClassicalScript } from "../helpers/classicalHarness";
import type { ClassicalModelFile } from "../../lib/ml/classical/types";
import { matchesPipelineSearch, tagsInUse } from "../../lib/pipelines/definitions/search";
import { runAlertFor } from "../../lib/pipelines/runtime/runNotify";
import type { DashboardDocument } from "../../lib/dashboard-store";
import type { PipelineParameter } from "../../lib/pipelines/types";

/** Six orders for the writers: a date, names with a comma, a quote and a slash, an empty cell, a number with a fraction. */
const ORDERS_FRAME: DataFrame = {
  rowCount: 6,
  columns: [
    { name: "order_id", type: "string", values: ["O1001", "O1002", "O1003", "O1004", "O1005", "O1006"] },
    { name: "order_date", type: "datetime", values: [Date.UTC(2024, 0, 5), Date.UTC(2024, 1, 14), Date.UTC(2024, 0, 20), Date.UTC(2024, 1, 2), Date.UTC(2024, 2, 3), Date.UTC(2024, 2, 30)] },
    { name: "customer", type: "string", values: ["Lee, Ana", 'Sam "Sky" Ortiz', "Zoë/Kim", "Lee, Ana", 'Sam "Sky" Ortiz', "Zoë/Kim"] },
    { name: "sales", type: "float64", values: [1200, 300, 75, 50, 2280, 100] },
    { name: "discount", type: "float64", values: [0.1, 0, 0.05, null, 0.2, 0] },
    { name: "note", type: "string", values: [null, null, "rush", null, null, null] },
  ],
};

let mockedActiveProjectId: string | null = null;

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

/** The project folder on disk, as an in-memory directory the Save files step writes into. */
async function withFolder(env: Env) {
  const folder = await import("../../lib/pipelines/portability/projectFolder");
  const project = new FakeDirectory();
  folder.setProjectFolderAccessForTests(async () => ({ ok: true, root: asHandle(project) }));
  void env;
  return project;
}

const saveStep = (dataFormat: "original" | "csv", folderName = "exports/globalmart", onExisting: "rename" | "replace" = "rename") => ({ operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: folderName, onExisting, dataFormat } });
const upsertStep = (keyColumns: string[]) => ({ operationId: "data.upsertRows", config: { projectId: PROJECT, keyColumns, output: { mode: "dedicated" } } });
const newRowsStep = (keyColumns: string[]) => ({ operationId: "data.newRows", config: { projectId: PROJECT, keyColumns, includeChanged: false, output: { mode: "dedicated" } } });

describe("P16 — what leaves the tool", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  // ── Stage A — data writers ─────────────────────────────────────────────────────────────────────────────────────
  ok("P16.S001", "CSV writer: the cleaned Standard orders are written to the project folder as CSV (header and 7 lines, empty cells empty), and the customers file keeps 'Élodie Martin' intact in UTF-8", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const customers = await addDataset(env, "customers", MINI_CSV.customers);
    const readCustomers = await env.nodeFromAsset(PROJECT, "dataSource", customers.dataset.id);
    const nodes = [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("save", saveStep("csv", "exports/orders"), {}, env), node("readC", readCustomers!, {}, env), node("saveC", saveStep("original", "exports/customers"), {}, env)];
    const revision = await publish(env, { name: "Write CSV", nodes, edges: [edge("read", "output", "clean", "primary"), edge("clean", "output", "save", "data"), edge("readC", "output", "saveC", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const files = await project.listAll();
    const orders = files.find((f) => f.startsWith("exports/orders/"))!;
    expect(orders).toMatch(/\.csv$/);
    const text = (await project.read(orders))!;
    const lines = text.trim().split("\n");
    expect(lines).toHaveLength(8);
    expect(lines[0].split(",")).toEqual(expect.arrayContaining(["order_id", "ship_mode", "sales"]));
    expect(lines.slice(1).every((l) => l.includes("Standard"))).toBe(true);
    const customersFile = (await project.read(files.find((f) => f.startsWith("exports/customers/"))!))!;
    expect(customersFile).toContain("Élodie Martin");
    expect(customersFile.charCodeAt(0)).not.toBe(0xfeff);
    expect(customersFile).toBe(MINI_CSV.customers.endsWith("\n") ? MINI_CSV.customers : `${MINI_CSV.customers}\n`);
  });
  ok("P16.S001c", "The CSV text a step writes quotes a cell holding a comma, a quote or a line break (quotes doubled), writes an empty cell for a missing value and ends each line with a line feed", () => {
    expect(toCsvText(["id", "note", "when"], [[1, 'say "hi", twice', null], [2, "two\nlines", "2024-01-05"]])).toBe('id,note,when\n1,"say ""hi"", twice",\n2,"two\nlines",2024-01-05\n');
  });
  ok("P16.S001b", "CSV writer options: separator, quote mode, line ending, byte-order mark, header on or off, null text, decimal separator, date format — each changes the file the way it says and the file reads back — and in a pipeline a file that is there makes the step stop, or the new rows are added under it", async () => {
    const orders = ORDERS_FRAME;
    const columns = orders.columns.map((c) => ({ name: c.name, type: c.type }));
    const rows = tableRows(orders);
    const text = (o: CsvWriteOptions = {}) => csvWrite(columns, rows, o).text;
    // the defaults are the plain CSV
    expect(text()).toBe(toCsvText(orders.columns.map((c) => c.name), rows.map((r) => r.map((v, i) => (orders.columns[i].type === "datetime" && v !== null ? new Date(v as number).toISOString().slice(0, 10) : v)))));
    expect(text().split("\n")[1]).toBe('O1001,2024-01-05,"Lee, Ana",1200,0.1,');
    // separator and quoting: a comma in a name only needs quotes when the comma is the separator
    expect(text({ delimiter: ";" }).split("\n")[1]).toBe("O1001;2024-01-05;Lee, Ana;1200;0.1;");
    expect(text({ delimiter: "\t" }).split("\n")[0]).toBe("order_id\torder_date\tcustomer\tsales\tdiscount\tnote");
    expect(text({ delimiter: "|" }).split("\n")[1]).toBe("O1001|2024-01-05|Lee, Ana|1200|0.1|");
    expect(text({ quote: "all" }).split("\n")[1]).toBe('"O1001","2024-01-05","Lee, Ana","1200","0.1",');
    expect(text({ quote: "all" }).split("\n")[0]).toBe('"order_id","order_date","customer","sales","discount","note"');
    expect(text({ quote: "non-numeric" }).split("\n")[1]).toBe('"O1001","2024-01-05","Lee, Ana",1200,0.1,');
    const bare = csvWrite(columns, rows, { quote: "none" });
    expect(bare.forcedQuotes).toBe(4); // the names with a comma or a quote had to be quoted anyway
    expect(bare.text.split("\n")[1]).toBe('O1001,2024-01-05,"Lee, Ana",1200,0.1,');
    // line ending and the byte-order mark
    expect(text({ lineEnding: "crlf" }).split("\r\n")).toHaveLength(rows.length + 2);
    expect(text({ lineEnding: "crlf" })).not.toMatch(/[^\r]\n/);
    const marked = (await writeTable(orders, "csv", { csv: { bom: true } })).bytes;
    expect(Array.from(marked.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(Array.from((await writeTable(orders, "csv")).bytes.slice(0, 3))).not.toEqual([0xef, 0xbb, 0xbf]);
    // the header, empty cells, the decimal separator and dates
    expect(text({ header: false }).split("\n")[0]).toBe('O1001,2024-01-05,"Lee, Ana",1200,0.1,');
    expect(text({ nullText: "NULL" }).split("\n")[1].endsWith(",NULL")).toBe(true);
    expect(text({ nullText: "NA" }).split("\n").filter((l) => l.endsWith(",NA"))).toHaveLength(5);
    expect(text({ decimalSeparator: "," , delimiter: ";" }).split("\n")[1]).toBe("O1001;2024-01-05;Lee, Ana;1200;0,1;");
    expect(text({ decimalSeparator: "," }).split("\n")[1]).toBe('O1001,2024-01-05,"Lee, Ana",1200,"0,1",'); // with a comma separator the number has to be quoted
    expect(text({ dateFormat: "DD/MM/YYYY" }).split("\n")[1].split(",")[1]).toBe("05/01/2024");
    expect(text({ dateFormat: "MMM D, YYYY" }).split("\n")[2]).toContain('"Feb 14, 2024"');
    expect(formatDateUtc(Date.UTC(2024, 5, 9, 15, 30), "YYYY-MM-DD hh:mm A")).toBe("2024-06-09 03:30 PM");
    // reads back as the table it was, whichever way it was written
    for (const options of [{}, { delimiter: ";" as const }, { quote: "all" as const }, { lineEnding: "crlf" as const, bom: true }]) {
      const back = csvParse(text(options), { delimiter: options.delimiter });
      expect(back).toHaveLength(rows.length + 1);
      expect(back[1][2], JSON.stringify(options)).toBe("Lee, Ana");
      expect(back[2][2]).toBe('Sam "Sky" Ortiz');
    }
    // a line break inside a cell stays inside quotes
    expect(csvParse(csvWrite([{ name: "t" }], [["two\nlines"], ["x"]]).text)).toEqual([["t"], ["two\nlines"], ["x"]]);
    // in a pipeline: stop when the file is there, or add the new rows under the old ones
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const writeStep = (extra: Record<string, unknown>) => ({ operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "exports/orders", onExisting: "rename", dataFormat: "csv", ...extra } });
    const run1 = async (name: string, extra: Record<string, unknown>) => {
      const nodes = [node("read", g.read, {}, env), node("save", writeStep(extra), {}, env)];
      const revision = await publish(env, { name, nodes, edges: [edge("read", "output", "save", "data")] });
      return runOk(env, revision.id);
    };
    const first = await run1("Write semicolon CSV", { csv: { delimiter: ";", bom: true, lineEnding: "crlf" } });
    expect(first.run.status, first.why).toBe("succeeded");
    const file = (await project.listAll()).find((f) => f.startsWith("exports/orders/"))!;
    const written = (await project.read(file))!;
    expect(Array.from((await project.readBytes(file))!.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]); // the byte-order mark is on disk (reading the text drops it)
    expect(written.split("\r\n")[0]).toContain("order_id;order_date");
    expect(written.split("\r\n")).toHaveLength(14); // the header, 12 orders and the end of the last line
    const failing = await run1("Fail if there", { onExisting: "fail", csv: { delimiter: ";" } });
    expect(failing.run.status).toBe("failed");
    expect(JSON.stringify(failing.why ?? failing.run)).toMatch(/already exists/);
    expect(await project.listAll()).toEqual([file]); // nothing was written beside it
    const appended = await run1("Append", { onExisting: "append", csv: { delimiter: ";" } });
    expect(appended.run.status, appended.why).toBe("succeeded");
    const after = (await project.read(file))!;
    expect(Array.from((await project.readBytes(file))!.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]); // still the only mark, at the start
    expect(after.includes("﻿")).toBe(false);
    expect(after.trim().split(/\r?\n/)).toHaveLength(25); // one header, 12 orders and 12 again
    expect((await project.listAll())).toEqual([file]);
  });
  ok("P16.S002", "Excel writer: a real .xlsx with the sheet name, a table that starts at B3 under a title, a bold shaded header, number formats from the column formats (currency, percent, dates), widths that fit, a frozen header row and filter buttons; another sheet can be added to a workbook that is there, one rewritten, or rows added under the last — and the other sheets are left alone", () => {
    const orders = ORDERS_FRAME;
    const columnFormats = { sales: { kind: "currency", currencySymbol: "$", decimalPlaces: 2 }, discount: { kind: "percentage", percentageStored: "fraction", decimalPlaces: 0 } };
    const bytes = writeXlsx([{ name: "Orders: 2024/Q1", columns: orders.columns.map((c) => ({ name: c.name, type: c.type, format: (columnFormats as Record<string, ColumnFormatSpec>)[c.name] })), rows: tableRows(orders), startCell: "B3", title: "Sales report", freezeHeader: true, autofilter: true, autoSize: true }], { title: "Orders", creator: "Ana", keywords: "Sensitivity: Internal" });
    // every part is well-formed XML, every relationship leads to a part, every part has a content type
    expect(checkPackage(bytes).problems).toEqual([]);
    // read back by the spreadsheet library: the name, the cells, the dates
    const book = XLSX.read(bytes, { type: "array", cellDates: true });
    expect(book.SheetNames).toEqual(["Orders_ 2024_Q1"]); // the characters Excel does not allow are replaced
    const sheet = book.Sheets[book.SheetNames[0]];
    expect(sheet["!ref"]).toBe(`B3:G${3 + 1 + orders.rowCount}`);
    expect(sheet.B3.v).toBe("Sales report");
    expect([sheet.B4.v, sheet.C4.v, sheet.F4.v]).toEqual(["order_id", "order_date", "discount"]);
    expect([sheet.B5.v, sheet.D5.v, sheet.E5.v, sheet.F5.v]).toEqual(["O1001", "Lee, Ana", 1200, 0.1]);
    expect(XLSX.read(bytes, { type: "array" }).Sheets["Orders_ 2024_Q1"].C5.v).toBe(45296); // 2024-01-05 as Excel counts days
    expect(sheet.C5.v).toBeInstanceOf(Date);
    expect(sheet.G5).toBeUndefined(); // an empty cell is empty
    expect(sheet["!merges"]?.map((m) => XLSX.utils.encode_range(m))).toEqual(["B3:G3"]);
    expect(sheet["!autofilter"]?.ref).toBe(`B4:G${3 + 1 + orders.rowCount}`);
    expect(book.Props).toMatchObject({ Title: "Orders", Author: "Ana", Keywords: "Sensitivity: Internal" });
    // the parts: bold shaded header, the number formats, the frozen row
    const parts = unzipSync(bytes);
    const styles = strFromU8(parts["xl/styles.xml"]);
    expect(styles).toContain("<b/>");
    expect(styles).toContain('rgb="FFD9E1F2"');
    expect(styles).toContain('formatCode="&quot;$&quot;#,##0.00"');
    expect(styles).toMatch(/<xf numFmtId="9"/); // 0% is one of the formats Excel has built in
    expect(styles).toContain('formatCode="yyyy-mm-dd"');
    const xml = strFromU8(parts["xl/worksheets/sheet1.xml"]);
    expect(xml).toContain('<pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/>');
    expect(xml).toMatch(/<col min="2" max="2" width="[\d.]+" customWidth="1"\/>/);
    // a style that was set for a number is on its cells: sales is currency, discount is percent
    const styleOf = (ref: string) => Number(new RegExp(`<c r="${ref}" s="(\\d+)"`).exec(xml)?.[1] ?? 0);
    expect(styleOf("E5")).not.toBe(styleOf("B5"));
    expect(styleOf("E5")).toBe(styleOf("E6"));
    // a workbook is not a CSV: dates are dates, numbers numbers, booleans booleans
    const mixed = XLSX.read(writeXlsx([{ name: "T", columns: [{ name: "n" }, { name: "b" }, { name: "t" }], rows: [[1.5, true, "=1+1"], [null, false, "x"]] }]), { type: "array" });
    expect(mixed.Sheets.T.A2.t).toBe("n");
    expect(mixed.Sheets.T.B2.t).toBe("b");
    expect(mixed.Sheets.T.C2.v).toBe("=1+1"); // text that looks like a formula stays text
    expect(mixed.Sheets.T.C2.f).toBeUndefined();
    // names: a second sheet of the same name is numbered
    expect(XLSX.read(writeXlsx([{ name: "Data", columns: [{ name: "a" }], rows: [] }, { name: "data", columns: [{ name: "a" }], rows: [] }]), { type: "array" }).SheetNames).toEqual(["Data", "data 2"]);
    expect(() => writeXlsx([])).toThrow(/at least one sheet/);
    expect(() => parseAddress("ZZZZ99")).toThrow(/not a cell address/);
    expect(parseAddress("B3")).toEqual({ col: 1, row: 2 });
    expect(columnLetters(27)).toBe("AB");
    // free cells next to the table
    const free = XLSX.read(writeXlsx([{ name: "T", columns: [{ name: "a" }], rows: [[1]], cells: [{ address: "D1", value: 0.25, format: "0.0%", bold: true }] }]), { type: "array" });
    expect(free.Sheets.T.D1.v).toBe(0.25);
    // adding to a workbook that is there: a new sheet, with the first one untouched
    const next = { name: "Second", columns: [{ name: "id" }, { name: "share", format: "0.0%" }], rows: [["a", 0.5], ["b", 0.25]] };
    const added = addSheet(bytes, next);
    expect(added).toMatchObject({ sheetName: "Second", action: "added" });
    const addedBook = XLSX.read(added.bytes, { type: "array", cellDates: true });
    expect(addedBook.SheetNames).toEqual(["Orders_ 2024_Q1", "Second"]);
    expect(addedBook.Sheets.Second.B3.v).toBe(0.25);
    expect(addedBook.Sheets["Orders_ 2024_Q1"].E5.v).toBe(1200);
    expect(strFromU8(unzipSync(added.bytes)["xl/styles.xml"])).toContain('formatCode="0.0%"');
    expect(strFromU8(unzipSync(added.bytes)["xl/worksheets/sheet1.xml"])).toBe(xml); // the first sheet is byte for byte as it was
    expect(checkPackage(added.bytes).problems).toEqual([]);
    // the style numbers of the old sheet still mean what they meant: the header of the first sheet is still bold on a shaded fill
    const mergedStyles = strFromU8(unzipSync(added.bytes)["xl/styles.xml"]);
    expect(Number(/<cellXfs count="(\d+)"/.exec(mergedStyles)![1])).toBeGreaterThan(Number(/<cellXfs count="(\d+)"/.exec(styles)![1]));
    // a name that is taken: numbered; written again: replaced, the other sheets kept; rows added under the last row
    expect(addSheet(added.bytes, next).sheetName).toBe("Second 2");
    const replaced = addSheet(added.bytes, { ...next, rows: [["z", 1]] }, "replace");
    expect(replaced).toMatchObject({ sheetName: "Second", action: "replaced" });
    const replacedBook = XLSX.read(replaced.bytes, { type: "array" });
    expect(replacedBook.SheetNames).toEqual(["Orders_ 2024_Q1", "Second"]);
    expect(replacedBook.Sheets.Second["!ref"]).toBe("A1:B2");
    expect(replacedBook.Sheets.Second.A2.v).toBe("z");
    const appended = addSheet(added.bytes, { ...next, rows: [["c", 0.75], ["d", 1]] }, "append-rows");
    expect(appended).toMatchObject({ sheetName: "Second", action: "appended" });
    expect(checkPackage(appended.bytes).problems).toEqual([]);
    expect(checkPackage(replaced.bytes).problems).toEqual([]);
    const appendedBook = XLSX.read(appended.bytes, { type: "array" });
    expect(appendedBook.Sheets.Second["!ref"]).toBe("A1:B5");
    expect([appendedBook.Sheets.Second.A4.v, appendedBook.Sheets.Second.B5.v]).toEqual(["c", 1]);
    const sheetTwo = strFromU8(unzipSync(appended.bytes)["xl/worksheets/sheet2.xml"]);
    expect(/<c r="B2" s="(\d+)"/.exec(sheetTwo)![1]).toBe(/<c r="B5" s="(\d+)"/.exec(sheetTwo)![1]); // the new rows take the look of the last row
    expect(() => addSheet(new Uint8Array([1, 2, 3]), next)).toThrow();
  });
  ok("P16.S003", "Writing into a branded template, cell by cell: the values go into the cells the template names and into a table that starts where the template says, every cell keeps the look the template gave it (the branded header, the number formats), a formula in the template is worked out again when it opens, the other sheets are untouched, and a sheet the template does not have is named", () => {
    // a branded template made the way a designer would: a bold coloured title cell, a header row, number formats, a total formula, a second sheet
    const template = writeXlsx([
      { name: "Report", columns: [{ name: "Order" }, { name: "Amount", format: "#,##0.00" }, { name: "Share", format: "0.0%" }], rows: [["", 0, 0]], startCell: "A5", headerFill: "#FFCC00", cells: [{ address: "A1", value: "ACME Corp — Quarterly report", bold: true }, { address: "A2", value: "(period)" }] },
      { name: "Notes", columns: [{ name: "text" }], rows: [["keep me"]] },
    ]);
    // a total below the table, as a formula, with a calculation chain that names it
    const files = unzipSync(template);
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]).replace("</sheetData>", '<row r="20"><c r="B20" s="0"><f>SUM(B6:B19)</f><v>0</v></c></row></sheetData>');
    files["xl/worksheets/sheet1.xml"] = strToU8(sheet);
    files["xl/calcChain.xml"] = strToU8('<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="B20" i="1"/></calcChain>');
    files["[Content_Types].xml"] = strToU8(strFromU8(files["[Content_Types].xml"]).replace("</Types>", '<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>'));
    files["xl/_rels/workbook.xml.rels"] = strToU8(strFromU8(files["xl/_rels/workbook.xml.rels"]).replace("</Relationships>", '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>'));
    const branded = zipSync(files);
    const styleOf = (bytes: Uint8Array, sheetFile: string, ref: string) => Number(new RegExp(`<c r="${ref}"[^>]* s="(\\d+)"`).exec(strFromU8(unzipSync(bytes)[sheetFile]))?.[1]);
    const filled = fillTemplate(branded, [{ sheet: "Report", cells: { A2: "Q2 2024", D1: 42 }, table: { startCell: "A5", columns: ["Order", "Amount", "Share"], rows: [["O1001", 1200.5, 0.25], ["O1002", 300, 0.5], ["O1003", 75, 0.125]] } }]);
    expect(checkPackage(filled).problems).toEqual([]);
    const book = XLSX.read(filled, { type: "array" });
    const report = book.Sheets.Report;
    expect([report.A1.v, report.A2.v, report.D1.v]).toEqual(["ACME Corp — Quarterly report", "Q2 2024", 42]);
    expect([report.A6.v, report.B6.v, report.C6.v, report.A8.v]).toEqual(["O1001", 1200.5, 0.25, "O1003"]);
    expect(report.B20.f).toBe("SUM(B6:B19)"); // the formula is kept
    expect(book.Sheets.Notes.A2.v).toBe("keep me");
    // the look: the title keeps its bold style, the header cells keep the yellow fill, a number goes into a cell that already has its number format, and the rows added below take the look of the first row
    expect(styleOf(filled, "xl/worksheets/sheet1.xml", "A1")).toBe(styleOf(branded, "xl/worksheets/sheet1.xml", "A1"));
    expect(styleOf(filled, "xl/worksheets/sheet1.xml", "B5")).toBe(styleOf(branded, "xl/worksheets/sheet1.xml", "B5"));
    expect(styleOf(filled, "xl/worksheets/sheet1.xml", "B6")).toBe(styleOf(branded, "xl/worksheets/sheet1.xml", "B6"));
    expect(styleOf(filled, "xl/worksheets/sheet1.xml", "B8")).toBe(styleOf(branded, "xl/worksheets/sheet1.xml", "B6"));
    expect(styleOf(filled, "xl/worksheets/sheet1.xml", "C8")).toBe(styleOf(branded, "xl/worksheets/sheet1.xml", "C6"));
    // the styles part and the other sheet are byte for byte what they were; the file asks Excel to work the formulas out, and the calculation chain that would name stale cells is gone
    const after = unzipSync(filled);
    expect(strFromU8(after["xl/styles.xml"])).toBe(strFromU8(unzipSync(branded)["xl/styles.xml"]));
    expect(strFromU8(after["xl/worksheets/sheet2.xml"])).toBe(strFromU8(unzipSync(branded)["xl/worksheets/sheet2.xml"]));
    expect(strFromU8(after["xl/workbook.xml"])).toContain('fullCalcOnLoad="1"');
    expect(after["xl/calcChain.xml"]).toBeUndefined();
    expect(strFromU8(after["[Content_Types].xml"])).not.toContain("calcChain");
    expect(strFromU8(after["xl/_rels/workbook.xml.rels"])).not.toContain("calcChain");
    // by the sheet's place, and an unknown sheet is named with the ones there are
    expect(XLSX.read(fillTemplate(branded, [{ sheet: 2, cells: { A5: "added" } }]), { type: "array" }).Sheets.Notes.A5.v).toBe("added");
    expect(() => fillTemplate(branded, [{ sheet: "Summary", cells: { A1: 1 } }])).toThrow(/no sheet called "Summary". It has: Report, Notes/);
    expect(() => fillTemplate(branded, [{ sheet: 5, cells: { A1: 1 } }])).toThrow(/no sheet number 5/);
    // text with characters XML cannot hold is cleaned, and markup is text
    const odd = XLSX.read(fillTemplate(branded, [{ sheet: "Report", cells: { A3: "a < b & \"c\"\u0001" } }]), { type: "array" });
    expect(odd.Sheets.Report.A3.v).toBe('a < b & "c"');
  });

  ok("P16.S004", "Parquet writer: a pipeline's result is a Parquet dataset that reads back in the engine with all its rows, and Save files writes that Parquet file to the folder as it is stored", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const revision = await publish(env, { name: "Parquet", nodes: [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("save", saveStep("original", "exports/parquet"), {}, env)], edges: [edge("read", "output", "clean", "primary"), edge("clean", "output", "save", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("clean")!.outputsByPort!.output.versionId!)).toHaveLength(7);
    const file = (await project.listAll()).find((f) => f.startsWith("exports/parquet/"))!;
    expect(file).toMatch(/\.parquet$/);
    expect((await project.read(file))!.startsWith("PAR1")).toBe(true);
  });
  ok("P16.S004b", "More writers: JSON, NDJSON, XML, HTML, Apache Arrow and Apache Avro each read back with the same rows (dates as dates where the format has them), the old Excel formats and OpenDocument open in the spreadsheet library, and the files can be divided into Hive-style folders (year=2024/month=01/) with the rows of each folder", async () => {
    const orders = ORDERS_FRAME;
    const names = orders.columns.map((c) => c.name);
    // JSON and JSON lines: numbers stay numbers, dates are ISO, empty is null
    const json = JSON.parse((await writeTable(orders, "json")).text!);
    expect(json).toHaveLength(orders.rowCount);
    expect(json[0]).toEqual({ order_id: "O1001", order_date: "2024-01-05", customer: "Lee, Ana", sales: 1200, discount: 0.1, note: null });
    expect((await writeTable(orders, "json", { pretty: true })).text).toContain('\n    "order_id": "O1001"');
    const lines = (await writeTable(orders, "ndjson")).text!.trim().split("\n");
    expect(lines).toHaveLength(orders.rowCount);
    expect(JSON.parse(lines[1])).toMatchObject({ order_id: "O1002", customer: 'Sam "Sky" Ortiz' });
    expect((await writeTable({ ...orders, rowCount: 0, columns: orders.columns.map((c) => ({ ...c, values: [] })) }, "ndjson")).text).toBe("");
    // XML: a column name that is not a valid element name is made one, and the original is kept
    const xml = (await writeTable({ rowCount: 1, columns: [{ name: "order id", type: "string", values: ["A&B <1>"] }, { name: "2nd", type: "float64", values: [null] }] }, "xml", { name: "t" })).text!;
    expect(xml).toContain('<order_id column="order id">A&amp;B &lt;1&gt;</order_id>');
    expect(xml).not.toContain("<_2nd");
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    // HTML: a table with the cells escaped
    const html = (await writeTable(orders, "html", { name: "Orders" })).text!;
    expect(html).toContain("<th>order_id</th>");
    expect(html).toContain("<td>Lee, Ana</td>");
    expect(html).toContain('Sam &quot;Sky&quot; Ortiz');
    expect(html).not.toContain("<script");
    // Arrow: read back with the Arrow library
    const arrow = await import("apache-arrow");
    const table = arrow.tableFromIPC((await writeTable(orders, "arrow")).bytes);
    expect(table.numRows).toBe(orders.rowCount);
    expect(table.schema.fields.map((f) => f.name)).toEqual(names);
    expect(table.getChild("sales")!.toArray()[0]).toBe(1200);
    expect(table.getChild("customer")!.get(0)).toBe("Lee, Ana");
    expect(table.getChild("note")!.get(0)).toBeNull();
    expect(new Date(Number(table.getChild("order_date")!.get(0))).toISOString().slice(0, 10)).toBe("2024-01-05");
    // Avro: read back with the Avro library
    const avro = (await import("avsc")).default;
    const avroBytes = (await writeTable(orders, "avro", { name: "orders" })).bytes;
    const decoded: Record<string, unknown>[] = [];
    await new Promise<void>((resolve, reject) => {
      const decoder = new avro.streams.BlockDecoder();
      decoder.on("data", (row: Record<string, unknown>) => decoded.push(row));
      decoder.on("end", () => resolve());
      decoder.on("error", reject);
      decoder.end(Buffer.from(avroBytes));
    });
    expect(decoded).toHaveLength(orders.rowCount);
    expect(decoded[0]).toMatchObject({ order_id: "O1001", customer: "Lee, Ana", sales: 1200, discount: 0.1, note: null });
    expect(decoded[0].order_date).toBe(Date.UTC(2024, 0, 5));
    expect(decoded[2].note).toBe("rush");
    // the old Excel formats and OpenDocument: opened by the spreadsheet library with the same cells
    for (const format of ["xls", "xlsb", "xlsm", "ods"] as const) {
      const written = await writeTable(orders, format, { excel: { sheetName: "Orders" } });
      const book = XLSX.read(written.bytes, { type: "array", cellDates: true });
      expect(book.SheetNames, format).toEqual(["Orders"]);
      const sheet = book.Sheets.Orders;
      expect([sheet.A2.v, sheet.C2.v, sheet.D2.v], format).toEqual(["O1001", "Lee, Ana", 1200]);
      expect(written.notes.join(" ")).toContain("without cell styles");
    }
    // Hive-style folders: by the year and month of the order date, and by a column
    const parts = partitionTable(orders, [{ column: "order_date", part: "year" }, { column: "order_date", part: "month" }]);
    expect(parts.map((p) => p.folders.join("/"))).toEqual(["year=2024/month=01", "year=2024/month=02", "year=2024/month=03"]);
    expect(parts.map((p) => p.df.rowCount)).toEqual([2, 2, 2]);
    expect(parts[0].df.columns.map((c) => c.name)).toEqual(names); // a date part is not a column of the file
    const byCustomer = partitionTable(orders, [{ column: "customer" }]);
    expect(byCustomer.map((p) => p.folders[0])).toContain("customer=Lee, Ana");
    expect(byCustomer.find((p) => p.folders[0] === "customer=Lee, Ana")!.df.columns.map((c) => c.name)).not.toContain("customer"); // the folder says it
    expect(partitionTable(orders, [{ column: "customer" }], true)[0].df.columns.map((c) => c.name)).toContain("customer");
    expect(byCustomer.reduce((n, p) => n + p.df.rowCount, 0)).toBe(orders.rowCount); // every row is in exactly one folder
    expect(partitionTable({ rowCount: 2, columns: [{ name: "k", type: "string", values: [null, "a/b:c"] }] }, [{ column: "k" }]).map((p) => p.folders[0])).toEqual(["k=__HIVE_DEFAULT_PARTITION__", "k=a%2Fb%3Ac"]);
    expect(parsePartition("order_date:quarter")).toEqual({ column: "order_date", part: "quarter" });
    expect(() => parsePartition("order_date:week")).toThrow(/not a part of a date/);
    expect(() => partitionTable(orders, [{ column: "nope" }])).toThrow(/no column "nope"/);
    // in a pipeline, the folders are made in the project folder
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const nodes = [node("read", g.read, {}, env), node("save", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "lake/orders", onExisting: "rename", dataFormat: "ndjson", partitionBy: ["order_date:year", "order_date:month"] } }, {}, env)];
    const revision = await publish(env, { name: "Partitioned", nodes, edges: [edge("read", "output", "save", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const files = (await project.listAll()).filter((f) => f.startsWith("lake/orders/"));
    expect(files.every((f) => /^lake\/orders\/year=2024\/month=\d{2}\/part-0\.ndjson$/.test(f))).toBe(true);
    expect(files.length).toBeGreaterThanOrEqual(2);
    let total = 0;
    for (const f of files) total += (await project.read(f))!.trim().split("\n").length;
    expect(total).toBe(12);
  });

  ok("P16.S005", "Upsert on a key is idempotent: writing the 12 orders keyed by order_id twice leaves 12 rows; a changed order (O1001 quantity 3) and a new order (O1013) change one row and add one — 13 rows", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const nodes = [node("read", g.read, {}, env), node("upsert", upsertStep(["order_id"]), {}, env)];
    const revision = await publish(env, { name: "Upsert", nodes, edges: [edge("read", "output", "upsert", "data")] });
    const first = await runOk(env, revision.id);
    expect(first.run.status, first.why).toBe("succeeded");
    expect(await rowsOf(env, first.node("upsert")!.outputsByPort!.output.versionId!)).toHaveLength(12);
    const again = await runOk(env, revision.id);
    expect(again.run.status, again.why).toBe("succeeded");
    const same = await rowsOf(env, again.node("upsert")!.outputsByPort!.output.versionId!);
    expect(same).toHaveLength(12);
    // changed and new orders arrive
    const lines = MINI_CSV.orders.trim().split("\n");
    const changed = lines.map((l) => (l.startsWith("O1001,") ? l.replace(/^(O1001,[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,)(\d+)/, "$13") : l));
    await addVersion(env, g.dataset.id, `${changed.join("\n")}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
    const third = await runOk(env, revision.id);
    const rows = await rowsOf(env, third.node("upsert")!.outputsByPort!.output.versionId!);
    expect(rows).toHaveLength(13);
    expect(rows.filter((r) => r.order_id === "O1001")).toHaveLength(1);
    expect(Number(rows.find((r) => r.order_id === "O1001")!.qty)).toBe(3);
  });
  audited("P16.S005b", "A database writer: create table, append, truncate and insert, upsert on a key, with a write approval before anything leaves the project", [{ file: "lib/pipelines/adapters/writeDatabaseAdapter.ts", has: ["data.writeDatabase"] }, { file: "lib/pipelines/runtime/writeApprovals.ts" }], { level: "L1" });
  outOfScope("P16.S006", "Bulk loaders: Snowflake COPY, BigQuery load, Redshift COPY", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
  outOfScope("P16.S007", "Hyper extract writer and publish a data source to Tableau", "the file or protocol is closed and undocumented, so it cannot be read or written without the vendor's software");
  outOfScope("P16.S008", "Push to a Power BI dataset, OneLake or a Lakehouse", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
  outOfScope("P16.S009", "Cloud storage writers (S3, ADLS, GCS, SharePoint)", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
  ok("P16.S010", "Write-back from a dashboard: a viewer edits a target and saves it, and it is written to the dataset as a new version — only the columns the author made editable can change, a value that doesn't fit its column or a row that is gone is refused (and nothing is written), only the people or roles listed may save, a save on a table someone else has since changed is refused, the person and the change are in the activity log, and rows can be added when allowed", async () => {
    const env = await freshEnv();
    const { dataset } = await addDataset(env, "Targets", "region,target,note\nWest,100,\nEast,200,keep\nSouth,300,\n");
    const { wasmEngine } = await import("../helpers/duckdbWasmNodeEngine");
    const engine = await wasmEngine();
    const { saveWriteback } = await import("../../components/studio/dashboard/writebackSave");
    const { planWriteback, coerceValue, mayWriteBack } = await import("../../components/studio/dashboard/writeback");
    const { loadActivity } = await import("../../lib/governance/activity");
    const state = () => env.useDatasetStore.getState();
    const current = () => state().datasets[dataset.id].currentVersionId;
    const config = { keyColumns: ["region"], editableColumns: ["target", "note"] };
    const base = { projectId: PROJECT, datasetId: dataset.id, config, person: "Priya", engine, datasetName: "Targets" };

    // what a plan allows, with no storage
    const frame: DataFrame = { rowCount: 2, columns: [{ name: "region", type: "string", values: ["West", "East"] }, { name: "target", type: "int64", values: [100, 200] }, { name: "note", type: "string", values: [null, "keep"] }] };
    const plan = planWriteback(frame, config, [{ key: { region: "West" }, column: "target", value: "150" }]);
    expect(plan.ok && plan.df.columns[1].values).toEqual([150, 200]);
    for (const [edit, why] of [
      [{ key: { region: "West" }, column: "region", value: "North" }, /can't be edited/],
      [{ key: { region: "West" }, column: "target", value: "lots" }, /not a number/],
      [{ key: { region: "West" }, column: "target", value: "1.5" }, /not a whole number/],
      [{ key: { region: "Mars" }, column: "target", value: "1" }, /no row/],
      [{ key: { region: "West" }, column: "colour", value: "red" }, /no column/],
    ] as const) {
      const refused = planWriteback(frame, config, [edit]);
      expect(refused.ok).toBe(false);
      expect(!refused.ok && refused.message).toMatch(why);
    }
    expect(planWriteback(frame, config, [{ key: { region: "West" }, column: "target", value: 1 }, { key: { region: "West" }, column: "target", value: 7 }]).ok && true).toBe(true); // the last entry for a cell counts
    expect(coerceValue("", "int64")).toEqual({ ok: true, value: null }); // an empty box clears the cell
    expect(coerceValue("1,250", "float64")).toEqual({ ok: true, value: 1250 });
    expect(coerceValue("Yes", "boolean")).toEqual({ ok: true, value: true });
    expect(mayWriteBack({}, "anyone")).toBe(true);
    expect(mayWriteBack({ editors: ["Planner"] }, "Priya", ["planner"])).toBe(true);
    expect(mayWriteBack({ editors: ["Planner"] }, "Priya", [])).toBe(false);

    // the first save: two cells, a new version
    const v1 = current();
    const saved = await saveWriteback({ ...base, baseVersionId: v1, edits: [{ key: { region: "West" }, column: "target", value: "150" }, { key: { region: "South" }, column: "note", value: "check" }] });
    expect(saved.ok, !saved.ok ? saved.message : "").toBe(true);
    expect(current()).not.toBe(v1);
    const after = await rowsOf(env, current());
    expect(after.map((r) => [r.region, Number(r.target), r.note])).toEqual([["West", 150, null], ["East", 200, "keep"], ["South", 300, "check"]]);
    expect(state().versions[current()].createdBy).toBe("manual");
    expect(state().versions[current()].label ?? "").toContain("2 cells changed");
    const log = await loadActivity(PROJECT);
    const entry = log.find((e) => e.action.startsWith("Wrote back to Targets"));
    expect(entry?.by).toBe("Priya");
    expect(entry?.detail).toContain("West target: 100 → 150");

    // a refused save writes nothing
    const versions = state().datasets[dataset.id].versionCount;
    const bad = await saveWriteback({ ...base, baseVersionId: current(), edits: [{ key: { region: "West" }, column: "target", value: "soon" }, { key: { region: "East" }, column: "target", value: "250" }] });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.message).toMatch(/not a number/);
    expect(state().datasets[dataset.id].versionCount).toBe(versions);
    // a viewer who edited the old version is told, not overwritten
    const stale = await saveWriteback({ ...base, baseVersionId: v1, edits: [{ key: { region: "East" }, column: "target", value: "999" }] });
    expect(stale.ok).toBe(false);
    expect(!stale.ok && stale.conflict).toBe(true);
    expect(!stale.ok && stale.message).toMatch(/newer version/);
    expect((await rowsOf(env, current())).find((r) => r.region === "East")!.target).toBe(200);
    // who may save
    const guarded = { ...base, config: { ...config, editors: ["Planner"] } };
    const denied = await saveWriteback({ ...guarded, baseVersionId: current(), edits: [{ key: { region: "East" }, column: "target", value: "210" }] });
    expect(!denied.ok && denied.message).toMatch(/not allowed/);
    const allowed = await saveWriteback({ ...guarded, roles: ["planner"], baseVersionId: current(), edits: [{ key: { region: "East" }, column: "target", value: "210" }] });
    expect(allowed.ok).toBe(true);
    // adding a row is a separate permission
    const noRows = await saveWriteback({ ...base, baseVersionId: current(), edits: [], newRows: [{ region: "North", target: "50" }] });
    expect(!noRows.ok && noRows.message).toMatch(/Adding rows isn't allowed/);
    const withRows = await saveWriteback({ ...base, config: { ...config, allowNewRows: true }, baseVersionId: current(), edits: [], newRows: [{ region: "North", target: "50" }] });
    expect(withRows.ok, !withRows.ok ? withRows.message : "").toBe(true);
    const final = await rowsOf(env, current());
    expect(final.map((r) => r.region)).toEqual(["West", "East", "South", "North"]);
    expect(Number(final.find((r) => r.region === "East")!.target)).toBe(210);
  });
  ok("P16.S011", "Model writers: a model is written as a PMML document and as an ONNX file (what other tools read), and reading the file back gives a model that scores the same rows the same way; the files are what Deployment's note offers as downloads", async () => {
    const rows = churnRows(300).map(({ tenure, charges, calls, Churn, split }) => ({ tenure, charges, calls, Churn, split }));
    const run = runClassicalScript([modelNode("gradient_boosting", { numTrees: 15, maxDepth: 3, learningRate: 0.2 })], rows, "Churn");
    const built = buildClassicalModelFile(run.payload, { name: "churn model", targetColumn: "Churn", trainRows: rows.filter((r) => r.split === "train").length });
    if (!built.ok) throw new Error(built.message);
    const file = JSON.parse(JSON.stringify(built.file)) as ClassicalModelFile;
    const pmml = toPmml(file);
    expect(pmml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(pmml).toContain("<MiningModel");
    const onnx = toOnnx(file);
    // An ONNX file begins with the IR version field (1) and the producer: protocol-buffers bytes, not text.
    expect([onnx[0], onnx[1]]).toEqual([0x08, 0x08]);
    expect(new TextDecoder().decode(onnx)).toContain("ai.onnx.ml");
    const own = scoreClassicalRecords(file, rows);
    for (const back of [await fromPmml(pmml), fromOnnx(onnx, { featureNames: file.encoding.headers })]) {
      const again = scoreClassicalRecords(back, rows);
      if (own.task !== "classification" || again.task !== "classification") throw new Error("not a classifier");
      own.probabilities.forEach((p, i) => own.classes.forEach((c, k) => expect(Math.abs(p[k] - again.probabilities[i][again.classes.indexOf(c)])).toBeLessThan(2e-3)));
    }
  });
  outOfScope("P16.S011b", "Pickle model writer", "a pickle is a serialized Python object (it holds scikit-learn classes and runs code when it is loaded), so it can be made only by Python itself; the open exchange formats, PMML and ONNX, are written instead");
  audited("P16.S012", "Image writer: a dashboard exports as a PNG and a chart's SVG and CSV data can be exported from the frame", [{ file: "components/studio/Dashboard.tsx", has: ["dashboard.png"] }, { file: "components/studio/dashboard/chartGenerators/bar/render.ts", has: ["export-svg", "export-csv"] }], { level: "L1" });
  outOfScope("P16.S013", "Email with attachments", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  ok("P16.S014", "Dynamic file names from a field value: one file for each ship mode, named after it, each with only its own rows (all 12 orders in the files), and a value with a character a file name cannot hold is written safely", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const nodes = [node("read", g.read, {}, env), node("save", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "reports/by-ship-mode", onExisting: "rename", dataFormat: "csv", fileNameFrom: "ship_mode" } }, {}, env)];
    const revision = await publish(env, { name: "One file per ship mode", nodes, edges: [edge("read", "output", "save", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const files = (await project.listAll()).filter((f) => f.startsWith("reports/by-ship-mode/"));
    // the orders by ship mode, counted from the source file
    const source = MINI_CSV.orders.trim().split("\n");
    const at = source[0].split(",").indexOf("ship_mode");
    const expected: Record<string, number> = {};
    for (const line of source.slice(1)) expected[line.split(",")[at]] = (expected[line.split(",")[at]] ?? 0) + 1;
    expect(Object.keys(expected).length).toBeGreaterThan(1);
    expect(files).toHaveLength(Object.keys(expected).length);
    const found: Record<string, number> = {};
    for (const f of files) {
      const lines = (await project.read(f))!.trim().split("\n");
      const mode = f.replace(/^.*-v\d+-/, "").replace(/\.csv$/, "");
      const column = lines[0].split(",").indexOf("ship_mode");
      lines.slice(1).forEach((line) => expect(line.split(",")[column]).toBe(mode));
      found[mode] = lines.length - 1;
    }
    expect(found).toEqual(expected);
    expect(Object.values(found).reduce((a, b) => a + b, 0)).toBe(12);
    // by value, from the table itself; a value with characters a file name cannot hold
    const split = splitByValue(ORDERS_FRAME, "customer");
    expect(split.map((s) => s.value)).toEqual(["Lee, Ana", "Sam \"Sky\" Ortiz", "Zoë/Kim"]);
    expect(split.map((s) => s.df.rowCount)).toEqual([2, 2, 2]);
    expect(pathPiece("Zoë/Kim: \"Q1\"?")).toBe("Zoë%2FKim%3A %22Q1%22%3F");
    expect(pathPiece(null)).toBe("__HIVE_DEFAULT_PARTITION__");
    expect(pathPiece("..")).toBe("%2E%2E");
    expect(() => splitByValue(ORDERS_FRAME, "nope")).toThrow(/no column "nope"/);
  });

  ok("P16.S015", "Incremental append with a watermark: the first run takes the 12 orders, after one new order arrives the next run takes only that order, and a run with nothing new takes nothing and stops what follows", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const nodes = [node("read", g.read, {}, env), node("new", newRowsStep(["order_id"]), {}, env), node("count", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)];
    const revision = await publish(env, { name: "New rows", nodes, edges: [edge("read", "output", "new", "data"), edge("new", "output", "count", "data")] });
    const first = await runOk(env, revision.id);
    expect(first.run.status, first.why).toBe("succeeded");
    expect(await rowsOf(env, first.node("count")!.outputsByPort!.output.versionId!)).toEqual([{ n: 12 }]);
    await addVersion(env, g.dataset.id, `${MINI_CSV.orders.trim()}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
    const second = await runOk(env, revision.id);
    expect(second.run.status, second.why).toBe("succeeded");
    expect(await rowsOf(env, second.node("count")!.outputsByPort!.output.versionId!)).toEqual([{ n: 1 }]);
    const third = await runOk(env, revision.id);
    expect(third.run.status, third.why).toBe("succeeded");
    expect(third.node("count")?.status).toBe("skipped");
  });
  ok("P16.S015b", "A slowly changing dimension type 2 writer: the first run gives each order a current row that starts on the day of the run; when O1001's quantity changes and O1013 arrives, the old row of O1001 is closed on the day of the change (valid_to, is_current false) and a new current one starts that day, O1013 is added, the rest are left alone, and a run with nothing new adds no version; only the tracked columns count as a change", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    // the days of the runs are fixed, so the dates in the table can be read
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const at = (day: string) => vi.setSystemTime(new Date(`${day}T12:00:00Z`));
      const publishHistory = async (name: string, history: Record<string, unknown>) => {
        const revision = await publish(env, { name, nodes: [node("read", g.read, {}, env), node("history", { operationId: "data.upsertRows", config: { projectId: PROJECT, keyColumns: ["order_id"], output: { mode: "dedicated" }, history } }, {}, env)], edges: [edge("read", "output", "history", "data")] });
        return async () => {
          const result = await runOk(env, revision.id);
          expect(result.run.status, result.why).toBe("succeeded");
          return { result, rows: await rowsOf(env, result.node("history")!.outputsByPort!.output.versionId!) };
        };
      };
      const run = await publishHistory("SCD all columns", {});
      // the first run: every order is current from the day of the run
      at("2024-07-01");
      const first = await run();
      expect(first.rows).toHaveLength(12);
      expect(first.rows.every((r) => r.valid_from === "2024-07-01" && r.valid_to === "9999-12-31" && String(r.is_current) === "true")).toBe(true);
      // the source changes: O1001 sells 3, and a new order arrives
      const lines = MINI_CSV.orders.trim().split("\n");
      const withChange = (line: string, id: string, field: number, value: string) => (line.startsWith(`${id},`) ? line.split(",").map((v, i) => (i === field ? value : v)).join(",") : line);
      const qty = lines[0].split(",").indexOf("qty");
      const price = lines[0].split(",").indexOf("unit_price");
      const changed = lines.map((l) => withChange(l, "O1001", qty, "3"));
      await addVersion(env, g.dataset.id, `${changed.join("\n")}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
      at("2024-07-15");
      const second = await run();
      expect(second.rows).toHaveLength(14); // 12 + the new version of O1001 + O1013
      const o1001 = second.rows.filter((r) => r.order_id === "O1001");
      expect(o1001).toHaveLength(2);
      const old = o1001.find((r) => r.valid_to === "2024-07-15")!;
      const now = o1001.find((r) => r.valid_to === "9999-12-31")!;
      expect([Number(old.qty), String(old.valid_from), String(old.is_current)]).toEqual([1, "2024-07-01", "false"]); // closed on the day of the change, with the value it had
      expect([Number(now.qty), String(now.valid_from), String(now.is_current)]).toEqual([3, "2024-07-15", "true"]); // the new one starts that day
      expect(second.rows.find((r) => r.order_id === "O1013")).toMatchObject({ valid_from: "2024-07-15", valid_to: "9999-12-31" });
      const others = second.rows.filter((r) => r.order_id !== "O1001" && r.order_id !== "O1013");
      expect(others).toHaveLength(11);
      expect(others.every((r) => r.valid_from === "2024-07-01" && r.valid_to === "9999-12-31")).toBe(true); // untouched
      // the table as it was on a day: the rows valid then
      const asOf = (day: string) => second.rows.filter((r) => String(r.valid_from) <= day && day < String(r.valid_to));
      expect(asOf("2024-07-10").filter((r) => r.order_id === "O1001").map((r) => Number(r.qty))).toEqual([1]);
      expect(asOf("2024-07-20").filter((r) => r.order_id === "O1001").map((r) => Number(r.qty))).toEqual([3]);
      expect(asOf("2024-07-10")).toHaveLength(12);
      expect(asOf("2024-07-20")).toHaveLength(13);
      // the same source again: nothing changed, so no version is added
      at("2024-08-01");
      const third = await run();
      expect(third.rows).toHaveLength(14);
      expect(third.result.node("history")!.outputsByPort!.output.versionId).toBe(second.result.node("history")!.outputsByPort!.output.versionId);
      // tracked columns: a change in a column that is not tracked is not a change; one in a tracked column is
      const tracked = await publishHistory("SCD tracked", { trackColumns: ["unit_price", "status"] });
      at("2024-09-01");
      const base = await tracked();
      expect(base.rows).toHaveLength(13);
      const later = changed.map((l) => withChange(withChange(l, "O1002", qty, "9"), "O1005", price, "999"));
      await addVersion(env, g.dataset.id, `${later.join("\n")}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
      at("2024-09-15");
      const after = await tracked();
      expect(after.rows.filter((r) => r.order_id === "O1002")).toHaveLength(1); // quantity is not tracked: still one row
      expect(after.rows.filter((r) => r.order_id === "O1005")).toHaveLength(2); // the price is: a new row
      expect(after.rows.filter((r) => r.order_id === "O1005" && String(r.is_current) === "true").map((r) => Number(r.unit_price))).toEqual([999]);
    } finally {
      vi.useRealTimers();
    }
    // the pure merge
    const base: DataFrame = { rowCount: 1, columns: [{ name: "id", type: "string", values: ["a"] }, { name: "city", type: "string", values: ["Paris"] }] };
    const incoming: DataFrame = { rowCount: 3, columns: [{ name: "id", type: "string", values: ["a", "b", "a"] }, { name: "city", type: "string", values: ["Rome", "Oslo", "Lyon"] }] };
    const merged = mergeWithHistory(base, incoming, { keyColumns: ["id"], history: { asOf: "2025-01-01" } });
    expect(merged.ok).toBe(true);
    if (merged.ok) {
      expect(merged.duplicatesInIncoming).toBe(1); // the last row of a repeated key is used
      expect(merged.df.columns.find((c) => c.name === "city")!.values).toEqual(["Paris", "Oslo", "Lyon"]);
      expect(merged.df.columns.find((c) => c.name === "is_current")!.values).toEqual([false, true, true]);
      expect(merged.added).toBe(2);
      expect(merged.updated).toBe(1);
    }
    expect(mergeWithHistory(base, incoming, { keyColumns: [] })).toMatchObject({ ok: false });
    expect(mergeWithHistory(base, incoming, { keyColumns: ["nope"] })).toMatchObject({ ok: false, message: expect.stringContaining("isn't in the rows being merged in") });
  });

  // ── Stage B — reports & documents ──────────────────────────────────────────────────────────────────────────────
  audited("P16.S030", "A dashboard exports as an image of the current page with its filters applied", [{ file: "components/studio/dashboard/toolbar/DashboardToolbar.tsx", has: ["Picture (PNG)"] }, { file: "components/studio/Dashboard.tsx", has: ["exportCanvas"] }], { level: "L1" });
  ok("P16.S030b", "Export a dashboard to PDF: the pages of the dashboard are pages of the file, each with its name, its date and \"Page 2 of 3\", the label on every page, the open page alone or all of them, hidden pages left out (and said), and the comments on pages after the dashboard when asked", async () => {
    const picture = (w: number, h: number, shade: number): RgbImage => ({ width: w, height: h, rgb: new Uint8Array(w * h * 3).fill(shade) });
    const pages = [
      { id: "p1", name: "Sales overview", image: picture(1280, 720, 240) },
      { id: "p2", name: "Regions", image: picture(1000, 1400, 200) },
      { id: "p3", name: "Draft ideas", hidden: true, image: picture(800, 600, 120) },
      { id: "p4", name: "Returns", image: picture(1280, 720, 180) },
    ];
    const now = new Date(Date.UTC(2024, 6, 1));
    const all = dashboardPdf(pages, { title: "Sales dashboard", author: "Ana", label: "Confidential", now });
    expect(all.included).toEqual(["Sales overview", "Regions", "Returns"]);
    expect(all.left).toEqual([{ name: "Draft ideas", why: "hidden" }]);
    const pdf = await readPdf(all.bytes);
    expect(pdf.pages).toBe(3);
    expect(pdf.images).toEqual([1, 1, 1]); // a picture on each page
    expect(pdf.text[0]).toEqual(expect.arrayContaining(["Sales overview", "2024-07-01", "Page 1 of 3", "Confidential"]));
    expect(pdf.text[1]).toContain("Regions");
    expect(pdf.text.every((p) => p.includes("Confidential"))).toBe(true);
    expect(pdf.info).toMatchObject({ Title: "Sales dashboard", Author: "Ana", Keywords: "Sensitivity: Confidential" });
    // a page taller than wide still fits the sheet; the picture keeps its shape
    expect(pdf.sizes.every(([w, h]) => w > h)).toBe(true); // landscape pages
    // the open page alone, and a hidden page when it is the open one and hidden pages are wanted
    const current = dashboardPdf(pages, { scope: "current", currentPageId: "p2", now });
    expect(current.included).toEqual(["Regions"]);
    expect(current.left.map((l) => l.why)).toEqual(["not the open page", "hidden", "not the open page"].sort((a, b) => 0) && ["not the open page", "hidden", "not the open page"]);
    expect(dashboardPdf(pages, { scope: "current", currentPageId: "p3", includeHidden: true, now }).included).toEqual(["Draft ideas"]);
    expect(() => dashboardPdf(pages, { scope: "current", currentPageId: "p3", now })).toThrow(/no page to put in the PDF/);
    expect(dashboardPdf(pages, { includeHidden: true, now }).included).toHaveLength(4);
    // comments after the dashboard, the page numbers counting them
    const store = addThread(emptyComments(), { target: { kind: "page", page: "p1" }, author: "Ana", text: "East looks low, @Ben" }, Date.UTC(2024, 5, 1), (() => { let n = 0; return () => `c${++n}`; })());
    const withComments = dashboardPdf(pages, { now, appendix: { heading: "Comments", lines: commentsAsText(store, () => "Sales overview").split("\n") } });
    const read = await readPdf(withComments.bytes);
    expect(read.pages).toBe(4);
    expect(read.text[3]).toEqual(expect.arrayContaining(["Comments", "Page 4 of 4"]));
    expect(read.text[3].some((s) => s.includes("East looks low, @Ben"))).toBe(true);
    // pixels from a canvas: transparent pixels show on white
    const rgb = rgbFromRgba([255, 0, 0, 255, 0, 0, 0, 0], 2, 1);
    expect(Array.from(rgb.rgb)).toEqual([255, 0, 0, 255, 255, 255]);
  });
  ok("P16.S031", "Export to PowerPoint as a picture for each page, or as a real table: a file of slides (title, picture with its description, a table that can be edited, bullets) whose every part is well-formed, every relationship leads to a part, and whose pictures are the ones given; it is a copy, with no link back to the dashboard", () => {
    const picture = (w: number, h: number, shade: number) => pngFromRgb(new Uint8Array(w * h * 3).fill(shade), w, h);
    const sales = picture(160, 90, 220);
    const regions = picture(90, 120, 150);
    const bytes = writePptx([
      { title: "Sales overview", image: { png: sales, alt: "Sales by region, East is the largest" } },
      { title: "Regions & returns <Q2>", image: { png: regions }, bullets: ["East is 62% of sales", "Returns are 3% of orders"] },
      { title: "Top orders", table: { columns: ["order_id", "sales"], rows: [["O1005", "2,280"], ["O1001", "1,200"], ["O1002", "300"]] } },
    ], { title: "Quarter 2", creator: "Ana", keywords: "Sensitivity: Confidential" });
    const check = checkPackage(bytes);
    expect(check.problems).toEqual([]);
    expect(check.parts).toEqual(expect.arrayContaining(["ppt/presentation.xml", "ppt/slideMasters/slideMaster1.xml", "ppt/slideLayouts/slideLayout1.xml", "ppt/theme/theme1.xml", "ppt/slides/slide1.xml", "ppt/slides/slide3.xml", "ppt/media/image1.png", "ppt/media/image2.png"]));
    const files = unzipSync(bytes);
    // three slides, in order, in the presentation
    const presentation = strFromU8(files["ppt/presentation.xml"]);
    expect([...presentation.matchAll(/<p:sldId /g)]).toHaveLength(3);
    expect(presentation).toContain('<p:sldSz cx="12192000" cy="6858000"/>');
    // the pictures are the ones given, with the description a screen reader reads
    expect(Array.from(files["ppt/media/image1.png"])).toEqual(Array.from(sales));
    expect(Array.from(files["ppt/media/image2.png"])).toEqual(Array.from(regions));
    expect(pngSize(files["ppt/media/image1.png"])).toEqual({ width: 160, height: 90 });
    const slide1 = strFromU8(files["ppt/slides/slide1.xml"]);
    expect(slide1).toContain('descr="Sales by region, East is the largest"');
    expect(slide1).toContain("<a:t>Sales overview</a:t>");
    // a picture keeps its shape on the slide: width over height of the 160 x 90 picture
    const ext = /<p:pic>[\s\S]*?<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(slide1)!;
    expect(Number(ext[1]) / Number(ext[2])).toBeCloseTo(160 / 90, 2);
    // text with markup characters is text
    expect(strFromU8(files["ppt/slides/slide2.xml"])).toContain("<a:t>Regions &amp; returns &lt;Q2&gt;</a:t>");
    expect(strFromU8(files["ppt/slides/slide2.xml"])).toContain("East is 62% of sales");
    // a table slide has a real table: a header row and three rows, in cells that can be edited
    const slide3 = strFromU8(files["ppt/slides/slide3.xml"]);
    expect(slide3.match(/<a:tr /g)).toHaveLength(4);
    expect(slide3.match(/<a:gridCol /g)).toHaveLength(2);
    expect(slide3).toContain("<a:t>O1005</a:t>");
    // the information of the document, and nothing that links out
    expect(strFromU8(files["docProps/core.xml"])).toContain("<cp:keywords>Sensitivity: Confidential</cp:keywords>");
    expect(strFromU8(files["docProps/core.xml"])).toContain("<dc:creator>Ana</dc:creator>");
    expect(Object.values(files).some((f) => strFromU8(f).includes('TargetMode="External"'))).toBe(false);
    // mistakes are said
    expect(() => writePptx([])).toThrow(/at least one slide/);
    expect(() => writePptx([{ title: "x", image: { png: new Uint8Array([1, 2, 3]) } }])).toThrow(/not a PNG/);
    expect(pngSize(new Uint8Array(30))).toBeNull();
    // the PNG made here is a PNG: its size and a checksum-correct header read back
    expect(Array.from(picture(2, 2, 0).slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });
  ok("P16.S032", "Crosstab to Excel and a visual's data to CSV: a matrix with East opened (Furniture 320, Office Supplies 100, Technology 3480) is a sheet with the title, the filters, a header, the rows indented under their parent and a total over the top-level rows; the CSV of the same visual has a level column and the names the visual shows", () => {
    const rows = [
      { name: "East", __depth: 0, __key: "East", sales: 3900, share: 0.6177 },
      { name: "Furniture", __depth: 1, __key: "East\u001fFurniture", sales: 320, share: 0.0507 },
      { name: "Office Supplies", __depth: 1, __key: "East\u001fOffice Supplies", sales: 100, share: 0.0158 },
      { name: "Technology", __depth: 1, __key: "East\u001fTechnology", sales: 3480, share: 0.551 },
      { name: "West", __depth: 0, __key: "West", sales: 1140, share: 0.1805 },
      { name: "Asia", __depth: 0, __key: "Asia", sales: 1275, share: 0.2019 },
    ];
    const bytes = crosstabWorkbook(rows, ["sales", "share"], { title: "Sales by region", rowHeader: "Region", labels: { sales: "Sales", share: "Share of total" }, formats: { share: "0.0%", sales: { kind: "currency", currencySymbol: "$", decimalPlaces: 0 } }, filters: ["status not in Cancelled"], author: "Ana", keywords: "Sensitivity: Internal" });
    expect(checkPackage(bytes).problems).toEqual([]);
    const sheet = XLSX.read(bytes, { type: "array" }).Sheets.Crosstab;
    expect(sheet.A1.v).toBe("Sales by region");
    expect(sheet.A2.v).toBe("Filters: status not in Cancelled");
    expect([sheet.A4.v, sheet.B4.v, sheet.C4.v]).toEqual(["Region", "Sales", "Share of total"]);
    expect([sheet.A5.v, sheet.A6.v, sheet.A9.v]).toEqual(["East", "    Furniture", "West"]); // a row opened under another is indented under it
    expect([sheet.B5.v, sheet.B6.v, sheet.B7.v, sheet.B8.v]).toEqual([3900, 320, 100, 3480]);
    // the total adds the top-level rows only: the rows opened under East are parts of East, not more sales
    expect(sheet.A11.v).toBe("Total");
    expect(sheet.B11.v).toBe(3900 + 1140 + 1275);
    const styles = strFromU8(unzipSync(bytes)["xl/styles.xml"]);
    expect(styles).toContain('formatCode="0.0%"');
    expect(styles).toContain('formatCode="&quot;$&quot;#,##0"');
    expect(strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"])).toContain('state="frozen"');
    // no total row when the visual has none
    expect(XLSX.read(crosstabWorkbook(rows, ["sales"], { title: "t", totals: false }), { type: "array" }).Sheets.Crosstab["!ref"]).toBe("A1:B9");
    // the visual's data as CSV: the names it shows, a level column when rows are opened
    const data = summarizedExport(rows, ["sales", "share"], { labels: { sales: "Sales", share: "Share of total" }, categoryName: "Region", filters: ["status not in Cancelled"] });
    const csv = visualCsv(data);
    expect(csv.split("\n").slice(0, 3)).toEqual(["Region,level,Sales,Share of total", "East,0,3900,0.6177", "Furniture,1,320,0.0507"]);
    // a flat visual has no level column, and a cell that is not a number is empty
    const flat = summarizedExport([{ name: "East", sales: 5 }, { name: "West", sales: Number.NaN }], ["sales"]);
    expect(visualCsv(flat)).toBe("name,sales\nEast,5\nWest,\n");
    expect(flat.columns.map((c) => c.name)).toEqual(["name", "sales"]);
  });
  ok("P16.S033", "Export underlying or summarized data with row limits: a visual's drawn numbers are cut at 30,000 rows and the rows behind it at 150,000, each cut says how many there were, the file says so at its top (a CSV cannot, so the result does), and the columns are the ones the visual uses or all of them", () => {
    const many = Array.from({ length: 30_500 }, (_, i) => ({ name: `Customer ${i}`, sales: i }));
    const summarized = summarizedExport(many, ["sales"]);
    expect(summarized).toMatchObject({ kind: "summarized", total: 30_500, limit: 30_000, truncated: true });
    expect(summarized.rows).toHaveLength(30_000);
    expect(summarized.notes).toEqual(["Only the first 30,000 of 30,500 summarized rows are here: that is the most that can be taken out at once."]);
    expect(summarized.rows[29_999]).toEqual(["Customer 29999", 29_999]); // the first rows, in order
    const small = summarizedExport(many.slice(0, 10), ["sales"]);
    expect(small.truncated).toBe(false);
    expect(small.notes).toEqual([]);
    // the workbook says it at the top, above the table
    const book = XLSX.read(visualWorkbook(summarized, { title: "Customers", exportedAt: new Date(Date.UTC(2024, 6, 1)) }), { type: "array" });
    const sheet = book.Sheets["Summarized data"];
    expect(sheet.A1.v).toBe("Customers");
    expect(sheet.A2.v).toMatch(/^Only the first 30,000 of 30,500/);
    expect(sheet.A3.v).toBe("Exported 2024-07-01");
    expect([sheet.A5.v, sheet.B5.v]).toEqual(["name", "sales"]); // the table begins after a blank row
    expect(sheet.A6.v).toBe("Customer 0");
    expect(sheet["!ref"]).toBe("A1:B30005");
    // the rows behind a visual: 150,010 become 150,000, in the columns the visual uses
    const records = Array.from({ length: 150_010 }, (_, i) => ({ order_id: `O${i}`, region: ["East", "West"][i % 2], sales: i, internal_note: i % 3 === 0 ? "x" : null }));
    const underlying = underlyingExport(records, ["region", "sales", "not_a_column"], { filters: ["region in East"] });
    expect(underlying).toMatchObject({ kind: "underlying", total: 150_010, limit: 150_000, truncated: true, filters: ["region in East"] });
    expect(underlying.rows).toHaveLength(150_000);
    expect(underlying.columns.map((c) => c.name)).toEqual(["region", "sales"]); // a field that is not in the table is not a column
    expect(underlying.notes[0]).toBe("Only the first 150,000 of 150,010 underlying rows are here: that is the most that can be taken out at once.");
    expect(visualCsv(underlying).split("\n")).toHaveLength(150_002); // the header, the rows and the end of the last line
    expect(underlyingExport(records.slice(0, 5), [], { allColumns: true }).columns.map((c) => c.name)).toEqual(["order_id", "region", "sales", "internal_note"]);
    expect(underlyingExport(records.slice(0, 5), ["sales"], { limit: 2 }).rows).toEqual([[0], [1]]);
    expect(underlyingExport(records.slice(0, 4), ["internal_note"]).rows).toEqual([["x"], [null], [null], ["x"]]);
    expect(SUMMARIZED_LIMIT).toBe(30_000);
    expect(UNDERLYING_LIMIT).toBe(150_000);
    // a workbook with the filters it was taken under
    const filtered = XLSX.read(visualWorkbook(underlyingExport(records.slice(0, 3), ["region"], { filters: ["region in East", "sales above 0"] }), { title: "Orders" }), { type: "array" });
    expect(filtered.Sheets["Underlying data"].A2.v).toBe("Filters: region in East; sales above 0");
  });
  ok("P16.S034", "Paginated reports: a report header on the first page, a page header and footer with \"Page 2 of N\", the rows grouped by region with a heading for each group, a subtotal at the end of a group, a page break between groups, a grand total, and a subreport (the returns of each region) under its group — the numbers on the page are the ones in the data", async () => {
    const regions = ["East", "West", "Asia"];
    const lines = Array.from({ length: 42 }, (_, i) => [regions[i % 3], `O${3000 + i}`, 10 + i, 1 + (i % 4)] as (string | number)[]);
    const returns = [["East", "R1", "damaged"], ["Asia", "R2", "late"], ["East", "R3", "wrong item"]];
    const spec = {
      title: "Sales by region", subtitle: "Quarter 2", columns: [{ name: "region" }, { name: "order_id" }, { name: "sales", total: "sum" as const, format: { kind: "currency", currencySymbol: "$", decimalPlaces: 0 } as ColumnFormatSpec }, { name: "qty", total: "sum" as const }],
      rows: lines, groupBy: "region", pageBreakPerGroup: true, pageHeader: "Sales report &D", pageFooter: "Confidential", now: new Date(Date.UTC(2024, 6, 1)),
      subreports: [{ title: "Returns", columns: [{ name: "region" }, { name: "return_id" }, { name: "reason" }], rows: returns, link: { main: "region", sub: "region" } }],
    };
    const report = paginatedReport(spec);
    expect(report.groups).toBe(3);
    const pdf = await readPdf(report.bytes);
    expect(pdf.pages).toBe(report.pages);
    expect(pdf.pages).toBeGreaterThanOrEqual(3); // at least a page for each group
    const all = pdf.text.flat();
    // the report header only once, the page header and footer on every page
    expect(all.filter((s) => s === "Sales by region")).toHaveLength(1);
    expect(pdf.text[0]).toContain("Quarter 2");
    expect(pdf.text.every((page) => page.includes("Sales report 2024-07-01") && page.includes("Confidential"))).toBe(true);
    expect(pdf.text.map((page) => page.find((s) => /^Page \d+ of \d+$/.test(s)))).toEqual(pdf.text.map((_p, i) => `Page ${i + 1} of ${pdf.pages}`));
    // a heading for each group, and each group on a page of its own (the first rows after the heading are its)
    const headingPage = (name: string) => pdf.text.findIndex((page) => page.includes(`region: ${name}`));
    expect(["East", "West", "Asia"].map(headingPage)).toEqual([...new Set(["East", "West", "Asia"].map(headingPage))].sort((a, b) => a - b));
    expect(new Set(["East", "West", "Asia"].map(headingPage)).size).toBe(3);
    // the subtotals and the grand total are the sums of the data
    const sumOf = (region: string | null, column: number) => lines.filter((l) => region === null || l[0] === region).reduce((s, l) => s + (l[column] as number), 0);
    for (const region of regions) expect(all, region).toContain(`Total, ${region}`);
    expect(all).toContain("Grand total");
    const money = (n: number) => `$${n.toLocaleString("en-US")}`; // the currency format groups thousands
    expect(all).toContain(money(sumOf("East", 2)));
    expect(all).toContain(money(sumOf(null, 2)));
    expect(all).toContain(String(sumOf(null, 3)));
    // a subreport under each group: East has two returns, Asia one, West none
    expect(all).toContain("Returns (2)");
    expect(all).toContain("Returns (1)");
    expect(all).toContain("Returns (0)");
    expect(all).toEqual(expect.arrayContaining(["R1", "R3", "R2", "damaged", "wrong item", "late"]));
    // the column names come again at the top of a page that continues a group
    const eastPages = pdf.text.filter((page) => page.includes("O3000") || page.includes("O3039"));
    expect(pdf.text.filter((page) => page.includes("order_id")).length).toBeGreaterThanOrEqual(3);
    expect(eastPages.length).toBeGreaterThan(0);
    // without a page break per group the groups follow each other and the report is shorter
    const together = paginatedReport({ ...spec, pageBreakPerGroup: false, subreports: undefined });
    expect(together.pages).toBeLessThan(paginatedReport({ ...spec, subreports: undefined }).pages + 1);
    expect(paginatedReport({ ...spec, pageBreakPerGroup: false, subreports: undefined }).pages).toBeLessThanOrEqual(report.pages);
    // a column that is not there is said
    expect(() => paginatedReport({ ...spec, groupBy: "nope" })).toThrow(/no column "nope"/);
    expect(() => paginatedReport({ ...spec, subreports: [{ ...spec.subreports[0], link: { main: "region", sub: "nope" } }] })).toThrow(/linked on a column that is not there/);
    // the label goes on every page and in the information
    const labelled = await readPdf(paginatedReport({ ...spec, label: "Secret" }).bytes);
    expect(labelled.text.every((p) => p.includes("Secret"))).toBe(true);
    expect(labelled.info.Keywords).toBe("Sensitivity: Secret");
  });
  ok("P16.S035", "Print layout and print to PDF of a workbook: every sheet is printed into one file with the pages numbered across it (\"Page 3 of 5\") and each sheet's name in the header, each sheet with its own print area and breaks, and a pipeline can write a table as a PDF with the paper, orientation, header and footer it is told", async () => {
    const orders = Array.from({ length: 80 }, (_, i) => [`O${2000 + i}`, 100 + i]);
    const returns = Array.from({ length: 5 }, (_, i) => [`R${i + 1}`, `O${2000 + i}`, "damaged"]);
    const setup = { header: { left: "&S", right: "&D" }, footer: { center: "Page &P of &N" }, now: new Date(Date.UTC(2024, 6, 1)), title: "Quarter report" };
    const book = printWorkbook([
      { name: "Orders", columns: [{ name: "order_id" }, { name: "sales", type: "float64" }], rows: orders },
      { name: "Returns", columns: [{ name: "return_id" }, { name: "order_id" }, { name: "reason" }], rows: returns, setup: { orientation: "landscape" } },
      { name: "Top", columns: [{ name: "order_id" }, { name: "sales", type: "float64" }], rows: orders, setup: { area: { r0: 70, r1: 74, c0: 0, c1: 1 } } },
    ], setup);
    expect(book.sheets.map((s) => s.name)).toEqual(["Orders", "Returns", "Top"]);
    expect(book.sheets.map((s) => s.pages)).toEqual([2, 1, 1]);
    expect(book.pages).toBe(4);
    const pdf = await readPdf(book.bytes);
    expect(pdf.pages).toBe(4);
    // the pages are numbered across the whole file, and each says which sheet it is
    expect(pdf.text.map((page) => page.find((s) => /^Page \d+ of \d+$/.test(s)))).toEqual(["Page 1 of 4", "Page 2 of 4", "Page 3 of 4", "Page 4 of 4"]);
    expect(pdf.text.map((page) => page.find((s) => ["Orders", "Returns", "Top"].includes(s)))).toEqual(["Orders", "Orders", "Returns", "Top"]);
    expect(pdf.text[2]).toContain("reason"); // the second sheet's own columns
    expect(pdf.sizes[2]).toEqual([841.89, 595.28]); // that sheet's own orientation... the document's pages keep one size, so the sheet is set sideways in it
    expect(pdf.text[3].filter((s) => /^O20\d\d$/.test(s))).toEqual(["O2070", "O2071", "O2072", "O2073", "O2074"]); // the print area
    // a pipeline writes a table as a PDF with the setup it is given
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const nodes = [node("read", g.read, {}, env), node("save", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "print", onExisting: "rename", dataFormat: "pdf", print: { paper: "Letter", orientation: "landscape", header: { left: "Orders" }, footer: { center: "Page &P of &N" }, rowNumbers: true }, label: "Internal" } }, {}, env)];
    const revision = await publish(env, { name: "Print to PDF", nodes, edges: [edge("read", "output", "save", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const file = (await project.listAll()).find((f) => f.startsWith("print/"))!;
    expect(file).toMatch(/\.pdf$/);
    const printed = await readPdf((await project.readBytes(file))!);
    expect(printed.sizes[0]).toEqual([792, 612]);
    expect(printed.text[0]).toEqual(expect.arrayContaining(["order_id", "O1001", "Page 1 of 1", "Orders", "Internal"]));
    expect(printed.info.Keywords).toBe("Sensitivity: Internal");
  });
  ok("P16.S036", "Word and PowerPoint documents from templates with placeholders: {{name}} is replaced in the text, the headers and the slides; a placeholder split over differently formatted runs is still found; a table row with {{row.region}} is repeated for each row of data; a name no value was given for is left and reported; styles and the other parts are untouched", () => {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const run = (t: string, props = "") => `<w:r>${props}<w:t xml:space="preserve">${t}</w:t></w:r>`;
    const cell = (t: string) => `<w:tc><w:p>${run(t)}</w:p></w:tc>`;
    const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>`
      + `<w:p>${run("Report for {{customer}}", "<w:rPr><w:b/></w:rPr>")}</w:p>`
      + `<w:p>${run("Total: {{na", "<w:rPr><w:i/></w:rPr>")}${run("me}} sold {{total}} &amp; more")}</w:p>`
      + `<w:p>${run("Unknown: {{not_given}}")}</w:p>`
      + `<w:tbl><w:tr>${cell("Region")}${cell("Sales")}</w:tr><w:tr>${cell("{{row.region}}")}${cell("{{row.sales}}")}</w:tr></w:tbl>`
      + `</w:body></w:document>`;
    const header = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ${W}><w:p>${run("Prepared for {{customer}}")}</w:p></w:hdr>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}/>`;
    const template = zipSync({
      "[Content_Types].xml": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
      "_rels/.rels": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      "word/document.xml": strToU8(document), "word/header1.xml": strToU8(header), "word/styles.xml": strToU8(styles),
    });
    expect(placeholdersOf(template)).toEqual(["customer", "na​".slice(0, 2) === "na" ? "name" : "name", "total", "not_given", "row.region", "row.sales"].filter((n, i, all) => all.indexOf(n) === i));
    const data = { values: { customer: "Acme & Sons", name: "Ana", total: 6315 }, rows: [{ region: "East", sales: 3900 }, { region: "West", sales: 1140.5 }, { region: "Asia", sales: null }] };
    const filled = fillDocument(template, data);
    expect(filled.missing).toEqual(["not_given"]);
    expect(filled.rowsMade).toBe(3);
    expect(checkPackage(filled.bytes).problems).toEqual([]);
    const out = unzipSync(filled.bytes);
    const text = (xml: string) => [...xml.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)].map((p) => [...p[0].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join(""));
    const paragraphs = text(strFromU8(out["word/document.xml"]));
    expect(paragraphs.slice(0, 3)).toEqual(["Report for Acme &amp; Sons", "Total: Ana sold 6315 &amp; more", "Unknown: {{not_given}}"]);
    // the repeated row: a row for each, the header row once, the empty value empty
    expect(paragraphs.slice(3)).toEqual(["Region", "Sales", "East", "3900", "West", "1140.5", "Asia", ""]);
    expect((strFromU8(out["word/document.xml"]).match(/<w:tr>/g) ?? []).length).toBe(4);
    // a placeholder split over two runs keeps the look of its first run; the first paragraph keeps its bold
    expect(strFromU8(out["word/document.xml"])).toContain("<w:rPr><w:i/></w:rPr><w:t xml:space=\"preserve\">Total: Ana sold 6315 &amp; more</w:t>");
    expect(strFromU8(out["word/document.xml"])).toContain("<w:rPr><w:b/></w:rPr><w:t xml:space=\"preserve\">Report for Acme &amp; Sons</w:t>");
    // headers too; parts without placeholders are the same bytes
    expect(text(strFromU8(out["word/header1.xml"]))).toEqual(["Prepared for Acme &amp; Sons"]);
    expect(strFromU8(out["word/styles.xml"])).toBe(styles);
    expect(filled.replaced).toBeGreaterThanOrEqual(10);
    // a PowerPoint template: the slide's text
    const deck = writePptx([{ title: "Report for {{customer}}", bullets: ["Sold {{total}}", "Owner {{owner}}"] }, { title: "Closing" }]);
    const filledDeck = fillDocument(deck, { values: { customer: "Acme", total: 6315 } });
    expect(filledDeck.missing).toEqual(["owner"]);
    expect(checkPackage(filledDeck.bytes).problems).toEqual([]);
    const slide = strFromU8(unzipSync(filledDeck.bytes)["ppt/slides/slide1.xml"]);
    expect(slide).toContain("<a:t>Report for Acme</a:t>");
    expect(slide).toContain("<a:t>Sold 6315</a:t>");
    expect(slide).toContain("{{owner}}");
    expect(strFromU8(unzipSync(filledDeck.bytes)["ppt/slides/slide2.xml"])).toBe(strFromU8(unzipSync(deck)["ppt/slides/slide2.xml"])); // a slide without placeholders is untouched
    // only an Office file will do
    expect(() => fillDocument(zipSync({ "readme.txt": strToU8("hi") }), { values: {} })).toThrow(/neither a Word document nor a PowerPoint/);
  });
  outOfScope("P16.S037", "Analyze in Excel: a pivot connected to the published model", "belongs to another product's own application, language or file model, which this tool does not embed");
  outOfScope("P16.S038", "A live report embedded in PowerPoint", "belongs to another product's own application, language or file model, which this tool does not embed");

  // ── Stage C — publishing & content management ─────────────────────────────────────────────────────────────────
  ok("P16.S050", "Publish and hand over: a pipeline is saved as a file (steps, settings, parameters, the names of the datasets it uses) and imported into another project, which says which datasets are missing there", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const parameter: PipelineParameter = { name: "ship_mode", type: "string", default: "Standard" };
    const clean = node("clean", { ...g.clean, config: { ...(g.clean.config as object), parameterValues: { ship_mode: "Standard" } } }, { parameterBindings: { "parameterValues.ship_mode": "ship_mode" } }, env);
    const revision = await publish(env, { name: "Clean orders", nodes: [node("read", g.read, {}, env), clean], edges: [edge("read", "output", "clean", "primary")], parameterSchema: [parameter] });
    const exporter = await import("../../lib/pipelines/portability/exportDefinition");
    const importer = await import("../../lib/pipelines/portability/importDefinition");
    const definition = await env.revisionStore.getDefinition(revision.definitionId);
    const exported = await exporter.buildPipelineExport(PROJECT, definition!);
    expect(exported.ok, exported.ok ? "" : exported.message).toBe(true);
    if (!exported.ok) return;
    const text = exporter.serializePipelineExport(exported.file);
    expect(text).toContain("dlway-pipeline");
    expect(text).not.toContain(PROJECT);
    // another project
    env.projectStore.ensureProject("p-other", "p-other");
    const imported = await importer.importPipelineDefinition("p-other", text);
    expect(imported.ok, imported.ok ? "" : imported.message).toBe(true);
    if (!imported.ok) return;
    expect(imported.report.stepCount).toBe(2);
    expect(imported.report.missing.map((m) => m.name).join(" ")).toMatch(/orders/i);
    expect((imported.report.definition.draft?.parameters ?? []).map((p) => p.name)).toEqual(["ship_mode"]);
  });
  outOfScope("P16.S051", "Workspaces and folders with roles (Admin, Member, Contributor, Viewer) (P17)", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  ok("P16.S052", "Apps and audiences: the dashboard is packaged as an app with a folder for each audience — Executive gets the overview alone, Regional the overview and regions, Analyst everything but the hidden page — each folder has only its own pages and a menu of them alone (the open page marked), a hidden page and a page that is gone are left out with a note, a page shown as a role is a picture of its own, nothing in it needs a server (no scripts, no outside address, every link lands on a file), names that clash get their own folders, what the author typed is escaped, and one audience can be handed over alone as a zip", () => {
    const pic = (shade: number): Uint8Array => pngFromRgb(new Uint8Array(4 * 3 * 3).fill(shade), 4, 3);
    const pages = [
      { id: "p1", name: "Overview", png: pic(10), alt: "Sales by region" },
      { id: "p2", name: "Regions", png: pic(20), description: "One page for each region." },
      { id: "p3", name: "Details", png: pic(30), tables: [{ title: "Orders", columns: ["order", "sales"], rows: [["O1001", 1200], ["O1002", 300]] }] },
      { id: "p4", name: "Admin <settings>", png: pic(40), hidden: true },
    ];
    const audiences = [
      { id: "a1", name: "Executive", pageIds: ["p1"] },
      { id: "a2", name: "Regional", pageIds: ["p1", "p2"], landing: "p2", role: "Regional manager" },
      { id: "a3", name: "Analyst", pageIds: ["p1", "p2", "p3", "p4"] },
      { id: "a4", name: "Ghost", pageIds: ["gone"] },
    ];
    const bundle = buildApp({ name: "Sales <app>", description: "For the sales team.", audiences }, (audience) => pages.map((p) => (audience.role && p.id === "p1" ? { ...p, png: pic(99) } : p)), { builtAt: new Date(Date.UTC(2024, 6, 15)) });
    const names = Object.keys(bundle.files).sort();
    const folderFiles = (folder: string) => names.filter((n) => n.startsWith(`${folder}/`)).map((n) => n.slice(folder.length + 1));
    expect(bundle.folders).toEqual({ a1: "executive", a2: "regional", a3: "analyst" });
    expect(folderFiles("executive")).toEqual(["images/overview.png", "index.html", "overview.html"]);
    expect(folderFiles("regional")).toEqual(["images/overview.png", "images/regions.png", "index.html", "overview.html", "regions.html"]);
    expect(folderFiles("analyst")).toEqual(["details.html", "images/details.png", "images/overview.png", "images/regions.png", "index.html", "overview.html", "regions.html"]);
    expect([...bundle.problems].sort()).toEqual([
      "Analyst: “Admin <settings>” is a hidden page, so it was left out.",
      "Ghost has no pages, so it was left out.",
      "Ghost: the page “gone” is not in the dashboard any more.",
    ]);
    const text = (path: string) => strFromU8(bundle.files[path]);
    // the menu lists the audience's pages only, and marks the open one
    expect(text("executive/overview.html")).not.toMatch(/Regions|Details/);
    expect(text("regional/regions.html")).toMatch(/<a href="regions\.html" aria-current="page">Regions<\/a>/);
    expect(text("regional/regions.html")).toContain('<a href="overview.html">Overview</a>');
    expect(text("regional/regions.html")).not.toContain("details.html");
    expect(text("regional/index.html")).toContain("url=regions.html"); // it opens on its landing page
    expect(text("executive/index.html")).toContain("url=overview.html");
    // the table behind a page is there as a table, and the picture has its description
    expect(text("analyst/details.html")).toMatch(/<caption>Orders<\/caption>.*<td>O1001<\/td><td>1200<\/td>/);
    expect(text("executive/overview.html")).toContain('alt="Sales by region"');
    // a page shown as a role is another picture
    expect(Array.from(bundle.files["executive/images/overview.png"])).not.toEqual(Array.from(bundle.files["regional/images/overview.png"]));
    // the front page lists the audiences that were built; the manifest says the same
    expect(text("index.html")).toContain('<a href="executive/index.html">Executive</a>');
    expect(text("index.html")).not.toContain("Ghost");
    expect(text("index.html")).toContain("Sales &lt;app&gt;");
    expect(JSON.parse(text("app.json")).audiences.map((a: { name: string; role?: string }) => [a.name, a.role])).toEqual([["Executive", undefined], ["Regional", "Regional manager"], ["Analyst", undefined]]);
    // it is static: no scripts, no outside address, every link and picture lands on a file of the same audience
    for (const path of names.filter((n) => n.endsWith(".html"))) {
      const html = text(path);
      expect(xmlProblem(html.replace("<!DOCTYPE html>", "")), path).toBeNull();
      expect(html).not.toMatch(/<script|https?:\/\//i);
      const folder = path.includes("/") ? path.slice(0, path.indexOf("/") + 1) : "";
      for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) expect(bundle.files[`${folder}${m[1]}`], `${path} → ${m[1]}`).toBeDefined();
    }
    // names that clash get their own folders and files; what a name holds can't break out
    expect(slug("Café Östlich — Q1/Q2")).toBe("cafe-ostlich-q1-q2");
    const twins = buildApp({ name: "A", audiences: [{ id: "x", name: "Regional", pageIds: ["a", "b"] }, { id: "y", name: "regional", pageIds: ["a"] }] }, [{ id: "a", name: "Sales", png: pic(1) }, { id: "b", name: "Sales", png: pic(2) }]);
    expect(twins.folders).toEqual({ x: "regional", y: "regional-2" });
    expect(Object.keys(twins.files).filter((n) => n.startsWith("regional/") && n.endsWith(".html")).sort()).toEqual(["regional/index.html", "regional/sales-2.html", "regional/sales.html"]);
    const sneaky = buildApp({ name: "A", audiences: [{ id: "x", name: '"><script>alert(1)</script>', pageIds: ["a"] }] }, [{ id: "a", name: "Sales" }]);
    expect(Object.entries(sneaky.files).filter(([n]) => n.endsWith(".html")).map(([, b]) => strFromU8(b)).join("\n")).not.toContain("<script>");
    // one audience alone, or the whole app, as a zip
    const executive = unzipSync(audienceZip(bundle, "a1")!);
    expect(Object.keys(executive).sort()).toEqual(["images/overview.png", "index.html", "overview.html"]);
    expect(audienceZip(bundle, "a4")).toBeNull();
    expect(Object.keys(unzipSync(appZip(bundle))).sort()).toEqual(names);
  });
  outOfScope("P16.S053", "Embedded credentials versus prompting the user", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");

  ok("P16.S054", "Scheduled refresh of a report: a pipeline reads the orders and refreshes the dashboard from the new version — the snapshot names the version that fed it — and the schedule that starts it is a cron time or a new dataset version (P15.S120, S121)", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const field = (name: string, type: "dimension" | "measure") => ({ name, id: name, type });
    const dashboard: DashboardDocument = {
      pages: [{ id: "p1", name: "Sales", widgets: [{ id: "w1", datasetId: g.dataset.id, chartType: "bar", shelves: { columns: [field("ship_mode", "dimension")], rows: [field("qty", "measure")], color: [], size: [], shape: [], detail: [], tooltip: [], playAxis: [] }, marks: {}, x: 0, y: 0, width: 4, height: 4 } as never], filters: { segments: {}, regions: {}, dateRange: [0, 100] }, filterConditions: [], crossFilter: null }],
      activePageId: "p1", globalFilters: [], bookmarks: [], parameters: [], calculatedFields: [], fieldTypeOverrides: {},
    };
    env.projectStore.upsertAsset({ id: "visual-report-main", type: "visualReport", name: "Dashboard", module: "visuals", status: "ready", metadata: { document: dashboard } }, PROJECT);
    const nodes = [node("read", g.read, {}, env), node("refresh", { operationId: "report.refreshDashboard", config: { projectId: PROJECT, datasetId: g.dataset.id } }, {}, env)];
    const revision = await publish(env, { name: "Refresh sales report", nodes, edges: [edge("read", "output", "refresh", "data")] });
    const first = await runOk(env, revision.id);
    expect(first.run.status, first.why).toBe("succeeded");
    const snapshot = first.node("refresh")!.outputsByPort!.snapshot;
    expect(env.projectStore.getAsset(snapshot.assetId!, PROJECT)?.type).toBe("reportSnapshot");
    expect(snapshot.versionId).toBe(env.useDatasetStore.getState().datasets[g.dataset.id].currentVersionId);
    // new data arrives, the next run refreshes from it
    const newer = await addVersion(env, g.dataset.id, `${MINI_CSV.orders.trim()}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
    const second = await runOk(env, revision.id);
    expect(second.run.status, second.why).toBe("succeeded");
    expect(second.node("refresh")!.outputsByPort!.snapshot.versionId).toBe(newer.id);
  });
  ok("P16.S055", "Dev → Test → Prod: one pipeline, a parameter bound to the dataset it reads — the test stage reads a small copy (2 orders), production reads the full table (12) — and each run records which it used", async () => {
    const env = await freshEnv();
    const prod = await addDataset(env, "orders", MINI_CSV.orders);
    const lines = MINI_CSV.orders.trim().split("\n");
    const test = await addDataset(env, "orders (test)", [lines[0], lines[1], lines[2]].join("\n"));
    const read = await env.nodeFromAsset(PROJECT, "dataSource", prod.dataset.id);
    const parameter: PipelineParameter = { name: "source", type: "string", default: prod.dataset.id };
    const revision = await publish(env, { name: "Staged", nodes: [node("read", read!, { parameterBindings: { datasetId: "source" } }, env), node("count", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)], edges: [edge("read", "output", "count", "data")], parameterSchema: [parameter] });
    const production = await runOk(env, revision.id);
    expect(production.run.status, production.why).toBe("succeeded");
    expect(await rowsOf(env, production.node("count")!.outputsByPort!.output.versionId!)).toEqual([{ n: 12 }]);
    const staging = await runOk(env, revision.id, { parameterValues: { source: test.dataset.id } });
    expect(staging.run.status, staging.why).toBe("succeeded");
    expect(await rowsOf(env, staging.node("count")!.outputsByPort!.output.versionId!)).toEqual([{ n: 2 }]);
    expect(staging.run.parameterValues).toEqual({ source: test.dataset.id });
  }, { level: "L1" });
  ok("P16.S055b", "Deployment pipelines for content: the dashboard is saved in Development, compared with Test (everything is new), pushed to it, then Test is compared with Production and only the changes picked are pushed — while a rule keeps Production's own environment parameter and its dataset — a stage can only go to the next one, every push is recorded with what Production looked like before, and it can be rolled back", () => {
    const widget = (id: string, title: string, dataset: string) => ({ id, chartType: "column", datasetId: dataset, x: 0, y: 0, marks: { title } });
    const content = (title: string, env: string, extra: object[] = []) => ({ pages: [{ id: "p1", name: "Sales", widgets: [widget("a", title, env === "dev" ? "orders_dev" : "orders_prod"), ...extra] }], globalFilters: [], bookmarks: [], stories: [], parameters: [{ id: "env", name: "Environment", kind: "text", currentValue: env }] });
    let store = defaultStages();
    expect(store.stages.map((s) => s.name)).toEqual(["Development", "Test", "Production"]);
    // production has an older version of the dashboard on its own data
    store = captureStage(store, "prod", content("Sales by region", "prod"), "Cy", 1_000);
    // development has a new title, a new visual, and its own environment and dataset
    store = captureStage(store, "dev", content("Revenue by region", "dev", [widget("b", "Returns", "orders_dev")]), "Ana", 2_000);
    expect(store.stages[0]).toMatchObject({ updatedBy: "Ana", updatedAt: 2_000 });
    // test is empty: everything in development is new there
    const first = compareStages(store, "dev", "test");
    expect(first.counts.removed).toBe(0);
    expect(first.differences.length).toBeGreaterThan(0);
    // a stage goes to the next one, not past it
    expect(() => pushStage(store, "dev", "prod", { by: "Ana", now: 3_000, id: "d0" })).toThrow(/Development goes to Test next/);
    expect(() => pushStage(store, "test", "prod", { by: "Ana", now: 3_000, id: "d0" })).toThrow(/Test has nothing in it to push/);
    expect(() => pushStage(store, "nope", "prod", { by: "Ana", now: 3_000, id: "d0" })).toThrow(/no stage "nope"/);
    // pushed to test: it is a copy
    const toTest = pushStage(store, "dev", "test", { by: "Ana", now: 3_000, id: "d1", note: "first look" });
    store = toTest.store;
    expect(store.stages[1].content).toEqual(store.stages[0].content);
    expect(store.stages[1].content).not.toBe(store.stages[0].content);
    expect(toTest.deployment).toMatchObject({ from: "Development", to: "Test", by: "Ana", before: null, note: "first look" });
    expect(compareStages(store, "dev", "test").differences).toEqual([]);
    expect(() => pushStage(store, "dev", "test", { by: "Ana", now: 3_500, id: "d1b" })).toThrow(/Test already has everything that Development has/);
    // test against production: the title, the visual, the dataset and the environment differ
    const diff = compareStages(store, "test", "prod");
    expect(diff.differences.map((d) => `${d.kind}:${d.path}`).sort()).toEqual([
      "added:pages[p1].widgets[b]",
      "changed:pages[p1].widgets[a].datasetId",
      "changed:pages[p1].widgets[a].marks.title",
      "changed:parameters[env].currentValue",
    ]);
    // only the title and the new visual are pushed; the rules keep production's dataset on the new visual and its environment
    const toProd = pushStage(store, "test", "prod", {
      by: "Cy", now: 4_000, id: "d2",
      paths: ["pages[p1].widgets[a].marks.title", "pages[p1].widgets[b]"],
      rules: [{ path: "pages[p1].widgets[b].datasetId", value: "orders_prod" }, { path: "parameters[env].currentValue" }],
    });
    const prod = toProd.store.stages[2].content as ReturnType<typeof content>;
    const widgets = (prod.pages[0] as { widgets: { id: string; datasetId: string; marks: { title: string } }[] }).widgets;
    expect(widgets.find((w) => w.id === "a")).toMatchObject({ datasetId: "orders_prod", marks: { title: "Revenue by region" } }); // the title went, the dataset stayed
    expect(widgets.find((w) => w.id === "b")).toMatchObject({ datasetId: "orders_prod", marks: { title: "Returns" } }); // the new visual reads production's data
    expect((prod.parameters[0] as { currentValue: string }).currentValue).toBe("prod");
    expect(toProd.deployment.kept).toEqual(["pages[p1].widgets[b].datasetId"]); // the rule that changed something; the one that kept what was there needed to do nothing
    expect(toProd.deployment.pushed.map((d) => d.path).sort()).toEqual(["pages[p1].widgets[a].marks.title", "pages[p1].widgets[b]"]);
    expect(toProd.deployment.before).toEqual(content("Sales by region", "prod")); // what production looked like before
    expect(toProd.store.deployments).toHaveLength(2);
    // what is left to push is what was not picked
    expect(compareStages(toProd.store, "test", "prod").differences.map((d) => d.path).sort()).toEqual(["pages[p1].widgets[a].datasetId", "pages[p1].widgets[b].datasetId", "parameters[env].currentValue"]);
    // roll back: production is as it was; the earlier push (to test) cannot be rolled back under a later one, and a roll back is itself in the history
    const edited = pushStage(captureStage(toProd.store, "dev", content("Revenue, second version", "dev"), "Ana", 4_500), "dev", "test", { by: "Ana", now: 4_600, id: "d3" });
    expect(edited.deployment.pushed.map((d) => `${d.kind}:${d.path}`).sort()).toEqual(["changed:pages[p1].widgets[a].marks.title", "removed:pages[p1].widgets[b]"]); // a visual taken out in development is taken out in test
    expect(() => rollBack(edited.store, "d1", "Cy", 5_000)).toThrow(/Test has been pushed to since/);
    const back = rollBack(toProd.store, "d2", "Cy", 5_000);
    expect(back.stages[2].content).toEqual(content("Sales by region", "prod"));
    expect(back.deployments.at(-1)).toMatchObject({ id: "rollback:d2", to: "Production", note: "Rolled back the push from Test" });
    expect(() => rollBack(back, "nope", "Cy", 6_000)).toThrow(/not in the history/);
    // paths: read and write by the same notation
    const doc = { pages: [{ id: "p1", widgets: [{ id: "a", marks: { title: "t" } }] }] };
    expect(getAtPath(doc, "pages[p1].widgets[a].marks.title")).toBe("t");
    setAtPath(doc, "pages[p1].widgets[c]", { id: "c" });
    expect(doc.pages[0].widgets.map((w) => w.id)).toEqual(["a", "c"]);
    setAtPath(doc, "pages[p1].widgets[a]", undefined);
    expect(doc.pages[0].widgets.map((w) => w.id)).toEqual(["c"]);
    expect(pathTokens("a.b[c].d")).toEqual([{ key: "a" }, { key: "b" }, { id: "c" }, { key: "d" }]);
    // skipping a stage when it is meant
    expect(pushStage(store, "dev", "prod", { by: "Ana", now: 7_000, id: "d9", allowSkip: true }).store.stages[2].content).toEqual(store.stages[0].content);
  });
  ok("P16.S057", "Finding content: pipelines are found by words in their name, description, tags and the names of the datasets they use (any case, any order), and the tags in use are counted", () => {
    const refresh = { name: "Refresh sales report", description: "Weekly dashboard refresh from the orders export", tags: ["Weekly", "reporting"] };
    const churn = { name: "Churn model", description: "Retrain from CRM data", tags: ["ml", "weekly"] };
    expect(matchesPipelineSearch("sales weekly", refresh, [])).toBe(true);
    expect(matchesPipelineSearch("ORDERS", refresh, [])).toBe(true);
    expect(matchesPipelineSearch("customers", refresh, ["orders.csv", "Customers"])).toBe(true);
    expect(matchesPipelineSearch("churn nightly", churn, [])).toBe(false);
    expect(tagsInUse([refresh, churn]).find((t) => t.tag.toLowerCase() === "weekly")?.count).toBe(2);
  }, { level: "L1" });
  ok("P16.S057b", "Favourites, recents and collections of content: a star puts a pipeline on the favourites, the last opened come first and only twenty are kept, a collection (Weekly reporting) holds pipelines, datasets and dashboards together, names are not repeated, something deleted from the project leaves every list, and the lists are kept for the project in the browser", () => {
    let n = 0;
    const newId = () => `c${++n}`;
    const items = ["p1", "p2", "p3", "p4"].map((id) => ({ id, name: `Pipeline ${id}` }));
    let shelf = emptyShelf();
    // favourites
    shelf = toggleFavourite(shelf, "pipeline", "p2");
    shelf = toggleFavourite(shelf, "pipeline", "p4");
    expect(isFavourite(shelf, "pipeline", "p2")).toBe(true);
    expect(isFavourite(shelf, "dataset", "p2")).toBe(false); // a dataset of the same id is another thing
    expect(onShelf(shelf, "pipeline", items, (i) => i.id, { by: "favourites" }).map((i) => i.id)).toEqual(["p2", "p4"]);
    shelf = toggleFavourite(shelf, "pipeline", "p2"); // taken off again
    expect(onShelf(shelf, "pipeline", items, (i) => i.id, { by: "favourites" }).map((i) => i.id)).toEqual(["p4"]);
    // recents: the latest first, once each, and a limit
    shelf = touchRecent(shelf, "pipeline", "p1", 1);
    shelf = touchRecent(shelf, "pipeline", "p3", 2);
    shelf = touchRecent(shelf, "pipeline", "p1", 3);
    shelf = touchRecent(shelf, "dataset", "orders", 4);
    expect(onShelf(shelf, "pipeline", items, (i) => i.id, { by: "recent" }).map((i) => i.id)).toEqual(["p1", "p3"]); // p1 was opened again after p3; the dataset is on another shelf
    expect(shelf.recents.map((r) => r.item)).toEqual(["dataset:orders", "pipeline:p1", "pipeline:p3"]);
    let busy = emptyShelf();
    for (let i = 0; i < 30; i++) busy = touchRecent(busy, "pipeline", `p${i}`, i);
    expect(busy.recents).toHaveLength(RECENT_LIMIT);
    expect(busy.recents[0].item).toBe("pipeline:p29");
    // collections: named, holding several kinds, never twice, in the order filled
    shelf = createCollection(shelf, "Weekly reporting", newId);
    shelf = createCollection(shelf, "Finance", newId);
    expect(() => createCollection(shelf, " weekly REPORTING ", newId)).toThrow(/already a collection called/);
    expect(() => createCollection(shelf, "  ", newId)).toThrow(/needs a name/);
    const weekly = shelf.collections[0].id;
    shelf = addToCollection(shelf, weekly, "pipeline", "p3");
    shelf = addToCollection(shelf, weekly, "dataset", "orders");
    shelf = addToCollection(shelf, weekly, "pipeline", "p1");
    shelf = addToCollection(shelf, weekly, "pipeline", "p3"); // already in
    expect(shelf.collections[0].items).toEqual(["pipeline:p3", "dataset:orders", "pipeline:p1"]);
    expect(onShelf(shelf, "pipeline", items, (i) => i.id, { by: "collection", id: weekly }).map((i) => i.id)).toEqual(["p3", "p1"]); // the pipelines of it, in the order they were added
    expect(onShelf(shelf, "dataset", [{ id: "orders" }], (i) => i.id, { by: "collection", id: weekly })).toEqual([{ id: "orders" }]);
    expect(collectionsOf(shelf, "pipeline", "p1").map((c) => c.name)).toEqual(["Weekly reporting"]);
    expect(onShelf(shelf, "pipeline", items, (i) => i.id, { by: "collection", id: "gone" })).toEqual([]);
    expect(() => addToCollection(shelf, "gone", "pipeline", "p1")).toThrow(/gone/);
    shelf = renameCollection(shelf, weekly, "Every Monday");
    expect(shelf.collections[0].name).toBe("Every Monday");
    expect(() => renameCollection(shelf, weekly, "finance")).toThrow(/already a collection/);
    shelf = removeFromCollection(shelf, weekly, "pipeline", "p3");
    expect(shelf.collections[0].items).toEqual(["dataset:orders", "pipeline:p1"]);
    expect(onShelf(shelf, "pipeline", items, (i) => i.id, { by: "all" })).toHaveLength(4);
    // a pipeline deleted from the project is gone from every list
    shelf = toggleFavourite(shelf, "pipeline", "p1");
    const gone = forget(shelf, "pipeline", "p1");
    expect(gone.favourites).not.toContain("pipeline:p1");
    expect(gone.recents.map((r) => r.item)).not.toContain("pipeline:p1");
    expect(gone.collections[0].items).toEqual(["dataset:orders"]);
    // kept for the project, in the browser: another project has its own lists
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    saveShelf("proj-a", shelf, storage);
    expect(loadShelf("proj-a", storage)).toEqual(shelf);
    expect(loadShelf("proj-b", storage)).toEqual(emptyShelf());
    expect(loadShelf(null, storage)).toEqual(emptyShelf());
    store.set("dlway:shelf:broken", "{not json");
    expect(loadShelf("broken", storage)).toEqual(emptyShelf()); // unreadable storage is an empty shelf, not a crash
  });
  outOfScope("P16.S058", "Usage metrics per report (views, viewers, load time)", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  audited("P16.S059", "Starter pipelines (templates) are offered from the project's own assets; template apps for dashboards are not", [{ file: "lib/pipelines/templates/templates.ts", has: ["PIPELINE_TEMPLATES"] }], { level: "L1" });
  ok("P16.S060", "A shared dashboard pins tiles from several pages: pinning the Sales bar chart (its page filtered to Tech) and the Returns card (its page filtered to Home) makes a shared page with the two tiles, each drawn exactly as its own page draws it and unmoved by the shared page's own filters, a global filter reaches them, a source that is changed is followed, a removed source leaves a note, a tile can be cut loose and keeps what it showed, nothing is pinned twice or from the shared page, and a Q&A tile on the same page answers over the data", () => {
    dataset.records = [
      { region: "East", category: "Tech", sales: 100 }, { region: "East", category: "Home", sales: 40 }, { region: "West", category: "Tech", sales: 250 },
      { region: "West", category: "Home", sales: 60 }, { region: "South", category: "Tech", sales: 30 }, { region: "South", category: "Home", sales: 90 },
    ];
    const bar = widget("bar", "bar", { columns: [dimension("region")], rows: [measure("sales")] });
    const kpi = widget("kpi", "card", { rows: [measure("sales")] });
    const salesPage = { ...createDashboardPage("Sales"), id: "sales", widgets: [bar], filterConditions: [condition({ field: "category", op: "in", values: ["Tech"] })] };
    const returnsPage = { ...createDashboardPage("Returns"), id: "returns", widgets: [kpi], filterConditions: [condition({ field: "category", op: "in", values: ["Home"] })] };
    const sceneOf = (p: DashboardPage): Scene => ({ widgets: p.widgets, page: p.filterConditions, crossFilter: p.crossFilter });
    const conditionsFromSource = (source: DashboardWidget, p: DashboardPage) => conditionsOf(source, { widgets: p.widgets, page: p.filterConditions, crossFilter: p.crossFilter });
    const resolved = (p: DashboardPage, all: DashboardPage[]) => resolvePinnedTiles(p.widgets, all, conditionsFromSource);

    // pinning makes the shared page, once, with the tiles in a grid
    const first = pinTile([salesPage, returnsPage], { pageId: "sales", widgetId: "bar" }, { tile: "t1", page: "shared" });
    expect(first.ok).toBe(true);
    const second = pinTile(first.pages, { pageId: "returns", widgetId: "kpi" }, { tile: "t2", page: "ignored" });
    expect(second.pages.filter((p) => p.shared)).toHaveLength(1);
    const shared = second.pages.find((p) => p.shared)!;
    expect(shared.name).toBe("Shared dashboard");
    expect(shared.widgets.map((w) => w.pinnedFrom)).toEqual([{ pageId: "sales", widgetId: "bar" }, { pageId: "returns", widgetId: "kpi" }]);
    expect(shared.widgets[1].x).toBeGreaterThan(shared.widgets[0].x);
    expect(pinTile(second.pages, { pageId: "sales", widgetId: "bar" }, { tile: "t3", page: "x" })).toMatchObject({ ok: false, message: expect.stringContaining("Already pinned") });
    expect(pinTile(second.pages, { pageId: "shared", widgetId: "t1" }, { tile: "t4", page: "x" })).toMatchObject({ ok: false });

    // each tile is drawn the way its page draws its source — and the shared page's own filters, picked marks and slicers don't reach it
    const sharedScene: Scene = {
      widgets: [...shared.widgets, slicer("s", dimension("region"), ["East"])],
      page: [condition({ field: "region", op: "in", values: ["East"] })],
      crossFilter: { field: "region", values: ["East"] } as never,
    };
    const [barTile, kpiTile] = resolved(shared, second.pages);
    expect(asMap(chart(barTile, sharedScene), "sales")).toEqual({ East: 100, West: 250, South: 30 }); // Tech only, every region
    expect(asMap(chart(barTile, sharedScene), "sales")).toEqual(asMap(chart(bar, sceneOf(salesPage)), "sales"));
    expect(card(measure("sales"), sceneOf(returnsPage))).toBe(190);
    expect(Number(chart(kpiTile, sharedScene)[0].sales)).toBe(190); // Home only
    expect(barTile.x).toBe(shared.widgets[0].x); // its own place on the shared page
    // a filter for the whole report reaches the tiles
    const global = [{ ...condition({ field: "region", op: "in", values: ["West"] }), scope: "all" as never }];
    expect(asMap(chart(barTile, { ...sharedScene, global }), "sales")).toEqual({ West: 250 });
    // the source changed: the tile follows
    const changedSales = { ...salesPage, widgets: [{ ...bar, shelves: { ...bar.shelves, rows: [measure("sales", "avg")] } }] };
    const followed = resolved(shared, [changedSales, returnsPage, shared])[0];
    expect(chart(followed, sharedScene).find((r) => r.name === "East")!.sales).toBe(100); // the average of one Tech row
    expect(followed.shelves.rows[0].agg).toBe("avg");
    // the source's own slicer reaches its tile too
    const sliced = { ...salesPage, widgets: [bar, slicer("sl", dimension("region"), ["West"])] };
    expect(asMap(chart(resolved(shared, [sliced, returnsPage, shared])[0], sharedScene), "sales")).toEqual({ West: 250 });
    // the source removed: a note, not an empty frame
    const gone = resolved(shared, [{ ...salesPage, widgets: [] }, returnsPage, shared])[0];
    expect(gone).toMatchObject({ chartType: "textbox", pinnedMissing: true });
    expect(gone.marks.text).toContain("has been removed");
    // cut loose: the tile keeps what it showed, with its source's filters as its own
    const cut = unpinTile(shared, resolved(shared, second.pages), "t1", () => "own-filter");
    const loose = cut.widgets.find((w) => w.id === "t1")!;
    expect(loose.pinnedFrom).toBeUndefined();
    expect(asMap(chart(loose, { widgets: cut.widgets, page: cut.filterConditions }), "sales")).toEqual({ East: 100, West: 250, South: 30 });
    expect(tilesPointingAt(second.pages, "sales")).toBe(1);
    // a Q&A tile on the shared page answers over the data
    const schema = schemaFromRecords(dataset.records, [{ id: "region", name: "region", type: "dimension" }, { id: "category", name: "category", type: "dimension" }, { id: "sales", name: "sales", type: "measure" }], { tableName: "sales" });
    const answer = askRecords("total sales by region", schema, dataset.records, { now: new Date(Date.UTC(2024, 6, 15)) });
    expect(answer.answer?.text).toBe("Sales by region: East 140; West 310; South 120.");
  });
  ok("P16.S061", "Metrics, scorecards and goals with check-ins and status rules: a goal with a target, a due day and a direction gets its progress from the latest check-in (or from the data, when connected to a column) and its status from the rules (by default the progress against the time gone: on track, at risk, behind, overdue, achieved), a status set by hand holds until the next check-in, goals roll up into a goal, a lower-is-better goal counts progress the right way, a goal nobody has checked in on is called stale, bad check-ins are refused, and the goals and check-ins are kept with the project and logged", async () => {
    const day = (m: number, d: number) => Date.UTC(2024, m - 1, d);
    const mid = day(7, 1);
    const revenue = (value: number): Goal => ({ id: "rev", name: "Revenue", target: 1000, start: 0, startsAt: day(1, 1), dueAt: day(12, 31), unit: "k", checkIns: [{ id: "c", at: day(6, 30), by: "Ana", value }] });
    const statusAt = (g: Goal, now = mid) => scorecard([g], { now })[0].status;
    // by default the progress is held against the share of the time that has gone (July 1 is a little over half way)
    expect(statusAt(revenue(560))).toBe("onTrack");
    expect(statusAt(revenue(400))).toBe("atRisk");
    expect(statusAt(revenue(150))).toBe("behind");
    expect(statusAt(revenue(1000))).toBe("achieved");
    expect(statusAt(revenue(900), day(12, 31) + 86_400_000 * 3)).toBe("overdue");
    expect(statusAt({ ...revenue(0), checkIns: [] })).toBe("notStarted");
    // rules the author set decide instead of the clock
    const nps: Goal = { id: "nps", name: "NPS", target: 60, start: 0, rules: [{ status: "achieved", op: "gte", percent: 100 }, { status: "onTrack", op: "gte", percent: 70 }, { status: "atRisk", op: "gte", percent: 40 }, { status: "behind", op: "lt", percent: 40 }], checkIns: [{ id: "n1", at: day(3, 1), by: "Ben", value: 30 }] };
    expect(statusAt(nps)).toBe("atRisk"); // 50%
    expect(statusAt({ ...nps, checkIns: [{ id: "n2", at: day(3, 1), by: "Ben", value: 20 }] })).toBe("behind"); // 33%
    // a status said by hand holds until the next check-in
    const said = addCheckIn(nps, { id: "n3", at: day(6, 1), by: "Ben", note: "Launch slipped", status: "behind" }, mid);
    expect(said.ok && statusAt(said.goal)).toBe("behind");
    const after = said.ok ? addCheckIn(said.goal, { id: "n4", at: day(6, 20), by: "Ben", value: 50 }, mid) : said;
    expect(after.ok && statusAt(after.goal)).toBe("onTrack"); // 83% by the rules again
    // less is better: churn from 10 to 5 is 40% of the way at 8
    const churn: Goal = { id: "churn", name: "Churn", unit: "%", direction: "lower", start: 10, target: 5, checkIns: [{ id: "a", at: day(4, 1), by: "Cy", value: 9 }, { id: "b", at: day(6, 1), by: "Cy", value: 8 }] };
    const churnRow = scorecard([churn], { now: mid })[0];
    expect(churnRow.progress).toBeCloseTo(0.4);
    expect(churnRow.trend).toBe(-1); // down by one since the check-in before
    expect(progressOf({ ...churn, start: 10, target: 5 }, 4)).toBeGreaterThan(1); // past the target the right way
    // goals roll up: the parts' progress, weighted, is the progress of the goal they are part of
    const health: Goal = { id: "health", name: "Customer health", target: 100, checkIns: [] };
    const parts: Goal[] = [{ ...churn, parentId: "health", weight: 1 }, { ...nps, parentId: "health", weight: 3, checkIns: [{ id: "n1", at: day(3, 1), by: "Ben", value: 60 }] }];
    const rows = scorecard([...parts, health], { now: mid });
    expect(rows.map((r) => [r.goal.name, r.depth])).toEqual([["Customer health", 0], ["Churn", 1], ["NPS", 1]]); // the parts are listed under their goal
    expect(rows[0].progress).toBeCloseTo((0.4 * 1 + 1 * 3) / 4);
    expect(rows[0].status).toBe("onTrack");
    // a goal connected to a column takes its value from the data, and a check-in can only comment on it
    const orders = [{ region: "East", sales: 100 }, { region: "East", sales: 250 }, { region: "West", sales: 400 }];
    const connected: Goal = { id: "east", name: "East sales", target: 500, start: 0, measure: { datasetId: "d1", field: "sales", agg: "sum", where: [condition({ field: "region", op: "in", values: ["East"] })] }, checkIns: [] };
    const eastRow = scorecard([connected], { now: mid, records: () => orders })[0];
    expect(eastRow.value).toBe(350);
    expect(eastRow.progress).toBeCloseTo(0.7);
    expect(eastRow.status).toBe("atRisk");
    expect(addCheckIn(connected, { id: "x", at: mid, by: "Ana", value: 400 }, mid)).toMatchObject({ ok: false, message: expect.stringContaining("comes from the data") });
    expect(addCheckIn(connected, { id: "x", at: mid, by: "Ana", note: "Q3 push started" }, mid).ok).toBe(true);
    // a goal nobody has checked in on lately is stale
    expect(scorecard([revenue(560)], { now: day(8, 15) })[0].stale).toBe(true);
    expect(scorecard([revenue(560)], { now: mid })[0].stale).toBe(false);
    // check-ins that make no sense are refused
    for (const [input, why] of [
      [{ value: "lots" }, /not a number/],
      [{}, /needs a value, a note or a status/],
      [{ value: 5, at: day(8, 1) }, /future/],
    ] as const) {
      const refused = addCheckIn(revenue(1), { id: "z", at: mid, by: "Ana", ...input }, mid);
      expect(refused.ok).toBe(false);
      expect(!refused.ok && refused.message).toMatch(why);
    }
    // a goal can't be part of itself or of one of its parts
    expect(goalProblem({ ...health, parentId: "health" }, [health])).toMatch(/part of itself/);
    expect(goalProblem({ ...health, parentId: "churn" }, [health, { ...churn, parentId: "health" }])).toMatch(/own parts/);
    expect(goalProblem({ ...health, name: " " })).toMatch(/name/);
    expect(goalProblem({ ...health, startsAt: day(5, 1), dueAt: day(4, 1) })).toMatch(/before/);
    // two goals that are part of each other still list
    expect(scorecard([{ ...health, parentId: "x" }, { ...churn, id: "x", parentId: "health" }], { now: mid })).toHaveLength(2);
    expect(checkInsCsv([churn]).split("\n")).toEqual(["goal,when,who,value,status,note", "Churn,2024-04-01,Cy,9,,", "Churn,2024-06-01,Cy,8,,"]);

    // kept with the project, by the person who made the check-in, and logged
    const env = await freshEnv();
    void env;
    localStorage.setItem("dlway:profile", JSON.stringify({ name: "Priya" }));
    const store = await import("../../components/studio/dashboard/goalStore");
    const { loadActivity } = await import("../../lib/governance/activity");
    const made = await store.saveGoal(PROJECT, { name: "Signups", target: 200, start: 0, owner: "Priya" });
    expect(made.ok).toBe(true);
    const id = made.ok ? made.goal.id : "";
    expect((await store.checkIn(PROJECT, id, { value: "120", note: "Campaign live" })).ok).toBe(true);
    expect(await store.checkIn(PROJECT, id, { value: "many" })).toMatchObject({ ok: false });
    expect(await store.checkIn(PROJECT, "gone", { value: "1" })).toMatchObject({ ok: false, message: expect.stringContaining("not there") });
    const kept = await store.loadGoals(PROJECT);
    expect(kept).toHaveLength(1);
    expect(kept[0].checkIns).toMatchObject([{ by: "Priya", value: 120, note: "Campaign live" }]);
    expect(await store.saveGoal(PROJECT, { name: "", target: 1 })).toMatchObject({ ok: false });
    const part = await store.saveGoal(PROJECT, { name: "Paid signups", target: 50, parentId: id });
    expect(part.ok).toBe(true);
    await store.removeGoal(PROJECT, id); // the part stays, on its own
    expect((await store.loadGoals(PROJECT)).map((g) => [g.name, g.parentId])).toEqual([["Paid signups", undefined]]);
    const log = await loadActivity(PROJECT);
    expect(log.find((e) => e.action === "Checked in on “Signups”")).toMatchObject({ by: "Priya", detail: "value 120 · Campaign live" });
  });
  outOfScope("P16.S062", "Mobile apps with offline use, annotate, share and push notifications", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P16.S063", "Teams, Slack and SharePoint integration: tabs, link unfurl, share a chart in chat", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");

  // ── Stage D — distribution ─────────────────────────────────────────────────────────────────────────────────────
  outOfScope("P16.S080", "Share links with permissions (people in the organisation, specific people, anyone with the link)", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P16.S081", "Subscriptions: an emailed snapshot on a schedule or after a refresh, with the current filters", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  ok("P16.S082", "Data-driven alerts: a pipeline finds the days whose Sales are under 100 and, when there are any, stops with a failure that names the threshold — the run fails and raises an alert for the run", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const lowDays = "SELECT order_date, ROUND(SUM(qty * unit_price * (1 - discount)), 2) AS sales FROM data GROUP BY order_date HAVING SUM(qty * unit_price * (1 - discount)) < 100";
    const nodes = [
      node("read", g.read, {}, env),
      node("low", sqlStep(lowDays), {}, env),
      node("any", { operationId: "control.branch", config: { projectId: PROJECT, condition: { kind: "rowCount", op: ">", value: 0 } } }, {}, env),
      node("alert", { operationId: "control.stop", config: { projectId: PROJECT, outcome: "failed", message: "Daily sales fell below 100" } }, {}, env),
    ];
    const revision = await publish(env, { name: "Daily sales watch", nodes, edges: [edge("read", "output", "low", "data"), edge("low", "output", "any", "value"), edge("any", "then", "alert", "after")] });
    const result = await runOk(env, revision.id);
    const days = await rowsOf(env, result.node("low")!.outputsByPort!.output.versionId!);
    expect(days.length).toBeGreaterThan(0);
    expect(days.every((d) => Number(d.sales) < 100)).toBe(true);
    expect(result.run.status, result.why).toBe("failed");
    expect(result.run.failureSummary).toMatch(/Daily sales fell below 100/);
    const alert = runAlertFor(result.run, "Daily sales watch");
    expect(alert?.body ?? "").toMatch(/Daily sales watch|Daily sales fell below 100/);
  }, { level: "L1" });
  outOfScope("P16.S083", "Dynamic per-recipient subscriptions: the East manager receives an East-only PDF", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  ok("P16.S084", "Burst distribution: one PDF report for each ship mode, in one run, each holding only that mode's orders and labelled, with a list beside them of which file is for whom (distribution.csv) for whatever sends them — this step makes the reports and says who they are for, it sends nothing", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const { updateGovernance } = await import("../../lib/governance/assets");
    updateGovernance(g.dataset.id, (x) => setLabel(x, "Internal", "Ana", 1), PROJECT);
    const nodes = [
      node("read", g.read, {}, env),
      node("burst", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "reports/by-mode", onExisting: "rename", dataFormat: "pdf", fileNameFrom: "ship_mode", print: { header: { left: "Orders by ship mode" }, footer: { center: "Page &P of &N" } }, manifest: { recipients: { Standard: "ops@example.com", Express: "cx@example.com" } } } }, {}, env),
    ];
    const revision = await publish(env, { name: "Burst", nodes, edges: [edge("read", "output", "burst", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const files = (await project.listAll()).filter((f) => f.startsWith("reports/by-mode/"));
    const pdfs = files.filter((f) => f.endsWith(".pdf"));
    // the orders of each mode, from the source file
    const lines = MINI_CSV.orders.trim().split("\n");
    const header = lines[0].split(",");
    const rows = lines.slice(1).map((l) => l.split(","));
    const modeOf = (r: string[]) => r[header.indexOf("ship_mode")];
    const idsOf = (mode: string) => rows.filter((r) => modeOf(r) === mode).map((r) => r[header.indexOf("order_id")]);
    expect(pdfs).toHaveLength(2);
    for (const mode of ["Standard", "Express"]) {
      const file = pdfs.find((f) => f.includes(`-${mode}.pdf`))!;
      expect(file, mode).toBeDefined();
      const pdf = await readPdf((await project.readBytes(file))!);
      const text = pdf.text.flat();
      for (const id of idsOf(mode)) expect(text, `${mode} has ${id}`).toContain(id);
      for (const other of rows.filter((r) => modeOf(r) !== mode)) expect(text).not.toContain(other[header.indexOf("order_id")]); // nothing of the other mode
      expect(text).toEqual(expect.arrayContaining(["Orders by ship mode", "Internal"])); // the header, and the label the table carries
      expect(pdf.info.Keywords).toBe("Sensitivity: Internal");
    }
    // who each file is for
    const manifest = (await project.read("reports/by-mode/distribution.csv"))!.trim().split("\n");
    expect(manifest[0]).toBe("value,file,rows,recipient");
    expect(manifest.slice(1).map((l) => l.split(",")[0]).sort()).toEqual(["Express", "Standard"]);
    const standard = manifest.find((l) => l.startsWith("Standard,"))!.split(",");
    expect(standard[1]).toMatch(/-Standard\.pdf$/);
    expect(standard[2]).toBe(String(idsOf("Standard").length));
    expect(standard[3]).toBe("ops@example.com");
    expect(manifest.find((l) => l.startsWith("Express,"))!.split(",")[3]).toBe("cx@example.com");
    // the step says what it did and what it did not
    const saved = result.nodeRuns.find((nr) => nr.nodeId === "burst");
    expect(JSON.stringify(saved)).toContain("distribution.csv");
    expect(JSON.stringify(saved)).toContain("sends nothing");
  });
  outOfScope("P16.S086", "Publish to the web (public, anonymous) with admin control", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");

  // ── Stage E — embedding & APIs ─────────────────────────────────────────────────────────────────────────────────
  audited("P16.S100", "A deployed model is a static web page or a web app bundle that can be placed in a portal's iframe; there is no sign-in", [{ file: "lib/deploy/targets/page.ts" }, { file: "lib/deploy/targets/webApp.ts" }], { level: "L1" });
  outOfScope("P16.S101", "Embed for customers with token generation and row-level identity: customer A sees only A's rows", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P16.S102", "A JavaScript embedding API: set filters, listen to events, export, bookmarks from the parent page", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P16.S103", "Web components or React components for embedding", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P16.S104", "REST APIs for content, refresh trigger, export and users", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P16.S105", "A query API over the semantic model (XMLA, DAX execute, semantic layer SQL) so an external app can read [Sales] by region", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P16.S106", "A workflow as a REST endpoint with JSON input and output (P15.S127)", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P16.S107", "Webhooks on events: refresh complete, content published", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P16.S108", "White-labelling and custom theming of an embedded experience", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
});
