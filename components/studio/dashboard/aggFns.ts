// dashboard/aggFns.ts
// Per-measure aggregation functions (Power BI's Sum/Average/Count/Min/Max/
// Median picker on a Values-well field) — shared by the in-browser grouping
// logic in chartData.ts and the Shelf badge UI.
import { aggregateCells as aggregateColumnCells } from "@/lib/formula/values";
import type { AggFn, Field } from "./types";

export const AGG_LABELS: Record<AggFn, string> = {
  sum: "SUM",
  avg: "AVG",
  count: "COUNT",
  distinct: "DISTINCT",
  min: "MIN",
  max: "MAX",
  median: "MEDIAN",
  product: "PRODUCT",
  countNumbers: "COUNT NUM",
  stdev: "STDEV",
  stdevp: "STDEV.P",
  var: "VAR",
  varp: "VAR.P",
  countYes: "COUNT YES",
  percentYes: "% YES",
  countNo: "COUNT NO",
};

export const AGG_OPTIONS: AggFn[] = ["sum", "avg", "count", "distinct", "min", "max", "median", "product", "countNumbers", "stdev", "stdevp", "var", "varp"];

/** What a true/false field can be counted as: how many are Yes (the default), the share that are Yes, how many are No, and the two counts every field has. */
export const BOOLEAN_AGG_OPTIONS: AggFn[] = ["countYes", "percentYes", "countNo", "count", "distinct"];

/** The calculations a field offers on a Values well: the usual ones, or the true/false ones for a true/false field. */
export const aggOptionsFor = (field: Pick<Field, "booleanWords">): AggFn[] => (field.booleanWords ? BOOLEAN_AGG_OPTIONS : AGG_OPTIONS);

/** The calculation a field gets when it is dropped on a Values well: Count of Yes for a true/false field, else Count (a text or date field is counted). */
export const defaultAggFor = (field: Pick<Field, "booleanWords" | "agg">): AggFn => field.agg ?? (field.booleanWords ? "countYes" : "count");

/** What a person reads: "Count (distinct)" rather than DISTINCT. */
export const AGG_NAMES: Record<AggFn, string> = {
  sum: "Sum",
  avg: "Average",
  count: "Count",
  distinct: "Count (distinct)",
  min: "Minimum",
  max: "Maximum",
  median: "Median",
  product: "Product",
  countNumbers: "Count (numbers only)",
  stdev: "Standard deviation (sample)",
  stdevp: "Standard deviation (population)",
  var: "Variance (sample)",
  varp: "Variance (population)",
  countYes: "Count of Yes",
  percentYes: "% Yes",
  countNo: "Count of No",
};

/** The calculation as a person reads it for this field: "Count of Yes" becomes "Count of Y" or "Count of True" when that is how the data writes it. */
export function aggName(agg: AggFn, field?: Pick<Field, "booleanWords">): string {
  const [yes, no] = field?.booleanWords ?? ["Yes", "No"];
  if (agg === "countYes") return `Count of ${yes}`;
  if (agg === "percentYes") return `% ${yes}`;
  if (agg === "countNo") return `Count of ${no}`;
  return AGG_NAMES[agg];
}

/** The value every field list offers: how many rows are in each bar, slice or card. Not a column of the data; each row counts as 1. */
export const ROWS_FIELD_ID = "__rows__";
export const ROWS_FIELD: Field = { id: ROWS_FIELD_ID, name: "Number of rows", type: "measure", agg: "count" };

/** The cell a row holds for a field. The built-in "Number of rows" is 1 on every row. */
export function cellOf(row: Record<string, unknown>, fieldId: string): unknown {
  return fieldId === ROWS_FIELD_ID ? 1 : row[fieldId];
}

/** One number from some cells of a column: Sum, Average, Count and the rest, empty cells left out. The rules live in lib/formula/values.ts so a
 *  formula's SUM([x]) and a bar's Sum of x always agree. */
export function aggregateCells(cells: readonly unknown[], agg: AggFn): number {
  return aggregateColumnCells(cells, agg);
}

/** Aggregates numbers already extracted. Kept for callers that hold plain numbers; a column's cells go through aggregateCells. */
export function aggregateValues(values: number[], agg: AggFn): number {
  return aggregateCells(values, agg);
}
