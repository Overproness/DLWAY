import type { CellValue } from "./types";

// PowerBI/Excel-style column formatting: a display transform layered on top of the underlying
// value via DataFrame.metadata.columnFormats, NOT a value mutation. This matters because
// "Currency"/"Percentage" in PowerBI are presentational — the underlying number is unchanged and
// still usable by downstream aggregations/scaling. Storing format as DataFrame metadata (rather
// than rewriting values to formatted strings) keeps that property in this engine too — see
// transforms/structural/formatColumn.ts, which writes this spec without touching `values`.

export type ColumnFormatKind = "number" | "currency" | "percentage" | "date" | "time" | "datetime" | "text";

export interface ColumnFormatSpec {
  kind: ColumnFormatKind;
  currencySymbol?: string;
  decimalPlaces?: number;
  thousandsSeparator?: boolean;
  /** If true, a value like 42 is displayed as "42%"; if false (default), 0.42 is displayed as "42%". */
  percentageAlreadyScaled?: boolean;
  dateFormat?: string;
  timeFormat?: string;
}

export const DATE_FORMAT_OPTIONS = ["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD", "MMM D, YYYY", "D MMM YYYY"];
export const TIME_FORMAT_OPTIONS = ["HH:mm", "HH:mm:ss", "hh:mm A", "hh:mm:ss A"];

function pad(n: number, width = 2): string {
  return String(Math.trunc(n)).padStart(width, "0");
}

function withThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatTime(d: Date, timeFormat: string): string {
  const h24 = d.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const tokens: Record<string, string> = {
    HH: pad(h24),
    hh: pad(h12),
    mm: pad(d.getMinutes()),
    ss: pad(d.getSeconds()),
    A: h24 < 12 ? "AM" : "PM",
  };
  let out = timeFormat;
  for (const token of ["HH", "hh", "mm", "ss", "A"]) out = out.split(token).join(tokens[token]);
  return out;
}

function formatDate(d: Date, dateFormat: string): string {
  const tokens: Record<string, string> = {
    YYYY: String(d.getFullYear()),
    MMM: d.toLocaleString("en-US", { month: "short" }),
    MM: pad(d.getMonth() + 1),
    DD: pad(d.getDate()),
    D: String(d.getDate()),
  };
  let out = dateFormat;
  // Longest tokens first so "MMM" isn't partially consumed by "MM".
  for (const token of ["YYYY", "MMM", "MM", "DD", "D"]) out = out.split(token).join(tokens[token]);
  return out;
}

/** Renders a raw cell value per its column's format spec. Never mutates the value — purely a
 *  display transform, called from the grid (DataPreview.tsx). Falls back to String(value) for
 *  anything that doesn't parse (e.g. a non-numeric string formatted as currency). */
export function formatCellValue(value: CellValue, spec: ColumnFormatSpec): string {
  if (value == null) return "";
  switch (spec.kind) {
    case "currency": {
      const n = Number(value);
      if (Number.isNaN(n)) return String(value);
      const decimals = spec.decimalPlaces ?? 2;
      const [intPart, decPart] = Math.abs(n).toFixed(decimals).split(".");
      const grouped = spec.thousandsSeparator !== false ? withThousands(intPart) : intPart;
      return `${n < 0 ? "-" : ""}${spec.currencySymbol ?? "$"}${grouped}${decPart ? `.${decPart}` : ""}`;
    }
    case "percentage": {
      const n = Number(value);
      if (Number.isNaN(n)) return String(value);
      const decimals = spec.decimalPlaces ?? 1;
      const pct = spec.percentageAlreadyScaled ? n : n * 100;
      return `${pct.toFixed(decimals)}%`;
    }
    case "number": {
      const n = Number(value);
      if (Number.isNaN(n)) return String(value);
      const decimals = spec.decimalPlaces ?? 0;
      const [intPart, decPart] = Math.abs(n).toFixed(decimals).split(".");
      const grouped = spec.thousandsSeparator !== false ? withThousands(intPart) : intPart;
      return `${n < 0 ? "-" : ""}${grouped}${decPart ? `.${decPart}` : ""}`;
    }
    case "date": {
      const d = new Date(String(value));
      if (Number.isNaN(d.getTime())) return String(value);
      return formatDate(d, spec.dateFormat ?? "MM/DD/YYYY");
    }
    case "datetime": {
      const d = new Date(String(value));
      if (Number.isNaN(d.getTime())) return String(value);
      return `${formatDate(d, spec.dateFormat ?? "MM/DD/YYYY")} ${formatTime(d, spec.timeFormat ?? "HH:mm")}`;
    }
    case "time": {
      const d = new Date(String(value));
      if (Number.isNaN(d.getTime())) return String(value);
      return formatTime(d, spec.timeFormat ?? "HH:mm");
    }
    case "text":
    default:
      return String(value);
  }
}
