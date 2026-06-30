import type { Transform, DataFrame, TransformResult, Column } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  indexColumn: string;
  pivotColumn: string;
  valueColumn: string;
  aggFn: "first" | "sum" | "mean" | "count";
}
interface State {
  categories: string[];
  indexColumn: string;
  pivotColumn: string;
  valueColumn: string;
  aggFn: string;
}

const pivot: Transform<Params, State> = {
  id: "pivot",
  name: "Pivoting / Transposing",
  category: "structural",
  priority: 10,
  description: "Reshape data from long-form to wide-form by pivoting a column.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      indexColumn: { type: "columns", label: "Index column", required: true, columnRole: "input", minColumns: 1, maxColumns: 1 },
      pivotColumn: { type: "columns", label: "Pivot column (values become headers)", required: true, columnRole: "input", minColumns: 1, maxColumns: 1 },
      valueColumn: { type: "columns", label: "Value column", required: true, columnRole: "input", minColumns: 1, maxColumns: 1 },
      aggFn: { type: "select", label: "Aggregation", enum: ["first", "sum", "mean", "count"], default: "first" },
    },
    required: ["indexColumn", "pivotColumn", "valueColumn"],
  },

  fit(df: DataFrame, params: Params): State {
    const pivotCol = df.columns.find(c => c.name === params.pivotColumn);
    const categories = [...new Set(pivotCol?.values.filter(v => v != null).map(String) ?? [])].sort();
    return { categories, indexColumn: params.indexColumn, pivotColumn: params.pivotColumn, valueColumn: params.valueColumn, aggFn: params.aggFn };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const idxCol = df.columns.find(c => c.name === state.indexColumn);
    const pivCol = df.columns.find(c => c.name === state.pivotColumn);
    const valCol = df.columns.find(c => c.name === state.valueColumn);
    if (!idxCol || !pivCol || !valCol) {
      return { df, diagnostics: [`Column not found (${state.indexColumn}, ${state.pivotColumn}, or ${state.valueColumn})`] };
    }
    // Group by index key
    const groups = new Map<string, Map<string, number[]>>();
    const indexOrder: string[] = [];
    for (let i = 0; i < df.rowCount; i++) {
      const key = String(idxCol.values[i] ?? "");
      const cat = String(pivCol.values[i] ?? "");
      const val = Number(valCol.values[i]);
      if (!groups.has(key)) { groups.set(key, new Map()); indexOrder.push(key); }
      const catMap = groups.get(key)!;
      if (!catMap.has(cat)) catMap.set(cat, []);
      catMap.get(cat)!.push(val);
    }
    const deduped = [...new Set(indexOrder)];
    const indexValues: (string | number | boolean | null)[] = deduped;
    const pivotCols: Column[] = state.categories.map(cat => {
      const values = deduped.map(key => {
        const vals = groups.get(key)?.get(cat) ?? [];
        if (vals.length === 0) return null;
        if (state.aggFn === "first") return vals[0];
        if (state.aggFn === "sum") return vals.reduce((a, b) => a + b, 0);
        if (state.aggFn === "mean") return vals.reduce((a, b) => a + b, 0) / vals.length;
        if (state.aggFn === "count") return vals.length;
        return vals[0];
      });
      return { name: `${state.pivotColumn}_${cat}`, type: "float64" as const, values };
    });
    const resultColumns: Column[] = [
      { name: state.indexColumn, type: idxCol.type, values: indexValues },
      ...pivotCols,
    ];
    return { df: { columns: resultColumns, rowCount: deduped.length }, diagnostics: [`Pivoted ${df.rowCount} rows → ${deduped.length} rows, ${state.categories.length} categories`] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(pivot);
export { pivot };
