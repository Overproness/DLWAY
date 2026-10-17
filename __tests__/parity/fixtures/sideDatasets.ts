// The side datasets X01–X24 and the defect files D23–D30 of 01-reference-datasets.md, made on the fly from GlobalMart Mini so the ingestion suite needs no binary files in the repository: workbooks in every Excel format, an EU-locale CSV,
// a fixed-width file, nested JSON, NDJSON with a bad line, XML with namespaces and attributes, a folder of monthly files with drift, an HTML page with three tables, archives, and a UTF-16 and a junk-lined CSV.
import * as XLSX from "xlsx";
import { gzipSync, strToU8, strFromU8, unzipSync, zipSync } from "fflate";
import { tokenizeDelimited } from "../../../lib/dataHub/parse/csv";
import { MINI_CSV } from "./globalmartMini";

/** The Mini table as rows of text, header first. */
export function miniRows(table: keyof typeof MINI_CSV): string[][] {
  return tokenizeDelimited(MINI_CSV[table], ",");
}

const orders = miniRows("orders");
const [ordersHeader, ...ordersBody] = orders;
const customers = miniRows("customers");
const targets = miniRows("targets");

const num = (s: string): number | string => (s !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);

// ---- spreadsheets (X01–X03) ----------------------------------------------------------------------------------------------------------------------------

