import type { ColumnMeta, DatabaseRowsResult } from "./types";

export function cellToStudioValue(value: unknown): string | number {
  if (typeof value === "number") return Number.isFinite(value) ? value : "";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") {
    const numeric = Number(value);
    return Number.isNaN(numeric) || value.trim() === "" ? value : numeric;
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString();
  if (value == null) return "";
  return JSON.stringify(value);
}

export function inferColumnType(values: unknown[]): string {
  const nonEmpty = values.filter((value) => value !== null && value !== undefined && value !== "");
  if (nonEmpty.length === 0) return "unknown";
  if (nonEmpty.every((value) => typeof value === "number" || (!Number.isNaN(Number(value)) && String(value).trim() !== ""))) {
    return "float64";
  }
  if (nonEmpty.every((value) => value instanceof Date || !Number.isNaN(Date.parse(String(value))))) {
    return "datetime";
  }
  if (nonEmpty.every((value) => typeof value === "boolean")) return "boolean";
  return "string";
}

export function rowsFromRecords(
  records: Record<string, unknown>[],
  columns?: ColumnMeta[],
  rowCountEstimate?: number | null,
  offset = 0,
  limit = records.length,
): DatabaseRowsResult {
  const headers = columns?.length
    ? columns.map((column) => column.name)
    : Array.from(new Set(records.flatMap((record) => Object.keys(record))));
  const normalizedRows = records.map((record) => headers.map((header) => cellToStudioValue(record[header])));
  const normalizedRecords = normalizedRows.map((row) => {
    const normalized: Record<string, string | number> = {};
    headers.forEach((header, index) => {
      normalized[header] = row[index];
    });
    return normalized;
  });
  const inferredColumns = headers.map((header, index): ColumnMeta => {
    const provided = columns?.find((column) => column.name === header);
    return {
      name: header,
      type: provided?.type || inferColumnType(records.map((record) => record[header])),
      nullable: provided?.nullable,
      ordinal: provided?.ordinal ?? index + 1,
    };
  });
  const nextOffset = records.length >= limit ? offset + records.length : null;
  return {
    headers,
    rows: normalizedRows,
    records: normalizedRecords,
    columns: inferredColumns,
    rowCountEstimate,
    nextOffset,
  };
}
