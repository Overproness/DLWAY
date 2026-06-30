import type { Transform, DataFrame, TransformResult, Column } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  idColumns: string[];
  valueColumns: string[];
  varName: string;
  valueName: string;
}
interface State { idColumns: string[]; valueColumns: string[]; varName: string; valueName: string; }

const melt: Transform<Params, State> = {
  id: "melt",
  name: "Unpivoting / Melting",
  category: "structural",
  priority: 10,
  description: "Convert wide-format data to long-form (tidy) key-value pairs.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      idColumns: { type: "multiselect", label: "ID columns (kept per row)", default: [], columnRole: "input" },
      valueColumns: { type: "multiselect", label: "Columns to melt", default: [], columnRole: "input" },
      varName: { type: "string", label: "Variable column name", default: "variable" },
      valueName: { type: "string", label: "Value column name", default: "value" },
    },
    required: ["valueColumns"],
  },

  fit(_df: DataFrame, params: Params): State {
    return { ...params };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const idCols = state.idColumns.map(n => df.columns.find(c => c.name === n)).filter(Boolean) as Column[];
    const valCols = state.valueColumns.map(n => df.columns.find(c => c.name === n)).filter(Boolean) as Column[];
    if (valCols.length === 0) return { df, diagnostics: ["No value columns found"] };
    const newRowCount = df.rowCount * valCols.length;
    const idColsOut: Column[] = idCols.map(col => ({
      name: col.name,
      type: col.type,
      values: Array.from({ length: newRowCount }, (_, i) => col.values[Math.floor(i / valCols.length)]),
    }));
    const varColValues: (string | null)[] = [];
    const valColValues: (number | string | boolean | null)[] = [];
    for (let row = 0; row < df.rowCount; row++) {
      for (const vc of valCols) {
        varColValues.push(vc.name);
        valColValues.push(vc.values[row]);
      }
    }
    const resultColumns: Column[] = [
      ...idColsOut,
      { name: state.varName, type: "string", values: varColValues },
      { name: state.valueName, type: "float64", values: valColValues },
    ];
    return {
      df: { columns: resultColumns, rowCount: newRowCount },
      diagnostics: [`Melted ${df.rowCount} rows × ${valCols.length} columns → ${newRowCount} rows`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(melt);
export { melt };
