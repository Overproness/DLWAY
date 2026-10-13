import type { Transform, DataFrame, TransformResult, CellValue, SortKey } from "../../types";
import { registerTransform } from "../../registry";

interface Params { columns: SortKey[]; }
type State = object;

function compareValues(a: CellValue, b: CellValue): number {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

const sortRows: Transform<Params, State> = {
  id: "sort-rows",
  name: "Sort Rows",
  category: "row",
  priority: 6,
  description: "Sort rows by one or more columns.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: { type: "sortKeys", label: "Sort by", default: [], required: true },
    },
    required: ["columns"],
  },

  validateParams(params: Params): string | null {
    if (!params.columns?.length) return "Add at least one sort key.";
    return null;
  },

  fit(): State {
    return {};
  },

  transform(df: DataFrame, params: Params): TransformResult {
    const keys = params.columns ?? [];
    const colByName = new Map(df.columns.map((c) => [c.name, c]));
    const indices = Array.from({ length: df.rowCount }, (_, i) => i);
    indices.sort((ia, ib) => {
      for (const key of keys) {
        const col = colByName.get(key.column);
        if (!col) continue;
        const cmp = compareValues(col.values[ia], col.values[ib]);
        if (cmp !== 0) return key.direction === "desc" ? -cmp : cmp;
      }
      return 0;
    });
    const columns = df.columns.map((c) => ({ ...c, values: indices.map((i) => c.values[i]) }));
    return { df: { ...df, columns }, diagnostics: [`Sorted by ${keys.map((k) => k.column).join(", ")}`] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(sortRows);
export { sortRows };
