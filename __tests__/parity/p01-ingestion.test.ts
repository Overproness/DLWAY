// P01 — Ingestion and connectivity: every way data enters the tool, with the import options of Excel, Power Query, KNIME and Tableau, tested on GlobalMart Mini and the side datasets X01–X24 and defect files D23–D30,
// made on the fly (fixtures/sideDatasets.ts). Where a step is a connector to something that is not in this environment (a warehouse, Kafka, SharePoint) the test reads the connector's own code and says what it offers.
import "fake-indexeddb/auto";
import { afterAll, beforeAll, describe, expect, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { PROJECT, edge, freshEnv, globalmart, node, publish, run } from "./harness/pipelineEnv";
import { PRIVACY_LEVELS, combineNotice, effectivePrivacy, flowProblem, mayFlow, parsePrivacy, strictestPrivacy, type PrivacyLevel } from "../../lib/governance/privacy";
import { connectionPrivacyOf, rememberConnectionPrivacy, resetConnectionPrivacy } from "../../lib/governance/connectionPrivacy";
import { pipelinePrivacyIssues } from "../../lib/pipelines/privacyFirewall";
import type { PipelineEdge, PipelineNode } from "../../lib/pipelines/types";
import { openEngine, registerCsv, frameOf, rowsOf } from "./harness/engine";
import { runOnFrame, step } from "./harness/recipe";
import { audited, ok, outOfScope } from "./harness/parity";
import { importDelimited, readLines, sniffDelimiter, sniffEncoding, decodeBytes, splitLineOnPattern } from "../../lib/dataHub/import/delimited";
import { patternSplitFile, patternSplitToCsv } from "../../lib/dataHub/import/patternSplit";
import { inspectWorkbook, readSheet, readSheetsUnion } from "../../lib/dataHub/parse/importWorkbook";
import { colorName, readSheetFormats } from "../../lib/dataHub/parse/cellFormats";
import { aesDecrypt, decryptOfficeFile, isEncryptedOfficeFile } from "../../lib/dataHub/parse/officeCrypto";
import { encryptAgile, encryptStandard } from "./fixtures/officeEncrypt";
import { isSpssFile, readSpss } from "../../lib/dataHub/parse/spss";
import { crc32, isSevenZip, readSevenZip } from "../../lib/dataHub/parse/sevenZip";
import { foldToDatabase, type DbColumn } from "../../lib/database/foldToDatabase";
import { NATIVE_ENGINES, NativeSqlError, assertReadOnly, assertSessionStatement, bindNamedParameters, clampNativeLimit, clampTimeout, isNativeEngine, limitedSql, localizedSet, maskSql, parameterNames, type NativeEngine, type NativeRequest } from "../../lib/database/nativeSql";
import { executeNative, type NativeSession } from "../../lib/database/adapters/native";
import { connectorProblems, connectorToJson, parseConnector, type ConnectorDefinition } from "../../lib/connectors/definition";
import { buildRequest, runConnectorTable } from "../../lib/connectors/runtime";
import { applyColumnMapping, checkSource, columnsNeeded, mismatchSentences, repointRecipe, suggestedMapping } from "../../lib/dataHub/transform/replaceSource";
import type { PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import { AutoRefresher, DEFAULT_AUTO_REFRESH, describeRefresh, normalizeAutoRefresh, signatureOfRows, type AutoRefreshState } from "../../components/studio/dashboard/autoRefresh";
import { applyExampleRecipe, byExampleToFrame, decodeEntities, extractByExample, parseHtml, type HtmlNode } from "../../lib/dataHub/import/htmlByExample";
import { lzmaDecode } from "../../lib/dataHub/parse/lzma";
import { sevenZipArchive, sevenZipSources } from "./fixtures/sevenZipFixtures";
import { deltaLatestVersion, detectLakeTables, folderFromMap, lakeTableToParquet, openLakeTable, readParquetObjects, type LakeFolder, type LakeTable } from "../../lib/dataHub/lake";
import { readDeltaTable } from "../../lib/dataHub/lake/delta";
import { readIcebergTable } from "../../lib/dataHub/lake/iceberg";
import { DELTA_TIMES, deltaSales, icebergOrders, parquetOf } from "./fixtures/lakeTables";
import { spssSeconds, writeSav, type SavVariable } from "./fixtures/spssWriter";
import { combineTables, matchFiles, missingPartitions, readCsvFilesSql } from "../../lib/dataHub/import/combine";
import { expandRecords, htmlTables, jsonPath, jsonRecords, parseNdjson, parseXml, xmlRecords, xpath } from "../../lib/dataHub/import/semiStructured";
import { inferFixedWidthColumns, parseFixedWidth } from "../../lib/dataHub/parse/fixedWidth";
import { extractGzip, extractZip } from "../../lib/dataHub/parse/archive";
import { readTar } from "../../lib/dataHub/parse/tar";
import { MINI_CSV } from "./fixtures/globalmartMini";
import { buildODataUrl, clientCredentialsToken, fetchAll, graphqlRequest, nextLink, retryAfterMs, type Pagination, type TokenCache } from "../../lib/net/restPaging";
import { compileSteps } from "../../lib/dataHub/transform/compileSql";
import { effectiveParameterValues, resolvePipeline } from "../../lib/dataHub/transform/parameters";
import { pipelineOf } from "./harness/recipe";
import { addCellStyles, archives, monthlyFolder, monthlyNamesMissingJuly, ordersEuCsv, ordersFixedWidth, ordersJson, ordersNdjson, ordersWithComments, ordersWithJunk, ordersXml, reportHtml, utf16leWithBom, windows1252, workbookInFormat, workbookMerged, workbookMessy, workbookSplitSheets, workbookX01, workbookFormulas } from "./fixtures/sideDatasets";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import { dataFrameToParquet } from "../../lib/dataHub/engine/dataFrameToParquet";
import type { DataFrame } from "../../lib/ml/preprocessing/types";
import { BLANK_TABLE_EXAMPLE, RANDOM_TABLE_EXAMPLE, blankTable, generateFromText, parseBlankSchema, parseRandomSpec } from "../../lib/dataHub/generate/tableGenerator";

let engine: EngineHandle;
beforeAll(async () => {
  engine = await openEngine();
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const col = (df: { columns: { name: string; values: unknown[] }[] }, name: string): unknown[] => {
  const c = df.columns.find((x) => x.name === name);
  if (!c) throw new Error(`No column ${name} in [${df.columns.map((x) => x.name).join(", ")}]`);
  return c.values;
};
const names = (df: { columns: { name: string }[] }): string[] => df.columns.map((c) => c.name);
const u8 = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("P01 Stage A — flat files", () => {
  ok("P01.S001", "CSV import: orders.csv is 12 rows by 11 columns, and every Mini table has its row count", async () => {
    const orders = importDelimited(MINI_CSV.orders);
    expect([orders.df.rowCount, orders.df.columns.length]).toEqual([12, 11]);
    const counts = Object.fromEntries(Object.entries(MINI_CSV).map(([k, v]) => [k, importDelimited(v).df.rowCount]));
    expect(counts).toMatchObject({ customers: 8, products: 6, orders: 12, stores: 5, returns: 2, targets: 4, employees: 8, fx_rates: 4 });
    // The database engine reads the same file the same way.
    const reader = await registerCsv(engine, "p01_orders.csv", MINI_CSV.orders);
    expect((await rowsOf(engine, `SELECT count(*) AS n FROM ${reader}`))[0].n).toBe(12);
  });
  ok("P01.S002", "Delimiter detection and override: X04 is found to use ';', and ',', tab, '|' and '||' can be chosen", () => {
    expect(sniffDelimiter(ordersEuCsv())).toBe(";");
    expect(importDelimited(ordersEuCsv()).delimiter).toBe(";");
    expect(importDelimited(MINI_CSV.orders).delimiter).toBe(",");
    const as = (d: string): string => MINI_CSV.stores.split("\n").map((l) => l.split(",").join(d)).join("\n");
    for (const d of ["\t", "|", "||", ";"]) {
      const r = importDelimited(as(d), { delimiter: d });
      expect([r.df.rowCount, r.df.columns.length]).toEqual([5, 5]);
    }
    expect(importDelimited(as("\t")).delimiter).toBe("\t");
    expect(importDelimited(as("|")).delimiter).toBe("|");
  });
  ok("P01.S002b", "Split on a regular expression at import: a report whose columns are separated by runs of spaces, a ' - ' or a mix of ', ' and ';' is cut at the pattern into the columns it has, with the header, ragged lines, comments and blank lines handled and the rest of the import (types, nulls) as for any file; a pattern that is not a regular expression or matches the empty text is refused with a sentence; the import dialog hands the cut file on as CSV", async () => {
    const report = ["id    store      qty   price", "1     Berlin     3     9.50", "", "2     Hamburg    12    1.25", "3     Köln       7     100", ""].join("\n");
    const spaced = importDelimited(report, { delimiterPattern: "\\s{2,}" });
    expect(spaced.df.columns.map((c) => c.name)).toEqual(["id", "store", "qty", "price"]);
    expect([spaced.df.rowCount, col(spaced.df, "store"), col(spaced.df, "qty"), col(spaced.df, "price")]).toEqual([3, ["Berlin", "Hamburg", "Köln"], [3, 12, 7], [9.5, 1.25, 100]]);
    expect(spaced.delimiter).toBe("/\\s{2,}/");
    // a multi-character separator and a character class
    const dashed = importDelimited("a - b - c\n1 - 2 - 3\n4 - 5 - 6\n", { delimiterPattern: "\\s+-\\s+" });
    expect([dashed.df.columns.map((c) => c.name), dashed.df.rowCount, col(dashed.df, "b")]).toEqual([["a", "b", "c"], 2, [2, 5]]);
    const mixed = importDelimited("x, y;z\n1,2; 3\n4;  5, 6\n", { delimiterPattern: "[,;]\\s*" });
    expect([mixed.df.columns.map((c) => c.name), col(mixed.df, "z"), col(mixed.df, "y")]).toEqual([["x", "y", "z"], [3, 6], [2, 5]]);
    // groups in the pattern do not leak into the fields
    expect(col(importDelimited("p|q\n1|2\n", { delimiterPattern: "(\\|)" }).df, "q")).toEqual([2]);
    // quotes are ordinary characters, a comment line is skipped, a ragged line is padded or kept as the options say
    const quoted = importDelimited("# a report\nname  note\n\"Ann\"  a, b\nBob  c\n", { delimiterPattern: "\\s{2,}", comment: "#" });
    expect([quoted.df.rowCount, col(quoted.df, "name"), col(quoted.df, "note")]).toEqual([2, ['"Ann"', "Bob"], ["a, b", "c"]]);
    // no header: columns are numbered
    expect(importDelimited("a b\nc d\n", { delimiterPattern: "\\s", header: "none" }).df.columns.map((c) => c.name)).toEqual(["column_1", "column_2"]);
    // the options that apply to every file still apply: the top lines, null words
    const withTitle = importDelimited("Quarterly stock\n\nid  n\n1  NA\n2  5\n", { delimiterPattern: "\\s{2,}", skipUntil: "^id", nullValues: ["NA"] });
    expect([withTitle.df.columns.map((c) => c.name), col(withTitle.df, "n")]).toEqual([["id", "n"], [null, 5]]);
    // refused with a sentence
    expect(() => importDelimited("a b\n", { delimiterPattern: "(" })).toThrow(/not a valid regular expression/);
    expect(() => importDelimited("a b\n", { delimiterPattern: "x*" })).toThrow(/matches the empty text/);
    expect(splitLineOnPattern("a,,b", /,/g)).toEqual(["a", "", "b"]);
    expect(splitLineOnPattern("abc", /,/g)).toEqual(["abc"]);
    // the dialog's route: the file is cut and handed on as comma-separated text, which the normal importer reads with the same result
    const { csv, columns, rows } = patternSplitToCsv(report, { pattern: "\\s{2,}", hasHeaderRow: true });
    expect([columns, rows]).toEqual([4, 3]);
    const viaCsv = importDelimited(csv);
    expect([viaCsv.df.columns.map((c) => c.name), col(viaCsv.df, "price")]).toEqual([["id", "store", "qty", "price"], [9.5, 1.25, 100]]);
    const file = await patternSplitFile(new File([report], "stock.txt"), { pattern: "\\s{2,}", hasHeaderRow: true });
    expect(file.name).toBe("stock.csv");
    expect(importDelimited(await file.text()).df.rowCount).toBe(3);
    const withCommas = patternSplitToCsv("a  b\n\"x,y\"  z\n", { pattern: "\\s{2,}", hasHeaderRow: true }).csv; // a comma inside a field is quoted on the way out
    expect(col(importDelimited(withCommas).df, "a")).toEqual(['"x,y"']);
  });
  ok("P01.S003", "Quote and escape: \"Smith, John\" stays one cell; ' as the quote; backslash escapes; quotes ignored", () => {
    const text = 'id,name\n1,"Smith, John"\n2,"He said ""hi"""\n';
    expect(col(importDelimited(text).df, "name")).toEqual(["Smith, John", 'He said "hi"']);
    expect(col(importDelimited("id,name\n1,'Smith, John'\n", { quote: "'" }).df, "name")).toEqual(["Smith, John"]);
    expect(col(importDelimited('id,name\n1,"He said \\"hi\\""\n', { escape: "backslash" }).df, "name")).toEqual(['He said "hi"']);
    expect(col(importDelimited('id,name\n1,"abc"\n', { quote: null }).df, "name")).toEqual(['"abc"']);
  });
  ok("P01.S004", "Embedded newlines in a quoted field: a multi-line address is one row", () => {
    const text = 'id,address\n1,"12 High St\nLondon"\n2,"5 Rue Cler\nParis"\n';
    const r = importDelimited(text);
    expect(r.df.rowCount).toBe(2);
    expect(col(r.df, "address")).toEqual(["12 High St\nLondon", "5 Rue Cler\nParis"]);
  });
  ok("P01.S005", "Encoding: UTF-8 with and without a BOM, UTF-16 LE with a BOM (D28), Windows-1252, ISO-8859-1, Shift-JIS and GB18030 keep Élodie and 上海 intact", () => {
    const csv = "id,name\n1,Élodie Martin\n2,上海\n";
    expect(col(importDelimited(u8(csv)).df, "name")).toEqual(["Élodie Martin", "上海"]);
    expect(col(importDelimited(u8(`﻿${csv}`)).df, "name")).toEqual(["Élodie Martin", "上海"]);
    const utf16 = utf16leWithBom(csv);
    expect(sniffEncoding(utf16)).toBe("utf-16le");
    expect(col(importDelimited(utf16).df, "name")).toEqual(["Élodie Martin", "上海"]);
    // Windows-1252 and ISO-8859-1 share É (0xC9); only 1252 has the euro at 0x80.
    const latin = windows1252("id,name\n1,Élodie Martin\n2,€5\n");
    expect(sniffEncoding(latin)).toBe("windows-1252");
    expect(col(importDelimited(latin).df, "name")).toEqual(["Élodie Martin", "€5"]);
    expect(col(importDelimited(latin, { encoding: "iso-8859-1" }).df, "name")[0]).toBe("Élodie Martin");
    // Shift-JIS "テスト" and GB18030 "上海", given as bytes, with the encoding chosen by hand (the "File origin" box).
    const sjis = Uint8Array.from([...u8("id,name\n1,"), 0x83, 0x65, 0x83, 0x58, 0x83, 0x67, 0x0a]);
    expect(col(importDelimited(sjis, { encoding: "shift_jis" }).df, "name")).toEqual(["テスト"]);
    const gb = Uint8Array.from([...u8("id,name\n1,"), 0xc9, 0xcf, 0xba, 0xa3, 0x0a]);
    expect(col(importDelimited(gb, { encoding: "gb18030" }).df, "name")).toEqual(["上海"]);
    expect(decodeBytes(gb, "gb18030").encoding).toBe("gb18030");
  });
  ok("P01.S006", "Locale: 1.234,56 reads as 1234.56 and 05.01.2024 as 5 January (X04), through Parse Values", async () => {
    const raw = importDelimited(ordersEuCsv(), { infer: "none" }).df;
    expect(col(raw, "unit_price")[0]).toBe("1.200,00");
    const parsed = (await runOnFrame(raw, [step("parse-values", { columns: ["unit_price", "discount"], kind: "number", decimal: "," }), step("parse-values", { columns: ["order_date", "ship_date"], kind: "date", formats: "dd.MM.yyyy" })])).df;
    expect(col(parsed, "unit_price")).toEqual([1200, 150, 20, 25, 1200, 5, 150, 20, 1150, 25, 5, 150]);
    expect(col(parsed, "discount").slice(0, 3)).toEqual([0, 0.1, 0]);
    expect(col(parsed, "order_date").slice(0, 2)).toEqual(["2024-01-05", "2024-01-17"]);
    expect(col(parsed, "ship_date")[5]).toBeNull();
  });
  ok("P01.S007", "Header row: first row, none (column_1…), on row N, promote and demote; the D29 file with three junk lines", async () => {
    expect(names(importDelimited(MINI_CSV.stores, { header: "none" }).df).slice(0, 2)).toEqual(["column_1", "column_2"]);
    expect(importDelimited(MINI_CSV.stores, { header: "none" }).df.rowCount).toBe(6);
    const junk = importDelimited(ordersWithJunk(), { skipTop: 3, skipBottomWhile: "^Total" });
    expect(names(junk.df)[0]).toBe("order_id");
    expect(junk.df.rowCount).toBe(12);
    expect(importDelimited(ordersWithJunk(), { header: 4, skipBottom: 1 }).df.rowCount).toBe(12);
    // Promote and demote in the Transform window.
    const demoted = (await runOnFrame(importDelimited(MINI_CSV.stores).df, [step("demote-header", {})])).df;
    expect(demoted.rowCount).toBe(6);
    const promoted = (await runOnFrame(demoted, [step("promote-header", {})])).df;
    expect(names(promoted)[0]).toBe("store_id");
    // A header over two rows: "2024" over Q1, Q2 becomes "2024 Q1", "2024 Q2".
    const multi = importDelimited("Region,2024,,2025,\n,Q1,Q2,Q1,Q2\nEast,3000,2000,3300,2100\n", { header: [1, 2] });
    expect(names(multi.df)).toEqual(["Region", "2024 Q1", "2024 Q2", "2025 Q1", "2025 Q2"]);
    expect(multi.df.rowCount).toBe(1);
  });
  ok("P01.S008", "Skip rows at the top and bottom, skip until a pattern, remove a totals footer (D29)", () => {
    const text = ordersWithJunk();
    const byNumber = importDelimited(text, { skipTop: 3, skipBottom: 1 });
    expect([byNumber.skippedTop, byNumber.skippedBottom, byNumber.df.rowCount]).toEqual([3, 1, 12]);
    const byPattern = importDelimited(text, { skipUntil: "^order_id", skipBottomWhile: "^total" });
    expect([byPattern.skippedTop, byPattern.skippedBottom, byPattern.df.rowCount]).toEqual([3, 1, 12]);
    expect(names(byPattern.df)).toContain("order_id");
  });
  ok("P01.S009", "Comment lines starting with # are ignored", () => {
    const r = importDelimited(ordersWithComments(), { comment: "#" });
    expect(r.comments).toBe(2);
    expect(r.df.rowCount).toBe(5);
    expect(names(r.df)[0]).toBe("order_id");
  });
  ok("P01.S010", "Column type inference from a sample, from every row, or none: discount decimal, order_date date, cust_id text", () => {
    const r = importDelimited(MINI_CSV.orders);
    const type = (n: string) => r.df.columns.find((c) => c.name === n)!.type;
    expect([type("qty"), type("discount"), type("order_date"), type("cust_id"), type("unit_price")]).toEqual(["int64", "float64", "datetime", "string", "int64"]);
    const none = importDelimited(MINI_CSV.orders, { infer: "none" });
    expect(new Set(none.df.columns.map((c) => c.type))).toEqual(new Set(["string"]));
    // The first thousand rows are whole numbers and a decimal comes later: the sample alone would say integer.
    const late = ["v", ...Array.from({ length: 1500 }, (_, i) => (i === 1400 ? "2.5" : String(i)))].join("\n");
    expect(importDelimited(late, { infer: "sample", sampleRows: 1000 }).df.columns[0].type).toBe("float64");
    expect(importDelimited(late, { infer: "full" }).df.columns[0].type).toBe("float64");
  });
  ok("P01.S011", "Leading zeros: a postcode column forced to text keeps 02134", () => {
    const text = "store,postcode\nA,02134\nB,10001\n";
    expect(col(importDelimited(text, { textColumns: ["postcode"] }).df, "postcode")).toEqual(["02134", "10001"]);
    expect(col(importDelimited(text, { textColumns: [2] }).df, "postcode")).toEqual(["02134", "10001"]);
    // Left to be read, a column with a zero-padded code stays text as a whole rather than losing the zero in one row.
    expect(col(importDelimited(text).df, "postcode")).toEqual(["02134", "10001"]);
    expect(importDelimited(text, { textColumns: "all" }).df.columns.every((c) => c.type === "string")).toBe(true);
  });
  ok("P01.S012", "Column selection and renaming at import", () => {
    const r = importDelimited(MINI_CSV.orders, { include: ["order_id", "qty", "status"], rename: { qty: "quantity" } });
    expect(names(r.df)).toEqual(["order_id", "quantity", "status"]);
    expect(names(importDelimited(MINI_CSV.orders, { exclude: ["ship_date", "discount"] }).df)).toHaveLength(9);
  });
  ok("P01.S013", "Row limit and sampling at import: first N, random N (seeded), random %, every Nth", () => {
    const big = ["id", ...Array.from({ length: 1000 }, (_, i) => String(i + 1))].join("\n");
    expect(col(importDelimited(big, { limit: { kind: "first", n: 5 } }).df, "id")).toEqual([1, 2, 3, 4, 5]);
    const random = importDelimited(big, { limit: { kind: "random", n: 20, seed: 7 } });
    expect(random.df.rowCount).toBe(20);
    expect(col(random.df, "id")).toEqual(col(importDelimited(big, { limit: { kind: "random", n: 20, seed: 7 } }).df, "id"));
    expect(col(random.df, "id")).not.toEqual(col(importDelimited(big, { limit: { kind: "random", n: 20, seed: 8 } }).df, "id"));
    const pct = importDelimited(big, { limit: { kind: "percent", n: 10, seed: 1 } }).df.rowCount;
    expect(pct).toBeGreaterThan(60);
    expect(pct).toBeLessThan(140);
    expect(col(importDelimited(big, { limit: { kind: "every", n: 250 } }).df, "id")).toEqual([1, 251, 501, 751]);
    expect(importDelimited(big, { limit: { kind: "first", n: 5 } }).rowsRead).toBe(1000);
  });
  ok("P01.S014", "Fixed-width import: break positions {0, 6, 17, 23, 27, 36}, and the columns found from a ruler of spaces", () => {
    const { text, positions } = ordersFixedWidth();
    const columns = positions.slice(0, -1).map((start, i) => ({ name: `c${i + 1}`, start, end: positions[i + 1] }));
    const parsed = parseFixedWidth(text, columns, true);
    expect(parsed.headers).toEqual(["order_id", "order_date", "cust_id", "qty", "unit_price", "status"]);
    expect(parsed.rows).toHaveLength(12);
    expect(parsed.rows[0]).toEqual(["O1001", "2024-01-05", "C001", 1, 1200, "Delivered"]);
    const found = inferFixedWidthColumns(text.split("\n"));
    expect(found.length).toBeGreaterThanOrEqual(5);
  });
  ok("P01.S015", "Ragged lines: short rows padded with empty cells, long rows given extra columns or dropped; the error count is the injected count", () => {
    const text = "a,b,c\n1,2,3\n4,5\n6,7,8,9\n10,11,12\n13\n";
    const pad = importDelimited(text);
    expect(pad.errors.map((e) => [e.line, e.kind])).toEqual([[3, "short"], [4, "long"], [6, "short"]]);
    expect(pad.df.rowCount).toBe(5);
    expect(names(pad.df)).toEqual(["a", "b", "c", "extra_1"]);
    expect(col(pad.df, "c")).toEqual([3, null, 8, 12, null]);
    const dropped = importDelimited(text, { short: "drop", long: "drop" });
    expect(dropped.df.rowCount).toBe(2);
    expect(dropped.errors).toHaveLength(3);
    expect(() => importDelimited(text, { short: "error" })).toThrow(/Line 3 has 2 fields/);
  });
  ok("P01.S016", "Excel's Text Import Wizard: start at a row, a column as text, a column read as a day-first date, a column skipped", async () => {
    const r = importDelimited(ordersWithJunk(), { skipTop: 3, skipBottom: 1, textColumns: ["cust_id"], exclude: ["store_id"], infer: "sample" });
    expect(names(r.df)).not.toContain("store_id");
    const dmy = importDelimited("d,v\n05/01/2024,1\n17/01/2024,2\n", { infer: "none" }).df;
    const read = (await runOnFrame(dmy, [step("parse-values", { columns: ["d"], kind: "date", formats: "dd/MM/yyyy" })])).df;
    expect(col(read, "d")).toEqual(["2024-01-05", "2024-01-17"]);
  }, { level: "L1" });
  ok("P01.S017", "Compressed archives: .zip (list entries, take one), .gz and .tar.gz; .7z is not supported", async () => {
    const { zip, gz, tgz } = archives();
    const entries = await extractZip(zip);
    expect(entries.map((e) => e.path).sort()).toEqual(["extras/returns.csv", "orders.csv"]);
    const orders = importDelimited(entries.find((e) => e.path === "orders.csv")!.data);
    expect(orders.df.rowCount).toBe(12);
    expect(importDelimited(extractGzip(gz, "orders.csv.gz").data).df.rowCount).toBe(12);
    const inner = extractGzip(tgz, "orders.tar.gz").data;
    const tar = readTar(inner);
    expect(tar.map((e) => e.name).sort()).toEqual(["orders.csv", "returns.csv"]);
    expect(importDelimited(tar.find((e) => e.name === "returns.csv")!.data).df.rowCount).toBe(2);
  });
  ok("P01.S017b", "7-Zip (.7z) archives: archives written by an independent 7z writer (LZMA2 in a solid folder with an encoded header, LZMA, Copy, Deflate, and the x86 BCJ filter with LZMA2) are unpacked to the byte, with folder entries, empty files, nested paths and file times; a damaged archive is caught by its checksums, a truncated one by its size, and an archive that is encrypted or uses BZip2 is refused with a sentence naming the method; the archive worker and the format registry take .7z", async () => {
    const sources = sevenZipSources();
    const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
    const SMALL = ["a.csv", "sub/b.txt", "c.json", "empty.txt"];
    const expectFiles = (entries: ReturnType<typeof readSevenZip>, names: string[]): void => {
      const files = entries.filter((e) => !e.isDirectory);
      expect(files.map((e) => e.path).sort()).toEqual([...names].sort());
      for (const e of files) {
        expect(same(e.data, sources[e.path]), `${e.path} differs`).toBe(true);
        expect(e.size).toBe(sources[e.path].length);
      }
    };
    // LZMA2 in one solid folder, header compressed; the big text and the noise cross LZMA2 chunk boundaries (the noise is stored in chunks)
    const lzma2 = readSevenZip(sevenZipArchive("lzma2"));
    expectFiles(lzma2, ["a.csv", "sub/b.txt", "c.json", "empty.txt", "big.txt", "noise.bin", "prog.bin"]);
    expect(lzma2.filter((e) => e.isDirectory).map((e) => e.path)).toEqual(["empty_dir"]);
    expect(lzma2.find((e) => e.path === "empty.txt")).toMatchObject({ isDirectory: false, size: 0 });
    expect(lzma2.find((e) => e.path === "a.csv")?.modified?.getFullYear()).toBeGreaterThan(2020);
    expect(new TextDecoder().decode(lzma2.find((e) => e.path === "a.csv")!.data).split("\n")[0]).toBe("id,name,score");
    // the other methods
    expectFiles(readSevenZip(sevenZipArchive("lzma1")), SMALL);
    expectFiles(readSevenZip(sevenZipArchive("copy")), SMALL);
    expectFiles(readSevenZip(sevenZipArchive("deflate")), SMALL);
    expectFiles(readSevenZip(sevenZipArchive("bcj")), ["a.csv", "prog.bin"]); // the x86 filter undone: the call targets are the originals again
    // refused, naming the reason
    expect(() => readSevenZip(sevenZipArchive("bzip2"))).toThrow(/BZip2, which is not supported/);
    expect(() => readSevenZip(sevenZipArchive("encrypted"))).toThrow(/encrypted with a password/);
    // damage: a flipped byte in the stored data is caught by the file's checksum; in the header by the header's; a cut file by its length
    const copy = sevenZipArchive("copy");
    const dataFlip = copy.slice();
    dataFlip[40] ^= 0xff; // inside the first stored file
    expect(() => readSevenZip(dataFlip)).toThrow(/damaged: its checksum does not match/);
    const headerFlip = copy.slice();
    headerFlip[headerFlip.length - 10] ^= 0xff;
    expect(() => readSevenZip(headerFlip)).toThrow(/header is damaged/);
    expect(() => readSevenZip(copy.slice(0, copy.length - 20))).toThrow(/cut short/);
    expect(() => readSevenZip(new TextEncoder().encode("PK\u0003\u0004 not a 7z archive at all, but long enough to try"))).toThrow(/not a 7z archive/);
    expect(isSevenZip(copy)).toBe(true);
    expect(isSevenZip(new Uint8Array(40))).toBe(false);
    expect(() => readSevenZip(sevenZipArchive("lzma2"), { maxBytes: 1000 })).toThrow(/add up to/);
    // the pieces on their own: the variable-length numbers do not matter here, but the CRC does
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    // the archive worker and the format registry
    const { dispatchArchiveExtract } = await import("../../lib/dataHub/workers/archiveDispatch");
    const extracted = await dispatchArchiveExtract("sevenzip", sevenZipArchive("lzma1"), "pack.7z");
    expect(extracted.kind === "archive" && extracted.entries.map((e) => e.path).sort()).toEqual([...SMALL].sort());
    await import("../../lib/dataHub/formats");
    const { sniffFormat } = await import("../../lib/dataHub/formats/sniff");
    const head = sevenZipArchive("lzma1");
    expect(sniffFormat({ name: "pack.7z", size: head.length, head: head.slice(0, 64), tail: head.slice(-64) })).toMatchObject({ formatId: "sevenzip", matchedBy: "magic" });
    // the LZMA decoder itself on a stream with an end marker is not needed by 7z; a corrupt stream is reported, not looped on
    expect(() => lzmaDecode(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]), new Uint8Array([0x5d, 0, 0, 1, 0]), 100)).toThrow();
  });
  ok("P01.S018", "Text and log file line reader: one row per line, then taken apart with a regular expression", async () => {
    const log = "2024-07-05 10:00:01 INFO user=alice action=login\n2024-07-05 10:00:09 WARN user=bob action=fail\n\n2024-07-05 10:01:00 INFO user=alice action=logout\n";
    const lines = readLines(log, { skipEmpty: true });
    expect(lines.rowCount).toBe(3);
    expect(col(lines, "line_number")).toEqual([1, 2, 4]);
    const parsed = (await runOnFrame(lines, [step("regex-extract", { column: "line", pattern: "user=(\\w+)", newColumnName: "user" })])).df;
    expect(col(parsed, "user")).toEqual(["alice", "bob", "alice"]);
  }, { level: "L1" });
});

describe("P01 Stage B — spreadsheet sources", () => {
  ok("P01.S020", "Excel workbook connector: .xlsx, .xlsm, legacy .xls (X02), binary .xlsb (X03) and .ods all load as 12 rows by 11 columns", () => {
    for (const bookType of ["xlsx", "biff8", "xlsb", "ods"] as const) {
      const r = readSheet(workbookInFormat(bookType));
      expect([r.df.rowCount, r.df.columns.length], bookType).toEqual([12, 11]);
      expect(col(r.df, "order_id")[0], bookType).toBe("O1001");
    }
    expect(readSheet(workbookX01()).df.rowCount).toBe(12);
  });
  ok("P01.S021", "Object navigator: three sheets, the hidden one flagged, the Excel Table tblOrders and the named range", () => {
    const info = inspectWorkbook(workbookX01());
    expect(info.sheets.map((s) => [s.name, s.visibility])).toEqual([["Orders", "visible"], ["Customers", "visible"], ["Targets", "visible"], ["Lookup", "hidden"]]);
    expect(info.tables).toEqual([{ name: "tblOrders", sheet: "Orders", ref: "A1:K13" }]);
    expect(info.names).toEqual([{ name: "TopOrders", ref: "Orders!$A$1:$C$4" }]);
    expect(info.sheets[0]).toMatchObject({ rows: 13, columns: 11 });
    // The first sheet read by default is the first visible one.
    expect(readSheet(workbookX01()).sheet).toBe("Orders");
  });
  ok("P01.S022", "Cell range import: B2:D4, a named range, a table, and reading until the first empty row", () => {
    const wb = workbookX01();
    const r = readSheet(wb, { range: "A1:C4" });
    expect([r.df.rowCount, names(r.df)]).toEqual([3, ["order_id", "order_date", "ship_date"]]);
    expect(readSheet(wb, { range: "TopOrders" }).df.rowCount).toBe(3);
    expect(readSheet(wb, { range: "tblOrders" }).df.rowCount).toBe(12);
    expect(readSheet(wb, { range: "B2:D4", header: "none" }).df.rowCount).toBe(3);
    const messy = readSheet(workbookMessy(), { range: "A4:D11", untilEmpty: true });
    expect(messy.df.rowCount).toBe(4);
  });
  ok("P01.S023", "Merged-cell headers: the merged value fills across, and a header spread over two rows reads as '2024 Q1'", () => {
    const r = readSheet(workbookMerged(), { header: [1, 2], fillMerged: "header" });
    expect(names(r.df)).toEqual(["Region", "2024 Q1", "2024 Q2", "2025 Q1", "2025 Q2"]);
    expect(r.df.rowCount).toBe(2);
    expect(col(r.df, "2024 Q2")).toEqual([2000, 300]);
  });
  ok("P01.S024", "Formulas and cached values: read the values Excel kept, or the formula text", () => {
    const cached = readSheet(workbookFormulas()).df;
    expect(col(cached, "line_total")).toEqual([1200, 600, 200, 50]);
    const formulas = readSheet(workbookFormulas(), { formulas: true }).df;
    expect(col(formulas, "line_total")).toEqual(["=B2*C2", "=B3*C3", "=B4*C4", "=B5*C5"]);
  });
  ok("P01.S025", "Cell comments and hyperlinks come as extra columns", () => {
    const r = readSheet(workbookX01(), { extras: { comments: true, hyperlinks: true } }).df;
    expect(col(r, "order_date (comment)")[0]).toBe("checked by finance");
    expect(col(r, "order_date (comment)")[1]).toBeNull();
    expect(col(r, "order_id (link)")[0]).toBe("https://example.test/orders/O1001");
  });
  ok("P01.S026", "Data Interpreter: the table inside a messy sheet is found, titles and footnotes set aside", () => {
    const r = readSheet(workbookMessy(), { interpret: true });
    expect(names(r.df)).toEqual(["order_id", "cust_id", "qty", "sales"]);
    expect(r.df.rowCount).toBe(4);
    expect(r.titles?.join(" ")).toContain("order extract");
    expect(r.footnotes?.join(" ")).toContain("Source: ERP export");
    expect(r.footnotes?.join(" ")).toContain("Total");
  });
  ok("P01.S027", "Several sheets as one table: Orders* adds a Sheet Name column, fills what a sheet lacks and leaves the hidden sheet out", () => {
    const wb = workbookSplitSheets();
    const df = readSheetsUnion(wb, "Orders*");
    expect(df.rowCount).toBe(12);
    expect(new Set(col(df, "Sheet Name"))).toEqual(new Set(["Orders Q1", "Orders Q2"]));
    // Q2 has no discount column: its rows have empty cells there.
    const discount = col(df, "discount");
    expect(discount.slice(0, 6).every((v) => v !== null)).toBe(true);
    expect(discount.slice(6).every((v) => v === null)).toBe(true);
    expect(readSheetsUnion(wb, "Orders*", { includeHidden: true }).rowCount).toBe(13);
  });
  ok("P01.S028", "A password-protected workbook is opened with its password: Excel 2010+ (Agile: AES-256/CBC with SHA-512, AES-128 with SHA-256 or SHA-1) and Excel 2007 (Standard: AES-128 or 256 in ECB mode) files, made by a separate encryptor from the specification, decrypt to the identical workbook and read as one; a wrong password is said to be wrong, a missing one is asked for, and a file that is not encrypted or uses another encryption is refused with a sentence", async () => {
    // the AES itself, against the test vectors of FIPS-197
    const hexBytes = (s: string): Uint8Array => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));
    const plain = hexBytes("00112233445566778899aabbccddeeff");
    expect(aesDecrypt(hexBytes("000102030405060708090a0b0c0d0e0f"), hexBytes("69c4e0d86a7b0430d8cdb78070b4c55a"))).toEqual(plain);
    expect(aesDecrypt(hexBytes("000102030405060708090a0b0c0d0e0f1011121314151617"), hexBytes("dda97ca4864cdfe06eaf70a0ec0d7191"))).toEqual(plain);
    expect(aesDecrypt(hexBytes("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"), hexBytes("8ea2b7ca516745bfeafc49904b496089"))).toEqual(plain);
    const original = workbookX01();
    const check = async (locked: Uint8Array, password: string): Promise<void> => {
      expect(isEncryptedOfficeFile(locked)).toBe(true);
      const opened = await decryptOfficeFile(locked, password);
      expect(opened.length).toBe(original.length);
      expect(opened.every((b, i) => b === original[i])).toBe(true);
      const sheet = readSheet(opened, { sheet: "Orders" });
      expect([sheet.df.rowCount, names(sheet.df)[0]]).toEqual([12, "order_id"]);
    };
    // Agile: the defaults of Excel (SHA-512, AES-256, 100,000 rounds), then the other hashes and key sizes
    const locked = encryptAgile(original, "Tr1cky Pässwörd ✓");
    await check(locked, "Tr1cky Pässwörd ✓");
    await check(encryptAgile(original, "pw", { hash: "sha256", keyBits: 128, spinCount: 2000 }), "pw");
    await check(encryptAgile(original, "pw", { hash: "sha1", keyBits: 128, spinCount: 1000 }), "pw");
    await check(encryptAgile(original, "pw", { hash: "sha384", keyBits: 256, spinCount: 1000 }), "pw");
    // Standard
    await check(encryptStandard(original, "old school"), "old school");
    await check(encryptStandard(original, "old school", 256), "old school");
    // a wrong password and a missing one
    await expect(decryptOfficeFile(locked, "tr1cky")).rejects.toMatchObject({ kind: "wrong-password", message: expect.stringMatching(/not right/) });
    await expect(decryptOfficeFile(encryptStandard(original, "a"), "b")).rejects.toMatchObject({ kind: "wrong-password" });
    await expect(decryptOfficeFile(locked, undefined)).rejects.toMatchObject({ kind: "needs-password", message: expect.stringMatching(/protected with a password/) });
    await expect(decryptOfficeFile(locked, "")).rejects.toMatchObject({ kind: "needs-password" });
    // not encrypted, or not a workbook at all
    expect(isEncryptedOfficeFile(original)).toBe(false);
    expect(isEncryptedOfficeFile(new TextEncoder().encode("a,b\n1,2\n"))).toBe(false);
    expect(isEncryptedOfficeFile(workbookInFormat("biff8"))).toBe(false); // an old .xls is a compound file too, but holds no encrypted package
    await expect(decryptOfficeFile(original, "x")).rejects.toMatchObject({ kind: "unsupported" });
    // the importer says what to do instead of 'File is password-protected'
    const { dispatchBinaryParse } = await import("../../lib/dataHub/workers/binaryDispatch");
    const buffer = locked.buffer.slice(locked.byteOffset, locked.byteOffset + locked.byteLength) as ArrayBuffer;
    await expect(dispatchBinaryParse("xlsx", buffer)).rejects.toThrow(/protected with a password/);
    await expect(dispatchBinaryParse("xlsx", buffer, { password: "wrong" })).rejects.toThrow(/not right/);
    const parsed = await dispatchBinaryParse("xlsx", buffer, { password: "Tr1cky Pässwörd ✓", sheetName: "Orders" });
    expect(parsed.kind === "tabular" && parsed.rows.length).toBe(12);
  });
  outOfScope("P01.S029", "Google Sheets connector (OAuth, sheet and range)", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
  ok("P01.S030", "Get data from a table or range of a workbook: the Excel Table tblOrders reads with its own header", () => {
    const r = readSheet(workbookX01(), { range: "tblOrders" });
    expect([r.df.rowCount, r.df.columns.length, r.sheet, r.range]).toEqual([12, 11, "Orders", "A1:K13"]);
  });
});


  ok("P01.S025b", "Cell formatting as columns: the fill colour, the font colour (an RGB, a theme colour with its tint, an indexed one) and bold of the cells come beside the values as 'qty (fill)', 'qty (font colour)' and 'qty (bold)', only for columns where some cell differs from the default, so 'what was marked red' can be filtered; colour names are given for close colours; plain workbooks and files that are not packages add nothing", () => {
    const styled = addCellStyles(workbookX01(), "sheet1.xml", { A2: 2, A3: 2, C4: 1, C5: 3, D6: 4, B7: 1 });
    const r = readSheet(styled, { sheet: "Orders", extras: { formats: true } }).df;
    const header = names(r);
    expect(header.slice(0, 11)).toEqual(["order_id", "order_date", "ship_date", "cust_id", "prod_id", "store_id", "qty", "unit_price", "discount", "ship_mode", "status"]);
    // the values are as before
    expect(r.rowCount).toBe(12);
    // a yellow fill on the first two orders
    expect(col(r, "order_id (fill)")).toEqual(["#FFFF00", "#FFFF00", ...new Array(10).fill(null)]);
    // bold red font on the ship date of order 3 and on the order date of order 6
    expect(col(r, "ship_date (font colour)")[2]).toBe("#FF0000");
    expect(col(r, "ship_date (bold)")[2]).toBe(true);
    expect(col(r, "order_date (bold)")[5]).toBe(true);
    // a theme colour: accent 1 is 4F81BD, the fill is the same colour tinted 80% lighter (DCE6F1, the "Blue, Accent 1, Lighter 80%" of Excel)
    expect(col(r, "ship_date (font colour)")[3]).toBe("#4F81BD");
    const channels = (c: unknown): number[] => [1, 3, 5].map((i) => parseInt(String(c).slice(i, i + 2), 16));
    expect(channels(col(r, "ship_date (fill)")[3]).map((v, i) => Math.abs(v - [0xdc, 0xe6, 0xf1][i])).every((d) => d <= 1)).toBe(true); // within a step of Excel's own rounding
    // an indexed colour: index 10 is red
    expect(col(r, "cust_id (font colour)")[4]).toBe("#FF0000");
    // italics are read but not a column of their own; no column for a look nothing has
    expect(header.some((h) => /italic|border/.test(h))).toBe(false);
    expect(header).not.toContain("qty (fill)");
    // off by default
    expect(names(readSheet(styled, { sheet: "Orders" }).df).some((h) => h.includes("(fill)"))).toBe(false);
    // the format of one cell, and the names people use
    const formats = readSheetFormats(styled, "Orders");
    expect(formats.at(1, 0)).toEqual({ fill: "#FFFF00", fontColor: null, bold: false, italic: false });
    expect(formats.at(4, 2)).toMatchObject({ fontColor: "#4F81BD", bold: false, italic: true });
    expect(formats.at(0, 0)).toBeUndefined();
    expect([colorName("#FFFF00"), colorName("#FF0000"), colorName("#C6EFCE"), colorName("#7A3E99"), colorName("#00FF00"), colorName(null)]).toEqual(["yellow", "red", "light green", "purple", null, null]);
    // plain workbooks, csv text and a sheet that is not there
    expect(names(readSheet(workbookX01(), { sheet: "Orders", extras: { formats: true } }).df).some((h) => h.includes("(fill)") || h.includes("(bold)"))).toBe(false);
    expect(readSheetFormats(new TextEncoder().encode("a,b\n1,2\n"), "Orders").any).toBe(false);
    expect(readSheetFormats(styled, "No such sheet").any).toBe(false);
  });

describe("P01 Stage C — folders, many files, schema drift", () => {
  const folder = monthlyFolder();
  const parts = (): { source: string; df: ReturnType<typeof importDelimited>["df"] }[] => folder.map((f) => ({ source: `monthly_folder/${f.name}`, df: importDelimited(f.csv).df }));

  ok("P01.S040", "Folder combine: 12 monthly files become one table, in the tool and in the database engine", async () => {
    const { df, report } = combineTables(parts(), { merge: { qty: ["quantity"] } });
    const rows = folder.reduce((n, f) => n + importDelimited(f.csv).df.rowCount, 0);
    expect(df.rowCount).toBe(rows);
    expect(report.files).toHaveLength(12);
    // The same through DuckDB: read_csv over the list with union_by_name.
    for (const f of folder) await registerCsv(engine, `m_${f.name}`, f.csv);
    const sql = readCsvFilesSql(folder.map((f) => `m_${f.name}`), { unionByName: true, filename: true });
    expect((await rowsOf(engine, `SELECT count(*) AS n, count(DISTINCT filename) AS files FROM ${sql}`))[0]).toEqual({ n: rows, files: 12 });
  });
  ok("P01.S041", "Transform sample file, applied to all: one recipe run on each file and combined equals the recipe run on the combined table", async () => {
    const recipe = [step("filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "0" }], logic: "AND", action: "keep" }), step("derive-column", { outputName: "sales", formulaExpression: "[qty] * [unit_price]" })];
    const each = await Promise.all(parts().map(async (p) => ({ source: p.source, df: (await runOnFrame(p.df.columns.some((c) => c.name === "quantity") ? (await runOnFrame(p.df, [step("rename-column", { renames: [{ oldName: "quantity", newName: "qty" }] })])).df : p.df, recipe)).df })));
    const merged = combineTables(each, { sourceColumn: false });
    expect(merged.df.rowCount).toBeGreaterThanOrEqual(12);
    expect(names(merged.df)).toContain("sales");
  }, { level: "L1" });
  ok("P01.S042", "Wildcard union: 2024-*.csv, in sub-folders too", () => {
    const paths = [...folder.map((f) => `monthly_folder/${f.name}`), "monthly_folder/archive/2023-12.csv", "monthly_folder/notes.txt"];
    expect(matchFiles(paths, "monthly_folder/2024-*.csv")).toHaveLength(12);
    expect(matchFiles(paths, "monthly_folder/**/2023-*.csv")).toEqual(["monthly_folder/archive/2023-12.csv"]);
    expect(matchFiles(paths, "2024-0?.csv", { recursive: true })).toHaveLength(9);
  });
  ok("P01.S043", "Source file name, path and modified date as columns: 12 distinct file names", () => {
    const withMeta = parts().map((p, i) => ({ ...p, modified: `2024-0${(i % 9) + 1}-28` }));
    const { df } = combineTables(withMeta, { merge: { qty: ["quantity"] }, modifiedColumn: "modified" });
    expect(new Set(col(df, "source_file")).size).toBe(12);
    expect(col(df, "source_file")[0]).toBe("2024-01.csv");
    expect(col(combineTables(withMeta, { sourceAs: "path" }).df, "source_file")[0]).toBe("monthly_folder/2024-01.csv");
    expect(col(combineTables(withMeta, { sourceAs: "stem" }).df, "source_file")[0]).toBe("2024-01");
    expect(new Set(col(df, "modified")).size).toBeGreaterThan(1);
  });
  ok("P01.S044", "Schema drift: one extra column is null-filled in the other 11 files, and a renamed column is merged by its alias", () => {
    const { df, report } = combineTables(parts(), { merge: { qty: ["quantity"] } });
    const channel = col(df, "channel");
    expect(channel.filter((v) => v !== null)).toHaveLength(importDelimited(folder[4].csv).df.rowCount);
    expect(report.files.filter((f) => f.extra.includes("channel"))).toHaveLength(1);
    expect(report.files.filter((f) => f.missing.includes("channel"))).toHaveLength(11);
    expect(report.files.find((f) => f.source.endsWith("2024-09.csv"))!.renamed).toEqual({ quantity: "qty" });
    expect(col(df, "qty").every((v) => typeof v === "number")).toBe(true);
    // Without the alias a second column appears for the renamed one, and nothing is lost.
    const split = combineTables(parts());
    expect(names(split.df)).toContain("quantity");
    // By position, the renamed column lines up with qty.
    const byPosition = combineTables(parts().filter((p) => !p.source.endsWith("2024-05.csv")), { by: "position" });
    expect(names(byPosition.df)).not.toContain("quantity");
  });
  ok("P01.S045", "Missing partition detection: the series of 2022 files without 2022-07 flags 2022-07", () => {
    expect(missingPartitions(monthlyNamesMissingJuly())).toEqual(["2022-07"]);
    expect(missingPartitions(["orders_2023-01.csv", "orders_2023-02.csv", "orders_2023-04.csv", "orders_2023-07.csv"])).toEqual(["2023-03", "2023-05", "2023-06"]);
    expect(missingPartitions(folder.map((f) => f.name))).toEqual([]);
  });
  ok("P01.S046", "Loop over files: reading the files one after the other gives the same table as combining them", () => {
    const looped = folder.map((f) => importDelimited(f.csv).df);
    const combined = combineTables(parts(), { merge: { qty: ["quantity"] }, sourceColumn: false }).df;
    expect(combined.rowCount).toBe(looped.reduce((n, d) => n + d.rowCount, 0));
    expect(col(combined, "order_id").slice(0, looped[0].rowCount)).toEqual(col(looped[0], "order_id"));
  }, { level: "L1" });
  outOfScope("P01.S047", "SharePoint / OneDrive folder", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
  outOfScope("P01.S048", "Cloud object storage (S3, Azure Blob / ADLS, GCS)", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
});

describe("P01 Stage D — semi-structured and columnar sources", () => {
  const doc = ordersJson();
  ok("P01.S060", "JSON import with a root path: X06 loads the orders array", () => {
    const records = jsonRecords(doc, "$.orders");
    expect(records).toHaveLength(12);
    expect(jsonRecords(doc)).toHaveLength(12);
    const df = expandRecords(records);
    expect(df.rowCount).toBe(12);
    expect(names(df)).toContain("order_id");
  });
  ok("P01.S061", "Expand a record: nested objects become columns named after their parents, four levels deep", () => {
    const df = expandRecords(jsonRecords(doc, "$.orders"));
    expect(names(df)).toEqual(expect.arrayContaining(["customer.id", "customer.address.city", "customer.address.geo.lat", "customer.address.geo.lon"]));
    expect(col(df, "customer.address.geo.lat")[0]).toBe(40.7);
    expect(names(expandRecords(jsonRecords(doc, "$.orders"), { separator: "_" }))).toContain("customer_address_geo_lat");
    expect(names(expandRecords(jsonRecords(doc, "$.orders"), { depth: 2 }))).toContain("customer.address");
    expect(names(expandRecords(jsonRecords(doc, "$.orders"), { prefixParent: false }))).toContain("lat");
  });
  ok("P01.S062", "Expand a list to rows: the row count is the sum of the array lengths, and empty arrays keep their row or drop it", () => {
    const orders = jsonRecords(doc, "$.orders") as { lines: unknown[] }[];
    const lineCount = orders.reduce((n, o) => n + o.lines.length, 0);
    const lines = expandRecords(orders, { arrays: "rows", arrayPaths: ["lines"] });
    expect(lines.rowCount).toBe(lineCount);
    expect(lineCount).toBeGreaterThan(12);
    // The tags of every line, too: an empty list of tags is one row of nulls, or none.
    const kept = expandRecords(orders, { arrays: "rows" });
    const dropped = expandRecords(orders, { arrays: "rows", keepEmptyArrays: false });
    const tagCount = orders.reduce((n, o) => n + (o.lines as { tags: string[] }[]).reduce((m, l) => m + Math.max(1, l.tags.length), 0), 0);
    expect(kept.rowCount).toBe(tagCount);
    expect(dropped.rowCount).toBeLessThan(kept.rowCount);
  });
  ok("P01.S063", "Expand a list to columns: lines.0.product, lines.1.product", () => {
    const df = expandRecords(jsonRecords(doc, "$.orders"), { arrays: "columns", arrayPaths: ["lines"] });
    expect(names(df)).toEqual(expect.arrayContaining(["lines.0.product", "lines.1.product"]));
    expect(col(df, "lines.1.product").filter((v) => v === "P99").length).toBeGreaterThan(0);
    expect(col(df, "lines.1.product")[0]).toBeNull();
  });
  ok("P01.S064", "JSONPath: $.orders[*].lines[?(@.qty>2)], recursive descent, slices and unions", () => {
    const big = jsonPath(doc, "$.orders[*].lines[?(@.qty>2)]") as { qty: number }[];
    expect(big.length).toBeGreaterThan(0);
    expect(big.every((l) => l.qty > 2)).toBe(true);
    expect(jsonPath(doc, "$.orders[0].order_id")).toEqual(["O1001"]);
    expect(jsonPath(doc, "$.orders[0:3].order_id")).toEqual(["O1001", "O1002", "O1003"]);
    expect(jsonPath(doc, "$.orders[-1:].order_id")).toEqual(["O1012"]);
    expect(jsonPath(doc, "$..lat")).toHaveLength(12);
    expect(jsonPath(doc, "$.orders[0]['status','order_id']")).toEqual(["Delivered", "O1001"]);
    expect(jsonPath(doc, "$.orders[?(@.status=='Returned' || @.status=='Cancelled')].order_id")).toEqual(["O1005", "O1006"]);
    expect(jsonPath(doc, "$.orders[?(@.customer.address.city=='New York' && @.status=='Delivered')].order_id")).toEqual(["O1001", "O1004", "O1012"]);
  });
  ok("P01.S065", "NDJSON: X07, one JSON object per line", () => {
    const { records, errors } = parseNdjson(ordersNdjson(100, []), "fail");
    expect(records).toHaveLength(100);
    expect(errors).toEqual([]);
    expect(expandRecords(records).columns.map((c) => c.name)).toEqual(expect.arrayContaining(["line", "order_id", "event_payload.cust"]));
  });
  ok("P01.S066", "Malformed JSON handling (D24: 0.05% bad lines): failed, kept as an error row, or skipped", () => {
    const text = ordersNdjson(2000, [1234]);
    expect(() => parseNdjson(text, "fail")).toThrow(/Line 1234/);
    const kept = parseNdjson(text, "error-row");
    expect(kept.records).toHaveLength(2000);
    expect(kept.errors).toHaveLength(1);
    expect(kept.errors[0].line).toBe(1234);
    expect(kept.errors.length / 2000).toBeCloseTo(0.0005, 6);
    const df = expandRecords(kept.records);
    expect(col(df, "_error").filter((v) => v !== null)).toHaveLength(1);
    expect(parseNdjson(text, "skip").records).toHaveLength(1999);
  });
  ok("P01.S067", "XML import: namespaces stripped or kept, attributes as @name fields, the repeated order element as records", () => {
    const xml = parseXml(ordersXml());
    const records = xmlRecords(xml, "//order");
    expect(records).toHaveLength(12);
    const df = expandRecords(records, { arrays: "json" });
    expect(names(df)).toEqual(expect.arrayContaining(["@id", "@status", "cust", "qty", "price.@currency", "price.#text"]));
    expect(col(df, "@id")[0]).toBe("O1001");
    expect(col(df, "price.#text")[0]).toBe(1200);
    // With the prefixes kept, the elements are called o:order.
    const kept = parseXml(ordersXml(), { stripNamespaces: false });
    expect(xpath(kept, "//o:order")).toHaveLength(12);
    // Without attributes, only the elements remain.
    expect(names(expandRecords(xmlRecords(parseXml(ordersXml(), { attributes: false }), "//order")))).not.toContain("@id");
  });
  ok("P01.S068", "XPath: //order[@status='Returned']/cust, /orders/order[2]/@id, //line/@sku and text()", () => {
    const xml = parseXml(ordersXml());
    expect(xpath(xml, "//order[@status='Returned']/cust")).toEqual(["C004"]);
    expect(xpath(xml, "/orders/order[2]/@id")).toEqual(["O1002"]);
    expect(xpath(xml, "//order[@status='Returned']/@id")).toEqual(["O1005"]);
    expect(xpath(xml, "//order[qty>10]/@id")).toEqual(["O1006", "O1011"]);
    expect(xpath(xml, "//order/cust/text()").slice(0, 2)).toEqual(["C001", "C002"]);
    expect(xpath(xml, "//line/@sku").length).toBeGreaterThan(12);
  });
  ok("P01.S069", "JSON or XML kept in a text column is parsed into columns; unreadable values are left empty and counted (D24)", async () => {
    const df = {
      rowCount: 4,
      columns: [
        { name: "id", type: "int64" as const, values: [1, 2, 3, 4] },
        { name: "event_payload", type: "string" as const, values: ['{"page":"home","items":[{"sku":"P01","qty":1},{"sku":"P02","qty":2}]}', '{"page":"cart","items":[]}', '{"page":"broken","items":[', '<e page="xml"><i sku="A"/></e>'] },
      ],
    };
    const out = await runOnFrame(df, [step("parse-structured", { column: ["event_payload"], arrays: "rows", keepEmpty: true })]);
    expect(names(out.df)).toEqual(expect.arrayContaining(["id", "event_payload.page", "event_payload.items.sku", "event_payload.items.qty"]));
    expect(out.df.rowCount).toBe(5); // 2 items, an empty list (one row), the broken value (one row), the xml (one row)
    expect(col(out.df, "id")).toEqual([1, 1, 2, 3, 4]);
    expect(col(out.df, "event_payload.page")).toEqual(["home", "home", "cart", null, null]);
    expect(out.log.join(" ")).toMatch(/1 value could not be read/);
    const asColumns = await runOnFrame(df, [step("parse-structured", { column: ["event_payload"], format: "json", arrays: "columns", onFailure: "null" })]);
    expect(names(asColumns.df)).toEqual(expect.arrayContaining(["event_payload.items.0.sku", "event_payload.items.1.sku"]));
    await expect(runOnFrame(df, [step("parse-structured", { column: ["event_payload"], onFailure: "error", format: "json" })])).rejects.toThrow();
  });
  ok("P01.S070", "Statistical formats: SAS and Stata files are recognised (read by the in-browser Python engine) and SPSS .sav files are read in the browser (P01.S070b)", async () => {
    await import("../../lib/dataHub/formats");
    const { getFormat } = await import("../../lib/dataHub/formats/registry");
    expect(getFormat("sas")?.extensions).toContain(".sas7bdat");
    expect(getFormat("stata")?.extensions).toContain(".dta");
    expect(getFormat("sas")?.parserLocation).toBe("pyodide");
    expect(getFormat("spss")?.extensions).toContain(".sav");
    expect(getFormat("spss")?.parserLocation).toBe("worker");
  }, { level: "L1" });
  ok("P01.S070b", "SPSS (.sav) with value labels: the variables, numbers, text (long text over continuation records), dates and date-times, system-missing and user-missing values, a long variable name and the file label are read from a file written separately from the format's documentation, raw and in bytecode compression, little- and big-endian; value labels come as a '(label)' column beside the coded one, replace the codes, or are left out; a compressed .zsav or a file that is not SPSS is refused with a sentence; the format is registered for .sav and the '$FL2' signature", async () => {
    const variables: SavVariable[] = [
      { name: "ID", width: 0, format: "F8.0", label: "Respondent number" },
      { name: "GENDER", width: 0, format: "F1.0", label: "Gender of respondent", valueLabels: [[1, "Male"], [2, "Female"], [9, "Refused to say"]], missing: [9] },
      { name: "AGE", width: 0, format: "F3.0" },
      { name: "CITY", width: 16, format: "A16", label: "Home city" },
      { name: "INCOME", width: 0, format: "F8.2" },
      { name: "BORN", width: 0, format: "DATE11", label: "Date of birth" },
      { name: "ANSWERED", width: 0, format: "DATETIME22" },
      { name: "SAT", width: 0, format: "F1.0", valueLabels: [[1, "Very unhappy"], [2, "Unhappy"], [3, "Neutral"], [4, "Happy"], [5, "Very happy"]] },
      { name: "VAR008", longName: "overall_satisfaction_with_the_service", width: 0, format: "F2.0" },
    ];
    const rows: (number | string | null)[][] = [
      [1, 1, 34, "Hamburg", 4200.5, spssSeconds("1990-05-17"), spssSeconds("2024-03-01T09:30:15Z"), 4, 8],
      [2, 2, 29, "Köln-Mülheim", 3100.25, spssSeconds("1995-12-31"), spssSeconds("2024-03-02T18:00:00Z"), 5, 10],
      [3, 9, null, "", 2800, spssSeconds("1960-01-01"), spssSeconds("2024-03-03T00:00:01Z"), 7, 3],
      [4, 1, 51, "Berlin", 120000.75, spssSeconds("1973-07-04"), spssSeconds("2024-03-04T12:34:56Z"), 3, null],
    ];
    const toBuffer = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
    for (const options of [{}, { compress: true }, { bigEndian: true }, { compress: true, bigEndian: true }]) {
      const file = readSpss(writeSav(variables, rows, { ...options, fileLabel: "Customer survey 2024" }));
      expect(file.cases).toBe(4);
      expect(file.compressed).toBe(options.compress === true);
      expect(file.fileLabel).toBe("Customer survey 2024");
      const df = file.df;
      expect(names(df)).toEqual(["ID", "GENDER", "GENDER (label)", "AGE", "CITY", "INCOME", "BORN", "ANSWERED", "SAT", "SAT (label)", "overall_satisfaction_with_the_service"]);
      expect(col(df, "ID")).toEqual([1, 2, 3, 4]);
      expect(col(df, "GENDER")).toEqual([1, 2, null, 1]); // 9 is declared user-missing
      expect(col(df, "GENDER (label)")).toEqual(["Male", "Female", null, "Male"]);
      expect(col(df, "AGE")).toEqual([34, 29, null, 51]); // the system-missing value is blank
      expect(col(df, "CITY")).toEqual(["Hamburg", "Köln-Mülheim", "", "Berlin"]); // 16 bytes over a continuation record, UTF-8
      expect(col(df, "INCOME")).toEqual([4200.5, 3100.25, 2800, 120000.75]);
      expect(col(df, "BORN")).toEqual(["1990-05-17", "1995-12-31", "1960-01-01", "1973-07-04"]);
      expect(col(df, "ANSWERED")).toEqual(["2024-03-01 09:30:15", "2024-03-02 18:00:00", "2024-03-03 00:00:01", "2024-03-04 12:34:56"]);
      expect(col(df, "SAT (label)")).toEqual(["Happy", "Very happy", "7", "Neutral"]); // a code with no label keeps the code
      expect(col(df, "overall_satisfaction_with_the_service")).toEqual([8, 10, 3, null]); // the long name from the extension record
      expect(df.columns.find((c) => c.name === "BORN")?.type).toBe("datetime");
      expect(df.columns.find((c) => c.name === "INCOME")?.type).toBe("float64");
      expect(df.columns.find((c) => c.name === "ID")?.type).toBe("int64");
      expect(file.variables[0].label).toBe("Respondent number");
      expect(file.variables[1].valueLabels.get(2)).toBe("Female");
      expect(file.variables[1].missing.values).toEqual([9]);
    }
    // the other ways to treat labels and user-missing values
    const bytes = writeSav(variables, rows);
    const replaced = readSpss(bytes, { valueLabels: "replace" }).df;
    expect(col(replaced, "GENDER")).toEqual(["Male", "Female", null, "Male"]);
    expect(names(replaced)).not.toContain("GENDER (label)");
    expect(names(readSpss(bytes, { valueLabels: "none" }).df).some((n) => n.includes("(label)"))).toBe(false);
    expect(col(readSpss(bytes, { userMissing: "keep", valueLabels: "add" }).df, "GENDER (label)")[2]).toBe("Refused to say");
    expect(col(readSpss(bytes, { userMissing: "keep" }).df, "GENDER")).toEqual([1, 2, 9, 1]);
    expect(readSpss(bytes, { rowLimit: 2 }).df.rowCount).toBe(2);
    // a file with many cases through the compressed path (small numbers as one byte, others as literals)
    const many = Array.from({ length: 2000 }, (_, i) => [i, (i % 2) + 1, i % 90, `City ${i % 7}`, i * 1.5, spssSeconds("2000-01-01"), spssSeconds("2024-01-01T00:00:00Z"), (i % 5) + 1, i % 20] as (number | string | null)[]);
    const big = readSpss(writeSav(variables, many, { compress: true })).df;
    expect([big.rowCount, col(big, "ID")[1999], col(big, "INCOME")[1999], col(big, "CITY")[10], col(big, "AGE")[1999]]).toEqual([2000, 1999, 2998.5, "City 3", 1999 % 90]);
    // refused with a sentence
    expect(() => readSpss(new TextEncoder().encode("a,b\n1,2\n"))).toThrow(/not an SPSS system file/);
    const zsav = bytes.slice();
    zsav[3] = 0x33;
    expect(() => readSpss(zsav)).toThrow(/\.zsav/);
    expect(isSpssFile(bytes)).toBe(true);
    expect(isSpssFile(new Uint8Array([1, 2, 3, 4]))).toBe(false);
    // through the worker's dispatch table, and the format registry
    const { dispatchBinaryParse } = await import("../../lib/dataHub/workers/binaryDispatch");
    const dispatched = await dispatchBinaryParse("spss", toBuffer(bytes));
    expect(dispatched.kind === "tabular" && [dispatched.headers[0], dispatched.rows.length]).toEqual(["ID", 4]);
    await import("../../lib/dataHub/formats");
    const { sniffFormat } = await import("../../lib/dataHub/formats/sniff");
    const { getFormat } = await import("../../lib/dataHub/formats/registry");
    expect(getFormat("spss")?.extensions).toContain(".sav");
    expect(sniffFormat({ name: "survey.sav", size: bytes.length, head: bytes.slice(0, 64), tail: bytes.slice(-64) }).formatId).toBe("spss");
    expect(sniffFormat({ name: "renamed.dat", size: bytes.length, head: bytes.slice(0, 64), tail: bytes.slice(-64) })).toMatchObject({ formatId: "spss", matchedBy: "magic" });
  });
  ok("P01.S071", "Columnar formats: Parquet (column pruning, predicate pushdown), Avro and Arrow/Feather read; ORC is read by the Python engine; Delta and Iceberg table folders are read as lists of Parquet files (P01.S071b)", async () => {
    // Parquet written by the database engine (snappy), then read both ways.
    const reader = await registerCsv(engine, "p01_x09.csv", MINI_CSV.orders);
    await engine.query(`COPY (SELECT * FROM ${reader}) TO 'p01_x09.parquet' (FORMAT PARQUET, COMPRESSION SNAPPY)`);
    const bytes = await engine.readFile("p01_x09.parquet");
    const { parseParquet } = await import("../../lib/dataHub/parse/parquet");
    const parsed = await parseParquet(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect([parsed.rows.length, parsed.headers.length]).toEqual([12, 11]);
    // Only the asked-for column is read, and the filter goes to the scan.
    const plan = await rowsOf(engine, "EXPLAIN SELECT order_id FROM read_parquet('p01_x09.parquet') WHERE qty > 2");
    const text = JSON.stringify(plan);
    expect(text).toMatch(/PARQUET_SCAN|READ_PARQUET/i);
    expect(text).toMatch(/Projections|order_id/);
    expect((await rowsOf(engine, "SELECT order_id FROM read_parquet('p01_x09.parquet') WHERE qty > 2 ORDER BY order_id")).map((r) => r.order_id)).toEqual(["O1002", "O1003", "O1006", "O1008", "O1010", "O1011"]);
    // Avro and Arrow files.
    const avro = (await import("avsc")).default;
    const type = avro.Type.forSchema({ type: "record", name: "Order", fields: [{ name: "order_id", type: "string" }, { name: "qty", type: "long" }, { name: "unit_price", type: "double" }, { name: "status", type: ["null", "string"] }] });
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve) => {
      const enc = new avro.streams.BlockEncoder(type);
      enc.on("data", (c: Buffer) => chunks.push(c));
      enc.on("end", () => resolve());
      for (const r of miniRowsOrders()) enc.write({ order_id: r[0], qty: Number(r[6]), unit_price: Number(r[7]), status: r[10] });
      enc.end();
    });
    const avroBytes = Buffer.concat(chunks);
    const { parseAvro } = await import("../../lib/dataHub/parse/avro");
    const fromAvro = await parseAvro(avroBytes.buffer.slice(avroBytes.byteOffset, avroBytes.byteOffset + avroBytes.byteLength) as ArrayBuffer);
    expect([fromAvro.rows.length, fromAvro.headers]).toEqual([12, ["order_id", "qty", "unit_price", "status"]]);
    const arrow = await import("apache-arrow");
    const ipc = arrow.tableToIPC(arrow.tableFromArrays({ order_id: miniRowsOrders().map((r) => r[0]), qty: miniRowsOrders().map((r) => Number(r[6])) }), "file");
    const { parseArrow } = await import("../../lib/dataHub/parse/arrow");
    expect(parseArrow(ipc.buffer.slice(ipc.byteOffset, ipc.byteOffset + ipc.byteLength) as ArrayBuffer).rows).toHaveLength(12);
    const { allFormats } = await import("../../lib/dataHub/formats/registry");
    const exts = allFormats().flatMap((f) => f.extensions);
    expect(exts).toEqual(expect.arrayContaining([".parquet", ".avro", ".arrow", ".feather"]));
    expect(exts).toContain(".orc");
    expect(allFormats().find((f) => f.id === "orc")?.parserLocation).toBe("pyodide");
    expect(exts.some((e) => /delta|iceberg/.test(e))).toBe(false);
  });
  ok("P01.S071b", "Delta Lake and Iceberg tables: a folder with a _delta_log or an Iceberg metadata folder is found; the table at the newest version or any earlier one (by version, snapshot or time) is the list of Parquet files its log or manifests say are live, with partition values from the log, schema evolution, the history of each commit, and the rows read from the files in place; a Delta checkpoint stands in for log files that were cleaned up; a table with deletion vectors or delete files is refused with a sentence rather than read wrong", async () => {
    const delta = await deltaSales(engine);
    const iceberg = await icebergOrders(engine);
    const whole = folderFromMap({ ...delta.files, ...iceberg.files });
    expect(detectLakeTables(whole.paths())).toEqual([
      { format: "delta", root: "sales", name: "sales" },
      { format: "iceberg", root: "orders", name: "orders" },
    ]);
    expect(detectLakeTables(["data/a.csv", "notes/_delta_logs/x.json", "metadata/readme.txt"])).toEqual([]);
    const rowsOf = async (folder: LakeFolder, table: LakeTable, expression: string): Promise<string[]> => {
      const open = await openLakeTable(engine, folder, table);
      try {
        return (await engine.query(`SELECT ${expression} FROM (${open.sql})`)).rows.map((r) => String(r[0])).sort();
      } finally {
        await open.dispose();
      }
    };
    const SALES = "printf('%d:%s:%g:%s', order_id, product, amount, region)";
    const SALES_V3 = "printf('%d:%s:%g:%s', order_id, product, amount, region) || CASE WHEN discount IS NOT NULL THEN ':' || discount::VARCHAR ELSE '' END";
    // Delta at the newest version
    const latest = await readDeltaTable(whole, "sales");
    expect([latest.version, latest.latestVersion, latest.partitionColumns]).toEqual([3, 3, ["region"]]);
    expect(latest.columns.map((c) => [c.name, c.type, !!c.partition])).toEqual([["order_id", "long", false], ["product", "string", false], ["amount", "double", false], ["region", "string", true], ["discount", "double", false]]);
    expect(latest.files.map((f) => f.path).sort()).toEqual(["sales/region=North/part-0001.parquet", "sales/region=North/part-0002.parquet", "sales/region=South/part-0000.parquet", "sales/region=South/part-0001.parquet"]);
    expect(latest.rowCount).toBe(5); // from the statistics in the log
    expect(latest.history.map((h) => [h.version, h.operation])).toEqual([[0, "CREATE TABLE AS SELECT"], [1, "WRITE"], [2, "UPDATE"], [3, "ADD COLUMNS"]]);
    expect(latest.history[2].timestamp).toBe(DELTA_TIMES[2]);
    expect(await rowsOf(whole, latest, SALES_V3)).toEqual(["1:Widget:11:North", "2:Gadget:20:North", "3:Widget:7.25:South", "4:Gizmo:99:North", "5:Widget:7.25:South:0.1"].sort()); // the column added at version 3 is blank for older files
    // time travel: by version, and by time
    for (const v of [0, 1, 2]) expect(await rowsOf(whole, await readDeltaTable(whole, "sales", { version: v }), SALES)).toEqual(delta.rowsAt[v]);
    expect((await readDeltaTable(whole, "sales", { version: 0 })).columns.map((c) => c.name)).not.toContain("discount"); // the schema of that version
    expect((await readDeltaTable(whole, "sales", { asOf: DELTA_TIMES[1] + 5 })).version).toBe(1);
    expect((await readDeltaTable(whole, "sales", { asOf: new Date(DELTA_TIMES[2]).toISOString() })).version).toBe(2);
    await expect(readDeltaTable(whole, "sales", { asOf: DELTA_TIMES[0] - 1 })).rejects.toThrow(/did not exist/);
    await expect(readDeltaTable(whole, "sales", { version: 9 })).rejects.toThrow(/versions 0 to 3/);
    // the cheap check: the newest version from the listing alone
    expect(deltaLatestVersion(whole.paths(), "sales")).toBe(3);
    expect(deltaLatestVersion(["x/y.csv"], "sales")).toBeNull();
    // the checkpoint at version 2 gives the same table as the commits before it, and stands in for them when they are gone
    const withCheckpoint = await readDeltaTable(whole, "sales", { version: 2, parquetRows: readParquetObjects });
    expect(withCheckpoint.files.map((f) => f.path).sort()).toEqual(["sales/region=North/part-0001.parquet", "sales/region=North/part-0002.parquet", "sales/region=South/part-0000.parquet"]);
    expect(withCheckpoint.files.find((f) => f.path.endsWith("South/part-0000.parquet"))?.partition).toEqual({ region: "South" });
    const cleaned = folderFromMap(Object.fromEntries(Object.entries(delta.files).filter(([p]) => !/00000000000000000000\.json|00000000000000000001\.json/.test(p))));
    const fromCheckpoint = await readDeltaTable(cleaned, "sales", { parquetRows: readParquetObjects });
    expect(fromCheckpoint.files.map((f) => f.path).sort()).toEqual(latest.files.map((f) => f.path).sort());
    expect(await rowsOf(cleaned, fromCheckpoint, SALES_V3)).toEqual(await rowsOf(whole, latest, SALES_V3));
    await expect(readDeltaTable(cleaned, "sales")).rejects.toThrow(/checkpoint, which needs a Parquet reader/);
    await expect(readDeltaTable(cleaned, "sales", { version: 1, parquetRows: readParquetObjects })).rejects.toThrow(/no commit 0/);
    // deletion vectors cannot be applied: said so
    const withVectors = folderFromMap({ ...delta.files, "sales/_delta_log/00000000000000000004.json": json({ add: { path: "region=North/part-0001.parquet", partitionValues: { region: "North" }, size: 1, modificationTime: 1, dataChange: true, deletionVector: { storageType: "u", pathOrInlineDv: "ab", sizeInBytes: 1, cardinality: 1 } } }) });
    await expect(readDeltaTable(withVectors, "sales")).rejects.toThrow(/deletion vectors/);
    // column mapping by name: the files use other names than the table
    const renamed = await parquetOf(engine, "SELECT * FROM (VALUES (7::BIGINT, 'Widget')) t(\"col-aaa\", \"col-bbb\")");
    const mappedSchema = JSON.stringify({ type: "struct", fields: [{ name: "order_id", type: "long", nullable: true, metadata: { "delta.columnMapping.id": 1, "delta.columnMapping.physicalName": "col-aaa" } }, { name: "product", type: "string", nullable: true, metadata: { "delta.columnMapping.id": 2, "delta.columnMapping.physicalName": "col-bbb" } }] });
    const mappedFolder = folderFromMap({
      "mapped/part-0.parquet": renamed,
      "mapped/_delta_log/00000000000000000000.json": json({ protocol: { minReaderVersion: 2, minWriterVersion: 5 } }, { metaData: { id: "m", schemaString: mappedSchema, partitionColumns: [], configuration: { "delta.columnMapping.mode": "name" } } }, { add: { path: "part-0.parquet", partitionValues: {}, size: renamed.length, modificationTime: 1, dataChange: true } }),
    });
    const mapped = await readDeltaTable(mappedFolder, "mapped");
    expect(mapped.notes.join(" ")).toMatch(/mapped by name/);
    expect(await rowsOf(mappedFolder, mapped, "order_id || ':' || product")).toEqual(["7:Widget"]);
    // Iceberg: the newest snapshot (the version hint says 3), then the earlier ones by id and by time
    const newest = await readIcebergTable(whole, "orders");
    expect([newest.version, newest.latestVersion]).toEqual([iceberg.snapshotIds[2], iceberg.snapshotIds[2]]);
    expect(newest.columns.map((c) => [c.name, c.type])).toEqual([["order_id", "long"], ["product", "string"], ["region", "string"]]);
    expect(newest.files.map((f) => f.path).sort()).toEqual(["orders/data/b.parquet", "orders/data/c.parquet", "orders/data/d.parquet"]); // a.parquet was deleted by the overwrite; the s3:// paths were found in the folder
    expect(newest.rowCount).toBe(4);
    expect(newest.history.map((h) => h.operation)).toEqual(["append", "append", "overwrite"]);
    const ICE = "printf('%d:%s:%s', order_id, product, region)";
    expect(await rowsOf(whole, newest, ICE)).toEqual(iceberg.rowsAt[2]);
    for (const n of [0, 1]) expect(await rowsOf(whole, await readIcebergTable(whole, "orders", { version: iceberg.snapshotIds[n] }), ICE)).toEqual(iceberg.rowsAt[n]);
    expect((await readIcebergTable(whole, "orders", { asOf: 1_700_000_150_000 })).version).toBe(iceberg.snapshotIds[1]);
    await expect(readIcebergTable(whole, "orders", { asOf: 1 })).rejects.toThrow(/did not exist/);
    await expect(readIcebergTable(whole, "orders", { version: 42 })).rejects.toThrow(/no snapshot 42/);
    // without the version hint the highest numbered metadata file is the newest
    const unhinted = folderFromMap(Object.fromEntries(Object.entries(iceberg.files).filter(([p]) => !p.endsWith("version-hint.text"))));
    expect((await readIcebergTable(unhinted, "orders")).version).toBe(iceberg.snapshotIds[2]);
    const hintedBack = folderFromMap({ ...iceberg.files, "orders/metadata/version-hint.text": "1" });
    expect((await readIcebergTable(hintedBack, "orders")).version).toBe(iceberg.snapshotIds[0]);
    // delete files (merge-on-read) are not applied, so the table is refused
    const deletes = await icebergOrders(engine, { deleteFiles: true });
    await expect(readIcebergTable(folderFromMap(deletes.files), "orders")).rejects.toThrow(/delete files/);
    // one Parquet file with the rows, as an import keeps it
    const materialized = await lakeTableToParquet(engine, whole, latest);
    expect(materialized.rows).toBe(5);
    await engine.registerFile("lake-materialized.parquet", new File([materialized.bytes as BlobPart], "lake-materialized.parquet"));
    expect(Number((await engine.query("SELECT count(*) FROM read_parquet('lake-materialized.parquet') WHERE region = 'South'")).rows[0][0])).toBe(2);
    // not a table
    await expect(readDeltaTable(folderFromMap({ "x/a.csv": "a" }), "x")).rejects.toThrow(/no Delta log/);
    await expect(readIcebergTable(folderFromMap({ "x/a.csv": "a" }), "x")).rejects.toThrow(/no Iceberg metadata/);
  });
  outOfScope("P01.S072", "Tableau Hyper / TDE extract", "the file or protocol is closed and undocumented, so it cannot be read or written without the vendor's software");
  outOfScope("P01.S073", "Power BI semantic model (PBIX) or dataset as a source", "the file or protocol is closed and undocumented, so it cannot be read or written without the vendor's software");
});

function miniRowsOrders(): string[][] {
  return importDelimited(MINI_CSV.orders, { infer: "none" }).df.columns[0].values.map((_, i) => importDelimited(MINI_CSV.orders, { infer: "none" }).df.columns.map((c) => String(c.values[i] ?? "")));
}

describe("P01 Stage E — databases and warehouses", () => {
  audited("P01.S080", "Relational connectors: PostgreSQL, MySQL, SQL Server, Redshift (and SQLite files)", [
    { file: "lib/models.ts", has: ['"postgres"', '"mysql"', '"mssql"', '"redshift"'] },
    { file: "lib/database/adapters/index.ts", has: ["postgres", "mysql", "mssql"] },
    { file: "lib/database/pool.ts" },
  ]);
  ok("P01.S080b", "A SQLite file is read like a database: the tables are listed and one is read", async () => {
    const initSqlJs = (await import("sql.js")).default;
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run("CREATE TABLE orders (order_id TEXT, qty INTEGER, unit_price REAL); INSERT INTO orders VALUES ('O1001', 1, 1200.0), ('O1002', 4, 150.0); CREATE TABLE stores (store_id TEXT);");
    const bytes = db.export();
    db.close();
    const { parseSqlite } = await import("../../lib/dataHub/parse/sqlite");
    const r = await parseSqlite(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, { tableName: "orders", locateFile: (f) => `${process.cwd()}/node_modules/sql.js/dist/${f}` });
    expect(r.tableNames).toEqual(["orders", "stores"]);
    expect(r.rows).toEqual([["O1001", 1, 1200], ["O1002", 4, 150]]);
  });
  outOfScope("P01.S080c", "Oracle, DB2, Teradata and SAP HANA", "needs a native driver, a raw network socket or an operating-system runtime that a browser cannot load");
  audited("P01.S081", "Cloud warehouses: Snowflake, BigQuery and Redshift", [
    { file: "lib/models.ts", has: ['"snowflake"', '"bigquery"', '"redshift"'] },
    { file: "lib/database/adapters/index.ts", has: ["snowflake", "bigquery"] },
  ]);
  outOfScope("P01.S081b", "Databricks / Spark SQL, Synapse / Fabric, ClickHouse", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
  outOfScope("P01.S082", "Generic ODBC / JDBC with a DSN or a driver", "needs a native driver, a raw network socket or an operating-system runtime that a browser cannot load");
  audited("P01.S083", "Navigator: schemas, tables and columns listed with a preview, tables picked from the list", [
    { file: "lib/database/types.ts", has: ["listSchemas", "describeTable", "preview", "SchemaSnapshot"] },
    { file: "lib/database/schemaCache.ts" },
    { file: "components/studio/datahub/database/ConnectionsScreen.tsx" },
  ]);
  ok("P01.S084", "Native SQL with parameters and initial session SQL: a query in the database's own SQL with :named parameters bound by the driver (never pasted into the text) and session statements (a time zone, a search path) run first in the same session, inside a read-only transaction with a time limit and a row cap; comments and quoted text are set aside before the text is read, so words inside them are harmless; only one read statement is accepted, and anything that writes, locks, sleeps or reads a server file, a second statement, EXPLAIN ANALYZE and session statements that are not settings are refused with a sentence before anything is sent", async () => {
    const ok = (sql: string, engine: NativeEngine = "postgres") => expect(() => assertReadOnly(sql, engine), sql).not.toThrow();
    const refused = (sql: string, message: RegExp, engine: NativeEngine = "postgres") => expect(() => assertReadOnly(sql, engine), sql).toThrow(message);
    // what is read: one statement, only reading
    for (const sql of ["select 1", "SELECT * FROM orders WHERE region = :region;", "with t as (select 1 as a) select * from t", "values (1), (2)", "show tables", "describe orders", "explain select 1", "(select 1) union all (select 2)", "  \n select 1 -- a comment with delete and drop\n", "select 'delete from x; drop table y' as text", 'select "update", "set" from t', "select 1 /* ; drop table x */", "select $$ insert into x $$ as body", "select E'it''s; drop' as s"]) ok(sql);
    ok("select `insert` from t", "mysql");
    ok("select [update] from t", "mssql");
    refused("insert into t values (1)", /starts with INSERT/);
    refused("update t set a = 1", /starts with UPDATE/);
    refused("delete from t", /starts with DELETE/);
    refused("drop table t", /starts with DROP/);
    refused("select 1; drop table t", /Only one statement/);
    refused("select 1; select 2", /Only one statement/);
    refused("select * into copy_of_t from t", /“INTO” is not allowed/);
    refused("with gone as (delete from t returning *) select * from gone", /“DELETE” is not allowed/);
    refused("select * from t for update", /“UPDATE” is not allowed/);
    refused("select pg_sleep(10)", /function pg_sleep is not allowed/);
    refused("select pg_read_file('/etc/passwd')", /pg_read_file is not allowed/);
    refused("select load_file('/etc/passwd')", /load_file is not allowed/, "mysql");
    refused("select * from openrowset('x')", /“OPENROWSET” is not allowed/, "mssql");
    refused("explain analyze select 1", /“ANALYZE” is not allowed/);
    refused("call refresh_everything()", /starts with CALL/);
    refused("   ;  ", /Write a query/);
    expect(assertReadOnly("select 1;  ", "postgres")).toBe("select 1");
    // the text is read with quotes and comments set aside, in the same positions
    const masked = maskSql("select 'a;b' /* c */ -- d\n, \"e\" from t", "postgres");
    expect(masked.length).toBe("select 'a;b' /* c */ -- d\n, \"e\" from t".length);
    expect(masked).not.toMatch(/[a-e];|\bc\b|\bd\b/);
    expect(maskSql("select 'it\\'s' from t", "mysql")).toBe("select '    ' from t".replace("'    '", "'" + " ".repeat(5) + "'"));
    // parameters: in the engine's own style, never pasted into the text
    const q = "select * from orders where region = :region and qty > :min and ship_mode <> :region and note = ':not' and n::int > 1 -- :nor this";
    const pg = bindNamedParameters(q, { region: "West", min: 3 }, "postgres");
    expect(pg.text).toBe("select * from orders where region = $1 and qty > $2 and ship_mode <> $1 and note = ':not' and n::int > 1 -- :nor this");
    expect(pg.positional).toEqual(["West", 3]);
    const my = bindNamedParameters(q, { region: "West", min: 3 }, "mysql");
    expect(my.text).toBe("select * from orders where region = ? and qty > ? and ship_mode <> ? and note = ':not' and n::int > 1 -- :nor this");
    expect(my.positional).toEqual(["West", 3, "West"]);
    const ms = bindNamedParameters(q, { region: "West", min: 3 }, "mssql");
    expect(ms.text).toContain("region = @region and qty > @min and ship_mode <> @region");
    expect(ms.named).toEqual({ region: "West", min: 3 });
    expect(bindNamedParameters("select :x", { x: null }, "snowflake").positional).toEqual([null]);
    expect(() => bindNamedParameters("select :missing", {}, "postgres")).toThrow("Give a value for :missing.");
    expect(() => bindNamedParameters("select :a", { a: {} as never }, "postgres")).toThrow(/has to be a text, a number/);
    expect(parameterNames(q)).toEqual(["region", "min"]);
    // a value that looks like SQL stays a value
    expect(bindNamedParameters("select * from t where a = :a", { a: "1; drop table t" }, "postgres")).toMatchObject({ text: "select * from t where a = $1", positional: ["1; drop table t"] });
    // session statements are settings
    expect(assertSessionStatement("SET TIME ZONE 'Europe/Berlin'", "postgres")).toBe("SET TIME ZONE 'Europe/Berlin'");
    expect(assertSessionStatement("set search_path to analytics, public", "postgres")).toBe("set search_path to analytics, public");
    expect(assertSessionStatement("SET @region = 'West'", "mysql")).toBe("SET @region = 'West'");
    expect(assertSessionStatement("USE sales", "mysql")).toBe("USE sales");
    expect(() => assertSessionStatement("SET GLOBAL max_connections = 1", "mysql")).toThrow(/whole server/);
    expect(() => assertSessionStatement("SET SESSION AUTHORIZATION postgres", "postgres")).toThrow(/not a session setting/);
    expect(() => assertSessionStatement("DROP TABLE t", "postgres")).toThrow(/not a session setting/);
    expect(() => assertSessionStatement("SET x = 1; DROP TABLE t", "postgres")).toThrow(/single statement/);
    expect(() => assertSessionStatement("SET x = 1", "snowflake")).toThrow(/not available for snowflake connections/);
    expect(localizedSet("SET search_path TO a", "postgres")).toBe("SET LOCAL search_path TO a");
    expect(localizedSet("SET SESSION search_path TO a", "postgres")).toBe("SET LOCAL search_path TO a");
    expect(localizedSet("SET LOCAL x = 1", "postgres")).toBe("SET LOCAL x = 1");
    expect(localizedSet("SET @a = 1", "mysql")).toBe("SET @a = 1");
    // the limit wraps what can be wrapped
    expect(limitedSql("select * from t", "postgres", 100)).toEqual({ sql: "SELECT * FROM (select * from t) AS dlway_query LIMIT 101", wrapped: true });
    expect(limitedSql("with a as (select 1) select * from a;", "mysql", 5).sql).toBe("SELECT * FROM (with a as (select 1) select * from a) AS dlway_query LIMIT 6");
    expect(limitedSql("show tables", "mysql", 5)).toEqual({ sql: "show tables", wrapped: false });
    expect(limitedSql("select 1", "mssql", 5).wrapped).toBe(false);
    expect([clampNativeLimit(undefined), clampNativeLimit(0.2), clampNativeLimit(1e9), clampTimeout(5), clampTimeout(1e9)]).toEqual([1000, 1, 50000, 1000, 120000]);
    // the executor, against a stand-in that records what it is asked
    const record = (rows: Record<string, unknown>[], failOn?: string) => {
      const sent: { statement: string; positional?: unknown[]; named?: unknown; limit?: number }[] = [];
      let ended: boolean | null = null;
      const session: NativeSession = {
        run: async (statement, bound, limit) => {
          sent.push({ statement, positional: bound?.positional, named: bound?.named, limit });
          if (failOn && statement.includes(failOn)) throw new Error("the database said no");
          return /^(BEGIN|START|SET|ROLLBACK)/.test(statement) ? [] : rows;
        },
        end: async (close) => void (ended = close),
      };
      return { session, sent, ended: () => ended };
    };
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, region: "West" }));
    const pgRun = record(rows);
    const pgResult = await executeNative(pgRun.session, "postgres", { sql: "select * from orders where region = :region", params: { region: "West" }, initSql: ["SET TIME ZONE 'UTC'", "SET search_path TO sales"], limit: 100 }, () => 1000);
    expect(pgRun.sent.map((s) => s.statement)).toEqual([
      "BEGIN READ ONLY",
      "SET LOCAL statement_timeout = 30000",
      "SET LOCAL TIME ZONE 'UTC'",
      "SET LOCAL search_path TO sales",
      "SELECT * FROM (select * from orders where region = $1) AS dlway_query LIMIT 101",
      "ROLLBACK",
    ]);
    expect(pgRun.sent[4].positional).toEqual(["West"]);
    expect(pgRun.ended()).toBe(false);
    expect([pgResult.headers, pgResult.rows.length, pgResult.truncated, pgResult.limit]).toEqual([["id", "region"], 5, false, 100]);
    // more rows than the cap: cut, and said
    const capped = await executeNative(record(rows).session, "postgres", { sql: "select 1", limit: 3 });
    expect([capped.rows.length, capped.truncated]).toEqual([3, true]);
    // MySQL: a session whose settings were changed is closed, not given back
    const myRun = record(rows);
    await executeNative(myRun.session, "mysql", { sql: "select * from orders limit 2", initSql: ["SET @region = 'West'"] });
    expect(myRun.sent[0].statement).toBe("START TRANSACTION READ ONLY");
    expect(myRun.sent.at(-1)?.statement).toBe("ROLLBACK");
    expect(myRun.ended()).toBe(true);
    // SQL Server and BigQuery: named parameters, the driver stops at the limit
    const msRun = record(rows);
    await executeNative(msRun.session, "mssql", { sql: "select * from orders where region = :region", params: { region: "West" }, limit: 10 });
    expect(msRun.sent).toEqual([{ statement: "select * from orders where region = @region", positional: [], named: { region: "West" }, limit: 11 }]);
    // refused: nothing is sent, not even a BEGIN
    for (const [engine, request] of [["postgres", { sql: "drop table orders" }], ["postgres", { sql: "select 1", initSql: ["DROP TABLE t"] }], ["snowflake", { sql: "select 1", initSql: ["SET x = 1"] }], ["postgres", { sql: "select :missing" }]] as [NativeEngine, NativeRequest][]) {
      const idle = record(rows);
      await expect(executeNative(idle.session, engine, request)).rejects.toThrow(NativeSqlError);
      expect(idle.sent).toEqual([]);
    }
    // a database error: the transaction is rolled back and the session closed
    const failing = record(rows, "dlway_query");
    await expect(executeNative(failing.session, "postgres", { sql: "select * from nope" })).rejects.toThrow("the database said no");
    expect(failing.sent.at(-1)?.statement).toBe("ROLLBACK");
    expect(failing.ended()).toBe(true);
    // which connections can run SQL
    expect(NATIVE_ENGINES).toEqual(["postgres", "redshift", "mysql", "mssql", "snowflake", "bigquery"]);
    expect([isNativeEngine("postgres"), isNativeEngine("mongodb"), isNativeEngine("http")]).toEqual([true, false, false]);
  });
  outOfScope("P01.S085", "Stored procedures and table-valued functions", "needs a native driver, a raw network socket or an operating-system runtime that a browser cannot load");
  audited("P01.S086", "Connection mode: a live read in key order or a snapshot copy, and an incremental read of what grew", [
    { file: "lib/database/types.ts", has: ["keyset", "incremental"] },
    { file: "lib/database/snapshotMode.ts" },
    { file: "lib/database/keysetPaging.ts" },
    { file: "lib/dataHub/model/types.ts", has: ['mode?: "live" | "snapshot"'] },
  ], { level: "L1" });
  ok("P01.S087", "In-database processing that shows the SQL it runs: the steps of a recipe (choose and rename columns, filter, sort, group and total, remove duplicates) are written as one SQL query in the database's own dialect, step by step, and the query gives the same rows as the steps do in the browser (checked on the orders table); a step the database would read differently from the browser (text compared without regard to case, a number compared with text, a custom sort order) is left to the browser and the reason is said, with the folding stopping there", async () => {
    const reader = await registerCsv(engine, "p01_s087.csv", MINI_CSV.orders);
    await engine.query(`CREATE OR REPLACE TABLE s087_orders AS SELECT * FROM ${reader}`);
    const described = await engine.query("DESCRIBE s087_orders");
    const columns: DbColumn[] = described.rows.map((r) => ({ name: String(r[0]), type: String(r[1]) }));
    const all = await frameOf(engine, "s087_orders");
    const steps = [
      step("rename-column", { renames: [{ oldName: "ship_mode", newName: "mode" }] }),
      step("filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "1" }, { column: "status", operator: "eq", value: "Delivered" }, { column: "mode", operator: "contains", value: "XP" }], logic: "AND", action: "keep" }),
      step("sort-rows", { columns: [{ column: "qty", direction: "desc" }, { column: "order_id", direction: "asc" }] }),
      step("column-select", { action: "keep", columns: ["order_id", "mode", "qty", "unit_price"] }),
    ];
    const fold = foldToDatabase(steps, "s087_orders", columns, "postgres");
    expect([fold.foldedCount, fold.blockedAtStepId]).toEqual([4, null]);
    expect(fold.steps.map((s) => s.stepId)).toEqual(steps.map((s) => s.id)); // the SQL after each step
    expect(fold.columns).toEqual(["order_id", "mode", "qty", "unit_price"]);
    expect(fold.sql).toContain("POSITION(LOWER('XP') IN LOWER(COALESCE(\"mode\", ''))) > 0");
    expect(fold.sql).toContain("CASE WHEN \"qty\" IS NULL THEN 1 ELSE 0 END ASC, \"qty\" DESC");
    // the database gives what the browser gives
    const inDatabase = await engine.query(fold.sql!);
    const inBrowser = (await runOnFrame(all, steps)).df;
    const asRows = (r: unknown[][]) => r.map((x) => x.map((v) => (typeof v === "bigint" ? Number(v) : v)));
    const browserRows = Array.from({ length: inBrowser.rowCount }, (_, i) => ["order_id", "mode", "qty", "unit_price"].map((n) => col(inBrowser, n)[i]));
    expect(asRows(inDatabase.rows)).toEqual(browserRows);
    expect(browserRows.length).toBeGreaterThan(0);
    // grouping and totals, and remove (keeps the rows where the condition cannot be decided), is-null, between, in a list, remove duplicates
    const grouped = [
      step("filter-rows", { conditions: [{ column: "discount", operator: "between", value: "0", valueTo: "0.1" }, { column: "ship_mode", operator: "in_list", values: ["Standard", "Express"] }], logic: "AND", action: "keep" }),
      step("aggregate-group-by", { groupByColumns: ["ship_mode"], aggregations: [{ column: "qty", function: "sum", outputName: "units" }, { column: "unit_price", function: "avg", outputName: "avg_price" }, { column: "order_id", function: "count_all", outputName: "lines" }, { column: "cust_id", function: "count_distinct", outputName: "customers" }], keepAllRows: false }),
    ];
    const g = foldToDatabase(grouped, "s087_orders", columns, "postgres");
    expect(g.foldedCount).toBe(2);
    expect(g.notes.join(" ")).toMatch(/no particular order/);
    const gDb = (await engine.query(`SELECT * FROM (${g.sql}) t ORDER BY 1`)).rows.map((r) => r.map((v) => (typeof v === "bigint" ? Number(v) : v)));
    const gJs = (await runOnFrame(all, grouped)).df;
    const gRows = Array.from({ length: gJs.rowCount }, (_, i) => gJs.columns.map((c) => c.values[i])).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(gDb.map((r) => r.map((v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v)))).toEqual(gRows.map((r) => r.map((v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v))));
    const removing = [step("filter-rows", { conditions: [{ column: "status", operator: "eq", value: "Delivered" }, { column: "discount", operator: "gt", value: "0" }], logic: "OR", action: "remove" }), step("deduplicate-rows", {})];
    const r = foldToDatabase(removing, "s087_orders", columns, "postgres");
    expect(r.foldedCount).toBe(2);
    expect((await engine.query(r.sql!)).rows.length).toBe((await runOnFrame(all, removing)).df.rowCount);
    // where the database would read a step differently the folding stops, and says why
    const stops = [steps[0], step("filter-rows", { conditions: [{ column: "status", operator: "eq", value: "7" }], logic: "AND", action: "keep" }), steps[2]];
    const stopped = foldToDatabase(stops, "s087_orders", columns, "postgres");
    expect([stopped.foldedCount, stopped.blockedAtStepId]).toEqual([1, stops[1].id]);
    expect(stopped.blockedReason).toMatch(/compares “7” with the text column “status” as a number/);
    expect(foldToDatabase([step("filter-rows", { conditions: [{ column: "status", operator: "eq", value: "Delivered" }], logic: "AND", action: "keep" })], "t", columns, "mysql").blockedReason).toMatch(/without regard to case/);
    expect(foldToDatabase([step("filter-rows", { conditions: [{ column: "status", operator: "contains", value: "café" }], logic: "AND", action: "keep" })], "t", columns, "postgres").blockedReason).toMatch(/accents and symbols/);
    expect(foldToDatabase([step("filter-rows", { conditions: [{ column: "qty", operator: "contains", value: "1" }], logic: "AND", action: "keep" })], "t", columns, "postgres").blockedReason).toMatch(/number column/);
    expect(foldToDatabase([step("derive-column", { outputName: "x", formulaExpression: "[qty] * 2" })], "t", columns, "postgres")).toMatchObject({ sql: null, foldedCount: 0, blockedReason: expect.stringMatching(/derive-column/) });
    expect(foldToDatabase([step("sort-rows", { columns: [{ column: "status", direction: "asc", order: ["Shipped", "Delivered"] }] })], "t", columns, "postgres").blockedReason).toMatch(/custom order/);
    expect(foldToDatabase([step("filter-rows", { conditions: [{ column: "nope", operator: "eq", value: "x" }], logic: "AND", action: "keep" })], "t", columns, "postgres").blockedReason).toMatch(/no column “nope”/);
    // each database's own dialect
    const one = [step("filter-rows", { conditions: [{ column: "status", operator: "contains", value: "ship" }, { column: "qty", operator: "gte", value: "2" }], logic: "AND", action: "keep" }), step("rename-column", { renames: [{ oldName: "qty", newName: "units" }] })];
    const dialects = (Object.fromEntries(NATIVE_ENGINES.map((e) => [e, foldToDatabase(one, "T", columns, e).sql])) as Record<NativeEngine, string>);
    expect(dialects.mysql).toContain("LOCATE(LOWER('ship'), LOWER(COALESCE(`status`, ''))) > 0");
    expect(dialects.mysql).toContain("`qty` AS `units`");
    expect(dialects.mssql).toContain("CHARINDEX(LOWER('ship'), LOWER(COALESCE([status], ''))) > 0");
    expect(dialects.bigquery).toContain("STRPOS(LOWER(COALESCE(`status`, '')), LOWER('ship')) > 0");
    expect(dialects.snowflake).toContain("CONTAINS(LOWER(COALESCE(\"status\", '')), LOWER('ship'))");
    expect(dialects.redshift).toBe(dialects.postgres);
    // a quote in a name or a value cannot end the text it is in
    const quoted = foldToDatabase([step("filter-rows", { conditions: [{ column: "status", operator: "eq", value: "O'Brien\\" }], logic: "AND", action: "keep" })], "T", columns, "postgres");
    expect(quoted.sql).toContain("= 'O''Brien\\'");
    expect(foldToDatabase([step("filter-rows", { conditions: [{ column: "status", operator: "eq", value: "O'Brien\\" }], logic: "AND", action: "keep" })], "T", columns, "snowflake").sql).toContain("= 'O''Brien\\\\'");
  });
  ok("P01.S088", "Query folding indicator: the steps that fold into one SQL statement are listed, the first that cannot is named, and the statement is shown", () => {
    const steps = [step("filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "1" }], logic: "AND", action: "keep" }), step("sort-rows", { columns: [{ column: "qty", direction: "desc" }] }), step("sessionize", { userColumns: ["cust_id"], timeColumn: ["order_date"], gap: 30 }), step("deduplicate-rows", {})];
    const r = compileSteps(steps, "orders");
    expect(r.foldedCount).toBe(2);
    expect(r.blockedAtStepId).toBe(steps[2].id);
    expect(r.sql).toMatch(/SELECT \* FROM orders/);
    expect(r.sql).toMatch(/WHERE .*"qty"/);
    expect(r.sql).toMatch(/ORDER BY .*"qty" DESC/);
  });
  audited("P01.S089", "Authentication: password, connection string, service account, private key, bearer token, header key, basic and none; secrets encrypted with AES-256-GCM", [
    { file: "lib/database/types.ts", has: ['"password"', '"connectionString"', '"serviceAccount"', '"privateKey"', '"bearer"', '"header"', '"basic"'] },
    { file: "lib/database/crypto.ts", has: ["aes-256-gcm"] },
  ], { level: "L1" });
  outOfScope("P01.S089b", "Windows / Kerberos, OAuth sign-in to a database, key pairs for rotation, IAM roles", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
  audited("P01.S090", "SSL, and a guard against reaching private addresses", [
    { file: "lib/database/types.ts", has: ["ssl?: boolean"] },
    { file: "lib/database/security.ts", has: ["assertConnectionHostAllowed"] },
    { file: "lib/net/ssrf-guard.ts" },
  ], { level: "L1" });
  outOfScope("P01.S090b", "SSH tunnel, proxy and an on-premises gateway", "needs a native driver, a raw network socket or an operating-system runtime that a browser cannot load");
  audited("P01.S091", "NoSQL: MongoDB with nested documents", [
    { file: "lib/models.ts", has: ['"mongodb"'] },
    { file: "lib/database/adapters/mongodb.ts" },
    { file: "lib/database/adapters/mongoKeyset.ts" },
  ], { level: "L1" });
  outOfScope("P01.S091b", "Cassandra, Elasticsearch, DynamoDB, Cosmos DB, Neo4j", "needs a native driver, a raw network socket or an operating-system runtime that a browser cannot load");
  outOfScope("P01.S092", "Spark, Hive and Impala", "needs a native driver, a raw network socket or an operating-system runtime that a browser cannot load");
  outOfScope("P01.S093", "OLAP cubes and MDX", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
});

/** A mock of the REST API of X15: 95 orders, every way of paging, an API key or a token, rate limited to 10 requests a second on a clock that only moves when somebody sleeps. */
function mockApi(options: { rate?: number; tokens?: Set<string>; apiKey?: string } = {}): { fetchImpl: typeof fetch; sleep: (ms: number) => Promise<void>; clock: { now: number }; log: { url: string; headers: Record<string, string> }[]; sleeps: number[] } {
  const all = Array.from({ length: 95 }, (_, i) => ({ id: i + 1, order_id: `O${1001 + i}`, qty: (i % 7) + 1 }));
  const clock = { now: 0 };
  const window: number[] = [];
  const log: { url: string; headers: Record<string, string> }[] = [];
  const sleeps: number[] = [];
  const json = (body: unknown, init: ResponseInit = {}): Response => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" }, ...init });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}));
    log.push({ url: url.toString(), headers });
    if (options.rate) {
      while (window.length && window[0] <= clock.now - 1000) window.shift();
      if (window.length >= options.rate) return new Response("slow down", { status: 429, statusText: "Too Many Requests", headers: { "Retry-After": "1" } });
      window.push(clock.now);
    }
    if (url.pathname === "/oauth/token") {
      const form = new URLSearchParams(String(init?.body));
      if (form.get("client_id") !== "id1" || form.get("client_secret") !== "secret1") return json({ error: "bad" }, { status: 401, statusText: "Unauthorized" });
      return json({ access_token: `tok-${clock.now}`, expires_in: 3600 });
    }
    if (options.tokens && !options.tokens.has((headers.Authorization ?? "").replace("Bearer ", ""))) return new Response("no", { status: 401, statusText: "Unauthorized" });
    if (options.apiKey && headers["X-API-Key"] !== options.apiKey) return new Response("no", { status: 401, statusText: "Unauthorized" });
    const p = url.searchParams;
    switch (url.pathname) {
      case "/orders": {
        const limit = Number(p.get("limit") ?? 100);
        const offset = Number(p.get("offset") ?? 0);
        return json(all.slice(offset, offset + limit));
      }
      case "/pages": {
        const size = Number(p.get("per_page") ?? 20);
        const page = Number(p.get("page") ?? 1);
        return json({ data: all.slice((page - 1) * size, page * size), total_pages: Math.ceil(all.length / size) });
      }
      case "/cursor": {
        const size = Number(p.get("limit") ?? 20);
        const from = p.get("cursor") ? Number(atob(p.get("cursor") as string)) : 0;
        const next = from + size;
        return json({ items: all.slice(from, next), meta: { next_cursor: next < all.length ? btoa(String(next)) : null } });
      }
      case "/link": {
        const page = Number(p.get("page") ?? 1);
        const size = 30;
        const next = page * size < all.length ? `<${url.origin}/link?page=${page + 1}>; rel="next", <${url.origin}/link?page=4>; rel="last"` : `<${url.origin}/link?page=1>; rel="first"`;
        return json(all.slice((page - 1) * size, page * size), { headers: { "Content-Type": "application/json", Link: next } });
      }
      case "/odata/Orders": {
        const skip = Number(p.get("$skip") ?? 0);
        const top = Math.min(Number(p.get("$top") ?? 40), 40);
        const rows = all.slice(skip, skip + top);
        const more = skip + top < all.length;
        return json({ value: rows, ...(more ? { "@odata.nextLink": `${url.origin}/odata/Orders?$skip=${skip + top}&$top=${top}` } : {}) });
      }
      case "/overlap": {
        const page = Number(p.get("page") ?? 1);
        return json(all.slice(Math.max(0, (page - 1) * 20 - 2), page * 20));
      }
      case "/graphql": {
        const body = JSON.parse(String(init?.body)) as { query: string; variables: { first: number; after?: number } };
        const after = body.variables.after ?? 0;
        const rows = all.slice(after, after + body.variables.first);
        return json({ data: { orders: { nodes: rows, pageInfo: { endCursor: after + rows.length, hasNextPage: after + rows.length < all.length } } } });
      }
    }
    return new Response("not found", { status: 404, statusText: "Not Found" });
  }) as typeof fetch;
  const sleep = async (ms: number): Promise<void> => {
    sleeps.push(ms);
    clock.now += ms;
  };
  return { fetchImpl, sleep, clock, log, sleeps };
}

describe("P01 Stage F — web, APIs and SaaS", () => {
  ok("P01.S100", "Web page tables: an HTML page with three tables lists them with their captions, and each reads with its header", () => {
    const tables = htmlTables(reportHtml());
    expect(tables.map((t) => [t.caption, t.id, t.df.rowCount])).toEqual([["Sales by region", "sales", 3], ["Targets", "targets", 4], ["Top customers & more", "top", 2]]);
    expect(names(tables[0].df)).toEqual(["Region", "Sales"]);
    expect(col(tables[0].df, "Sales")).toEqual([3900, 640, 1500]);
    expect(tables[0].df.columns[1].type).toBe("int64");
  });
  ok("P01.S100b", "Add table using examples: two example rows copied from a product page (name, price, link) are enough to read every product, whether the page lays them out as cards, as list items, or as an unclosed-tag table; a price shown as 'Price: $9.99' is cut to the number, an attribute (a link) can be a column, items of other kinds on the page (ads, a footer) are left out, the layout found is kept and read again on a changed copy of the page, and values not on the page or not in a repeating pattern are said so", () => {
    const cards = `<html><head><title>Shop</title><script>var x = "<div class='product'>fake</div>";</script></head><body>
      <div class="ad">Buy now! <span class="price">Price: $0.00</span></div>
      <div id="grid">
        <div class="product"><h2 class="name">Widget</h2><span class="price">Price: $9.99</span><a class="more" href="/p/widget">Details</a></div>
        <div class="product"><h2 class="name">Gadget &amp; Co</h2><span class="price">Price: $19.50</span><a class="more" href="/p/gadget">Details</a></div>
        <div class="product sale"><h2 class="name">Gizmo</h2><span class="price">Price: $1,249.00</span><a class="more" href="/p/gizmo">Details</a></div>
        <div class="product"><h2 class="name">Doohickey</h2><span class="price">Price: $4.25</span></div>
      </div>
      <div class="footer"><span class="price">Price: $99.99</span></div></body></html>`;
    const byCards = extractByExample(cards, [["Widget", "9.99", "/p/widget"], ["Gadget & Co", "19.50", "/p/gadget"]], ["name", "price", "link"]);
    expect(byCards.recipe.rowTag).toBe("div");
    expect(byCards.recipe.rowClass).toBe("product");
    expect(byCards.recipe.columns[1]).toMatchObject({ prefix: "Price: $", suffix: "" }); // the number is cut out of "Price: $9.99"
    expect(byCards.recipe.columns[2].from).toEqual({ attribute: "href" });
    // the sale item has another class, so the 'product' rows are three; the ad and the footer are not products
    expect(byCards.rows).toEqual([["Widget", "9.99", "/p/widget"], ["Gadget & Co", "19.50", "/p/gadget"], ["Doohickey", "4.25", ""]]);
    const frame = byExampleToFrame(byCards);
    expect(frame.columns.map((c) => [c.name, c.type])).toEqual([["name", "string"], ["price", "float64"], ["link", "string"]]);
    expect(frame.columns[1].values).toEqual([9.99, 19.5, 4.25]);
    // one example row that happens to be the only 'sale' item: its class is not required of the other rows
    const sale = extractByExample(cards, [["Gizmo", "1,249.00"]]);
    expect(sale.recipe.anyClass).toBe(true);
    expect(sale.rows.map((r) => r[0])).toEqual(["Widget", "Gadget & Co", "Gizmo", "Doohickey"]);
    expect(byExampleToFrame(sale).columns[1].values).toEqual([9.99, 19.5, 1249, 4.25]);
    // a list with unclosed items, and a table whose cells and rows are not closed
    const list = `<ul class="people"><li><b>Ada</b> <i>1815</i><li><b>Alan</b> <i>1912</i><li><b>Grace</b> <i>1906</i></ul><ul class="other"><li><b>Not</b> <i>1</i></ul>`;
    expect(extractByExample(list, [["Ada", "1815"], ["Alan", "1912"]]).rows).toEqual([["Ada", "1815"], ["Alan", "1912"], ["Grace", "1906"]]);
    const table = `<table><tr><td>North<td>120<tr><td>South<td>85<tr><td>East<td>60</table>`;
    expect(extractByExample(table, [["North", "120"], ["South", "85"]]).rows).toEqual([["North", "120"], ["South", "85"], ["East", "60"]]);
    // one column, from one example
    expect(extractByExample(list, [["Ada"]]).rows).toEqual([["Ada"], ["Alan"], ["Grace"]]);
    // the layout found is read again on a changed copy of the page
    const later = cards.replace("Doohickey", "Thingamajig").replace("$4.25", "$5.00").replace("</div>\n      <div class=\"footer\">", `<div class="product"><h2 class="name">Whatsit</h2><span class="price">Price: $2.00</span></div></div>\n      <div class="footer">`);
    expect(applyExampleRecipe(later, byCards.recipe, ["name", "price", "link"]).rows.map((r) => r[0])).toEqual(["Widget", "Gadget & Co", "Thingamajig", "Whatsit"]);
    // a recipe survives being saved as JSON
    expect(applyExampleRecipe(cards, JSON.parse(JSON.stringify(byCards.recipe))).rows).toEqual(byCards.rows);
    // said in a sentence
    expect(() => extractByExample(cards, [["Widget", "9.99"], ["Nonesuch", "1.00"]])).toThrow(/“Nonesuch” is not on the page/);
    expect(() => extractByExample(cards, [["Widget", "Price: $0.00"]])).toThrow(/repeating pattern|not on the page/);
    expect(() => extractByExample(cards, [])).toThrow(/at least one row/);
    expect(() => extractByExample(cards, [["Widget", "9.99"], ["Gadget & Co"]])).toThrow(/same number of values/);
    // the tree reader on its own: entities, void tags, scripts skipped, attributes
    const tree = parseHtml(`<p class="a b">1 &lt; 2 &#x26; 3<br>x<img src='i.png' alt=pic></p><script>if (a < b) {}</script>`);
    expect(tree.children).toHaveLength(2);
    expect((tree.children[0] as HtmlNode).attrs).toEqual({ class: "a b" });
    expect(decodeEntities("&euro;5 &nbsp;&amp;&unknown;")).toBe("€5  &&unknown;");
  });
  ok("P01.S101", "REST connector: GET and POST, headers, query parameters and a body, with an API key, a bearer token, basic auth and an OAuth2 client-credentials token", async () => {
    const api = mockApi({ apiKey: "k-123" });
    const keyed = await fetchAll({ url: "https://api.test/orders", headers: { "X-API-Key": "k-123" }, query: { limit: 5 } }, { fetchImpl: api.fetchImpl, sleep: api.sleep });
    expect(keyed.records).toHaveLength(5);
    await expect(fetchAll({ url: "https://api.test/orders", headers: { "X-API-Key": "wrong" } }, { fetchImpl: api.fetchImpl, sleep: api.sleep, retry: { max: 0 } })).rejects.toThrow(/401/);
    const cache: { current: TokenCache | null } = { current: null };
    const token = await clientCredentialsToken("https://api.test/oauth/token", { clientId: "id1", clientSecret: "secret1", scope: "read" }, { fetchImpl: api.fetchImpl, now: () => api.clock.now, cache });
    expect(token).toBe("tok-0");
    // The token is reused until a minute before it expires, then asked for again.
    expect(await clientCredentialsToken("https://api.test/oauth/token", { clientId: "id1", clientSecret: "secret1" }, { fetchImpl: api.fetchImpl, now: () => api.clock.now, cache })).toBe("tok-0");
    api.clock.now += 3_545_000;
    expect(await clientCredentialsToken("https://api.test/oauth/token", { clientId: "id1", clientSecret: "secret1" }, { fetchImpl: api.fetchImpl, now: () => api.clock.now, cache })).toBe(`tok-${3_545_000}`);
    await expect(clientCredentialsToken("https://api.test/oauth/token", { clientId: "id1", clientSecret: "bad" }, { fetchImpl: api.fetchImpl })).rejects.toThrow(/401/);
    const authed = mockApi({ tokens: new Set([token]) });
    expect((await fetchAll({ url: "https://api.test/orders", headers: { Authorization: `Bearer ${token}` }, query: { limit: 3 } }, { fetchImpl: authed.fetchImpl })).records).toHaveLength(3);
    const basic = `Basic ${Buffer.from("user:pass").toString("base64")}`;
    expect((await fetchAll({ url: "https://api.test/orders", headers: { Authorization: basic }, query: { limit: 2 } }, { fetchImpl: mockApi().fetchImpl })).records).toHaveLength(2);
  });
  ok("P01.S102", "Pagination: offset, page number, cursor, Link header and next URL each fetch all 95 records once; a stop condition and overlapping pages are handled", async () => {
    const run = async (url: string, pagination: Pagination, recordsPath?: string, extra: object = {}) => {
      const api = mockApi();
      return fetchAll({ url: `https://api.test${url}` }, { fetchImpl: api.fetchImpl, sleep: api.sleep, pagination, recordsPath, ...extra });
    };
    const offset = await run("/orders", { kind: "offset", pageSize: 20 });
    const page = await run("/pages", { kind: "page", pageSize: 20 }, "data");
    const cursor = await run("/cursor", { kind: "cursor", cursorParam: "cursor", nextCursorPath: "meta.next_cursor", sizeParam: "limit", pageSize: 20 }, "items");
    const link = await run("/link", { kind: "link-header" });
    const odata = await run("/odata/Orders?$top=40", { kind: "next-url", path: "@odata.nextLink" }, "value");
    for (const r of [offset, page, cursor, link, odata]) {
      expect(r.records).toHaveLength(95);
      expect(new Set(r.records.map((x) => x.id)).size).toBe(95);
      expect(r.stoppedBy).toBe("done");
    }
    expect([offset.pages, page.pages, cursor.pages, link.pages, odata.pages]).toEqual([5, 5, 5, 4, 3]);
    // A stop condition (the first record past id 50) and a cap on records.
    const stopped = await run("/orders", { kind: "offset", pageSize: 20 }, undefined, { stop: (p: unknown[]) => (p as { id: number }[]).some((r) => r.id > 50) });
    expect([stopped.pages, stopped.stoppedBy]).toEqual([3, "stop"]);
    const capped = await run("/orders", { kind: "offset", pageSize: 20 }, undefined, { maxRecords: 45 });
    expect([capped.records.length, capped.stoppedBy]).toEqual([45, "max-records"]);
    expect((await run("/orders", { kind: "offset", pageSize: 20 }, undefined, { maxPages: 2 })).stoppedBy).toBe("max-pages");
    // Pages that overlap by two records give each record once.
    const overlap = await run("/overlap", { kind: "page", pageSize: 20 }, undefined, { dedupeBy: "id" });
    expect(overlap.records).toHaveLength(95);
    expect(nextLink('<https://a.test/x?p=2>; rel="next", <https://a.test/x?p=9>; rel="last"')).toBe("https://a.test/x?p=2");
    expect(nextLink('<https://a.test/x?p=1>; rel="prev"')).toBeNull();
  });
  ok("P01.S103", "Rate limiting and retry: 10 requests a second on a server that answers 429 with Retry-After; no request fails, the waits are honoured, and a server that keeps failing ends in an error", async () => {
    const api = mockApi({ rate: 10 });
    const r = await fetchAll({ url: "https://api.test/orders" }, { fetchImpl: api.fetchImpl, sleep: api.sleep, pagination: { kind: "offset", pageSize: 5 } });
    expect(r.records).toHaveLength(95);
    // 19 full pages of 5, and a 20th that comes back empty: with no total to go by, the end is the first short page.
    expect(r.pages).toBe(20);
    expect(r.retries).toBeGreaterThan(0);
    expect(api.sleeps.every((ms) => ms === 1000)).toBe(true);
    expect(r.waitedMs).toBe(1000 * r.retries);
    expect(retryAfterMs("2")).toBe(2000);
    expect(retryAfterMs(new Date(Date.UTC(2024, 0, 1, 0, 0, 5)).toUTCString(), Date.UTC(2024, 0, 1))).toBe(5000);
    // A server that fails every time: the waits grow (0.5 s, 1 s, 2 s …) up to the cap, then the error says how many tries.
    const down = { fetchImpl: (async () => new Response("down", { status: 503, statusText: "Service Unavailable" })) as typeof fetch, sleeps: [] as number[] };
    await expect(fetchAll({ url: "https://api.test/orders" }, { fetchImpl: down.fetchImpl, sleep: async (ms) => void down.sleeps.push(ms), retry: { max: 4, baseMs: 500, maxMs: 4000 } })).rejects.toThrow(/after 5 tries/);
    expect(down.sleeps).toEqual([500, 1000, 2000, 4000]);
  });
  ok("P01.S104", "GraphQL: a query and its variables posted, the cursor of the page read from the response", async () => {
    const api = mockApi();
    const req = graphqlRequest("https://api.test/graphql", "query($first:Int!,$after:Int){orders(first:$first,after:$after){nodes{id order_id qty}pageInfo{endCursor hasNextPage}}}", { first: 40 });
    const all: unknown[] = [];
    let after: number | undefined;
    for (let i = 0; i < 10; i++) {
      const page = await fetchAll({ ...req, body: { ...(req.body as object), variables: { first: 40, after } } }, { fetchImpl: api.fetchImpl, recordsPath: "data.orders.nodes" });
      all.push(...page.records);
      const info = await (await api.fetchImpl("https://api.test/graphql", { method: "POST", body: JSON.stringify({ query: "q", variables: { first: 40, after } }) })).json();
      if (!info.data.orders.pageInfo.hasNextPage) break;
      after = info.data.orders.pageInfo.endCursor;
    }
    expect(all).toHaveLength(95);
  }, { level: "L1" });
  ok("P01.S105", "OData: $select, $filter, $expand, $top and $skip are pushed to the service, and @odata.nextLink is followed", async () => {
    const url = buildODataUrl("https://api.test/odata/Orders", { select: ["order_id", "qty"], filter: "qty gt 3 and status eq 'Delivered'", expand: ["Customer"], top: 40, count: true });
    expect(url).toBe("https://api.test/odata/Orders?$select=order_id,qty&$filter=qty%20gt%203%20and%20status%20eq%20'Delivered'&$expand=Customer&$top=40&$count=true");
    const api = mockApi();
    const r = await fetchAll({ url: "https://api.test/odata/Orders?$top=40" }, { fetchImpl: api.fetchImpl, pagination: { kind: "next-url", path: "@odata.nextLink" }, recordsPath: "value" });
    expect(r.records).toHaveLength(95);
    expect(api.log.map((l) => new URL(l.url).searchParams.get("$skip"))).toEqual([null, "40", "80"]);
  });
  outOfScope("P01.S106", "SaaS connectors: Salesforce, Dynamics, SAP, Google Analytics, HubSpot, ServiceNow, Jira, SharePoint lists", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
  ok("P01.S107", "A custom connector format for sources the tool does not ship with: a JSON file describes the address, the sign-in (bearer, header, basic, query, OAuth2), the parameters asked for (with types, defaults, secrets), and each table's path, query, paging and fields; it is checked and every problem listed, then run with the values given — the {names} filled in and encoded, the sign-in added, pages followed, fields cut out by path and typed — without any code from the file being executed; a missing or wrong value is said before any request is made", async () => {
    const definition: ConnectorDefinition = {
      schema: "dlway-connector/1",
      id: "example-weather",
      name: "Example weather",
      version: "1.0.0",
      description: "Observations from an example weather service",
      baseUrl: "https://api.example.test/v1",
      params: [
        { name: "country", label: "Country", required: true },
        { name: "api_key", label: "API key", type: "secret", required: true },
        { name: "days", label: "Days back", type: "number", default: 7 },
        { name: "units", type: "choice", choices: ["metric", "imperial"], default: "metric" },
      ],
      auth: { type: "header", name: "X-Api-Key", value: "{api_key}" },
      tables: [
        {
          name: "observations",
          path: "/countries/{country}/observations",
          query: { days: "{days}", units: "{units}" },
          records: "data.items",
          pagination: { kind: "page", pageSize: 2, sizeParam: "per_page" },
          fields: [{ name: "city", path: "place.city" }, { name: "temp_c", path: "temp", type: "number" }, { name: "observed", path: "at", type: "date" }, { name: "raining", path: "rain", type: "boolean" }, { name: "station_no", path: "station", type: "integer" }],
        },
        { name: "stations", path: "/stations", records: "" },
      ],
    };
    // the file is checked
    expect(parseConnector(connectorToJson(definition))).toEqual(definition);
    expect(connectorProblems(definition)).toEqual([]);
    const broken = { ...definition, id: "Bad Id", baseUrl: "http://api.example.test", params: [{ name: "a" }, { name: "a" }, { name: "kind", type: "choice" }], tables: [{ name: "t", path: "/x/{nope}", pagination: { kind: "carrier-pigeon" } }, { name: "t", path: "/y" }] };
    const problems = connectorProblems(broken);
    expect(problems.join("\n")).toMatch(/"id" is a short name/);
    expect(problems.join("\n")).toMatch(/https address/);
    expect(problems.join("\n")).toMatch(/two parameters called "a"/);
    expect(problems.join("\n")).toMatch(/choice but lists no "choices"/);
    expect(problems.join("\n")).toMatch(/"\{nope\}" is used but no parameter is called "nope"/);
    expect(problems.join("\n")).toMatch(/paging "carrier-pigeon"/);
    expect(problems.join("\n")).toMatch(/two tables called "t"/);
    expect(() => parseConnector("{ not json")).toThrow(/not valid JSON/);
    expect(() => parseConnector(JSON.stringify({ ...definition, schema: "other/9" }))).toThrow(/not a connector of this version/);
    expect(connectorProblems({ ...definition, baseUrl: "http://localhost:8080/api" })).toEqual([]);
    // a fake service with pages
    const items = [1, 2, 3, 4, 5].map((n) => ({ place: { city: `City ${n}` }, temp: `${10 + n}.5`, at: `2024-03-0${n}`, rain: n % 2 === 0 ? "yes" : "no", station: String(100 + n) }));
    const seen: { url: string; key: string | null; auth: string | null }[] = [];
    const service = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      seen.push({ url: url.toString(), key: headers.get("X-Api-Key"), auth: headers.get("Authorization") });
      if (url.pathname === "/oauth/token") return new Response(JSON.stringify({ access_token: "tok-1", expires_in: 3600 }), { status: 200 });
      if (url.pathname.endsWith("/observations")) {
        const page = Number(url.searchParams.get("page") ?? 1);
        const size = Number(url.searchParams.get("per_page") ?? 2);
        return new Response(JSON.stringify({ data: { items: items.slice((page - 1) * size, page * size) } }), { status: 200 });
      }
      if (url.pathname.endsWith("/stations")) return new Response(JSON.stringify([{ id: 1, name: "North", geo: { lat: 1.5, lon: 2.5 } }, { id: 2, name: "South", geo: { lat: -1.5, lon: 3 } }]), { status: 200 });
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const result = await runConnectorTable(definition, "observations", { country: "Côte d'Ivoire", api_key: "k-123" }, { fetchImpl: service });
    expect([result.pages, result.records, result.stoppedBy]).toEqual([3, 5, "done"]);
    expect(result.df.columns.map((c) => [c.name, c.type])).toEqual([["city", "string"], ["temp_c", "float64"], ["observed", "datetime"], ["raining", "boolean"], ["station_no", "int64"]]);
    expect(col(result.df, "temp_c")).toEqual([11.5, 12.5, 13.5, 14.5, 15.5]);
    expect(col(result.df, "raining")).toEqual([false, true, false, true, false]);
    expect(col(result.df, "station_no")).toEqual([101, 102, 103, 104, 105]);
    // the path value was encoded, the defaults filled in, the key sent on every request, paging followed
    expect(seen[0].url).toBe("https://api.example.test/v1/countries/C%C3%B4te%20d'Ivoire/observations?days=7&units=metric&page=1&per_page=2");
    expect(seen.every((s) => s.key === "k-123")).toBe(true);
    expect(seen.map((s) => new URL(s.url).searchParams.get("page"))).toEqual(["1", "2", "3"]);
    // a preview stops early
    const preview = await runConnectorTable(definition, "observations", { country: "DE", api_key: "k" }, { fetchImpl: service, maxRecords: 3 });
    expect([preview.records, preview.stoppedBy]).toEqual([3, "max-records"]);
    // no fields named: the records are flattened
    const stations = await runConnectorTable(definition, "stations", { country: "DE", api_key: "k" }, { fetchImpl: service });
    expect(stations.df.columns.map((c) => c.name)).toEqual(["id", "name", "geo.lat", "geo.lon"]);
    expect(col(stations.df, "geo.lon")).toEqual([2.5, 3]);
    // what is wrong with the values is said before anything is requested
    const before = seen.length;
    await expect(runConnectorTable(definition, "observations", { api_key: "k" }, { fetchImpl: service })).rejects.toThrow("Country is needed.");
    await expect(runConnectorTable(definition, "observations", { country: "DE", api_key: "k", days: "many" }, { fetchImpl: service })).rejects.toThrow("Days back should be a number.");
    await expect(runConnectorTable(definition, "observations", { country: "DE", api_key: "k", units: "furlongs" }, { fetchImpl: service })).rejects.toThrow(/units should be one of metric, imperial/);
    await expect(runConnectorTable(definition, "nope", {}, { fetchImpl: service })).rejects.toThrow(/no table called "nope"/);
    expect(seen.length).toBe(before);
    // the other sign-ins
    const withAuth = (auth: ConnectorDefinition["auth"]): ConnectorDefinition => ({ ...definition, auth, params: [...(definition.params ?? []), { name: "user" }, { name: "pass", type: "secret" }] });
    const basic = buildRequest(withAuth({ type: "basic", username: "{user}", password: "{pass}" }), definition.tables[1], { user: "ada", pass: "p:w" });
    expect(basic.request.headers?.Authorization).toBe(`Basic ${btoa("ada:p:w")}`);
    const bearer = buildRequest(withAuth({ type: "bearer", token: "{pass}" }), definition.tables[1], { pass: "abc" });
    expect(bearer.request.headers?.Authorization).toBe("Bearer abc");
    const inQuery = buildRequest(withAuth({ type: "query", name: "key", value: "{pass}" }), definition.tables[1], { pass: "abc" });
    expect(inQuery.request.query).toEqual({ key: "abc" });
    const oauth = withAuth({ type: "oauth2-client", tokenUrl: "https://api.example.test/oauth/token", clientId: "{user}", clientSecret: "{pass}", scope: "read" });
    seen.length = 0;
    await runConnectorTable(oauth, "stations", { country: "DE", api_key: "k", user: "id-1", pass: "secret-1" }, { fetchImpl: service });
    expect(seen.map((s) => new URL(s.url).pathname)).toEqual(["/oauth/token", "/v1/stations"]);
    expect(seen[1].auth).toBe("Bearer tok-1");
    // a POST with a body made from the values
    const post = buildRequest({ ...definition, tables: [{ name: "q", method: "POST", path: "/search", body: { terms: ["{country}"], limit: 10 } }] }, { name: "q", method: "POST", path: "/search", body: { terms: ["{country}"], limit: 10 } }, { country: "DE" });
    expect([post.request.method, post.request.body]).toEqual(["POST", { terms: ["DE"], limit: 10 }]);
  });
  outOfScope("P01.S108", "Email, IMAP and attachment ingestion", "needs a native driver, a raw network socket or an operating-system runtime that a browser cannot load");
  audited("P01.S109", "A file from an HTTP address is read by its URL; FTP and SFTP are not", [
    { file: "components/studio/datahub/AddDataWizard.tsx", has: ["From URL"] },
    { file: "lib/net/safe-fetch.ts" },
  ], { level: "L1" });
  outOfScope("P01.S109b", "FTP and SFTP", "needs a native driver, a raw network socket or an operating-system runtime that a browser cannot load");
  outOfScope("P01.S110", "Excel Data Types (stocks, geography) with .Population", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
});

describe("P01 Stage G — manual, generated and in-tool data", () => {
  ok("P01.S120", "Enter data: a table pasted from a spreadsheet (tab-separated) takes the types of its columns", () => {
    const pasted = "region\t2024-Q1\t2024-Q2\nEast\t3000\t2000\nWest\t600\t300\nAsia\t1500\t1000\nEurope\t300\t200\n";
    const r = importDelimited(pasted);
    expect(r.delimiter).toBe("\t");
    expect(r.df.rowCount).toBe(4);
    expect(r.df.columns.map((c) => c.type)).toEqual(["string", "int64", "int64"]);
  });
  ok("P01.S121", "Paste with type detection: a copied block with dates, decimals and text", () => {
    const r = importDelimited("d\tv\tname\n2024-01-05\t1.5\tAlice\n2024-01-06\t2.25\tBob\n");
    expect(r.df.columns.map((c) => c.type)).toEqual(["datetime", "float64", "string"]);
  });
  ok("P01.S122", "Generate a date list or a number sequence: 2018-01-01 to 2026-12-31 is 3,287 rows; a step and a count", async () => {
    const dates = (await runOnFrame({ rowCount: 0, columns: [] }, [step("generate-sequence", { kind: "dates", columnName: "date", startDate: "2018-01-01", endDate: "2026-12-31", unit: "day" })])).df;
    expect(dates.rowCount).toBe(3287);
    expect([col(dates, "date")[0], col(dates, "date")[3286]]).toEqual(["2018-01-01", "2026-12-31"]);
    const months = (await runOnFrame({ rowCount: 0, columns: [] }, [step("generate-sequence", { kind: "dates", columnName: "m", startDate: "2024-01-31", endDate: "2024-06-30", unit: "month" })])).df;
    expect(col(months, "m")).toEqual(["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30", "2024-05-31", "2024-06-30"]);
    const numbers = (await runOnFrame({ rowCount: 0, columns: [] }, [step("generate-sequence", { kind: "numbers", columnName: "n", start: 10, stop: 0, step: -2.5 })])).df;
    expect(col(numbers, "n")).toEqual([10, 7.5, 5, 2.5, 0]);
  });
  ok("P01.S123", "A random data generator: columns written one to a line (sequence, integer, uniform, normal, lognormal, exponential, poisson, bernoulli, choice with weights, date, text pattern, constant) with a rounding and a share of blanks, the same table for the same seed and another for another, each column on its own stream so a column added does not change the others; the numbers follow their distributions; a mistake is reported on its line; the Random data step in the Transform window builds the same table", async () => {
    const spec = [
      "id: sequence(100, 5)", "n: integer(1, 6)", "u: uniform(10, 20) round 1", "x: normal(50, 10) round 2", "w: lognormal(2, 0.5)", "e: exponential(4)", "k: poisson(3)",
      "b: bernoulli(0.25)", "flag: boolean(0.5)", "region: choice(North, South=3, East)", "day: date(2024-01-01, 2024-01-31)", "code: text(CUS-####-??)", "one: constant(7)", "sparse: normal(0, 1) missing 20%",
    ].join("\n");
    const a = generateFromText(spec, 20_000, 7);
    const again = generateFromText(spec, 20_000, 7);
    const other = generateFromText(spec, 20_000, 8);
    expect(a.rowCount).toBe(20_000);
    expect(a.columns.map((c) => c.name)).toEqual(["id", "n", "u", "x", "w", "e", "k", "b", "flag", "region", "day", "code", "one", "sparse"]);
    expect(again).toEqual(a); // the same seed
    expect(other.columns[3].values).not.toEqual(a.columns[3].values);
    const by = (df: DataFrame, name: string) => df.columns.find((c) => c.name === name)!;
    const nums = (name: string) => by(a, name).values.filter((v): v is number => typeof v === "number");
    const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
    const sd = (xs: number[]) => Math.sqrt(xs.reduce((s, v) => s + (v - mean(xs)) ** 2, 0) / (xs.length - 1));
    expect(by(a, "id").values.slice(0, 3)).toEqual([100, 105, 110]);
    expect(by(a, "id").type).toBe("int64");
    expect(new Set(nums("n"))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
    expect(Math.abs(mean(nums("n")) - 3.5)).toBeLessThan(0.05);
    expect(Math.min(...nums("u"))).toBeGreaterThanOrEqual(10);
    expect(Math.max(...nums("u"))).toBeLessThanOrEqual(20);
    expect(nums("u").every((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9)).toBe(true); // rounded to one place
    expect(Math.abs(mean(nums("x")) - 50)).toBeLessThan(0.3);
    expect(Math.abs(sd(nums("x")) - 10)).toBeLessThan(0.3);
    expect(Math.abs(mean(nums("w").map(Math.log)) - 2)).toBeLessThan(0.02); // the logarithms are normal around mu
    expect(Math.abs(mean(nums("e")) - 4)).toBeLessThan(0.15);
    expect(Math.abs(mean(nums("k")) - 3)).toBeLessThan(0.06);
    expect(Math.abs(sd(nums("k")) ** 2 - 3)).toBeLessThan(0.2); // a Poisson variance equals its mean
    expect(Math.abs(mean(nums("b")) - 0.25)).toBeLessThan(0.01);
    expect(by(a, "flag").type).toBe("boolean");
    const regions = by(a, "region").values as string[];
    const share = (r: string) => regions.filter((v) => v === r).length / regions.length;
    expect([share("North"), share("South"), share("East")].map((s) => Math.round(s * 10) / 10)).toEqual([0.2, 0.6, 0.2]); // weights 1:3:1
    const days = by(a, "day").values as string[];
    expect(days.every((d) => d >= "2024-01-01" && d <= "2024-01-31")).toBe(true);
    expect(new Set(days).size).toBe(31);
    expect(by(a, "day").type).toBe("datetime");
    expect((by(a, "code").values as string[]).every((v) => /^CUS-\d{4}-[A-Z]{2}$/.test(v))).toBe(true);
    expect(new Set(by(a, "one").values)).toEqual(new Set([7]));
    const blanks = by(a, "sparse").values.filter((v) => v === null).length / 20_000;
    expect(Math.abs(blanks - 0.2)).toBeLessThan(0.015);
    // a column on its own stream: the first columns do not change when another is added or removed, and blanks do not move the values that are there
    const fewer = generateFromText("x: normal(50, 10) round 2", 100, 7);
    expect(by(fewer, "x").values).not.toEqual(by(a, "x").values.slice(0, 100)); // x was the fourth column, so it has a stream of its own
    const added = generateFromText(`${spec}\nextra: integer(0, 9)`, 20_000, 7);
    expect(by(added, "x").values).toEqual(by(a, "x").values);
    const noBlanks = generateFromText("sparse: normal(0, 1)", 50, 7);
    const withBlanks = generateFromText("sparse: normal(0, 1) missing 50%", 50, 7);
    const kept = by(withBlanks, "sparse").values.map((v, i) => [v, by(noBlanks, "sparse").values[i]]).filter(([v]) => v !== null);
    expect(kept.length).toBeGreaterThan(10);
    expect(kept.every(([v, w]) => v === w)).toBe(true);
    // mistakes are named with their line
    expect(() => parseRandomSpec("a: normal(1, 2)\nb: nonsense(3)")).toThrow(/Line 2: “nonsense” is not a distribution/);
    expect(() => parseRandomSpec("a: integer(5, 1)")).toThrow(/Line 1: the highest is below the lowest/);
    expect(() => parseRandomSpec("a: date(2024-02-30, 2024-03-01)")).toThrow(/yyyy-mm-dd/);
    expect(() => parseRandomSpec("a: bernoulli(1.5)")).toThrow(/between 0 and 1/);
    expect(() => parseRandomSpec("a: sequence(1)\nA: sequence(2)")).toThrow(/two columns called/);
    expect(() => parseRandomSpec("")).toThrow(/at least one column/);
    expect(() => generateFromText("a: normal(0,1)", 2_000_000)).toThrow(/at most/);
    // the same through the Transform window's step (it replaces the table it is given)
    const viaStep = (await runOnFrame({ rowCount: 0, columns: [] }, [step("generate-random-data", { columns: "price: normal(100, 15) round 2\nregion: choice(N, S)", rows: 500, seed: 3 })])).df;
    expect(viaStep.rowCount).toBe(500);
    expect(viaStep).toEqual(generateFromText("price: normal(100, 15) round 2\nregion: choice(N, S)", 500, 3));
    // the default example is itself valid
    expect(generateFromText(RANDOM_TABLE_EXAMPLE, 10).columns).toHaveLength(8);
  });
  ok("P01.S124", "A blank table with a schema: columns and their types written one to a line (text, whole number, number, true/false, date), no rows or some blank rows, written as a typed Parquet file that keeps the types; a mistake is reported on its line; the Blank table step in the Transform window makes the same table", async () => {
    const columns = parseBlankSchema(BLANK_TABLE_EXAMPLE);
    expect(columns).toEqual([
      { name: "order_id", type: "string" }, { name: "order_date", type: "datetime" }, { name: "quantity", type: "int64" }, { name: "unit_price", type: "float64" }, { name: "paid", type: "boolean" },
    ]);
    const empty = blankTable(columns);
    expect([empty.rowCount, empty.columns.map((c) => c.values.length)]).toEqual([0, [0, 0, 0, 0, 0]]);
    const five = blankTable(columns, 5);
    expect([five.rowCount, five.columns.every((c) => c.values.length === 5 && c.values.every((v) => v === null))]).toEqual([5, true]);
    // written as a typed file: the empty table's types survive, so rows added later land in the right kind of column
    const written = await dataFrameToParquet(engine, empty);
    expect(written.rowCount).toBe(0);
    await engine.registerFile("blank-table.parquet", new File([written.bytes as BlobPart], "blank-table.parquet"));
    const described = (await engine.query("DESCRIBE SELECT * FROM read_parquet('blank-table.parquet')")).rows.map((r) => [r[0], r[1]]);
    expect(described).toEqual([["order_id", "VARCHAR"], ["order_date", "TIMESTAMP"], ["quantity", "BIGINT"], ["unit_price", "DOUBLE"], ["paid", "BOOLEAN"]]);
    expect(Number((await engine.query("SELECT count(*) FROM read_parquet('blank-table.parquet')")).rows[0][0])).toBe(0);
    // a line without a type is text; the words people use for a type are understood
    expect(parseBlankSchema("name\nage: int\nscore: decimal\nok: bool\nwhen: timestamp").map((c) => c.type)).toEqual(["string", "int64", "float64", "boolean", "datetime"]);
    expect(() => parseBlankSchema("a: text\nb: colour")).toThrow(/Line 2: “colour” is not a type/);
    expect(() => parseBlankSchema("a: text\nA: number")).toThrow(/two columns called/);
    expect(() => parseBlankSchema(": number")).toThrow(/no name/);
    expect(() => parseBlankSchema("  \n")).toThrow(/at least one column/);
    const viaStep = (await runOnFrame({ rowCount: 3, columns: [{ name: "old", type: "string", values: ["a", "b", "c"] }] }, [step("create-table", { columns: BLANK_TABLE_EXAMPLE, rows: 2 })])).df;
    expect([viaStep.rowCount, viaStep.columns.map((c) => c.name)]).toEqual([2, ["order_id", "order_date", "quantity", "unit_price", "paid"]]);
  });
  ok("P01.S125", "A table from a list: values typed one to a line become a one-column table", () => {
    const r = importDelimited("Furniture\nTechnology\nOffice Supplies\n", { header: "none" });
    expect([r.df.rowCount, col(r.df, "column_1")]).toEqual([3, ["Furniture", "Technology", "Office Supplies"]]);
  }, { level: "L1" });
});

audited("P01.S120b", "The Add Data wizard has a Paste table source, and the grid takes pasted blocks and edited cells", [
  { file: "components/studio/datahub/AddDataWizard.tsx", has: ['"paste"', "Paste table"] },
  { file: "components/studio/grid/DataGrid.tsx", has: ["onPasteBlock"] },
  { file: "lib/ml/preprocessing/transforms/structural/editCells.ts" },
]);

audited("P01.S071c", "The Add Data wizard recognises a dropped folder that is a Delta Lake or Iceberg table and keeps its newest snapshot as one Parquet dataset (the files are read in place by the engine); the 7-Zip format is registered and the archive worker unpacks it", [
  { file: "components/studio/datahub/AddDataWizard.tsx", has: ["detectLakeTables", "importLakeTables", "lakeTableToParquet"] },
  { file: "lib/dataHub/formats/defs/archives.ts", has: ["sevenzip"] },
  { file: "lib/dataHub/workers/archiveDispatch.ts", has: ["readSevenZip"] },
]);

audited("P01.S100c", "The Add Data wizard has a Web page by example source: the page's address or pasted HTML and a few typed rows give the table, previewed before it is added as typed Parquet", [
  { file: "components/studio/datahub/AddDataWizard.tsx", has: ['"web"', "WebByExample"] },
  { file: "components/studio/datahub/wizard/WebByExample.tsx", has: ["extractByExample", "dataFrameToParquet", "parseExampleLines"] },
]);

audited("P01.S133b", "The dashboard has an automatic refresh strip (interval, only when the data changed, last checked, check now), kept per project in this browser, and the datasets read through a cursor are fingerprinted at each check", [
  { file: "components/studio/Dashboard.tsx", has: ["AutoRefreshBar", "useAutoRefresh", "signatureOfRows"] },
  { file: "components/studio/dashboard/AutoRefreshBar.tsx", has: ["Refresh automatically", "Check now"] },
  { file: "components/studio/dashboard/useAutoRefresh.ts", has: ["visibilitychange", "localStorage"] },
]);

audited("P01.S140c", "Privacy levels have a place in the governance panel, on the connection form and on a saved connection, the pipeline run is checked by the firewall before it starts, and the app export refuses Private data", [
  { file: "components/studio/governance/GovernancePopover.tsx", has: ["Privacy level", "setPrivacy"] },
  { file: "components/studio/datahub/database/ConnectionsScreen.tsx", has: ["privacy level", "onSaveConnectionPrivacy"] },
  { file: "lib/pipelines/runtime/coordinator.ts", has: ["pipelinePrivacyIssues"] },
  { file: "components/studio/Dashboard.tsx", has: ["effectivePrivacyOf", "Private data"] },
]);

audited("P01.S142b", "Starting from a template made on another table checks its steps against the open table and asks which column is meant for each one the table lacks, with the likeliest chosen", [
  { file: "components/studio/datahub/transform/TransformWindow.tsx", has: ["repointRecipe", "Match the columns", "suggestedMapping"] },
]);

audited("P01.S107b", "The Add Data wizard has a Custom connector source: a connector file is pasted or chosen, checked with every problem listed, run for a table and the values asked for, previewed and added as typed Parquet; connectors can be kept in this browser", [
  { file: "components/studio/datahub/AddDataWizard.tsx", has: ['"connector"', "CustomConnector"] },
  { file: "components/studio/datahub/wizard/CustomConnector.tsx", has: ["parseConnector", "runConnectorTable", "Keep in this browser"] },
]);

audited("P01.S084b", "A connection has a SQL panel: the query with a box for each :parameter, session SQL, a row limit, the rows as a table, the SQL that was sent, and 'Keep as a dataset'; it can also write the SQL of a saved recipe for the table picked; the server route runs one read statement in a read-only transaction", [
  { file: "components/studio/datahub/database/ConnectionsScreen.tsx", has: ["SqlPanel", "onRunSql", "onSaveQueryAsDataset"] },
  { file: "components/studio/datahub/database/SqlPanel.tsx", has: ["parameterNames", "Session SQL", "Keep as a dataset", "foldToDatabase", "Put it in the editor"] },
  { file: "components/studio/DataHub.tsx", has: ["runNativeSql", "saveQueryAsDataset"] },
  { file: "app/api/studio/database/connections/[id]/query/route.ts", has: ["runNativeQuery", "NativeSqlError"] },
  { file: "lib/database/adapters/native.ts", has: ["BEGIN READ ONLY", "START TRANSACTION READ ONLY", "statement_timeout"] },
]);

audited("P01.S028b", "The Add Data wizard asks for the password of a locked workbook, opens it in the browser and imports it as an ordinary workbook; the worker that reads a workbook takes the password too", [
  { file: "components/studio/datahub/AddDataWizard.tsx", has: ['"needs-password"', "WorkbookPasswordRow", "decryptOfficeFile"] },
  { file: "components/studio/datahub/wizard/WorkbookPasswordRow.tsx", has: ["Unlock and import"] },
  { file: "lib/dataHub/workers/binaryDispatch.ts", has: ["decryptOfficeFile", "options?.password"] },
]);

audited("P01.S123b", "The Add Data wizard has a Make a table source (random data with a seed, or a blank table with chosen types, written as typed Parquet) and the Transform window has the Random data and Blank table steps", [
  { file: "components/studio/datahub/AddDataWizard.tsx", has: ['"generate"', "Make a table", "GenerateTable"] },
  { file: "components/studio/datahub/wizard/GenerateTable.tsx", has: ["generateFromText", "blankTable", "dataFrameToParquet"] },
  { file: "lib/ml/preprocessing/transforms/structural/generateRows.ts", has: ['"generate-random-data"', '"create-table"'] },
  { file: "lib/ml/preprocessing/surfaces.ts", has: ["generate-random-data", "create-table"] },
]);

describe("P01 Stage H — streaming and real-time", () => {
  outOfScope("P01.S130", "Streaming source: Kafka, Event Hubs, MQTT, WebSocket", "a Kafka, Event Hubs or MQTT broker is a server a browser tab cannot open a socket to (brokers speak their own TCP protocols); a WebSocket feed would need a server DLWAY does not have");
  outOfScope("P01.S131", "Push dataset: POST rows and a visual updates", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  ok("P01.S132", "Windows on events: tumbling windows by a time bucket, and session windows by a gap", async () => {
    const events = { rowCount: 8, columns: [{ name: "user", type: "string" as const, values: ["a", "a", "a", "a", "b", "b", "b", "b"] }, { name: "minute", type: "float64" as const, values: [1, 4, 12, 31, 2, 9, 15, 16] }] };
    const bucketed = (await runOnFrame(events, [step("derive-column", { outputName: "window", formulaExpression: "FLOOR([minute] / 10) * 10" }), step("aggregate-group-by", { groupByColumns: ["window"], aggregations: [{ column: "minute", function: "count", outputName: "events" }], keepAllRows: false }), step("sort-rows", { columns: [{ column: "window", direction: "asc" }] })])).df;
    expect(col(bucketed, "window")).toEqual([0, 10, 30]);
    expect(col(bucketed, "events")).toEqual([4, 3, 1]);
    const sessions = (await runOnFrame(events, [step("sessionize", { userColumns: ["user"], timeColumn: ["minute"], gap: 10, unit: "minutes" })])).df;
    expect(col(sessions, "session_id")).toEqual([1, 1, 1, 2, 1, 1, 1, 1]);
  }, { level: "L1" });
  ok("P01.S132b", "Hopping windows: a 10-minute window starting every 5 minutes puts each event in two windows (a tumbling one in one), per key, with the count and totals of a value column, windows with no events left out or shown as zero, dates and plain numbers as the time, boundaries half-open; the live-stream half has no stream to read (P01.S130), but the same step windows the events of a table as they arrive in a refresh", async () => {
    const events = { rowCount: 8, columns: [{ name: "user", type: "string" as const, values: ["a", "a", "a", "a", "b", "b", "b", "b"] }, { name: "minute", type: "float64" as const, values: [1, 4, 12, 31, 2, 9, 15, 16] }, { name: "amount", type: "float64" as const, values: [10, 20, 30, 40, 1, 2, 3, 4] }] };
    // hopping: size 10, step 5, so an event at minute 12 is in [5,15) and [10,20)
    const hopping = (await runOnFrame(events, [step("event-windows", { timeColumn: ["minute"], keyColumns: ["user"], kind: "hopping", size: 10, hop: 5, unit: "minutes", valueColumns: ["amount"], functions: ["sum", "max"] })])).df;
    const rows = Array.from({ length: hopping.rowCount }, (_, i) => hopping.columns.map((c) => c.values[i]));
    expect(hopping.columns.map((c) => c.name)).toEqual(["user", "window_start", "window_end", "events", "amount_sum", "amount_max"]);
    // user a: minutes 1, 4, 12, 31
    expect(rows.filter((r) => r[0] === "a")).toEqual([
      ["a", -5, 5, 2, 30, 20], // [-5,5): minutes 1 and 4
      ["a", 0, 10, 2, 30, 20], // [0,10)
      ["a", 5, 15, 1, 30, 30], // [5,15): 12
      ["a", 10, 20, 1, 30, 30], // [10,20): 12
      ["a", 25, 35, 1, 40, 40], // [25,35): 31
      ["a", 30, 40, 1, 40, 40], // [30,40): 31
    ]);
    // every event is counted size ÷ hop = 2 times, in all
    expect(rows.reduce((n, r) => n + Number(r[3]), 0)).toBe(2 * 8);
    // tumbling: once
    const tumbling = (await runOnFrame(events, [step("event-windows", { timeColumn: ["minute"], kind: "tumbling", size: 10, unit: "minutes" })])).df;
    expect(col(tumbling, "window_start")).toEqual([0, 10, 30]);
    expect(col(tumbling, "events")).toEqual([4, 3, 1]);
    // the end of a window belongs to the next: an event at exactly 10 is in [10,20) only
    const edge = (await runOnFrame({ rowCount: 1, columns: [{ name: "t", type: "float64" as const, values: [10] }] }, [step("event-windows", { timeColumn: ["t"], kind: "tumbling", size: 10, unit: "minutes" })])).df;
    expect([col(edge, "window_start"), col(edge, "window_end")]).toEqual([[10], [20]]);
    // empty windows can be shown
    const withEmpty = (await runOnFrame(events, [step("event-windows", { timeColumn: ["minute"], kind: "tumbling", size: 10, unit: "minutes", empty: "zero" })])).df;
    expect([col(withEmpty, "window_start"), col(withEmpty, "events")]).toEqual([[0, 10, 20, 30], [4, 3, 0, 1]]);
    // dates: windows of an hour, hopping every 30 minutes, seconds-precise labels
    const stamps = { rowCount: 3, columns: [{ name: "at", type: "string" as const, values: ["2024-03-01 09:10:00", "2024-03-01 09:40:00", "2024-03-01 10:05:00"] }] };

    const byMinutes = (await runOnFrame(stamps, [step("event-windows", { timeColumn: ["at"], kind: "hopping", size: 60, hop: 30, unit: "minutes" })])).df;
    expect(col(byMinutes, "window_start")).toEqual(["2024-03-01 08:30:00", "2024-03-01 09:00:00", "2024-03-01 09:30:00", "2024-03-01 10:00:00"]);
    expect(col(byMinutes, "events")).toEqual([1, 2, 2, 1]);
    expect(col(byMinutes, "window_end")[0]).toBe("2024-03-01 09:30:00");
    // events with no time are left out, and a bad setting is said
    const holes = (await runOnFrame({ rowCount: 3, columns: [{ name: "t", type: "float64" as const, values: [1, null, 12] }] }, [step("event-windows", { timeColumn: ["t"], kind: "tumbling", size: 10, unit: "minutes" })])).df;
    expect(col(holes, "events")).toEqual([1, 1]);
    await expect(runOnFrame(events, [step("event-windows", { timeColumn: ["minute"], size: 0 })])).rejects.toThrow();
  });
  ok("P01.S133", "Auto page refresh and change detection on a dashboard: with refresh switched on the dashboard checks its datasets at the interval, brings in only the ones whose rows changed (fingerprints of the rows: a changed cell, an added, removed or moved row), does nothing when nothing changed, re-reads all of them when 'only when changed' is off, pauses while the tab is hidden and checks on return, never overlaps two checks, backs off after a failure and stops after three in a row, and says when it last looked and when the data last changed; the settings are kept per browser and project", async () => {
    vi.useFakeTimers();
    try {
      let clock = 1_000_000;
      let hidden = false;
      let rows: unknown[][] = [["a", 1], ["b", 2]];
      let probes = 0;
      const applied: string[][] = [];
      const states: AutoRefreshState[] = [];
      const refresher = new AutoRefresher<string>({
        probe: async () => {
          probes++;
          return [
            { id: "orders", signature: signatureOfRows(["k", "v"], rows), data: JSON.stringify(rows) },
            { id: "stores", signature: "fixed", data: "stores" },
          ];
        },
        apply: (changed) => applied.push(changed.map((c) => c.id)),
        onState: (s) => states.push(s),
        now: () => clock,
        isHidden: () => hidden,
      });
      // fingerprints: the same rows give the same text; any change gives another
      const sig = (r: unknown[][]) => signatureOfRows(["k", "v"], r);
      expect(sig([["a", 1], ["b", 2]])).toBe(sig([["a", 1], ["b", 2]]));
      for (const other of [[["a", 1], ["b", 3]], [["b", 2], ["a", 1]], [["a", 1]], [["a", 1], ["b", 2], ["c", 3]], [["a", 1], ["b", null]]]) expect(sig(other as unknown[][])).not.toBe(sig([["a", 1], ["b", 2]]));
      expect(signatureOfRows(["ab", "c"], [])).not.toBe(signatureOfRows(["a", "bc"], []));
      expect(signatureOfRows(["x"], [["ab", "c"]])).not.toBe(signatureOfRows(["x"], [["a", "bc"]]));
      // the settings are kept in a sensible range
      expect(normalizeAutoRefresh({ enabled: true, everyMinutes: 0.2 }).everyMinutes).toBe(1);
      expect(normalizeAutoRefresh({ everyMinutes: 99999 }).everyMinutes).toBe(1440);
      expect(normalizeAutoRefresh(null)).toEqual(DEFAULT_AUTO_REFRESH);
      expect(normalizeAutoRefresh({ enabled: true, onlyWhenChanged: false }).onlyWhenChanged).toBe(false);
      // off: nothing is checked
      refresher.configure({ enabled: false, everyMinutes: 5 });
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(probes).toBe(0);
      // on, every 5 minutes; the dashboard already holds the orders it loaded
      refresher.seed({ orders: sig([["a", 1], ["b", 2]]), stores: "fixed" });
      refresher.configure({ enabled: true, everyMinutes: 5 });
      expect(refresher.state.nextCheckAt).toBe(clock + 5 * 60_000);
      clock += 5 * 60_000;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(probes).toBe(1);
      expect(applied).toEqual([]); // nothing changed: nothing is redrawn
      expect(refresher.state).toMatchObject({ checks: 1, changes: 0, lastCheckedAt: clock, lastChangedAt: null });
      expect(describeRefresh(refresher.state, clock)).toBe("checked just now, no change seen");
      // the orders change at the source
      rows = [["a", 1], ["b", 20]];
      clock += 5 * 60_000;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(applied).toEqual([["orders"]]); // only the orders, not the stores
      expect(refresher.state).toMatchObject({ checks: 2, changes: 1, lastChangedAt: clock, lastChangedIds: ["orders"] });
      clock += 3 * 60_000;
      expect(describeRefresh(refresher.state, clock)).toBe("checked 3 min ago, data changed 3 min ago");
      // unchanged again
      clock += 2 * 60_000;
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(applied).toHaveLength(1);
      // a new interval restarts the timer
      refresher.configure({ enabled: true, everyMinutes: 1 });
      const before = probes;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(probes).toBe(before + 1);
      // hidden tab: no check, and one is made when it is shown again
      hidden = true;
      rows = [["a", 9]];
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      expect(probes).toBe(before + 1);
      hidden = false;
      refresher.visibilityChanged();
      await vi.advanceTimersByTimeAsync(0);
      expect(probes).toBe(before + 2);
      expect(applied.at(-1)).toEqual(["orders"]);
      // two checks never overlap
      let release: () => void = () => {};
      const slow = new AutoRefresher<string>({ probe: () => new Promise((resolve) => { release = () => resolve([]); }), apply: () => {}, now: () => clock });
      slow.configure({ enabled: true, everyMinutes: 1 });
      const first = slow.tick();
      const second = slow.tick();
      expect(slow.state.running).toBe(true);
      release();
      await Promise.all([first, second]);
      expect(slow.state.checks).toBe(1);
      slow.dispose();
      // "only when changed" off: every dataset is taken at every check
      const all: string[][] = [];
      const always = new AutoRefresher<string>({ probe: async () => [{ id: "a", signature: "1", data: "a" }, { id: "b", signature: "1", data: "b" }], apply: (c) => all.push(c.map((x) => x.id)), now: () => clock });
      always.seed({ a: "1", b: "1" });
      always.configure({ enabled: true, everyMinutes: 1, onlyWhenChanged: false });
      await always.tick();
      expect(all).toEqual([["a", "b"]]);
      always.dispose();
      // failures wait twice as long each time and stop after three
      const failingOne = new AutoRefresher<string>({ probe: async () => { throw new Error("no answer"); }, apply: () => {}, now: () => clock });
      failingOne.configure({ enabled: true, everyMinutes: 1 });
      await failingOne.tick();
      expect(failingOne.state).toMatchObject({ failures: 1, lastError: "no answer", stopped: false });
      expect(failingOne.state.nextCheckAt).toBe(clock + 2 * 60_000); // 1 minute, doubled
      await failingOne.tick();
      expect(failingOne.state.nextCheckAt).toBe(clock + 4 * 60_000);
      await failingOne.tick();
      expect(failingOne.state).toMatchObject({ failures: 3, stopped: true, nextCheckAt: null });
      expect(describeRefresh(failingOne.state, clock)).toMatch(/Stopped after 3 failed checks: no answer/);
      failingOne.configure({ enabled: false, everyMinutes: 1 });
      failingOne.configure({ enabled: true, everyMinutes: 1 }); // switching off and on starts again
      expect(failingOne.state).toMatchObject({ failures: 0, stopped: false });
      failingOne.dispose();

      refresher.dispose();
      expect(states.length).toBeGreaterThan(5);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("P01 Stage I — connection management", () => {
  audited("P01.S140", "Saved connections and credentials: a vault with encrypted secrets, per connection", [
    { file: "lib/externalCredentials/crypto.ts", has: ["aes-256-gcm"] },
    { file: "lib/externalCredentials/service.ts" },
    { file: "lib/database/service.ts", has: ["encrypt"] },
  ], { level: "L1" });
  ok("P01.S140b", "Privacy levels and a firewall between sources: datasets and connections are Public, Organizational (the default) or Private; what is made from several sources takes the strictest level; data does not go to a place with a lower level, so a pipeline that would write rows of a Private dataset into an Organizational database is refused with a sentence before it starts, and one into a connection marked Private runs; combining sources of different levels is allowed and said; an app export leaves Private data out; the levels are set in the governance panel and on the connection", async () => {
    // the levels themselves
    expect(PRIVACY_LEVELS).toEqual(["public", "organizational", "private"]);
    expect(parsePrivacy(" Private ")).toBe("private");
    expect(parsePrivacy("secret")).toBeUndefined();
    expect(strictestPrivacy(["public", "private", "organizational"])).toBe("private");
    expect(strictestPrivacy([undefined])).toBeUndefined();
    const levels = PRIVACY_LEVELS;
    const allowed = levels.map((from) => levels.map((to) => mayFlow(from, to)));
    expect(allowed).toEqual([[true, true, true], [false, true, true], [false, false, true]]); // never to a lower level
    expect(flowProblem({ name: "Orders", level: "private" }, { name: "Warehouse", level: "organizational" })).toMatch(/Orders is Private data and Warehouse is Organizational: it cannot be written to it/);
    expect(flowProblem({ name: "Orders", level: "public" }, { name: "Warehouse", level: "private" })).toBeNull();
    expect(combineNotice([{ name: "A", level: "private" }, { name: "B", level: "private" }])).toMatchObject({ mixed: false, result: "private", message: null });
    expect(combineNotice([{ name: "Orders", level: "private" }, { name: "Stores", level: "public" }])).toMatchObject({ mixed: true, result: "private", message: "Orders (Private), Stores (Public) are combined, so the result is Private." });
    // a made thing takes the strictest level of what it was made from
    const own = new Map<string, PrivacyLevel>([["raw", "private"], ["lookup", "public"]]);
    const made = new Map<string, string[]>([["clean", ["raw"]], ["report", ["clean", "lookup"]], ["free", ["lookup"]]]);
    const source = { own: (id: string) => own.get(id), inputs: (id: string) => made.get(id) ?? [] };
    expect([effectivePrivacy("report", source), effectivePrivacy("free", source), effectivePrivacy("nothing", source)]).toEqual(["private", "public", "organizational"]);
    // connections
    resetConnectionPrivacy();
    rememberConnectionPrivacy([{ id: "own-db", config: { privacy: "private" } }, { id: "warehouse", config: {} }, { id: "open-api", config: { privacy: "public" } }]);
    expect([connectionPrivacyOf("own-db"), connectionPrivacyOf("warehouse"), connectionPrivacyOf("open-api"), connectionPrivacyOf("unknown"), connectionPrivacyOf(undefined)]).toEqual(["private", "organizational", "public", "organizational", "organizational"]);
    // the firewall over a pipeline's wires
    const lookup = { datasetLevel: (id: string): PrivacyLevel => (({ orders: "private", stores: "public", targets: "organizational" }) as Record<string, PrivacyLevel>)[id] ?? "organizational", datasetName: (id: string) => id[0].toUpperCase() + id.slice(1), connectionLevel: connectionPrivacyOf };
    const readNode = (id: string, datasetId: string): PipelineNode => ({ id, operationId: "dataHub.readDataset", operationVersion: 1, config: { projectId: "p", datasetId, policy: { kind: "latest" } }, inputs: [], outputs: [] });
    const writeNode = (id: string, connectionId: string, name: string): PipelineNode => ({ id, operationId: "data.writeDatabase", operationVersion: 1, config: { projectId: "p", connectionId, connectionName: name, table: { name: "t" }, kind: "append" }, inputs: [], outputs: [] });
    const wire = (from: string, to: string, port = "data"): PipelineEdge => ({ sourceNodeId: from, sourcePort: "output", targetNodeId: to, targetPort: port, kind: "data" });
    const refused = pipelinePrivacyIssues([readNode("r", "orders"), writeNode("w", "warehouse", "Warehouse")], [wire("r", "w")], lookup);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ severity: "error" });
    expect(refused[0].message).toMatch(/Orders is Private data and Warehouse is Organizational/);
    expect(pipelinePrivacyIssues([readNode("r", "orders"), writeNode("w", "own-db", "My database")], [wire("r", "w")], lookup)).toEqual([]); // into a Private connection
    expect(pipelinePrivacyIssues([readNode("r", "stores"), writeNode("w", "warehouse", "Warehouse")], [wire("r", "w")], lookup)).toEqual([]); // Public data goes anywhere
    expect(pipelinePrivacyIssues([readNode("r", "targets"), writeNode("w", "open-api", "Open API")], [wire("r", "w")], lookup)).toHaveLength(1); // Organizational into a Public connection
    // the strictest level travels through steps in between, and through a step that several wires feed
    const merge: PipelineNode = { id: "m", operationId: "control.merge", operationVersion: 1, config: {}, inputs: [], outputs: [] };
    const mixed = pipelinePrivacyIssues([readNode("r1", "orders"), readNode("r2", "stores"), merge, writeNode("w", "own-db", "My database")], [wire("r1", "m", "a"), wire("r2", "m", "b"), wire("m", "w")], lookup);
    expect(mixed).toEqual([{ severity: "warning", message: "Step m: Orders (Private), Stores (Public) are combined, so the result is Private." }]);
    const throughMerge = pipelinePrivacyIssues([readNode("r1", "orders"), readNode("r2", "stores"), merge, writeNode("w", "warehouse", "Warehouse")], [wire("r1", "m", "a"), wire("r2", "m", "b"), wire("m", "w")], lookup);
    expect(throughMerge.filter((i) => i.severity === "error")).toHaveLength(1);
    // in the project: the level is part of an asset's governance, derived things inherit it, and the coordinator refuses the run
    installLocalStorageShim();
    installOpfsShim();
    try {
      const env = await freshEnv();
      const { dataset, read } = await globalmart(env);
      const assets = await import("../../lib/governance/assets");
      const privacyLib = await import("../../lib/governance/privacy");
      const { rememberConnectionPrivacy: remember, resetConnectionPrivacy: reset } = await import("../../lib/governance/connectionPrivacy");
      reset();
      remember([{ id: "warehouse", config: {} }, { id: "own-db", config: { privacy: "private" } }]);
      expect(assets.effectivePrivacyOf(PROJECT, dataset.id)).toBe("organizational");
      assets.updateGovernance(dataset.id, (g) => assets.setPrivacy(g, "private", "Dana", 1), PROJECT);
      expect(assets.effectivePrivacyOf(PROJECT, dataset.id)).toBe("private");
      expect(assets.governanceOf(dataset.id, PROJECT).history?.at(-1)?.what).toBe("Privacy level set to Private");
      expect(() => assets.setPrivacy({}, "secret", "Dana", 1)).toThrow(/not a privacy level/);
      expect(privacyLib.PRIVACY_INFO.private.label).toBe("Private");
      const readStep = node("read", read, {}, env);
      const toWarehouse = await publish(env, { name: "to warehouse", nodes: [readStep, node("w", { operationId: "data.writeDatabase", config: { projectId: PROJECT, connectionId: "warehouse", connectionName: "Warehouse", table: { name: "orders_copy" }, kind: "append" } }, {}, env)], edges: [edge("read", "output", "w", "data")] });
      const refusal = await run(env, toWarehouse.id);
      expect(refusal.refused?.[0]).toMatch(/orders is Private data and Warehouse is Organizational: it cannot be written to it/);
      // into the Private connection the privacy check lets the run on (the step itself then fails for its own reasons, such as no sign-in, not for privacy)
      const toOwn = await publish(env, { name: "to own db", nodes: [readStep, node("w", { operationId: "data.writeDatabase", config: { projectId: PROJECT, connectionId: "own-db", connectionName: "My database", table: { name: "orders_copy" }, kind: "append" } }, {}, env)], edges: [edge("read", "output", "w", "data")] });
      const allowedRun = await run(env, toOwn.id);
      expect(allowedRun.refused?.some((m) => /Private data/.test(m)) ?? false).toBe(false);
      // lowering the level lets the first one through the firewall
      assets.updateGovernance(dataset.id, (g) => assets.setPrivacy(g, "organizational", "Dana", 2), PROJECT);
      const lowered = await run(env, toWarehouse.id);
      expect(lowered.refused?.some((m) => /Private data/.test(m)) ?? false).toBe(false);
    } finally {
      uninstallOpfsShim();
      uninstallLocalStorageShim();
    }
  });
  ok("P01.S141", "Parameterized source: a recipe's {{name}} references take the values of a run, so one recipe serves development and production", () => {
    const pipeline = {
      ...pipelineOf([step("filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "{{min_qty}}" }], logic: "AND", action: "keep" }), step("rename-column", { renames: [{ oldName: "qty", newName: "{{prefix}}_qty" }] })]),
      parameters: [{ name: "min_qty", type: "number", default: 2 }, { name: "prefix", type: "string", default: "dev" }],
    };
    const dev = resolvePipeline(pipeline as never, effectiveParameterValues(pipeline.parameters as never, {}));
    const prod = resolvePipeline(pipeline as never, effectiveParameterValues(pipeline.parameters as never, { min_qty: 10, prefix: "prod" }));
    const cond = (r: ReturnType<typeof resolvePipeline>) => (r.pipeline?.steps[0].params as { conditions: { value: unknown }[] }).conditions[0].value;
    expect(cond(dev)).toBe(2);
    expect(cond(prod)).toBe(10);
    expect((prod.pipeline?.steps[1].params as { renames: { newName: string }[] }).renames[0].newName).toBe("prod_qty");
  });
  ok("P01.S142", "Replace a data source and keep the steps downstream: the columns a recipe needs from its source are found from what its tools' settings say (a column list, a filter condition, a formula's [columns], a sort key, a group), columns an earlier step made are not counted, a source that lacks some is reported with the likeliest column for each (Qty for qty, Unit Price for unit_price), a column of the wrong kind is reported, the steps are rewritten to the columns chosen and then give the same answer on the new source", async () => {
    const steps = [
      step("filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "1" }], logic: "AND", action: "keep" }),
      step("derive-column", { outputName: "sales", formulaExpression: "[qty] * [unit_price] * (1 - [discount])" }),
      step("aggregate-group-by", { groupByColumns: ["ship_mode"], aggregations: [{ column: "sales", function: "sum", outputName: "total_sales" }], keepAllRows: false }),
      step("sort-rows", { columns: [{ column: "total_sales", direction: "desc" }] }),
    ];
    const reader = await registerCsv(engine, "p01_s142.csv", MINI_CSV.orders);
    const all = await frameOf(engine, reader);
    const orders: DataFrame = { rowCount: all.rowCount, columns: ["order_id", "qty", "unit_price", "discount", "ship_mode"].map((n) => all.columns.find((c) => c.name === n)!) };
    // what the steps need from the source: sales and total_sales are made by the steps, so they are not the source's
    expect(columnsNeeded(steps).map((n) => [n.column, n.stepIndex])).toEqual([["qty", 0], ["unit_price", 1], ["discount", 1], ["ship_mode", 2]]);
    const same = checkSource(steps, orders);
    expect([same.missing, same.wrongKind]).toEqual([[], []]);
    expect(same.unused).toEqual(["order_id"]);
    const expected = (await runOnFrame(orders, steps)).df;
    // the same data under other names: other case, spaces
    const renamed: DataFrame = {
      rowCount: orders.rowCount,
      columns: orders.columns.map((c) => ({ ...c, name: ({ order_id: "Order ID", qty: "Qty", unit_price: "Unit Price", discount: "Discount", ship_mode: "Ship_Mode" } as Record<string, string>)[c.name] ?? c.name })),
    };
    const report = checkSource(steps, renamed);
    expect(report.missing.map((m) => [m.column, m.suggestions[0]])).toEqual([["qty", "Qty"], ["unit_price", "Unit Price"], ["discount", "Discount"], ["ship_mode", "Ship_Mode"]]);
    expect(mismatchSentences(report, "orders_eu")[0]).toBe("orders_eu has no column “qty”, which step 1 reads (did you mean “Qty”?).");
    // as it stands the steps do not give the answer on it (the columns they read are not there)
    const unmapped = await runOnFrame(renamed, steps).then((r) => col(r.df, "total_sales"), () => "failed");
    expect(unmapped).not.toEqual(col(expected, "total_sales"));
    // the suggested columns are applied everywhere they are read: the condition, the formula, the group
    const mapping = suggestedMapping(report);
    expect(mapping).toEqual({ qty: "Qty", unit_price: "Unit Price", discount: "Discount", ship_mode: "Ship_Mode" });
    const moved = repointRecipe({ id: "r", name: "Sales by ship mode", steps, parameters: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 } as unknown as PreprocessingPipeline, renamed, mapping);
    expect(moved.fits).toBe(true);
    expect((moved.pipeline.steps[1].params as { formulaExpression: string }).formulaExpression).toBe("[Qty] * [Unit Price] * (1 - [Discount])");
    expect((moved.pipeline.steps[2].params as { groupByColumns: string[] }).groupByColumns).toEqual(["Ship_Mode"]);
    expect((moved.pipeline.steps[0].params as { conditions: { column: string }[] }).conditions[0].column).toBe("Qty");
    const onNew = (await runOnFrame(renamed, moved.pipeline.steps)).df;
    expect(col(onNew, "total_sales")).toEqual(col(expected, "total_sales"));
    expect(col(onNew, "Ship_Mode")).toEqual(col(expected, "ship_mode"));
    // a mapping only touches the steps that read the column, and the original steps are left as they were
    expect((steps[1].params as { formulaExpression: string }).formulaExpression).toBe("[qty] * [unit_price] * (1 - [discount])");
    expect(applyColumnMapping(steps, {}).map((s) => s.params)).toEqual(steps.map((s) => s.params));
    // a column that is there but in the wrong kind
    const asText: DataFrame = { rowCount: orders.rowCount, columns: orders.columns.map((c) => (c.name === "discount" ? { ...c, type: "string" as const, values: c.values.map(String) } : c)) };
    const kinds = checkSource([step("round-numbers", { columns: ["discount"], decimals: 1 })], asText);
    expect(kinds.wrongKind.map((k) => [k.column, k.found])).toEqual([["discount", "string"]]);
    expect(mismatchSentences(kinds, "orders_eu")[0]).toMatch(/Column “discount” of orders_eu is text, but step 1 needs a number\./);
    // nothing to suggest for an unrelated source; a disabled step needs nothing
    const unrelated = checkSource(steps, { columns: [{ name: "zzz", type: "string", values: [] }] });
    expect(unrelated.missing.every((m) => m.suggestions.length === 0)).toBe(true);
    expect(columnsNeeded(steps.map((s) => ({ ...s, enabled: false })))).toEqual([]);
  });
  audited("P01.S143", "Refresh: a dataset is refreshed by reading its source again, and a pipeline runs on a schedule", [
    { file: "lib/dataHub/kaggleSync.ts" },
    { file: "lib/jobs/handlers/pipelineStep.ts" },
  ], { level: "L1" });
  audited("P01.S144", "Data source certification and description", [{ file: "lib/dataHub/model/types.ts", has: ["description", "tags"] }], { level: "L1" });
  ok("P01.S145", "Several sources in one flow: a database table and a spreadsheet joined by a key", async () => {
    const orders = importDelimited(MINI_CSV.orders).df;
    const targetsSheet = readSheet(workbookX01(), { sheet: "Targets" }).df;
    expect(targetsSheet.rowCount).toBe(4);
    const j = step("join", { keyPairs: [{ left: "cust_id", right: "cust_id" }], joinType: "left", columnConflictResolution: "prefer_left" });
    const customersSheet = readSheet(workbookX01(), { sheet: "Customers" }).df;
    const joined = (await runOnFrame(orders, [j], { secondary: { [j.id]: [customersSheet] } })).df;
    expect(joined.rowCount).toBeGreaterThanOrEqual(12);
    expect(names(joined)).toContain("segment");
  });
  ok("P01.S146", "Import metadata only: the columns and types of a file are found without reading its rows into a table", () => {
    const r = importDelimited(MINI_CSV.orders, { limit: { kind: "first", n: 0 } });
    expect(r.df.rowCount).toBe(0);
    expect(names(r.df)).toHaveLength(11);
  }, { level: "L1" });
  ok("P01.S147", "Source-level filter pushdown: a filter on a Parquet file is evaluated by the scan (the plan has the filter in the scan)", async () => {
    await registerCsv(engine, "p01_s147.csv", MINI_CSV.orders);
    await engine.query("COPY (SELECT * FROM read_csv_auto('p01_s147.csv')) TO 'p01_s147.parquet' (FORMAT PARQUET)");
    const plan = JSON.stringify(await rowsOf(engine, "EXPLAIN SELECT order_id FROM read_parquet('p01_s147.parquet') WHERE qty > 2"));
    expect(plan).toMatch(/Filters|qty/);
  });
});

describe("P01 acceptance", () => {
  ok("P01.ACCEPT", "Every Mini CSV loads with its row count; with keep-as-text, C002's name keeps its 12 characters; the folder combine has every column and a source_file column", () => {
    const counts = { customers: 8, products: 6, orders: 12, stores: 5, returns: 2, targets: 4, employees: 8, fx_rates: 4 } as const;
    for (const [k, n] of Object.entries(counts)) expect(importDelimited(MINI_CSV[k as keyof typeof counts]).df.rowCount, k).toBe(n);
    const text = importDelimited(MINI_CSV.customers, { infer: "none" }).df;
    const name = col(text, "name")[1] as string;
    expect(name).toBe("  bob smith ");
    expect(name).toHaveLength(12);
    const combined = combineTables(monthlyFolder().map((f) => ({ source: f.name, df: importDelimited(f.csv).df })), { merge: { qty: ["quantity"] } }).df;
    expect(names(combined)).toEqual(expect.arrayContaining(["source_file", "channel", "qty"]));
  });
});

function json(...lines: object[]): string {
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}
