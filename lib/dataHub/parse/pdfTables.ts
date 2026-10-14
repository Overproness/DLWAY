// Tables in a PDF: the text of a page comes with where each piece sits, so rows are the pieces that share a height and columns are where the first row's cells are. A run of two or more rows with at least two cells each is a table;
// a line with a single piece of text ends it. The header is the first row. This reads tables that are laid out as text on a grid (invoices, statements, reports), not scanned pictures of tables (those need OCR) and not tables
// drawn with ruled lines and merged cells.

import type { DataHubCell } from "../types";
import { parsePdfDocument } from "./pdfDocument";
import type { ParsedTable } from "./documentRows";

export interface PositionedBlock {
  text: string;
  /** [left, top, width, height] in points, measured from the top left of the page. */
  bbox: [number, number, number, number] | number[];
}

export interface PdfTable {
  page: number;
  headers: string[];
  rows: string[][];
}

const centre = (b: PositionedBlock): number => b.bbox[0] + b.bbox[2] / 2;

/** The tables of one page, from its text blocks. */
export function tablesOfPage(page: number, blocks: readonly PositionedBlock[]): PdfTable[] {
  const text = blocks.filter((b) => b.text.trim() !== "");
  // Rows: blocks whose vertical centres are within a few points, top to bottom.
  const sorted = [...text].sort((a, b) => a.bbox[1] + a.bbox[3] / 2 - (b.bbox[1] + b.bbox[3] / 2) || a.bbox[0] - b.bbox[0]);
  const rows: PositionedBlock[][] = [];
  for (const b of sorted) {
    const y = b.bbox[1] + b.bbox[3] / 2;
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].bbox[1] + row[0].bbox[3] / 2 - y) <= Math.max(3, b.bbox[3] * 0.5)) row.push(b);
    else rows.push([b]);
  }
  rows.forEach((r) => r.sort((a, b) => a.bbox[0] - b.bbox[0]));
  const tables: PdfTable[] = [];
  let run: PositionedBlock[][] = [];
  const flush = (): void => {
    if (run.length >= 2) {
      const header = run[0];
      const centres = header.map(centre);
      const body = run.slice(1).map((r) => {
        const cells = new Array<string>(header.length).fill("");
        for (const b of r) {
          let best = 0;
          for (let c = 1; c < centres.length; c++) if (Math.abs(centres[c] - centre(b)) < Math.abs(centres[best] - centre(b))) best = c;
          cells[best] = cells[best] ? `${cells[best]} ${b.text.trim()}` : b.text.trim();
        }
        return cells;
      });
      tables.push({ page, headers: header.map((b) => b.text.trim()), rows: body });
    }
    run = [];
  };
  for (const r of rows) {
    if (r.length >= 2) run.push(r);
    else flush();
  }
  flush();
  return tables;
}

/** All the tables of a PDF (or of the given pages: 1-based), as one table per table found. */
export async function extractPdfTables(buffer: ArrayBuffer, options: { pages?: number[] } = {}): Promise<PdfTable[]> {
  const pages = await parsePdfDocument(buffer, { maxPages: Infinity });
  const wanted = options.pages ? new Set(options.pages) : null;
  return pages.filter((p) => !wanted || wanted.has(p.page)).flatMap((p) => tablesOfPage(p.page, p.blocks as PositionedBlock[]));
}

/** The tables of many PDFs put under each other (matching headers): file, page and the table's own columns. A table whose headers differ from the first one's becomes its own block of rows after it, with empty cells for what it lacks. */
export async function unionPdfTables(files: { name: string; buffer: ArrayBuffer }[], options: { pages?: number[] } = {}): Promise<ParsedTable> {
  const headers: string[] = ["source_file", "page"];
  const rows: { file: string; page: number; cells: Record<string, string> }[] = [];
  for (const f of files) {
    for (const t of await extractPdfTables(f.buffer, options)) {
      for (const h of t.headers) if (!headers.includes(h)) headers.push(h);
      for (const r of t.rows) rows.push({ file: f.name, page: t.page, cells: Object.fromEntries(t.headers.map((h, i) => [h, r[i]])) });
    }
  }
  return { headers, rows: rows.map((r): DataHubCell[] => headers.map((h) => (h === "source_file" ? r.file : h === "page" ? r.page : (r.cells[h] ?? "")))) };
}
