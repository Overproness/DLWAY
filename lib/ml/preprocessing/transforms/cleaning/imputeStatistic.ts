import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  strategy: "mean" | "median" | "mode";
  columns?: string[];
}
interface State {
  fillValues: Record<string, number | string>;
  strategy: string;
}

/** Welford's numerically stable running mean algorithm. */
function computeMean(vals: number[]): number {
  let mean = 0, count = 0;
  for (const v of vals) { count++; mean += (v - mean) / count; }
  return mean;
}

function computeMedian(vals: number[]): number {
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function computeMode(vals: (number | string)[]): number | string {
  const freq = new Map<number | string, number>();
  for (const v of vals) freq.set(v, (freq.get(v) ?? 0) + 1);
  let best: number | string = vals[0];
  let bestCount = 0;
  for (const [k, c] of freq) if (c > bestCount) { best = k; bestCount = c; }
  return best;
}

const imputeStatistic: Transform<Params, State> = {
  id: "impute-statistic",
  name: "Missing Value Imputation (Statistic)",
  category: "cleaning",
  priority: 10,
  description: "Fill null values with mean/median (numeric columns) or mode, the equivalent of sklearn's SimpleImputer(strategy='most_frequent'), on numeric or categorical columns, computed from training data.",
  workerRequired: false,
  trainingOnly: false,
  fitsOnTrainRows: true,
  paramsSchema: {
    properties: {
      strategy: {
        type: "select", label: "Strategy", enum: ["mean", "median", "mode"], default: "mean",
        description: "Mean/median require numeric columns. Mode (most frequent) also works on categorical (text) columns.",
      },
      columns: {
        type: "multiselect",
        label: "Columns to impute (empty = all eligible columns)",
        default: [],
        columnRole: "input",
        // Mean/median can only ever target numeric columns, but mode/"most frequent" is the
        // standard strategy for categorical columns (sklearn's SimpleImputer(strategy=
        // "most_frequent")) — restricting this to numeric types made mode-imputing a string
        // column (Sex, Embarked, Cabin, …) impossible: it wasn't even selectable here. fit()
        // below still narrows by the chosen strategy, so picking "mean" doesn't silently try to
        // average a string column.
        acceptedColumnTypes: ["float64", "int64", "string", "boolean"],
      },
    },
    required: ["strategy"],
  },

  fit(df: DataFrame, params: Params): State {
    const isEligible = (type: string) =>
      params.strategy === "mode"
        ? type === "float64" || type === "int64" || type === "string" || type === "boolean"
        : type === "float64" || type === "int64";
    const targets = params.columns?.length
      ? df.columns.filter(c => params.columns!.includes(c.name) && isEligible(c.type))
      : df.columns.filter(c => isEligible(c.type));
    const fillValues: Record<string, number | string> = {};
    for (const col of targets) {
      if (params.strategy === "mode") {
        const nonNull = col.values.filter(v => v != null) as (number | string)[];
        if (nonNull.length > 0) fillValues[col.name] = computeMode(nonNull);
      } else {
        const nums = col.values.filter((v): v is number => v != null && typeof v === "number");
        if (nums.length === 0) continue;
        fillValues[col.name] = params.strategy === "mean" ? computeMean(nums) : computeMedian(nums);
      }
    }
    return { fillValues, strategy: params.strategy };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    let filledTotal = 0;
    const columns = df.columns.map(col => {
      const fillVal = state.fillValues[col.name];
      if (fillVal == null) return col;
      let count = 0;
      const values = col.values.map(v => { if (v == null) { count++; return fillVal; } return v; });
      filledTotal += count;
      return { ...col, values };
    });
    return { df: { ...df, columns }, diagnostics: [`Filled ${filledTotal} null values with ${state.strategy}`] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  describeFit(state: State) {
    const entries = Object.entries(state.fillValues);
    return `${state.strategy}: ${entries.slice(0, 3).map(([k, v]) => `${k}=${typeof v === "number" ? v.toFixed(3) : v}`).join(", ")}${entries.length > 3 ? "…" : ""}`;
  },
};

registerTransform(imputeStatistic);
export { imputeStatistic };
