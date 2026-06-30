import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { style: "snake_case" | "camelCase" | "lowercase"; }
interface State { nameMap: Record<string, string>; }

function toSnakeCase(s: string): string {
  return s
    .replace(/([A-Z])/g, "_$1")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase();
}

function toCamelCase(s: string): string {
  return s
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase())
    .replace(/^[^a-zA-Z]/, "");
}

const sanitizeColumnNames: Transform<Params, State> = {
  id: "sanitize-column-names",
  name: "Column Name Sanitization",
  category: "structural",
  priority: 9,
  description: "Convert column headers to a consistent naming convention (e.g. snake_case).",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      style: { type: "select", label: "Naming style", enum: ["snake_case", "camelCase", "lowercase"], default: "snake_case" },
    },
    required: ["style"],
  },

  fit(df: DataFrame, params: Params): State {
    const used = new Map<string, number>();
    const nameMap: Record<string, string> = {};
    for (const col of df.columns) {
      let base = params.style === "snake_case" ? toSnakeCase(col.name)
        : params.style === "camelCase" ? toCamelCase(col.name)
        : col.name.toLowerCase().replace(/\s+/g, "_");
      if (!base) base = "col";
      const count = used.get(base) ?? 0;
      const final = count === 0 ? base : `${base}_${count + 1}`;
      used.set(base, count + 1);
      nameMap[col.name] = final;
    }
    return { nameMap };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const renamed = df.columns.map(c => ({ ...c, name: state.nameMap[c.name] ?? c.name }));
    const changed = Object.entries(state.nameMap).filter(([k, v]) => k !== v).length;
    return {
      df: { ...df, columns: renamed },
      diagnostics: [`Renamed ${changed} column${changed !== 1 ? "s" : ""}`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },

  describeFit(state: State) {
    const n = Object.keys(state.nameMap).length;
    return `Maps ${n} column names`;
  },
};

registerTransform(sanitizeColumnNames);
export { sanitizeColumnNames };
