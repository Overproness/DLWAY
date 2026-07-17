import type { Transform, DataFrame, TransformResult, Column, CellValue } from "../../types";
import { registerTransform } from "../../registry";

type SplitMode = "delimiter" | "regex" | "fixedPositions";

interface Params {
  column: string;
  mode: SplitMode;
  delimiter?: string;
  regex?: string;
  /** Cut points for fixedPositions, e.g. [3, 7] slices into [0,3), [3,7), [7,end). */
  positions?: number[];
  resultColumnNames: string[];
}
type State = object;

function splitValue(value: string, params: Params): string[] {
  if (params.mode === "delimiter") {
    return value.split(params.delimiter ?? ",");
  }
  if (params.mode === "regex") {
    try {
      const match = new RegExp(params.regex ?? "").exec(value);
      return match ? match.slice(1) : [];
    } catch {
      return [];
    }
  }
  // fixedPositions
  const cuts = [0, ...(params.positions ?? []), value.length];
  const parts: string[] = [];
  for (let i = 0; i < cuts.length - 1; i++) parts.push(value.slice(cuts[i], cuts[i + 1]));
  return parts;
}

const splitColumn: Transform<Params, State> = {
  id: "split-column",
  name: "Split Column",
  category: "structural",
  priority: 7,
  description: "Split a column into multiple columns by delimiter, regex capture groups, or fixed character positions.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      column: { type: "columns", label: "Column", required: true, columnRole: "input", minColumns: 1, maxColumns: 1 },
      mode: { type: "select", label: "Split by", enum: ["delimiter", "regex", "fixedPositions"], default: "delimiter" },
      delimiter: { type: "string", label: "Delimiter", default: "," },
      regex: { type: "string", label: "Regex (use capture groups)", default: "" },
      resultColumnNames: { type: "multiselect", label: "Result column names", default: [], allowNewColumn: true },
    },
    required: ["column", "mode", "resultColumnNames"],
  },

  validateParams(params: Params): string | null {
    if (!params.column) return "Pick a column.";
    if (!params.resultColumnNames?.length) return "Name at least one result column.";
    return null;
  },

  fit(): State {
    return {};
  },

  transform(df: DataFrame, params: Params): TransformResult {
    const source = df.columns.find((c) => c.name === params.column);
    if (!source) return { df, diagnostics: [`Column "${params.column}" not found`] };
    const names = params.resultColumnNames ?? [];
    const newCols: Column[] = names.map((n) => ({ name: n, type: "string", values: [] as CellValue[] }));
    for (const raw of source.values) {
      const parts = raw == null ? [] : splitValue(String(raw), params);
      names.forEach((_, i) => newCols[i].values.push(parts[i] ?? null));
    }
    return { df: { ...df, columns: [...df.columns, ...newCols] }, diagnostics: [`Split "${params.column}" into ${names.length} column(s)`] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(splitColumn);
export { splitColumn };
