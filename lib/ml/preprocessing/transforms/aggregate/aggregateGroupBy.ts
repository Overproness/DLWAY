import type { Transform, DataFrame, TransformResult, Column, CellValue, Aggregation, ColumnType } from "../../types";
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

const present = (values: CellValue[]): CellValue[] => values.filter((v) => v != null && v !== "");
const mean = (xs: number[]): number => xs.reduce((s, v) => s + v, 0) / xs.length;
const sumSquares = (xs: number[], about: number): number => xs.reduce((s, v) => s + (v - about) ** 2, 0);

/** The smallest or largest of values that may be numbers, dates (as numbers) or text: numbers by value, text by its characters. */
function extreme(values: CellValue[], which: "min" | "max"): CellValue {
  const items = present(values);
  if (items.length === 0) return null;
  const numbers = items.filter((v): v is number => typeof v === "number");
  if (numbers.length === items.length) return which === "min" ? Math.min(...numbers) : Math.max(...numbers);
  const texts = items.map(String);
  return texts.reduce((best, t) => (which === "min" ? (t < best ? t : best) : t > best ? t : best));
}

/** The calculations Group by can do. An unknown one is refused rather than giving an empty column. */
const KNOWN_AGGREGATIONS = new Set<string>(["count", "count_all", "count_null", "count_distinct", "first", "last", "sum", "avg", "min", "max", "median", "std_dev", "std_dev_pop", "var", "var_pop", "product", "range", "mode", "percentile", "skewness", "kurtosis", "geo_mean", "harmonic_mean", "concat", "concat_distinct"]);

/** The calculations over a group's values. Where there is nothing to calculate from (no numbers, one number for a spread) the result is empty; sum and the counts are 0. */
export function computeAggregation(values: CellValue[], fn: Aggregation["function"], arg?: number | string): CellValue {
  switch (fn) {
    case "count":
      return values.filter((v) => v != null).length;
    case "count_all":
      return values.length;
    case "count_null":
      return values.filter((v) => v == null || v === "").length;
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
      return nums.length ? mean(nums) : null;
    }
    case "min":
    case "max":
      return extreme(values, fn);
    case "median": {
      const nums = numericValues(values).sort((a, b) => a - b);
      if (!nums.length) return null;
      const mid = nums.length >> 1;
      return nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];
    }
    case "std_dev": {
      const nums = numericValues(values);
      if (nums.length < 2) return 0;
      return Math.sqrt(sumSquares(nums, mean(nums)) / (nums.length - 1));
    }
    case "std_dev_pop": {
      const nums = numericValues(values);
      return nums.length ? Math.sqrt(sumSquares(nums, mean(nums)) / nums.length) : null;
    }
    case "var": {
      const nums = numericValues(values);
      return nums.length > 1 ? sumSquares(nums, mean(nums)) / (nums.length - 1) : null;
    }
    case "var_pop": {
      const nums = numericValues(values);
      return nums.length ? sumSquares(nums, mean(nums)) / nums.length : null;
    }
    case "product": {
      const nums = numericValues(values);
      return nums.length ? nums.reduce((p, v) => p * v, 1) : null;
    }
    case "range": {
      const nums = numericValues(values);
      return nums.length ? Math.max(...nums) - Math.min(...nums) : null;
    }
    case "mode": {
      // the value that occurs most often; of several that tie, the one that comes first
      const items = present(values);
      if (!items.length) return null;
      const counts = new Map<string, number>();
      for (const v of items) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
      let best: CellValue = null;
      let bestCount = 0;
      for (const v of items) {
        const c = counts.get(String(v))!;
        if (c > bestCount) {
          best = v;
          bestCount = c;
        }
      }
      return best;
    }
    case "percentile": {
      // interpolated, as PERCENTILE.INC and DuckDB's quantile_cont
      const nums = numericValues(values).sort((a, b) => a - b);
      const p = Number(arg);
      if (!nums.length || !Number.isFinite(p) || p < 0 || p > 1) return null;
      const position = p * (nums.length - 1);
      const lo = Math.floor(position);
      const hi = Math.ceil(position);
      return nums[lo] + (nums[hi] - nums[lo]) * (position - lo);
    }
    case "skewness": {
      const nums = numericValues(values);
      const n = nums.length;
      if (n < 3) return null;
      const m = mean(nums);
      const s = Math.sqrt(sumSquares(nums, m) / (n - 1));
      return s === 0 ? null : (n / ((n - 1) * (n - 2))) * nums.reduce((t, v) => t + ((v - m) / s) ** 3, 0);
    }
    case "kurtosis": {
      const nums = numericValues(values);
      const n = nums.length;
      if (n < 4) return null;
      const m = mean(nums);
      const s = Math.sqrt(sumSquares(nums, m) / (n - 1));
      if (s === 0) return null;
      return ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * nums.reduce((t, v) => t + ((v - m) / s) ** 4, 0) - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3));
    }
    case "geo_mean": {
      const nums = numericValues(values);
      return nums.length && nums.every((v) => v > 0) ? Math.exp(mean(nums.map(Math.log))) : null;
    }
    case "harmonic_mean": {
      const nums = numericValues(values);
      return nums.length && nums.every((v) => v > 0) ? nums.length / nums.reduce((s, v) => s + 1 / v, 0) : null;
    }
    case "concat":
    case "concat_distinct": {
      const items = present(values).map(String);
      const list = fn === "concat_distinct" ? [...new Set(items)] : items;
      return list.length ? list.join(arg === undefined || arg === "" ? ", " : String(arg)) : null;
    }
    default:
      return null;
  }
}

