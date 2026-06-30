import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  columns: Record<string, "float64" | "int64" | "string" | "boolean" | "datetime">;
}
interface State {
  columns: Params["columns"];
}

const castType: Transform<Params, State> = {
  id: "cast-type",
  name: "Data Type Casting",
  category: "structural",
  priority: 10,
  description: "Cast columns to specified data types.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: {
        type: "string",
        label: "Column→Type map",
        description: "JSON object mapping column names to target types",
        default: "{}",
      },
    },
    required: ["columns"],
  },

  fit(df: DataFrame, params: Params): State {
    return { columns: params.columns };
  },

  transform(df: DataFrame, params: Params, state: State): TransformResult {
    const diagnostics: string[] = [];
    let currentDf = df;
    for (const [colName, targetType] of Object.entries(state.columns)) {
      const colIdx = currentDf.columns.findIndex(c => c.name === colName);
      if (colIdx < 0) { diagnostics.push(`Column "${colName}" not found`); continue; }
      const col = currentDf.columns[colIdx];
      let nullCount = 0;
      const newValues = col.values.map(v => {
        if (v == null) return null;
        try {
          if (targetType === "float64" || targetType === "int64") {
            const n = Number(v);
            if (Number.isNaN(n)) { nullCount++; return null; }
            return targetType === "int64" ? Math.trunc(n) : n;
          }
          if (targetType === "boolean") {
            return v === "true" || v === "1" || v === 1 || v === true;
          }
          if (targetType === "datetime") {
            const d = new Date(String(v));
            if (Number.isNaN(d.getTime())) { nullCount++; return null; }
            return d.toISOString();
          }
          return String(v);
        } catch {
          nullCount++;
          return null;
        }
      });
      if (nullCount > 0) diagnostics.push(`"${colName}": ${nullCount} values failed cast to ${targetType} → null`);
      const newColumns = [...currentDf.columns];
      newColumns[colIdx] = { name: colName, type: targetType, values: newValues };
      currentDf = { ...currentDf, columns: newColumns };
    }
    return { df: currentDf, diagnostics };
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
