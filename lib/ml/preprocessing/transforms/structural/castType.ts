import type { Transform, DataFrame, TransformResult, ColumnType } from "../../types";
import { registerTransform } from "../../registry";
import { parseBooleanLike } from "../../booleanWords";
import { castSpecsOf } from "../../castSpecs";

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
      // Edited through the Data type form (components/studio/PrepFlowPanel/canvas/nodeForms/TypeCastNodeForm.tsx) — a table of every
      // column with its new type and what to do with a value that doesn't fit. That doesn't map onto any generic field type.
      columns: {
        type: "string",
        label: "Columns to change",
        description: "Which columns change type, and what to do with a value that can't be converted.",
        default: {},
      },
    },
    required: ["columns"],
  },

  fit(_df: DataFrame, params: Params): State {
    return { columns: castSpecsOf(params.columns) };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const diagnostics: string[] = [];
    let assertionPassed = true;
    let currentDf = df;
    const specs = castSpecsOf(state.columns);
    if (Object.keys(specs).length === 0) return { df, diagnostics: ["No column chosen, nothing to change"], assertionPassed };
    for (const [colName, spec] of Object.entries(specs)) {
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
            // An empty (or spaces-only) text cell is a missing value, not the number 0 that Number("") would make of it. The SQL twin
            // gives NULL here too.
            if (cleaned === "") return null;
            const n = Number(cleaned);
            if (Number.isNaN(n)) { failCount++; return spec.onFailure === "keep_original" ? v : null; }
            return targetType === "int64" ? Math.trunc(n) : n;
          }
          if (targetType === "boolean") {
            // Yes/No, Y/N, T/F, 1/0 and on/off as well as true/false: only a value that is none of those can't be converted. The
            // SQL twin (lib/dataHub/transform/castSql.ts) reads exactly the same words.
            const b = parseBooleanLike(v);
            if (b === null) { failCount++; return spec.onFailure === "keep_original" ? v : null; }
            return b;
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
    const n = Object.keys(castSpecsOf(state.columns)).length;
    return `Casts ${n} column${n !== 1 ? "s" : ""}`;
  },
};

registerTransform(castType);
export { castType };
