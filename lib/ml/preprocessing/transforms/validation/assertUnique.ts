import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { columns?: string[]; compoundKey: boolean; }
interface State { columns: string[]; compoundKey: boolean; }

const assertUnique: Transform<Params, State> = {
  id: "assert-unique",
  name: "Assert Unique Values",
  category: "validation",
  priority: 10,
  description: "Assert that column values (or compound key tuples) are unique across all rows.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Columns to check (empty = all)", default: [], columnRole: "input" },
      compoundKey: { type: "boolean", label: "Check uniqueness of combined key tuple", default: false },
    },
  },

  fit(df: DataFrame, params: Params): State {
    const cols = params.columns?.length ? params.columns : df.columns.map(c => c.name);
    return { columns: cols, compoundKey: params.compoundKey ?? false };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const diagnostics: string[] = [];
    let passed = true;

    if (state.compoundKey) {
      const seen = new Set<string>();
      let dups = 0;
      for (let i = 0; i < df.rowCount; i++) {
        const key = JSON.stringify(state.columns.map(c => df.columns.find(col => col.name === c)?.values[i] ?? null));
        if (seen.has(key)) dups++;
        else seen.add(key);
      }
      if (dups > 0) { diagnostics.push(`FAIL: ${dups} duplicate compound key(s) across columns [${state.columns.join(", ")}]`); passed = false; }
      else diagnostics.push(`PASS: compound key [${state.columns.join(", ")}] is unique`);
    } else {
      for (const colName of state.columns) {
        const col = df.columns.find(c => c.name === colName);
        if (!col) continue;
        const seen = new Set<unknown>();
        let dups = 0;
        for (const v of col.values) {
          if (seen.has(v)) dups++;
          else seen.add(v);
        }
        if (dups > 0) { diagnostics.push(`FAIL: "${colName}" has ${dups} duplicate value(s)`); passed = false; }
        else diagnostics.push(`PASS: "${colName}" is unique`);
      }
    }

    return { df, diagnostics, assertionPassed: passed };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(assertUnique);
export { assertUnique };
