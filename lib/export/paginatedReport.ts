// lib/export/paginatedReport.ts
// Paginated, fixed-layout reports: a report header on the first page, a page header and footer with the page number on each, the rows grouped by a column with a heading for each group, a subtotal
// line at the end of a group, a page break between groups, a grand total, and subreports — a second table shown under each group, the rows of it that belong to the group. What is on a page is
// worked out before anything is drawn, so "Page 2 of 5" is true.
import { fitText, PdfDocument, textWidth, type PaperSize, type PdfInfo } from "./pdf";
import { formatDateUtc } from "./csv";
import { formatCellValue, type ColumnFormatSpec } from "@/lib/ml/preprocessing/columnFormat";
import type { CellValue } from "@/lib/ml/preprocessing/types";

export interface ReportColumn {
  name: string;
  /** Add this column up in the subtotal and total lines. */
  total?: "sum" | "avg" | "count";
  format?: ColumnFormatSpec;
  align?: "left" | "right";
  width?: number;
}

export interface Subreport {
  title: string;
  columns: ReportColumn[];
  rows: readonly (readonly CellValue[])[];
  /** The column of the main table that names the group, and the column of this table that holds the same name. */
  link: { main: string; sub: string };
}

export interface ReportSpec {
  title: string;
  subtitle?: string;
  columns: ReportColumn[];
  rows: readonly (readonly CellValue[])[];
  groupBy?: string;
  /** Each group starts on a new page. */
  pageBreakPerGroup?: boolean;
  subreports?: Subreport[];
  paper?: PaperSize;
  orientation?: "portrait" | "landscape";
  /** Text for the top and bottom of every page; &P and &N are the page and the number of pages, &D the date. */
  pageHeader?: string;
  pageFooter?: string;
  label?: string;
  info?: PdfInfo;
  now?: Date;
}

type Block =
  | { kind: "report-header" }
  | { kind: "group-header"; text: string }
  | { kind: "columns"; of: "main" | number }
  | { kind: "row"; of: "main" | number; cells: string[]; numeric: boolean[] }
  | { kind: "subtotal"; text: string; cells: string[] }
  | { kind: "subreport-title"; text: string }
  | { kind: "total"; cells: string[] }
  | { kind: "spacer" };

const SIZE = 9;
const ROW = 14;