/** An Excel Table (ListObject) added to an .xlsx package: the reader of SheetJS does not write them. */
export function addExcelTable(xlsx: Uint8Array, sheetFile: string, name: string, ref: string, columns: string[]): Uint8Array {
  const files = unzipSync(xlsx);
  const tableXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="${name}" displayName="${name}" ref="${ref}" totalsRowShown="0"><autoFilter ref="${ref}"/><tableColumns count="${columns.length}">${columns.map((c, i) => `<tableColumn id="${i + 1}" name="${c}"/>`).join("")}</tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`;
  files["xl/tables/table1.xml"] = strToU8(tableXml);
  const relPath = `xl/worksheets/_rels/${sheetFile}.rels`;
  const existing = files[relPath] ? strFromU8(files[relPath]) : null;
  const rel = `<Relationship Id="rIdTable1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/>`;
  files[relPath] = strToU8(existing ? existing.replace("</Relationships>", `${rel}</Relationships>`) : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel}</Relationships>`);
  const sheetPath = `xl/worksheets/${sheetFile}`;
  let sheet = strFromU8(files[sheetPath]);
  if (!sheet.includes("xmlns:r=")) sheet = sheet.replace("<worksheet ", '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ');
  files[sheetPath] = strToU8(sheet.replace("</worksheet>", `<tableParts count="1"><tablePart r:id="rIdTable1"/></tableParts></worksheet>`));
  files["[Content_Types].xml"] = strToU8(strFromU8(files["[Content_Types].xml"]).replace("</Types>", `<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/></Types>`));
  return zipSync(files);
}

/** X01: three sheets (Orders, Customers, Targets), a hidden sheet, a named range, an Excel Table `tblOrders`, a cell comment and a hyperlink. */
export function workbookX01(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([ordersHeader, ...ordersBody.map((r) => r.map(num))]);
  ws.B2.c = [{ a: "finance", t: "checked by finance" }];
  ws.A2.l = { Target: "https://example.test/orders/O1001" };
  ws.F2 = { t: "n", v: 1, f: "1" };
  ws.K2 = { t: "s", v: "Delivered" };
  XLSX.utils.book_append_sheet(wb, ws, "Orders");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(customers.map((r, i) => (i === 0 ? r : r.map(num)))), "Customers");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(targets.map((r, i) => (i === 0 ? r : r.map(num)))), "Targets");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["code", "label"], ["A", "Alpha"]]), "Lookup");
  wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 0 }, { Hidden: 0 }, { Hidden: 1 }], Names: [{ Name: "TopOrders", Ref: "Orders!$A$1:$C$4" }] };
  const raw = new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer);
  return addExcelTable(raw, "sheet1.xml", "tblOrders", `A1:K${orders.length}`, ordersHeader);
}

/** X02 / X03 / ODS: the orders sheet in the legacy, binary and OpenDocument formats. */
export function workbookInFormat(bookType: "biff8" | "xlsb" | "ods" | "xlsx"): Uint8Array {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([ordersHeader, ...ordersBody.map((r) => r.map(num))]), "Orders");
  return new Uint8Array(XLSX.write(wb, { bookType, type: "array" }) as ArrayBuffer);
}

/** A sheet with a merged title over a two-level header: "2024" over Q1 Q2, "Region" over East West. */
export function workbookMerged(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ["Region", "2024", null, "2025", null],
    [null, "Q1", "Q2", "Q1", "Q2"],
    ["East", 3000, 2000, 3300, 2100],
    ["West", 600, 300, 640, 320],
  ]);
  ws["!merges"] = [XLSX.utils.decode_range("B1:C1"), XLSX.utils.decode_range("D1:E1"), XLSX.utils.decode_range("A1:A2")];
  XLSX.utils.book_append_sheet(wb, ws, "Targets");
  return new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer);
}

/** D29 as a sheet: titles above, a header, the data, an empty row, then notes and a total. */
export function workbookMessy(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const rows: (string | number | null)[][] = [
    ["GlobalMart — order extract"],
    ["Prepared by finance, 5 July 2024"],
    [],
    ["order_id", "cust_id", "qty", "sales"],
    ["O1001", "C001", 1, 1200],
    ["O1002", "C002", 4, 540],
    ["O1003", "C003", 10, 200],
    ["O1004", "C001", 2, 50],
    [],
    ["Source: ERP export"],
    ["Total", null, 17, 1990],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Extract");
  return new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer);
}

/** Orders split over sheets named "Orders Q1", "Orders Q2", with one other sheet and a hidden "Orders hidden". */
export function workbookSplitSheets(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const q1 = ordersBody.slice(0, 6).map((r) => r.map(num));
  const q2 = ordersBody.slice(6).map((r) => r.map(num));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([ordersHeader, ...q1]), "Orders Q1");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([ordersHeader.filter((h) => h !== "discount"), ...q2.map((r) => r.filter((_, i) => ordersHeader[i] !== "discount"))]), "Orders Q2");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["note"], ["not orders"]]), "Notes");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([ordersHeader, ordersBody[0].map(num)]), "Orders hidden");
  wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 0 }, { Hidden: 0 }, { Hidden: 1 }] };
  return new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer);
}

// ---- delimited and fixed-width text (X04, X05, D23, D27–D29) --------------------------------------------------------------------------------------------

const pad2 = (n: number): string => String(n).padStart(2, "0");
const euDate = (iso: string): string => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
const euNumber = (s: string): string => (/^-?\d+(\.\d+)?$/.test(s) ? Number(s).toLocaleString("de-DE", { minimumFractionDigits: s.includes(".") ? 2 : 0, maximumFractionDigits: 2 }) : s);

/** X04: `;` between fields, `,` for a decimal mark, `.` for thousands, dates day.month.year. */
export function ordersEuCsv(): string {
  const header = ordersHeader.join(";");
  const body = ordersBody.map((r) => r.map((cell, i) => (ordersHeader[i].endsWith("_date") ? euDate(cell) : ["unit_price", "discount"].includes(ordersHeader[i]) ? euNumber(cell.includes(".") ? cell : `${cell}.00`) : cell)).join(";"));
  return [header, ...body].join("\n") + "\n";
}

/** X05: fixed-width columns (order_id 6, order_date 11, cust_id 6, qty 4, unit_price 9, status 10). */
export function ordersFixedWidth(): { text: string; positions: number[] } {
  const widths = [9, 12, 9, 5, 11, 10];
  const pick = (r: string[]): string[] => [r[0], r[1], r[3], r[6], r[7], r[10]];
  const head = ["order_id", "order_date", "cust_id", "qty", "unit_price", "status"];
  const line = (cells: string[]): string => cells.map((c, i) => c.padEnd(widths[i])).join("");
  const positions = widths.reduce<number[]>((acc, w) => [...acc, acc[acc.length - 1] + w], [0]);
  return { text: [line(head), ...ordersBody.map((r) => line(pick(r)))].join("\n") + "\n", positions };
}

/** D28: UTF-16 little endian with a byte-order mark. */
export function utf16leWithBom(text: string): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    out[2 + i * 2] = text.charCodeAt(i) & 0xff;
    out[3 + i * 2] = text.charCodeAt(i) >> 8;
  }
  return out;
}

/** Windows-1252 bytes for text made of Latin-1 characters. */
export function windows1252(text: string): Uint8Array {
  // 0x80–0x9F hold punctuation Latin-1 does not have; the euro sign is the one used here.
  const special: Record<string, number> = { "€": 0x80, "‚": 0x82, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "–": 0x96, "—": 0x97, "™": 0x99 };
  return Uint8Array.from(Array.from(text, (c) => special[c] ?? c.charCodeAt(0) & 0xff));
}

/** D29: three junk lines above the header, a totals footer row, and comment lines. */
export function ordersWithJunk(): string {
  return ["GlobalMart order extract", "Generated 2024-07-05 by ERP", "", ordersHeader.join(","), ...ordersBody.map((r) => r.join(",")), "Total,,,,,,,,,,"].join("\n") + "\n";
}

/** A CSV with # comment lines among the data. */
export function ordersWithComments(): string {
  return ["# exported from ERP", ordersHeader.join(","), ...ordersBody.slice(0, 3).map((r) => r.join(",")), "# the next ones are returns", ...ordersBody.slice(3, 5).map((r) => r.join(","))].join("\n") + "\n";
}

// ---- semi-structured (X06–X08, X14, D24) -----------------------------------------------------------------------------------------------------------------

/** X06: nested JSON four levels deep. */
export function ordersJson(): unknown {
  return {
    meta: { generated: "2024-07-05", source: { system: "erp", version: 3 } },
    orders: ordersBody.map((r) => ({
      order_id: r[0],
      customer: { id: r[3], address: { city: r[3] === "C001" ? "New York" : "Paris", geo: { lat: 40.7, lon: -74 } } },
      status: r[10],
      lines: [
        { product: r[4], qty: Number(r[6]), price: Number(r[7]), tags: ["a", "b"].slice(0, 1 + (Number(r[6]) % 2)) },
        ...(Number(r[6]) > 2 ? [{ product: "P99", qty: 1, price: 5, tags: [] as string[] }] : []),
      ],
    })),
  };
}

/** X07: one JSON object per line, `n` lines, with the lines at `bad` (1-based) cut short. */
export function ordersNdjson(n = 2000, bad: number[] = [1234]): string {
  return Array.from({ length: n }, (_, i) => {
    const r = ordersBody[i % ordersBody.length];
    const line = JSON.stringify({ line: i + 1, order_id: r[0], qty: Number(r[6]), event_payload: { cust: r[3], items: [r[4]] } });
    return bad.includes(i + 1) ? line.slice(0, line.length - 7) : line;
  }).join("\n") + "\n";
}

/** X08: XML with a default namespace, a prefixed one, attributes and repeated elements. */
export function ordersXml(): string {
  const items = ordersBody
    .map((r) => `    <o:order id="${r[0]}" status="${r[10]}"><o:cust>${r[3]}</o:cust><o:qty>${r[6]}</o:qty><o:price currency="USD">${r[7]}</o:price><o:lines><o:line sku="${r[4]}"/>${Number(r[6]) > 2 ? '<o:line sku="P99"/>' : ""}</o:lines></o:order>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<o:orders xmlns:o="http://globalmart.test/orders" xmlns="http://globalmart.test/default" generated="2024-07-05">\n${items}\n</o:orders>\n`;
}

/** X14: an HTML page with three tables. */
export function reportHtml(): string {
  const table = (caption: string, id: string, head: string[], body: (string | number)[][]): string =>
    `<table id="${id}"><caption>${caption}</caption><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  return `<!doctype html><html><body><h1>Report</h1>${table("Sales by region", "sales", ["Region", "Sales"], [["East", "3,900"], ["West", 640], ["Asia", 1500]])}<p>between</p>${table("Targets", "targets", ["Region", "Q1", "Q2"], targets.slice(1).map((r) => r))}${table("Top customers &amp; more", "top", ["Customer", "Orders"], [["C001", 3], ["C004", 2]])}</body></html>`;
}

