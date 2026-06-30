import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  direction: "rows" | "columns" | "both";
  threshold: number;   // fraction of nulls triggering drop; 1.0 = all-null
}
interface State { columnsToKeep: string[]; threshold: number; direction: string; }

const dropEmptyRecords: Transform<Params, State> = {
  id: "drop-empty-records",
  name: "Entirely Empty Record Pruning",
  category: "structural",
  priority: 9,
  description: "Drop rows and/or columns that are entirely (or nearly) null.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      direction: { type: "select", label: "Direction", enum: ["rows", "columns", "both"], default: "both" },
      threshold: { type: "number", label: "Null fraction threshold", minimum: 0, maximum: 1, default: 1.0 },
    },
    required: ["direction"],
  },

  fit(df: DataFrame, params: Params): State {
    const keepCols: string[] = [];
    if (params.direction === "columns" || params.direction === "both") {
      for (const col of df.columns) {
        const nullFraction = col.values.filter(v => v == null || v === "").length / (df.rowCount || 1);
        if (nullFraction < params.threshold) keepCols.push(col.name);
      }
    } else {
      keepCols.push(...df.columns.map(c => c.name));
    }
    return { columnsToKeep: keepCols, threshold: params.threshold, direction: params.direction };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const diagnostics: string[] = [];
    let currentDf = df;

    // Drop columns
    if (state.direction !== "rows") {
      const keepSet = new Set(state.columnsToKeep);
      const dropped = df.columns.filter(c => !keepSet.has(c.name)).length;
      currentDf = { ...currentDf, columns: currentDf.columns.filter(c => keepSet.has(c.name)) };
      if (dropped > 0) diagnostics.push(`Dropped ${dropped} empty column${dropped !== 1 ? "s" : ""}`);
    }

    // Drop rows
    if (state.direction !== "columns") {
      const before = currentDf.rowCount;
      const mask = Array.from({ length: currentDf.rowCount }, (_, i) => {
        const nullCount = currentDf.columns.filter(c => c.values[i] == null || c.values[i] === "").length;
        const fraction = nullCount / (currentDf.columns.length || 1);
        return fraction < state.threshold;
      });
      currentDf = {
        columns: currentDf.columns.map(c => ({ ...c, values: c.values.filter((_, i) => mask[i]) })),
        rowCount: mask.filter(Boolean).length,
      };
      const dropped = before - currentDf.rowCount;
      if (dropped > 0) diagnostics.push(`Dropped ${dropped} empty row${dropped !== 1 ? "s" : ""}`);
    }

    if (diagnostics.length === 0) diagnostics.push("No empty records found");
    return { df: currentDf, diagnostics };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(dropEmptyRecords);
export { dropEmptyRecords };
