import type { Transform, DataFrame, TransformResult } from "../../types";
import { dfSelectColumns, dfDropColumns } from "../../types";
import { registerTransform } from "../../registry";

interface Params { action: "keep" | "remove"; columns: string[]; }
type State = object;

const columnSelect: Transform<Params, State> = {
  id: "column-select",
  name: "Keep / Remove Columns",
  category: "structural",
  priority: 8,
  description: "Keep only the selected columns, or remove them.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      action: { type: "select", label: "Action", enum: ["keep", "remove"], default: "keep" },
      columns: { type: "multiselect", label: "Columns", default: [], columnRole: "input" },
    },
    required: ["action", "columns"],
  },

  validateParams(params: Params): string | null {
    if (!params.columns?.length) return "Select at least one column.";
    return null;
  },

  fit(): State {
    return {};
  },

  transform(df: DataFrame, params: Params): TransformResult {
    const columns = params.columns ?? [];
    const out = params.action === "keep" ? dfSelectColumns(df, columns) : dfDropColumns(df, columns);
    return {
      df: out,
      diagnostics: [`${params.action === "keep" ? "Kept" : "Removed"} ${columns.length} column(s): ${out.columns.length} remain`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(columnSelect);
export { columnSelect };