/** The type of what a calculation gives for a column of this type: the smallest, largest, first and last keep the column's own type (a date stays a date), the counts are whole numbers. */
export function aggregationType(fn: Aggregation["function"], source: ColumnType | undefined): ColumnType {
  switch (fn) {
    case "min":
    case "max":
    case "first":
    case "last":
    case "mode":
      return source ?? "unknown";
    case "count":
    case "count_all":
    case "count_null":
    case "count_distinct":
      return "int64";
    case "concat":
    case "concat_distinct":
      return "string";
    default:
      return "float64";
  }
}

const aggregateGroupBy: Transform<Params, State> = {
  id: "aggregate-group-by",
  name: "Aggregate / Group By",
  category: "aggregate",
  priority: 8,
  description: "Group rows by one or more columns and compute an aggregate per group. With no group-by column the whole table is one group.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      groupByColumns: { type: "multiselect", label: "Group by", default: [], columnRole: "input", description: "Leave empty for one result row for the whole table." },
      aggregations: { type: "aggregations", label: "Aggregations", default: [], required: true },
      keepAllRows: {
        type: "boolean",
        label: "Keep every row and add the results as new columns",
        default: false,
        description: "Each row gets its group's result beside it (a customer's row gets the total of their segment), so nothing is collapsed. A new column named like an existing one replaces it.",
      },
    },
    required: ["aggregations"],
  },

  validateParams(params: Params): string | null {
    if (!params.aggregations?.length) return "Add at least one aggregation.";
    if (params.aggregations.some((a) => !a.column || !a.outputName)) return "Every aggregation needs a column and an output name.";
    const unknown = params.aggregations.find((a) => !KNOWN_AGGREGATIONS.has(a.function));
    if (unknown) return `"${unknown.function}" is not a calculation Group by knows; use one of ${[...KNOWN_AGGREGATIONS].join(", ")}.`;
    return null;
  },

  fit(): State {
    return {};
  },

  transform(df: DataFrame, params: Params): TransformResult {
    const groupCols = (params.groupByColumns ?? []).map((n) => df.columns.find((c) => c.name === n)).filter((c): c is Column => c != null);
    const groups = new Map<string, number[]>();
    for (let i = 0; i < df.rowCount; i++) {
      const key = JSON.stringify(groupCols.map((c) => c.values[i]));
      const bucket = groups.get(key);
      if (bucket) bucket.push(i);
      else groups.set(key, [i]);
    }
    // no group-by columns: the whole table is one group, even when it has no rows (a count of 0, not no row at all)
    if (groupCols.length === 0 && groups.size === 0) groups.set("[]", []);
    const typeOf = (agg: Aggregation): ColumnType => aggregationType(agg.function, df.columns.find((c) => c.name === agg.column)?.type);

    if (params.keepAllRows) {
      // No row is removed: each one gets its group's result. A result named like a column replaces it (and goes last, as a Custom column does).
      const taken = new Set(params.aggregations.map((a) => a.outputName));
      const added = params.aggregations.map((a) => ({ name: a.outputName, type: typeOf(a), values: new Array<CellValue>(df.rowCount).fill(null) }));
      for (const indices of groups.values()) {
        params.aggregations.forEach((agg, ai) => {
          const col = df.columns.find((c) => c.name === agg.column);
          const result = computeAggregation(indices.map((i) => col?.values[i] ?? null), agg.function, agg.arg);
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
      ...params.aggregations.map((a) => ({ name: a.outputName, type: typeOf(a), values: [] as CellValue[] })),
    ];

    for (const indices of groups.values()) {
      const first = indices[0];
      groupCols.forEach((c, ci) => outColumns[ci].values.push(c.values[first]));
      params.aggregations.forEach((agg, ai) => {
        const col = df.columns.find((c) => c.name === agg.column);
        const values = indices.map((i) => col?.values[i] ?? null);
        outColumns[groupCols.length + ai].values.push(computeAggregation(values, agg.function, agg.arg));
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
