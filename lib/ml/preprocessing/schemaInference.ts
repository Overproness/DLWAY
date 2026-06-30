import type { ColumnType } from "./types";
import type { ColumnMeta, DatasetSchema, SchemaDriftReport } from "./columnSchema";
import { SAMPLE_LIMIT, SAMPLE_VALUES_LIMIT } from "./constants";

type RawCell = string | number | boolean | null | undefined;

export function inferSchema(
  datasetId: string,
  datasetName: string,
  headers: string[],
  rows: RawCell[][],
  sourceKind: "file" | "databaseQuery" = "file",
): DatasetSchema {
  const sampleRows = rows.slice(0, SAMPLE_LIMIT);
  const columns: ColumnMeta[] = headers.map((name, colIdx) =>
    inferColumn(name, sampleRows.map((row) => row[colIdx])),
  );

  return {
    datasetId,
    datasetName,
    rowCount: rows.length,
    columns,
    inferredAt: Date.now(),
    sourceKind,
  };
}

function inferColumn(name: string, values: RawCell[]): ColumnMeta {
  const nonNull = values.filter(
    (value) =>
      value !== null &&
      value !== undefined &&
      value !== "" &&
      !(typeof value === "number" && Number.isNaN(value)),
  );
  const nullable = nonNull.length < values.length;

  let type: ColumnType = "unknown";
  let min: number | undefined;
  let max: number | undefined;
  let meanLength: number | undefined;

  const numericValues = nonNull.filter(
    (value) =>
      typeof value === "number" ||
      (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))),
  );
  const isAllNumeric = numericValues.length === nonNull.length && nonNull.length > 0;

  if (isAllNumeric) {
    const nums = numericValues.map((value) => (typeof value === "number" ? value : Number(value)));
    min = Math.min(...nums);
    max = Math.max(...nums);
    type = nums.every((value) => Number.isInteger(value)) ? "int64" : "float64";
  } else if (
    nonNull.length > 0 &&
    nonNull.every(
      (value) =>
        value === true ||
        value === false ||
        value === "true" ||
        value === "false" ||
        value === "1" ||
        value === "0",
    )
  ) {
    type = "boolean";
  } else if (nonNull.length > 0 && nonNull.every((value) => isDatelike(String(value)))) {
    type = "datetime";
  } else if (nonNull.length > 0) {
    type = "string";
    const lengths = nonNull.map((value) => String(value).length);
    meanLength = lengths.reduce((sum, value) => sum + value, 0) / lengths.length;
  }

  const uniqueValues = new Set(nonNull.map((value) => String(value)));
  const sampleValues: (string | number | null)[] = [];
  const seen = new Set<string>();

  for (const value of nonNull) {
    const key = String(value);
    if (seen.has(key)) continue;
    seen.add(key);
    sampleValues.push(typeof value === "number" ? value : String(value));
    if (sampleValues.length >= SAMPLE_VALUES_LIMIT) break;
  }

  return { name, type, nullable, uniqueCount: uniqueValues.size, sampleValues, min, max, meanLength };
}

function isDatelike(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?Z?$/.test(value) ||
    /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(value)
  );
}

export function detectSchemaDrift(
  previousSchema: DatasetSchema,
  newSchema: DatasetSchema,
): SchemaDriftReport {
  const prevMap = new Map(previousSchema.columns.map((column) => [column.name, column]));
  const newMap = new Map(newSchema.columns.map((column) => [column.name, column]));

  const addedColumns = newSchema.columns
    .filter((column) => !prevMap.has(column.name))
    .map((column) => column.name);

  const removedColumns = previousSchema.columns
    .filter((column) => !newMap.has(column.name))
    .map((column) => column.name);

  const typeChangedColumns = previousSchema.columns
    .filter((column) => newMap.has(column.name) && newMap.get(column.name)?.type !== column.type)
    .map((column) => ({
      name: column.name,
      was: column.type,
      now: newMap.get(column.name)!.type,
    }));

  const nullabilityChangedColumns = previousSchema.columns
    .filter((column) => newMap.has(column.name) && newMap.get(column.name)?.nullable !== column.nullable)
    .map((column) => column.name);

  return {
    hasDrift:
      addedColumns.length > 0 ||
      removedColumns.length > 0 ||
      typeChangedColumns.length > 0 ||
      nullabilityChangedColumns.length > 0,
    addedColumns,
    removedColumns,
    typeChangedColumns,
    nullabilityChangedColumns,
  };
}