function summarize(columns: readonly ReportColumn[], rows: readonly (readonly CellValue[])[], label: string): string[] {
  return columns.map((c, i) => {
    if (i === 0 && !c.total) return label;
    if (!c.total) return "";
    const nums = rows.map((r) => r[i]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const value = c.total === "count" ? rows.filter((r) => r[i] !== null && r[i] !== undefined && r[i] !== "").length : c.total === "avg" ? (nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0) : nums.reduce((a, b) => a + b, 0);
    return c.format ? formatCellValue(value, c.format) : Number.isInteger(value) ? String(value) : value.toFixed(2);
  });
}

const show = (v: CellValue | undefined, c: ReportColumn): string => (v === null || v === undefined ? "" : c.format ? formatCellValue(v, c.format) : String(v));

/** The report as a PDF, and how many pages it came to. */
export function paginatedReport(spec: ReportSpec): { bytes: Uint8Array; pages: number; groups: number } {
  const at = spec.columns.findIndex((c) => c.name === spec.groupBy);
  if (spec.groupBy && at < 0) throw new Error(`There is no column "${spec.groupBy}" to group the report by.`);
  const groups = new Map<string, (readonly CellValue[])[]>();
  for (const row of spec.rows) {
    const key = spec.groupBy ? String(row[at] ?? "(blank)") : "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  // the blocks, in order, and the breaks between pages
  const blocks: (Block & { newPage?: boolean })[] = [{ kind: "report-header" }];
  let first = true;
  for (const [name, rows] of groups) {
    if (spec.groupBy) blocks.push({ kind: "group-header", text: `${spec.groupBy}: ${name}`, newPage: spec.pageBreakPerGroup && !first } as Block & { newPage?: boolean });
    blocks.push({ kind: "columns", of: "main" });
    for (const row of rows) blocks.push({ kind: "row", of: "main", cells: spec.columns.map((c, i) => show(row[i], c)), numeric: spec.columns.map((_c, i) => typeof row[i] === "number") });
    if (spec.columns.some((c) => c.total)) blocks.push({ kind: "subtotal", text: spec.groupBy ? `Total, ${name}` : "Total", cells: summarize(spec.columns, rows, spec.groupBy ? `Total, ${name}` : "Total") });
    (spec.subreports ?? []).forEach((sub, n) => {
      const subAt = sub.columns.findIndex((c) => c.name === sub.link.sub);
      const mainAt = spec.columns.findIndex((c) => c.name === sub.link.main);
      if (subAt < 0 || mainAt < 0) throw new Error(`The subreport "${sub.title}" is linked on a column that is not there.`);
      const mine = sub.rows.filter((r) => String(r[subAt] ?? "") === name || (mainAt >= 0 && rows.some((m) => String(m[mainAt] ?? "") === String(r[subAt] ?? ""))));
      blocks.push({ kind: "spacer" }, { kind: "subreport-title", text: `${sub.title} (${mine.length})` }, { kind: "columns", of: n });
      for (const row of mine) blocks.push({ kind: "row", of: n, cells: sub.columns.map((c, i) => show(row[i], c)), numeric: sub.columns.map((_c, i) => typeof row[i] === "number") });
    });
    blocks.push({ kind: "spacer" });
    first = false;
  }
  if (spec.columns.some((c) => c.total) && groups.size > 0 && spec.groupBy) blocks.push({ kind: "total", cells: summarize(spec.columns, spec.rows, "Grand total") });

  const doc = new PdfDocument({ ...spec.info, title: spec.info?.title ?? spec.title, subject: spec.label ? `Sensitivity: ${spec.label}` : spec.info?.subject, keywords: spec.label ? `Sensitivity: ${spec.label}` : spec.info?.keywords, paper: spec.paper, orientation: spec.orientation });
  const margin = { top: 60, bottom: 54, left: 40, right: 40 };
  const usableW = doc.pageWidth - margin.left - margin.right;
  // as wide as the words in the header and the first rows, within limits, narrowed together when the table is wider than the page
  const colWidths = (cols: readonly ReportColumn[], rows: readonly (readonly CellValue[])[]): number[] => {
    const natural = cols.map((c, i) => c.width ?? Math.min(180, Math.max(48, ...[textWidth(c.name, SIZE, true), ...rows.slice(0, 200).map((r) => textWidth(show(r[i], c), SIZE))].map((w) => w + 12))));
    const sum = natural.reduce((a, b) => a + b, 0);
    return sum > usableW ? natural.map((w) => (w * usableW) / sum) : natural;
  };
  const mainW = colWidths(spec.columns, spec.rows);
  const subW = (spec.subreports ?? []).map((s) => colWidths(s.columns, s.rows));

  // paginate: a block that does not fit begins a page; a group header is kept with the row under it
  type Placed = { block: Block; y: number };
  const pages: Placed[][] = [[]];
  let y = margin.top;
  const heightOf = (b: Block): number => (b.kind === "report-header" ? 44 : b.kind === "group-header" ? 20 : b.kind === "spacer" ? 8 : ROW);
  const bottom = doc.pageHeight - margin.bottom;
  const newPage = () => { pages.push([]); y = margin.top; };
  blocks.forEach((b, i) => {
    const next = blocks[i + 1];
    const need = heightOf(b) + (b.kind === "group-header" || b.kind === "subreport-title" ? ROW * 3 : b.kind === "columns" ? ROW : 0) - (b.kind === "columns" ? 0 : 0);
    if ((b as { newPage?: boolean }).newPage && pages[pages.length - 1].length > 0) newPage();
    else if (y + need > bottom && pages[pages.length - 1].length > 0) newPage();
    // a column header repeats at the top of a page that continues a group
    if (b.kind === "row" && pages[pages.length - 1].length === 0 && pages.length > 1) {
      pages[pages.length - 1].push({ block: { kind: "columns", of: b.of }, y });
      y += ROW;
    }
    pages[pages.length - 1].push({ block: b, y });
    y += heightOf(b);
    void next;
  });

  const total = pages.length;
  const date = formatDateUtc((spec.now ?? new Date()).getTime(), "YYYY-MM-DD");
  const fill = (t: string | undefined, n: number) => (t ?? "").replace(/&P/g, String(n)).replace(/&N/g, String(total)).replace(/&D/g, date);
  pages.forEach((placed, n) => {
    const page = doc.addPage();
    if (spec.label) page.text(doc.pageWidth / 2, 24, spec.label, { size: 9, bold: true, color: "#b91c1c", align: "center" });
    if (spec.pageHeader) page.text(margin.left, 40, fill(spec.pageHeader, n + 1), { size: 8, color: "#475569" });
    page.line(margin.left, 46, doc.pageWidth - margin.right, 46, { color: "#cbd5e1" });
    page.line(margin.left, doc.pageHeight - margin.bottom + 8, doc.pageWidth - margin.right, doc.pageHeight - margin.bottom + 8, { color: "#cbd5e1" });
    page.text(margin.left, doc.pageHeight - margin.bottom + 24, fill(spec.pageFooter ?? "", n + 1), { size: 8, color: "#475569" });
    page.text(doc.pageWidth - margin.right, doc.pageHeight - margin.bottom + 24, `Page ${n + 1} of ${total}`, { size: 8, color: "#475569", align: "right" });
    for (const { block, y: top } of placed) {
      const base = top + ROW - 4;
      const cells = (texts: string[], widths: number[], style: { bold?: boolean; fill?: string; numeric?: boolean[]; align?: ("left" | "right" | undefined)[]; labelSpan?: number }) => {
        let x = margin.left;
        texts.forEach((t, i) => {
          if (style.fill) page.rect(x, top, widths[i], ROW, { fill: style.fill });
          const right = style.numeric?.[i] || style.align?.[i] === "right";
          // the label of a subtotal line runs over the empty cells before the first total
          const room = i === 0 && style.labelSpan ? widths.slice(0, style.labelSpan).reduce((a, b) => a + b, 0) : widths[i];
          if (t) page.text(right ? x + widths[i] - 4 : x + 4, base, fitText(t, room - 8, SIZE, style.bold), { size: SIZE, bold: style.bold, align: right ? "right" : "left" });
          x += widths[i];
        });
      };
      const labelSpan = Math.max(1, spec.columns.findIndex((c) => c.total));
      switch (block.kind) {
        case "report-header":
          page.text(margin.left, top + 18, spec.title, { size: 18, bold: true });
          if (spec.subtitle) page.text(margin.left, top + 34, spec.subtitle, { size: 10, color: "#475569" });
          break;
        case "group-header": page.text(margin.left, top + 14, block.text, { size: 12, bold: true, color: "#1e3a8a" }); break;
        case "spacer": break;
        case "subreport-title": page.text(margin.left + 12, base, block.text, { size: SIZE + 1, bold: true, color: "#475569" }); break;
        case "columns": {
          const cols = block.of === "main" ? spec.columns : spec.subreports![block.of].columns;
          cells(cols.map((c) => c.name), block.of === "main" ? mainW : subW[block.of], { bold: true, fill: "#e2e8f0", align: cols.map((c) => c.align) });
          break;
        }
        case "row": {
          const cols = block.of === "main" ? spec.columns : spec.subreports![block.of].columns;
          cells(block.cells, block.of === "main" ? mainW : subW[block.of], { numeric: block.numeric, align: cols.map((c) => c.align) });
          break;
        }
        case "subtotal": cells(block.cells, mainW, { bold: true, fill: "#f1f5f9", numeric: spec.columns.map((c) => !!c.total), labelSpan }); break;
        case "total": cells(block.cells, mainW, { bold: true, fill: "#dbeafe", numeric: spec.columns.map((c) => !!c.total), labelSpan }); break;
      }
    }
  });
  return { bytes: doc.save(), pages: total, groups: groups.size };
}