// ---- folders, archives (X13, X23, D30) -------------------------------------------------------------------------------------------------------------------------

/** X13: twelve monthly files of orders; 2024-05 has an extra column and 2024-09 renames `qty` to `quantity`. The rows are the Mini orders spread over the months by their order date, plus a copy of an order in each month so every file has rows. */
export function monthlyFolder(): { name: string; csv: string }[] {
  const files: { name: string; csv: string }[] = [];
  for (let m = 1; m <= 12; m++) {
    const key = `2024-${pad2(m)}`;
    let header = ordersHeader.slice();
    let rows = ordersBody.filter((r) => r[1].startsWith(key)).map((r) => r.slice());
    if (rows.length === 0) rows = [[`X${key}`, `${key}-15`, `${key}-17`, "C001", "P01", "S1", "1", "100", "0.00", "Standard", "Delivered"]];
    if (m === 5) {
      header = [...header, "channel"];
      rows = rows.map((r) => [...r, "web"]);
    }
    if (m === 9) header = header.map((h) => (h === "qty" ? "quantity" : h));
    files.push({ name: `${key}.csv`, csv: [header.join(","), ...rows.map((r) => r.join(","))].join("\n") + "\n" });
  }
  return files;
}

/** The names of a series of monthly files from 2022-01 to 2022-12 without 2022-07 (D30). */
export function monthlyNamesMissingJuly(): string[] {
  return Array.from({ length: 12 }, (_, i) => `orders_2022-${pad2(i + 1)}.csv`).filter((n) => !n.includes("2022-07"));
}

