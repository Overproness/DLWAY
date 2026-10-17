// Reading spreadsheets the way the navigators of Power Query, KNIME and Tableau do: list what a workbook holds (sheets with their visibility, named ranges, Excel Tables), read a sheet, a cell range, a named range or a table, fill merged
// header cells, read formulas as text or as the values Excel cached, add the comments and hyperlinks of cells as columns, find the real table in a sheet that has titles and footnotes (the Data Interpreter), and read every sheet whose name
// matches a pattern as one table with a column that says which sheet a row is from.

import * as XLSX from "xlsx";
import { strFromU8, unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";
import type { CellValue, Column, ColumnType, DataFrame } from "../../ml/preprocessing/types";
import { readSheetFormats } from "./cellFormats";

export type SheetVisibility = "visible" | "hidden" | "veryHidden";

export interface WorkbookInfo {
  sheets: { name: string; visibility: SheetVisibility; range: string | null; rows: number; columns: number; merges: string[] }[];
  /** Named ranges: `{ name: "TopOrders", ref: "Orders!$A$1:$C$3" }`. */
  names: { name: string; ref: string }[];
  /** Excel Tables (ListObjects): `{ name: "tblOrders", sheet: "Orders", ref: "A1:K13" }`. */
  tables: { name: string; sheet: string; ref: string }[];
}

const asBytes = (b: ArrayBuffer | Uint8Array): Uint8Array => (b instanceof Uint8Array ? b : new Uint8Array(b));

/** The Excel Tables of an .xlsx workbook, found in its package (the reader of SheetJS does not list them). */
function readTables(bytes: Uint8Array): WorkbookInfo["tables"] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    return [];
  }
  const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
  const read = (path: string): unknown => (files[path] ? xml.parse(strFromU8(files[path])) : null);
  const list = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
  const wb = read("xl/workbook.xml") as { workbook?: { sheets?: { sheet?: unknown } } } | null;
  const rels = read("xl/_rels/workbook.xml.rels") as { Relationships?: { Relationship?: unknown } } | null;
  const sheetRefs = list(wb?.workbook?.sheets?.sheet as { "@_name": string; "@_r:id": string } | { "@_name": string; "@_r:id": string }[] | undefined);
  const relTargets = new Map(list(rels?.Relationships?.Relationship as { "@_Id": string; "@_Target": string } | { "@_Id": string; "@_Target": string }[] | undefined).map((r) => [r["@_Id"], r["@_Target"]]));
  const out: WorkbookInfo["tables"] = [];
  for (const s of sheetRefs) {
    const target = relTargets.get(s["@_r:id"]);
    if (!target) continue;
    const file = target.replace(/^\/?(xl\/)?/, "");
    const relPath = `xl/worksheets/_rels/${file.split("/").pop()}.rels`;
    const sheetRels = read(relPath) as { Relationships?: { Relationship?: unknown } } | null;
    for (const r of list(sheetRels?.Relationships?.Relationship as { "@_Type": string; "@_Target": string } | { "@_Type": string; "@_Target": string }[] | undefined)) {
      if (!/\/table$/.test(r["@_Type"])) continue;
      const tablePath = `xl/${r["@_Target"].replace(/^\.\.\//, "")}`;
      const t = read(tablePath) as { table?: { "@_name"?: string; "@_displayName"?: string; "@_ref"?: string } } | null;
      if (t?.table?.["@_ref"]) out.push({ name: t.table["@_displayName"] ?? t.table["@_name"] ?? tablePath, sheet: s["@_name"], ref: t.table["@_ref"] });
    }
  }
  return out;
}

function open(bytes: Uint8Array, extra: XLSX.ParsingOptions = {}): XLSX.WorkBook {
  return XLSX.read(bytes, { type: "array", cellDates: true, cellFormula: true, cellStyles: true, sheetStubs: false, ...extra });
}

export function inspectWorkbook(buffer: ArrayBuffer | Uint8Array): WorkbookInfo {
  const bytes = asBytes(buffer);
  const wb = open(bytes, { bookSheets: false });
  const flags = wb.Workbook?.Sheets ?? [];
  const sheets: WorkbookInfo["sheets"] = wb.SheetNames.map((name, i) => {
    const ws = wb.Sheets[name];
    const ref = ws?.["!ref"] ?? null;
    const range = ref ? XLSX.utils.decode_range(ref) : null;
    const hidden = flags[i]?.Hidden ?? 0;
    return {
      name,
      visibility: hidden === 2 ? "veryHidden" : hidden === 1 ? "hidden" : "visible",
      range: ref,
      rows: range ? range.e.r - range.s.r + 1 : 0,
      columns: range ? range.e.c - range.s.c + 1 : 0,
      merges: (ws?.["!merges"] ?? []).map((m) => XLSX.utils.encode_range(m)),
    };
  });
  const names = (wb.Workbook?.Names ?? []).filter((n) => !n.Name.startsWith("_xlnm.")).map((n) => ({ name: n.Name, ref: n.Ref }));
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  return { sheets, names, tables: isZip ? readTables(bytes) : [] };
}

