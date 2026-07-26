import type { Transform, DataFrame, TransformResult, ColumnType } from "../../types";
import { registerTransform } from "../../registry";

export type CastTargetType = "float64" | "int64" | "string" | "boolean" | "datetime";
export type CastOnFailure = "null" | "error" | "keep_original";

export interface ColumnCastSpec {
  targetType: CastTargetType;
  /** null: failed values become null (default, previous behavior). error: the whole cast run
   *  is flagged via assertionPassed=false and diagnostics, values still null out (there's no
   *  row-level abort concept in this engine — "error" surfaces the problem instead of silently
   *  proceeding, matching PLAN 3.6's per-column on_failure options). keep_original: failed
   *  values keep their pre-cast value instead of being nulled. */
  onFailure: CastOnFailure;
}

interface Params {
  columns: Record<string, ColumnCastSpec>;
}
interface State {
  columns: Params["columns"];
}

const castType: Transform<Params, State> = {
  id: "cast-type",
  name: "Data Type Casting",
  category: "structural",
  priority: 10,
  description: "Cast columns to specified data types, with a per-column on-failure behavior.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      // Edited via the bespoke Type Cast node panel's per-column table (column / current type /
      // target type / on-failure) — doesn't map onto any existing generic field type.
      columns: {
        type: "string",
        label: "Column cast specs (edit via node panel)",
        description: "JSON object mapping column names to {targetType, onFailure}",
        default: "{}",
      },
    },
    required: ["columns"],
  },

  fit(_df: DataFrame, params: Params): State {
    return { columns: params.columns };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const diagnostics: string[] = [];
    let assertionPassed = true;
    let currentDf = df;
    for (const [colName, spec] of Object.entries(state.columns)) {
      const colIdx = currentDf.columns.findIndex(c => c.name === colName);
      if (colIdx < 0) { diagnostics.push(`Column "${colName}" not found`); continue; }
      const col = currentDf.columns[colIdx];
      const targetType = spec.targetType;
      let failCount = 0;
      const newValues = col.values.map(v => {
        if (v == null) return null;
        try {
          if (targetType === "float64" || targetType === "int64") {
            // Strip thousands separators ("1,234" -> "1234") before parsing — Number() doesn't
            // do this itself and would otherwise fail every comma-grouped numeric string.
            const cleaned = typeof v === "string" ? v.trim().replace(/,/g, "") : v;
            const n = Number(cleaned);
            if (Number.isNaN(n)) { failCount++; return spec.onFailure === "keep_original" ? v : null; }
            return targetType === "int64" ? Math.trunc(n) : n;
          }
          if (targetType === "boolean") {
            return v === "true" || v === "1" || v === 1 || v === true;
          }
          if (targetType === "datetime") {
            const d = new Date(String(v));
            if (Number.isNaN(d.getTime())) { failCount++; return spec.onFailure === "keep_original" ? v : null; }
            return d.toISOString();
          }
          return String(v);
        } catch {
          failCount++;
          return spec.onFailure === "keep_original" ? v : null;
        }
      });
      if (failCount > 0) {
        const outcome = spec.onFailure === "keep_original" ? "kept original value" : "→ null";
        diagnostics.push(`"${colName}": ${failCount} values failed cast to ${targetType} (${outcome})`);
        if (spec.onFailure === "error") assertionPassed = false;
      }
      const newColumns = [...currentDf.columns];
      // Values may be a mix of the target type and pass-through originals (keep_original), so
      // the column's declared type only updates to targetType when nothing was kept as-is.
      const columnType: ColumnType = failCount > 0 && spec.onFailure === "keep_original" ? col.type : targetType;
      newColumns[colIdx] = { name: colName, type: columnType, values: newValues };
      currentDf = { ...currentDf, columns: newColumns };
    }
    return { df: currentDf, diagnostics, assertionPassed };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  describeFit(state: State) {
    const n = Object.keys(state.columns).length;
    return `Casts ${n} column${n !== 1 ? "s" : ""}`;
  },
};

registerTransform(castType);
export { castType };