/** X23: a zip of CSVs, a gzipped CSV and a gzipped tar of CSVs. */
export function archives(): { zip: Uint8Array; gz: Uint8Array; tgz: Uint8Array } {
  const orders = strToU8(MINI_CSV.orders);
  const returns = strToU8(MINI_CSV.returns);
  const zip = zipSync({ "orders.csv": orders, "extras/returns.csv": returns });
  const gz = gzipSync(orders);
  return { zip, gz, tgz: gzipSync(makeTar({ "orders.csv": orders, "returns.csv": returns })) };
}

/** A tar archive (ustar headers) of the given files. */
export function makeTar(files: Record<string, Uint8Array>): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (const [name, data] of Object.entries(files)) {
    const header = new Uint8Array(512);
    const put = (offset: number, text: string): void => header.set(strToU8(text), offset);
    put(0, name);
    put(100, "0000644\0");
    put(108, "0000000\0");
    put(116, "0000000\0");
    put(124, `${data.length.toString(8).padStart(11, "0")}\0`);
    put(136, `${Math.floor(Date.now() / 1000).toString(8).padStart(11, "0")}\0`);
    put(148, "        ");
    header[156] = "0".charCodeAt(0);
    put(257, "ustar\0");
    put(263, "00");
    const sum = header.reduce((a, b) => a + b, 0);
    put(148, `${sum.toString(8).padStart(6, "0")}\0 `);
    blocks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512));
  }
  blocks.push(new Uint8Array(1024));
  const out = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of blocks) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

/** A workbook whose line total is a formula (`=G2*H2`) with the value Excel cached beside it. */
export function workbookFormulas(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([["order_id", "qty", "unit_price", "line_total"], ...ordersBody.slice(0, 4).map((r) => [r[0], Number(r[6]), Number(r[7]), 0])]);
  ordersBody.slice(0, 4).forEach((r, i) => {
    ws[`D${i + 2}`] = { t: "n", v: Number(r[6]) * Number(r[7]), f: `B${i + 2}*C${i + 2}` };
  });
  XLSX.utils.book_append_sheet(wb, ws, "Lines");
  return new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer);
}

/** The styles and cell styles of a workbook with coloured cells (the theme is the default one SheetJS writes): the community build does not write them. `styled` maps a cell ("A2") to a style: 1 bold red font, 2 yellow fill, 3 italic theme-blue font on a pale theme fill (tinted), 4 indexed-red font. */
export function addCellStyles(xlsx: Uint8Array, sheetFile: string, styled: Record<string, number>): Uint8Array {
  const files = unzipSync(xlsx);
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  files["xl/styles.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${main}">` +
      `<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFF0000"/><name val="Calibri"/></font>` +
      `<font><i/><sz val="11"/><color theme="4"/><name val="Calibri"/></font><font><sz val="11"/><color indexed="10"/><name val="Calibri"/></font></fonts>` +
      `<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill>` +
      `<fill><patternFill patternType="solid"><fgColor theme="4" tint="0.79998168889431442"/><bgColor indexed="64"/></patternFill></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
      `<xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
      `<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`,
  );
  const sheetPath = `xl/worksheets/${sheetFile}`;
  let sheet = strFromU8(files[sheetPath]);
  for (const [ref, style] of Object.entries(styled)) sheet = sheet.replace(new RegExp(`<c r="${ref}"(?! s=)`), `<c r="${ref}" s="${style}"`);
  files[sheetPath] = strToU8(sheet);
  return zipSync(files);
}