export interface ReadSheetOptions {
  /** The sheet by name; the first visible one by default. */
  sheet?: string;
  /** "A5:K200", the name of a named range, or the name of an Excel Table (its header row is its first row). */
  range?: string;
  /** Read down from the first row of the range until the first completely empty row. */
  untilEmpty?: boolean;
  /** "first": the first row of the range is the header. "none": columns are named column_1…. A number: that row (1-based) of the range. A list of rows: a header spread over those rows, joined with a space ("2024" over "Q1" is "2024 Q1"). */
  header?: "first" | "none" | number | number[];
  /** A merged cell holds its value in its top-left corner only: copy it into the whole merge ("header" fills the header rows only). */
  fillMerged?: "header" | "all" | false;
  /** Read formulas as text ("=B2*C2") instead of the values Excel kept. */
  formulas?: boolean;
  /** Add the notes and links of cells as columns ("qty (comment)", "name (link)"). */
  extras?: {
    comments?: boolean;
    hyperlinks?: boolean;
    /** Add what the cells look like as columns: the fill colour ("qty (fill)"), the font colour ("qty (font colour)") and "qty (bold)". A column is added only when some cell in it differs from the default. */
    formats?: boolean;
  };
  /** Find the table in a sheet with titles above it and notes below it. */
  interpret?: boolean;
}

export interface SheetRead {
  df: DataFrame;
  sheet: string;
  /** The rows above the table that the interpreter took for titles, and the notes under it. */
  titles?: string[];
  footnotes?: string[];
  range: string;
}

type Grid = CellValue[][];

function cellValue(cell: XLSX.CellObject | undefined, formulas: boolean): CellValue {
  if (!cell) return null;
  if (formulas && cell.f) return `=${cell.f}`;
  const v = cell.v;
  if (v === undefined || v === null || v === "") return null;
  if (v instanceof Date) return v.toISOString().replace(/T00:00:00\.000Z$/, "").replace("T", " ").replace(/\.000Z$/, "");
  if (typeof v === "boolean") return v;
  return v as CellValue;
}

function resolveRange(wb: XLSX.WorkBook, info: WorkbookInfo, requested: string | undefined, sheet: string): { sheet: string; ref: string | null } {
  if (!requested) return { sheet, ref: null };
  if (/^\$?[A-Za-z]{1,3}\$?\d+(:\$?[A-Za-z]{1,3}\$?\d+)?$/.test(requested)) return { sheet, ref: requested.replace(/\$/g, "") };
  const table = info.tables.find((t) => t.name.toLowerCase() === requested.toLowerCase());
  if (table) return { sheet: table.sheet, ref: table.ref };
  const name = (wb.Workbook?.Names ?? []).find((n) => n.Name.toLowerCase() === requested.toLowerCase());
  if (name) {
    const m = /^(?:'([^']+)'|([^!']+))!(.+)$/.exec(name.Ref);
    if (m) return { sheet: m[1] ?? m[2], ref: m[3].replace(/\$/g, "") };
  }
  throw new Error(`There is no range, named range or table called "${requested}".`);
}

