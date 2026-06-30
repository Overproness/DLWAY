import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { columns?: string[]; failureMode: "warn" | "error"; }
interface State { columns: string[]; failureMode: string; }

const assertNotNull: Transform<Params, State> = {
  id: "assert-not-null",
  name: "Assert Not Null",
  category: "validation",
  priority: 10,
  description: "Assert that targeted columns contain no null values.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Columns to check (empty = all)", default: [], columnRole: "input" },
      failureMode: { type: "select", label: "On failure", enum: ["warn", "error"], default: "warn" },
    },
  },

  fit(df: DataFrame, params: Params): State {
    const cols = params.columns?.length ? params.columns : df.columns.map(c => c.name);
    return { columns: cols, failureMode: params.failureMode ?? "warn" };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const diagnostics: string[] = [];
    let passed = true;
    for (const colName of state.columns) {
      const col = df.columns.find(c => c.name === colName);
      if (!col) continue;
      const nullCount = col.values.filter(v => v == null).length;
      if (nullCount > 0) {
        diagnostics.push(`FAIL: "${colName}" has ${nullCount} null value(s)`);
        passed = false;
      }
    }
    if (passed) diagnostics.push(`PASS: ${state.columns.length} column(s) have no nulls`);
    return { df, diagnostics, assertionPassed: passed };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(assertNotNull);
export { assertNotNull };
