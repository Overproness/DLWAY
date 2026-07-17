// Thin wrapper around the Dashboard's calculated-field expression engine
// (components/studio/dashboard/calculatedFields.ts) so derive_column doesn't need a second
// parser. That engine already supports arithmetic, comparisons, boolean logic,
// IF/THEN/ELSEIF/ELSE/END, [Field Name] / bare-identifier field refs, and a small function
// library (ABS/ROUND/SQRT/LEN/UPPER/LOWER/CONTAINS/ISNULL/IFNULL/MIN/MAX) — reused as-is.
// Only a `col("name")` call-syntax variant is intentionally NOT added (bracket/bare-identifier
// syntax already covers the same need).
import { parseExpression, evalNode } from "@/components/studio/dashboard/calculatedFields";
import type { CellValue, DataFrame } from "./types";

export interface FormulaEvalResult {
  values: CellValue[];
  error: string | null;
}

/** Evaluates `expression` once per row of `df`, synthesizing a plain record per row from the
 *  columnar storage (cheap — done once at transform time, not per preview keystroke). */
export function evaluateFormulaColumn(df: DataFrame, expression: string): FormulaEvalResult {
  let ast: ReturnType<typeof parseExpression>;
  try {
    ast = parseExpression(expression);
  } catch (e) {
    return { values: [], error: e instanceof Error ? e.message : String(e) };
  }

  const values: CellValue[] = [];
  for (let i = 0; i < df.rowCount; i++) {
    const row: Record<string, unknown> = {};
    for (const col of df.columns) row[col.name] = col.values[i];
    try {
      const v = evalNode(ast, row);
      if (v == null) values.push(null);
      else if (typeof v === "number" || typeof v === "boolean") values.push(v);
      else values.push(String(v));
    } catch {
      values.push(null);
    }
  }
  return { values, error: null };
}