function columnType(values: CellValue[]): ColumnType {
  const present = values.filter((v) => v !== null);
  if (present.length === 0) return "string";
  if (present.every((v) => typeof v === "boolean")) return "boolean";
  if (present.every((v) => typeof v === "number")) return present.every((v) => Number.isInteger(v)) ? "int64" : "float64";
  if (present.every((v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/.test(v))) return "datetime";
  return "string";
}

/** The Data Interpreter: finds the table in a grid with titles above it, notes below it and empty rows or columns around it. */
export function interpretGrid(grid: Grid): { grid: Grid; titles: string[]; footnotes: string[] } {
  const filled = (row: CellValue[]): number => row.filter((c) => c !== null && c !== "").length;
  // The blocks of consecutive rows that have something in them.
  const blocks: { from: number; to: number; cells: number }[] = [];
  let at = -1;
  grid.forEach((row, i) => {
    if (filled(row) > 0) {
      if (at < 0) at = i;
    } else if (at >= 0) {
      blocks.push({ from: at, to: i - 1, cells: grid.slice(at, i).reduce((s, r) => s + filled(r), 0) });
      at = -1;
    }
  });
  if (at >= 0) blocks.push({ from: at, to: grid.length - 1, cells: grid.slice(at).reduce((s, r) => s + filled(r), 0) });
  if (blocks.length === 0) return { grid: [], titles: [], footnotes: [] };
  const main = blocks.reduce((a, b) => (b.cells > a.cells ? b : a));
  let rows = grid.slice(main.from, main.to + 1);
  const width = Math.max(...rows.map(filled));
  const titles: string[] = [];
  const footnotes: string[] = [];
  // Rows at the top with a single cell are titles; the header is the first row with most of the width filled.
  while (rows.length > 1 && filled(rows[0]) < Math.max(2, Math.ceil(width * 0.5))) titles.push(String(rows.shift()?.find((c) => c !== null) ?? ""));
  // Rows at the bottom that are sparse are notes ("Total", "Source: …").
  while (rows.length > 2 && filled(rows[rows.length - 1]) < Math.max(2, Math.ceil(width * 0.5))) footnotes.unshift(String(rows.pop()?.find((c) => c !== null) ?? ""));
  for (const b of blocks) {
    if (b === main) continue;
    const text = grid.slice(b.from, b.to + 1).flatMap((r) => r.filter((c) => c !== null)).join(" ");
    if (b.to < main.from) titles.unshift(text);
    else footnotes.push(text);
  }
  // Empty columns on the edges.
  const used = Array.from({ length: Math.max(...rows.map((r) => r.length)) }, (_, c) => rows.some((r) => r[c] !== null && r[c] !== undefined && r[c] !== ""));
  const first = used.indexOf(true);
  const last = used.lastIndexOf(true);
  rows = rows.map((r) => r.slice(first, last + 1));
  return { grid: rows, titles, footnotes };
}

export function readSheet(buffer: ArrayBuffer | Uint8Array, options: ReadSheetOptions = {}): SheetRead {
  const bytes = asBytes(buffer);
  const wb = open(bytes);
  const info = inspectWorkbook(bytes);
  const firstVisible = info.sheets.find((s) => s.visibility === "visible")?.name ?? wb.SheetNames[0];
  const target = resolveRange(wb, info, options.range, options.sheet ?? firstVisible);
  const ws = wb.Sheets[target.sheet];
  if (!ws) throw new Error(`There is no sheet "${target.sheet}".`);
  const full = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : { s: { r: 0, c: 0 }, e: { r: -1, c: -1 } };
  const range = target.ref ? XLSX.utils.decode_range(target.ref.includes(":") ? target.ref : `${target.ref}:${full.e.c >= 0 ? XLSX.utils.encode_cell(full.e) : target.ref}`) : full;
  const merges = ws["!merges"] ?? [];

  const get = (r: number, c: number): XLSX.CellObject | undefined => ws[XLSX.utils.encode_cell({ r, c })];
  // A merged cell shows its value across the merge.
  const mergedValue = (r: number, c: number): XLSX.CellObject | undefined => {
    const m = merges.find((x) => r >= x.s.r && r <= x.e.r && c >= x.s.c && c <= x.e.c);
    return m ? get(m.s.r, m.s.c) : undefined;
  };
  const headerRows = Array.isArray(options.header) ? Math.max(...options.header) : typeof options.header === "number" ? options.header : 1;
  let grid: Grid = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const row: CellValue[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      let cell = get(r, c);
      const fillThis = options.fillMerged === "all" || (options.fillMerged === "header" && r - range.s.r < headerRows);
      if (!cell && fillThis) cell = mergedValue(r, c);
      row.push(cellValue(cell, options.formulas === true));
    }
    grid.push(row);
  }
  if (options.untilEmpty) {
    const stop = grid.findIndex((row) => row.every((v) => v === null));
    if (stop >= 0) grid = grid.slice(0, stop);
  }
  let titles: string[] | undefined;
  let footnotes: string[] | undefined;
  if (options.interpret) {
    const found = interpretGrid(grid);
    grid = found.grid;
    titles = found.titles;
    footnotes = found.footnotes;
  }

  const headerSpec = options.header ?? "first";
  let headers: string[];
  let body: Grid;
  const width = Math.max(0, ...grid.map((r) => r.length));
  const unique = (raw: string[]): string[] => {
    const seen = new Map<string, number>();
    return raw.map((h, i) => {
      const base = h.trim() || `column_${i + 1}`;
      const k = seen.get(base) ?? 0;
      seen.set(base, k + 1);
      return k === 0 ? base : `${base}_${k + 1}`;
    });
  };
  if (headerSpec === "none") {
    headers = Array.from({ length: width }, (_, i) => `column_${i + 1}`);
    body = grid;
  } else if (Array.isArray(headerSpec)) {
    // A header over several rows: the pieces of a column joined, a piece that repeats its neighbour above it (a merged cell) said once.
    const rowsOfHeader = headerSpec.map((n) => grid[n - 1] ?? []);
    headers = unique(
      Array.from({ length: width }, (_, i) => {
        const pieces: string[] = [];
        for (const r of rowsOfHeader) {
          const piece = String(r[i] ?? "").trim();
          if (piece !== "" && pieces[pieces.length - 1] !== piece) pieces.push(piece);
        }
        return pieces.join(" ");
      }),
    );
    body = grid.slice(Math.max(...headerSpec));
  } else {
    const n = typeof headerSpec === "number" ? headerSpec : 1;
    const raw = grid[n - 1] ?? [];
    headers = unique(Array.from({ length: width }, (_, i) => String(raw[i] ?? "")));
    body = grid.slice(n);
  }

  // Notes and links, as columns.
  const extraCols: Column[] = [];
  if (options.extras && (options.extras.comments || options.extras.hyperlinks || options.extras.formats) && headerSpec !== "none") {
    const formats = options.extras.formats ? readSheetFormats(bytes, target.sheet) : null;
    const firstDataRow = range.s.r + (Array.isArray(headerSpec) ? Math.max(...headerSpec) : typeof headerSpec === "number" ? headerSpec : 1);
    headers.forEach((h, ci) => {
      const comments: CellValue[] = [];
      const links: CellValue[] = [];
      for (let k = 0; k < body.length; k++) {
        const cell = get(firstDataRow + k, range.s.c + ci);
        comments.push(options.extras?.comments && cell?.c?.length ? cell.c.map((x) => x.t).join("\n") : null);
        links.push(options.extras?.hyperlinks && cell?.l?.Target ? cell.l.Target : null);
      }
      if (comments.some((v) => v !== null)) extraCols.push({ name: `${h} (comment)`, type: "string", values: comments });
      if (links.some((v) => v !== null)) extraCols.push({ name: `${h} (link)`, type: "string", values: links });
      if (formats?.any) {
        const fills: CellValue[] = [];
        const fonts: CellValue[] = [];
        const bold: CellValue[] = [];
        for (let k = 0; k < body.length; k++) {
          const look = formats.at(firstDataRow + k, range.s.c + ci);
          fills.push(look?.fill ?? null);
          fonts.push(look?.fontColor ?? null);
          bold.push(look?.bold ? true : null);
        }
        if (fills.some((v) => v !== null)) extraCols.push({ name: `${h} (fill)`, type: "string", values: fills });
        if (fonts.some((v) => v !== null)) extraCols.push({ name: `${h} (font colour)`, type: "string", values: fonts });
        if (bold.some((v) => v !== null)) extraCols.push({ name: `${h} (bold)`, type: "boolean", values: bold });
      }
    });
  }

  const columns: Column[] = headers.map((name, ci) => {
    const values = body.map((r) => r[ci] ?? null);
    return { name, type: columnType(values), values };
  });
  return { df: { rowCount: body.length, columns: [...columns, ...extraCols] }, sheet: target.sheet, titles, footnotes, range: XLSX.utils.encode_range(range) };
}

