import type { Transform, DataFrame, TransformResult } from "../../types";
import { inferColumnType } from "../../../../database/rows";
import { registerTransform } from "../../registry";

interface Params { rowIndex: number; }
interface State { newNames: string[]; sourceRowIndex: number; }

const promoteHeader: Transform<Params, State> = {
  id: "promote-header",
  name: "Row-to-Names Header Promotion",
  category: "structural",
  priority: 7,
  description: "Use a specific row's values as column headers (common for Excel imports).",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      rowIndex: { type: "number", label: "Row index to promote", minimum: 0, default: 0 },
    },
    required: ["rowIndex"],
  },

  fit(df: DataFrame, params: Params): State {
    const row = df.columns.map(c => String(c.values[params.rowIndex] ?? ""));
    const used = new Map<string, number>();
    const newNames = row.map(name => {
      const base = name.trim() || "col";
      const count = used.get(base) ?? 0;
      const final = count === 0 ? base : `${base}_${count + 1}`;
      used.set(base, count + 1);
      return final;
    });
    return { newNames, sourceRowIndex: params.rowIndex };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const newColumns = df.columns.map((col, i) => {
      const newValues = col.values.filter((_, j) => j !== state.sourceRowIndex);
      const type = inferColumnType(newValues) as typeof col.type;
      return { name: state.newNames[i] ?? col.name, type, values: newValues };
    });
    return {
      df: { columns: newColumns, rowCount: df.rowCount - 1 },
      diagnostics: [`Promoted row ${state.sourceRowIndex} as header`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(promoteHeader);
export { promoteHeader };
