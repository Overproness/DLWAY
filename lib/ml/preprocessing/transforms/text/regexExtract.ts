import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  column: string;
  pattern: string;
  flags: string;
  groupIndex: number;
  newColumnName: string;
  removeOriginal: boolean;
}
interface State { pattern: string; flags: string; groupIndex: number; newColumnName: string; removeOriginal: boolean; }

const regexExtract: Transform<Params, State> = {
  id: "regex-extract",
  name: "Regex Parsing and Extraction",
  category: "text",
  priority: 9,
  description: "Extract a capture group from strings using a regular expression.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      column: { type: "columns", label: "Source column", required: true, columnRole: "input", acceptedColumnTypes: ["string"], minColumns: 1, maxColumns: 1 },
      pattern: { type: "string", label: "Regex pattern", required: true, default: "(\\w+)" },
      flags: { type: "string", label: "Flags", default: "i" },
      groupIndex: { type: "number", label: "Capture group index (0 = full match)", minimum: 0, default: 1 },
      newColumnName: { type: "string", label: "New column name", default: "extracted" },
      removeOriginal: { type: "boolean", label: "Remove source column", default: false },
    },
    required: ["column", "pattern"],
  },

  fit(_df: DataFrame, params: Params): State {
    // Validate regex at fit time
    new RegExp(params.pattern, params.flags || "");
    return {
      pattern: params.pattern,
      flags: params.flags || "",
      groupIndex: params.groupIndex ?? 1,
      newColumnName: params.newColumnName || "extracted",
      removeOriginal: params.removeOriginal ?? false,
    };
  },

  transform(df: DataFrame, params: Params, state: State): TransformResult {
    const col = df.columns.find(c => c.name === params.column);
    if (!col) return { df, diagnostics: [`Column "${params.column}" not found`] };
    const re = new RegExp(state.pattern, state.flags);
    let matched = 0;
    const values = col.values.map(v => {
      if (v == null || typeof v !== "string") return null;
      const m = v.match(re);
      if (!m) return null;
      matched++;
      return m[state.groupIndex] ?? null;
    });
    const newCol = { name: state.newColumnName, type: "string" as const, values };
    const filteredCols = state.removeOriginal
      ? df.columns.filter(c => c.name !== params.column)
      : df.columns;
    return {
      df: { ...df, columns: [...filteredCols, newCol] },
      diagnostics: [`Extracted from ${matched}/${df.rowCount} rows`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  validateParams(params: Params): string | null {
    try { new RegExp(params.pattern, params.flags || ""); return null; }
    catch (e) { return `Invalid regex: ${String(e)}`; }
  },
};

registerTransform(regexExtract);
export { regexExtract };