/** Every sheet whose name matches a pattern ("Orders*", "2024-??"), one after the other as a table with a column naming the sheet each row came from. Columns are matched by name. */
export function readSheetsUnion(buffer: ArrayBuffer | Uint8Array, pattern: string, options: Omit<ReadSheetOptions, "sheet" | "range"> & { sheetColumn?: string; includeHidden?: boolean } = {}): DataFrame {
  const bytes = asBytes(buffer);
  const info = inspectWorkbook(bytes);
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
  const sheets = info.sheets.filter((s) => re.test(s.name) && (options.includeHidden || s.visibility === "visible"));
  const parts = sheets.map((s) => ({ name: s.name, df: readSheet(bytes, { ...options, sheet: s.name }).df }));
  const names: string[] = [];
  for (const p of parts) for (const c of p.df.columns) if (!names.includes(c.name)) names.push(c.name);
  const sheetColumn = options.sheetColumn ?? "Sheet Name";
  const columns: Column[] = [{ name: sheetColumn, type: "string", values: parts.flatMap((p) => Array.from({ length: p.df.rowCount }, () => p.name)) }];
  for (const name of names) {
    const values = parts.flatMap((p) => {
      const c = p.df.columns.find((x) => x.name === name);
      return c ? c.values : Array.from({ length: p.df.rowCount }, () => null);
    });
    columns.push({ name, type: columnType(values), values });
  }
  return { rowCount: columns[0].values.length, columns };
}
