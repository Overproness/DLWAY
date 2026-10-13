import type { Transform, DataFrame, TransformResult, Column, CellValue, Aggregation } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  groupByColumns: string[];
  aggregations: Aggregation[];
  /** Keep every row and give each its group's result in a new column, instead of one row per group. */
  keepAllRows?: boolean;
}
type State = object;

function numericValues(values: CellValue[]): number[] {
  return values.filter((v): v is number => v != null && typeof v === "number");
}

function computeAggregation(values: CellValue[], fn: Aggregation["function"]): CellValue {
  switch (fn) {
    case "count":
      return values.filter((v) => v != null).length;
    case "count_distinct":
      return new Set(values.filter((v) => v != null).map(String)).size;
    case "first":
      return values.find((v) => v != null) ?? null;
    case "last": {
      for (let i = values.length - 1; i >= 0; i--) if (values[i] != null) return values[i];
      return null;
    }
    case "sum": {
      const nums = numericValues(values);
      return nums.reduce((s, v) => s + v, 0);
    }
    case "avg": {
      const nums = numericValues(values);
      return nums.length ? nums.reduce((s, v) => s + v, 0) / nums.length : null;
    }
    case "min": {
      const nums = numericValues(values);
      return nums.length ? Math.min(...nums) : null;
    }
    case "max": {
      const nums = numericValues(values);
      return nums.length ? Math.max(...nums) : null;
    }
    case "median": {
      const nums = numericValues(values).sort((a, b) => a - b);
      if (!nums.length) return null;
      const mid = nums.length >> 1;
      return nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];
    }
    case "std_dev": {
      const nums = numericValues(values);
      if (nums.length < 2) return 0;
      const mean = nums.reduce((s, v) => s + v, 0) / nums.length;
      const variance = nums.reduce((s, v) => s + (v - mean) ** 2, 0) / (nums.length - 1);
      return Math.sqrt(variance);
    }
    default:
      return null;
  }
}

const aggregateGroupBy: Transform<Params, State> = {
  id: "aggregate-group-by",
  name: "Aggregate / Group By",
  category: "aggregate",
  priority: 8,
  description: "Group rows by one or more columns and compute an aggregate per group.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      groupByColumns: { type: "multiselect", label: "Group by", default: [], columnRole: "input", required: true },
      aggregations: { type: "aggregations", label: "Aggregations", default: [], required: true },
      keepAllRows: {
        type: "boolean",
        label: "Keep every row and add the results as new columns",
        default: false,
        description: "Each row gets its group's result beside it (a customer's row gets the total of their segment), so nothing is collapsed. A new column named like an existing one replaces it.",
      },
    },
    required: ["groupByColumns", "aggregations"],
  },

  validateParams(params: Params): string | null {
    if (!params.groupByColumns?.length) return "Pick at least one group-by column.";
    if (!params.aggregations?.length) return "Add at least one aggregation.";
    if (params.aggregations.some((a) => !a.column || !a.outputName)) return "Every aggregation needs a column and an output name.";
    return null;
  },

  fit(): State {
    return {};
  },

  transform(df: DataFrame, params: Params): TransformResult {
    const groupCols = params.groupByColumns.map((n) => df.columns.find((c) => c.name === n)).filter((c): c is Column => c != null);
    const groups = new Map<string, number[]>();
    for (let i = 0; i < df.rowCount; i++) {
      const key = JSON.stringify(groupCols.map((c) => c.values[i]));
      const bucket = groups.get(key);
      if (bucket) bucket.push(i);
      else groups.set(key, [i]);
    }

    if (params.keepAllRows) {
      // No row is removed: each one gets its group's result. A result named like a column replaces it (and goes last, as a Custom column does).
      const taken = new Set(params.aggregations.map((a) => a.outputName));
      const added = params.aggregations.map((a) => ({ name: a.outputName, type: "float64" as const, values: new Array<CellValue>(df.rowCount).fill(null) }));
      for (const indices of groups.values()) {
        params.aggregations.forEach((agg, ai) => {
          const col = df.columns.find((c) => c.name === agg.column);
          const result = computeAggregation(indices.map((i) => col?.values[i] ?? null), agg.function);
          for (const i of indices) added[ai].values[i] = result;
        });
      }
      return {
        df: { ...df, columns: [...df.columns.filter((c) => !taken.has(c.name)), ...added] },
        diagnostics: [`Added ${added.length} column${added.length === 1 ? "" : "s"} with each row's group result (${groups.size} group${groups.size === 1 ? "" : "s"}, ${df.rowCount} rows kept)`],
      };
    }

    const outColumns: Column[] = [
      ...groupCols.map((c) => ({ name: c.name, type: c.type, values: [] as CellValue[] })),
      ...params.aggregations.map((a) => ({ name: a.outputName, type: "float64" as const, values: [] as CellValue[] })),
    ];

    for (const indices of groups.values()) {
      const first = indices[0];
      groupCols.forEach((c, ci) => outColumns[ci].values.push(c.values[first]));
      params.aggregations.forEach((agg, ai) => {
        const col = df.columns.find((c) => c.name === agg.column);
        const values = indices.map((i) => col?.values[i] ?? null);
        outColumns[groupCols.length + ai].values.push(computeAggregation(values, agg.function));
      });
    }

    return {
      df: { columns: outColumns, rowCount: groups.size },
      diagnostics: [`Grouped ${df.rowCount} rows into ${groups.size} group(s)`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(aggregateGroupBy);
export { aggregateGroupBy };
