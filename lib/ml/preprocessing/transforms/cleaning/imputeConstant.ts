import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { fillValue: string | number; columns?: string[]; }
interface State { fillValue: string | number; columns?: string[]; }

const imputeConstant: Transform<Params, State> = {
  id: "impute-constant",
  name: "Missing Value Imputation (Constant)",
  category: "cleaning",
  priority: 9,
  description: "Replace null values with a fixed constant (e.g. 0, -1, or \"Unknown\").",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      fillValue: { type: "string", label: "Fill value", default: "Unknown" },
      columns: { type: "multiselect", label: "Columns (empty = all)", default: [], columnRole: "input" },
    },
    required: ["fillValue"],
  },

  fit(_df: DataFrame, params: Params): State {
    return { fillValue: params.fillValue, columns: params.columns };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    let filled = 0;
    const targets = state.columns?.length ? new Set(state.columns) : null;
    const columns = df.columns.map(col => {
      if (targets && !targets.has(col.name)) return col;
      let count = 0;
      const values = col.values.map(v => { if (v == null) { count++; return state.fillValue; } return v; });
      filled += count;
      return { ...col, values };
    });
    return { df: { ...df, columns }, diagnostics: [`Filled ${filled} nulls with "${state.fillValue}"`] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(imputeConstant);
export { imputeConstant };
