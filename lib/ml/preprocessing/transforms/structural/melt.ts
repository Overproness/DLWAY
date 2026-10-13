import type { Transform, DataFrame, TransformResult, Column, CellValue, ColumnType } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  idColumns: string[];
  valueColumns: string[];
  varName: string;
  valueName: string;
}
interface State { idColumns: string[]; valueColumns: string[]; varName: string; valueName: string; }

/** The kind of value the melted column holds: what the columns it was made from hold, and text when they differ. */
function valueType(columns: Column[]): ColumnType {
  const types = new Set(columns.map((c) => c.type));
  if (types.size === 1) return columns[0].type;
  const numeric = [...types].every((t) => t === "int64" || t === "float64");
  return numeric ? "float64" : "string";
}

/** `base`, or `base 2`, `base 3`… when a column by that name is already in the table. */
function freeName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}

const melt: Transform<Params, State> = {
  id: "melt",
  name: "Unpivoting / Melting",
  category: "structural",
  priority: 10,
  description: "Convert wide-format data to long-form (tidy) key-value pairs: one row per original row and chosen column, rows of one original row kept together.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      idColumns: { type: "multiselect", label: "Keep as they are", default: [], columnRole: "input", description: "These columns are repeated on every new row." },
      valueColumns: { type: "multiselect", label: "Turn into rows", default: [], columnRole: "input", description: "Leave empty to turn every other column into rows." },
      varName: { type: "string", label: "Variable column name", default: "variable" },
      valueName: { type: "string", label: "Value column name", default: "value" },
    },
  },

  validateParams(params: Params): string | null {
    if ((!params.valueColumns || params.valueColumns.length === 0) && (!params.idColumns || params.idColumns.length === 0)) return "Pick the columns to turn into rows.";
    const varName = (params.varName ?? "variable").trim();
    const valueName = (params.valueName ?? "value").trim();
    if (!varName || !valueName) return "Name both new columns.";
    if (varName === valueName) return "The two new columns need different names.";
    return null;
  },

  fit(df: DataFrame, params: Params): State {
    const idColumns = params.idColumns ?? [];
    // Nothing chosen to turn into rows: every column that is not kept as it is.
    const valueColumns = (params.valueColumns ?? []).length > 0 || idColumns.length === 0 ? (params.valueColumns ?? []) : df.columns.map((c) => c.name).filter((name) => !idColumns.includes(name));
    return { idColumns, valueColumns, varName: (params.varName ?? "variable").trim() || "variable", valueName: (params.valueName ?? "value").trim() || "value" };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const melted = new Set(state.valueColumns);
    const idCols = state.idColumns.filter((n) => !melted.has(n)).map(n => df.columns.find(c => c.name === n)).filter(Boolean) as Column[];
    const valCols = state.valueColumns.map(n => df.columns.find(c => c.name === n)).filter(Boolean) as Column[];
    if (valCols.length === 0) return { df, diagnostics: ["None of the chosen columns is in the table: nothing was melted."] };
    const diagnostics: string[] = [];
    const both = state.idColumns.filter((n) => melted.has(n));
    if (both.length > 0) diagnostics.push(`In both lists, so melted and not kept as an ID: ${both.join(", ")}`);
    const newRowCount = df.rowCount * valCols.length;
    const idColsOut: Column[] = idCols.map(col => ({
      name: col.name,
      type: col.type,
      values: Array.from({ length: newRowCount }, (_, i) => col.values[Math.floor(i / valCols.length)]),
    }));
    const varColValues: (string | null)[] = [];
    const valColValues: CellValue[] = [];
    for (let row = 0; row < df.rowCount; row++) {
      for (const vc of valCols) {
        varColValues.push(vc.name);
        valColValues.push(vc.values[row]);
      }
    }
    // The new columns must not take the name of a column that is kept.
    const taken = new Set(idCols.map((c) => c.name));
    const varName = freeName(state.varName, taken);
    taken.add(varName);
    const valueName = freeName(state.valueName, taken);
    if (varName !== state.varName || valueName !== state.valueName) diagnostics.push(`A new column was named ${[varName !== state.varName ? `"${varName}"` : "", valueName !== state.valueName ? `"${valueName}"` : ""].filter(Boolean).join(" and ")} because that name was taken`);
    const resultColumns: Column[] = [
      ...idColsOut,
      { name: varName, type: "string", values: varColValues },
      { name: valueName, type: valueType(valCols), values: valColValues },
    ];
    diagnostics.unshift(`Melted ${df.rowCount} rows × ${valCols.length} columns → ${newRowCount} rows`);
    return { df: { columns: resultColumns, rowCount: newRowCount }, diagnostics };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(melt);
export { melt };
