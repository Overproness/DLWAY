import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

type RollFn = "mean" | "sum" | "std" | "min" | "max";

interface Params { columns?: string[]; window: number; fn: RollFn; minPeriods: number; }
interface State { columns: string[]; window: number; fn: RollFn; minPeriods: number; }

function rollingAgg(values: (number | string | boolean | null)[], window: number, fn: RollFn, minPeriods: number): (number | null)[] {
  const n = values.length;
  const out: (number | null)[] = new Array(n).fill(null);
  const buf: number[] = [];

  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v != null && typeof v === "number" && !isNaN(v)) buf.push(v);
    if (buf.length > window) buf.shift();
    if (buf.length < (minPeriods ?? 1)) { out[i] = null; continue; }

    if (fn === "sum") out[i] = buf.reduce((a, b) => a + b, 0);
    else if (fn === "mean") out[i] = buf.reduce((a, b) => a + b, 0) / buf.length;
    else if (fn === "min") out[i] = Math.min(...buf);
    else if (fn === "max") out[i] = Math.max(...buf);
    else if (fn === "std") {
      const m = buf.reduce((a, b) => a + b, 0) / buf.length;
      const variance = buf.reduce((a, b) => a + (b - m) ** 2, 0) / (buf.length - 1 || 1);
      out[i] = Math.sqrt(variance);
    }
  }
  return out;
}

const rollingWindow: Transform<Params, State> = {
  id: "rolling-window",
  name: "Rolling Window Aggregations",
  category: "timeseries",
  priority: 9,
  description: "Apply mean, sum, min, max, or std over a sliding window for time-series columns.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Columns (empty = all numeric)", default: [], columnRole: "input", acceptedColumnTypes: ["float64", "int64"] },
      window: { type: "number", label: "Window size", minimum: 2, default: 3 },
      fn: { type: "select", label: "Aggregation function", enum: ["mean","sum","std","min","max"], default: "mean" },
      minPeriods: { type: "number", label: "Min observations in window", minimum: 1, default: 1 },
    },
    required: ["window", "fn"],
  },

  fit(df: DataFrame, params: Params): State {
    const targets = params.columns?.length
      ? params.columns
      : df.columns.filter(c => c.type === "float64" || c.type === "int64").map(c => c.name);
    return { columns: targets, window: params.window ?? 3, fn: params.fn ?? "mean", minPeriods: params.minPeriods ?? 1 };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    if (df.rowCount <= 1) {
      return { df, diagnostics: ["rolling-window is a no-op at inference for single-row input"] };
    }
    const { window, fn, minPeriods, columns } = state;
    const colSet = new Set(columns);
    const newCols = [...df.columns];

    for (const col of df.columns) {
      if (!colSet.has(col.name)) continue;
      const rolled = rollingAgg(col.values, window, fn, minPeriods);
      newCols.push({ name: `${col.name}_rolling_${window}_${fn}`, type: "float64", values: rolled });
    }

    return { df: { ...df, columns: newCols }, diagnostics: [`Rolling ${fn} window=${window} for ${columns.length} column(s)`] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(rollingWindow);
export { rollingWindow };
