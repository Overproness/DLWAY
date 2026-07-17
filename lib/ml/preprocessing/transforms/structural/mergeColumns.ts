import type { Transform, DataFrame, TransformResult, CellValue } from "../../types";
import { registerTransform } from "../../registry";

interface Params { columns: string[]; separator: string; resultColumnName: string; }
type State = object;

const mergeColumns: Transform<Params, State> = {
  id: "merge-columns",
  name: "Merge Columns",
  category: "structural",
  priority: 7,
  description: "Concatenate multiple columns into one, joined by a separator.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Columns to merge", default: [], columnRole: "input" },
      separator: { type: "string", label: "Separator", default: " " },
      resultColumnName: { type: "string", label: "Result column name", required: true, allowNewColumn: true },
    },
    required: ["columns", "resultColumnName"],
  },

  validateParams(params: Params): string | null {
    if (!params.columns || params.columns.length < 2) return "Pick at least two columns to merge.";
    if (!params.resultColumnName) return "Name the result column.";
    return null;
  },

  fit(): State {
    return {};
  },

  transform(df: DataFrame, params: Params): TransformResult {
    const cols = (params.columns ?? []).map((n) => df.columns.find((c) => c.name === n)).filter((c): c is DataFrame["columns"][number] => c != null);
    const values: CellValue[] = [];
    for (let i = 0; i < df.rowCount; i++) {
      values.push(cols.map((c) => (c.values[i] == null ? "" : String(c.values[i]))).join(params.separator ?? " "));
    }
    const newCol = { name: params.resultColumnName, type: "string" as const, values };
    return { df: { ...df, columns: [...df.columns, newCol] }, diagnostics: [`Merged ${cols.length} columns into "${params.resultColumnName}"`] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(mergeColumns);
export { mergeColumns };
