// The model size analyzer: for each column of each table, how many different values it holds, how many are empty, the way a column store would keep it (a dictionary of the different values with a small code per row, or the
// values themselves packed in as few bits as their range needs) and the bytes that comes to, set against the bytes of the plain column. The biggest columns are what makes a model big; a column with a different value in
// almost every row (an id, a time stamp to the second, free text) is nearly always the biggest. The sizes are estimates of that encoding, not measurements of a file, but they rank columns the way the real ones rank.
import type { Cell, ModelColumn, ModelDefinition, ModelTable } from "./types";

export type Encoding = "dictionary" | "value" | "bit" | "plain";

export interface ColumnSize {
  table: string;
  column: string;
  type: ModelColumn["type"];
  rows: number;
  distinct: number;
  empty: number;
  /** Different values as a share of the rows (1 is a different value in every row). */
  cardinality: number;
  encoding: Encoding;
  /** The encoded size, and the plain column's. */
  bytes: number;
  rawBytes: number;
  /** Of its table's encoded size. */
  share: number;
  hidden: boolean;
  hints: string[];
}

export interface TableSize {
  table: string;
  rows: number;
  bytes: number;
  rawBytes: number;
  columns: ColumnSize[];
}

export interface ModelSize {
  bytes: number;
  rawBytes: number;
  tables: TableSize[];
  /** Every column, the biggest first. */
  biggest: ColumnSize[];
}

const bitsFor = (n: number): number => (n <= 1 ? 1 : Math.ceil(Math.log2(n)));
const utf8 = (s: string): number => {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdbff ? (i++, 4) : 3;
  }
  return bytes;
};

function sizeColumn(table: ModelTable, column: ModelColumn): ColumnSize {
  const rows = table.rowCount;
  const seen = new Map<Cell, number>();
  let empty = 0;
  for (const v of column.values) {
    if (v === null || v === undefined) empty++;
    else seen.set(v, (seen.get(v) ?? 0) + 1);
  }
  const distinct = seen.size;
  let encoding: Encoding;
  let bytes: number;
  let rawBytes: number;
  if (column.type === "boolean") {
    encoding = "bit";
    bytes = Math.ceil((rows * 2) / 8); // a bit for the value, a bit for empty
    rawBytes = rows;
  } else if (column.type === "text") {
    let dictBytes = 0;
    for (const v of seen.keys()) dictBytes += utf8(String(v)) + 4;
    let plain = 0;
    for (const v of column.values) plain += (v === null || v === undefined ? 0 : utf8(String(v))) + 4;
    encoding = "dictionary";
    bytes = dictBytes + Math.ceil((rows * bitsFor(distinct + 1)) / 8);
    rawBytes = plain;
  } else {
    const numbers = [...seen.keys()].filter((v): v is number => typeof v === "number");
    const dictionary = distinct * 8 + Math.ceil((rows * bitsFor(distinct + 1)) / 8);
    const integers = numbers.every((n) => Number.isInteger(n));
    const range = integers && numbers.length > 0 ? Math.max(...numbers) - Math.min(...numbers) + 2 : Infinity;
    const packed = Number.isFinite(range) ? Math.ceil((rows * bitsFor(range)) / 8) : Infinity;
    if (packed < dictionary) {
      encoding = "value";
      bytes = packed;
    } else {
      encoding = "dictionary";
      bytes = dictionary;
    }
    rawBytes = rows * 8;
  }
  // a column that is small, with a different value in every row, is kept as it is: a dictionary would only add to it
  if (bytes > rawBytes) {
    encoding = "plain";
    bytes = rawBytes;
  }
  const hints: string[] = [];
  const cardinality = rows === 0 ? 0 : distinct / rows;
  if (rows >= 1000 && cardinality > 0.9 && column.type !== "boolean") {
    hints.push(column.type === "text" ? "Almost every row has a different value, so this is the costliest kind of column. If nothing uses it, remove it; if it is an id, keep it only where it is needed." : "Almost every row has a different value. If it is only a key that nothing reads, remove it or keep it off the big table.");
  }
  if (column.type === "date" && numbers(column.values).some((n) => !Number.isInteger(n)) && distinct > 1000) hints.push("It holds a time as well as a day. Splitting the day from the time cuts the different values a great deal.");
  if (column.type === "text" && rows >= 1000 && distinct > 1 && cardinality <= 0.9 && bytes > 0 && utf8(String([...seen.keys()][0] ?? "")) > 40) hints.push("Long text values: a code for them, with the text kept once in a small table, would be smaller.");
  return { table: table.name, column: column.name, type: column.type, rows, distinct, empty, cardinality: Math.round(cardinality * 1e4) / 1e4, encoding, bytes, rawBytes, share: 0, hidden: !!column.hidden, hints };
}

function numbers(values: readonly Cell[]): number[] {
  return values.filter((v): v is number => typeof v === "number");
}

/** The sizes of the columns and tables of a model. */
export function modelSize(def: Pick<ModelDefinition, "tables">): ModelSize {
  const tables: TableSize[] = def.tables.map((table) => {
    const columns = table.columns.map((c) => sizeColumn(table, c));
    const bytes = columns.reduce((s, c) => s + c.bytes, 0);
    for (const c of columns) c.share = bytes === 0 ? 0 : Math.round((c.bytes / bytes) * 1e4) / 1e4;
    return { table: table.name, rows: table.rowCount, bytes, rawBytes: columns.reduce((s, c) => s + c.rawBytes, 0), columns: [...columns].sort((a, b) => b.bytes - a.bytes) };
  });
  tables.sort((a, b) => b.bytes - a.bytes);
  return { bytes: tables.reduce((s, t) => s + t.bytes, 0), rawBytes: tables.reduce((s, t) => s + t.rawBytes, 0), tables, biggest: tables.flatMap((t) => t.columns).sort((a, b) => b.bytes - a.bytes) };
}

/** "1.2 MB" */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** The sizes as a CSV table, biggest column first. */
export function modelSizeCsv(size: ModelSize): string {
  const quote = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return ["table,column,type,rows,distinct,empty,encoding,bytes,plain_bytes,share_of_table", ...size.biggest.map((c) => [quote(c.table), quote(c.column), c.type, c.rows, c.distinct, c.empty, c.encoding, c.bytes, c.rawBytes, c.share].join(","))].join("\n");
}
