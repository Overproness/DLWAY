import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { columns?: string[]; keepFirst: boolean; }
interface State {}

const deduplicateRows: Transform<Params, State> = {
  id: "deduplicate-rows",
  name: "Record Deduplication",
  category: "cleaning",
  priority: 10,
  description: "Remove duplicate rows based on selected columns.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Columns to check (empty = all)", default: [], columnRole: "input" },
      keepFirst: { type: "boolean", label: "Keep first occurrence", default: true },
    },
  },

  fit(_df: DataFrame, _params: Params): State { return {}; },

  transform(df: DataFrame, params: Params, _state: State): TransformResult {
    const targetIdx = params.columns?.length
      ? params.columns.map(n => df.columns.findIndex(c => c.name === n)).filter(i => i >= 0)
      : df.columns.map((_, i) => i);
    const seen = new Set<string>();
    const mask: boolean[] = [];
    for (let i = 0; i < df.rowCount; i++) {
      const key = JSON.stringify(targetIdx.map(ci => df.columns[ci].values[i]));
      if (seen.has(key)) { mask.push(false); }
      else { seen.add(key); mask.push(true); }
    }
    const kept = mask.filter(Boolean).length;
    const columns = df.columns.map(c => ({ ...c, values: c.values.filter((_, i) => mask[i]) }));
    return {
      df: { ...df, columns, rowCount: kept },
      diagnostics: [`Removed ${df.rowCount - kept} duplicate rows`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(deduplicateRows);
export { deduplicateRows };
