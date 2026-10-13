import type { Transform, DataFrame, TransformResult, Column, CellValue, ColumnType } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  indexColumn: string;
  pivotColumn: string;
  valueColumn: string;
  aggFn: "first" | "sum" | "mean" | "count" | "min" | "max";
}
interface State {
  categories: string[];
  indexColumn: string;
  pivotColumn: string;
  valueColumn: string;
  aggFn: string;
}

const pivot: Transform<Params, State> = {
  id: "pivot",
  name: "Pivoting / Transposing",
  category: "structural",
  priority: 10,
  description: "Reshape data from long-form to wide-form by pivoting a column.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      indexColumn: { type: "columns", label: "Index column", required: true, columnRole: "input", minColumns: 1, maxColumns: 1 },
      pivotColumn: { type: "columns", label: "Pivot column (values become headers)", required: true, columnRole: "input", minColumns: 1, maxColumns: 1 },
      valueColumn: { type: "columns", label: "Value column", required: true, columnRole: "input", minColumns: 1, maxColumns: 1 },
      aggFn: {
        type: "select",
        label: "Summarise with",
        enum: ["first", "sum", "mean", "count", "min", "max"],
        options: [
          { value: "first", label: "First value", hint: "Works for text and numbers" },
          { value: "sum", label: "Sum" },
          { value: "mean", label: "Average" },
          { value: "count", label: "Count", hint: "How many non-empty values" },
          { value: "min", label: "Smallest" },
          { value: "max", label: "Largest" },
        ],
        default: "first",
        description: "Used when several rows share the same row label and header. Sum, average, smallest and largest need numbers; first and count also work on text.",
      },
    },
    required: ["indexColumn", "pivotColumn", "valueColumn"],
  },

  fit(df: DataFrame, params: Params): State {
    const pivotCol = df.columns.find(c => c.name === params.pivotColumn);
    const categories = [...new Set(pivotCol?.values.filter(v => v != null).map(String) ?? [])].sort();
    return { categories, indexColumn: params.indexColumn, pivotColumn: params.pivotColumn, valueColumn: params.valueColumn, aggFn: params.aggFn };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const idxCol = df.columns.find(c => c.name === state.indexColumn);
    const pivCol = df.columns.find(c => c.name === state.pivotColumn);
    const valCol = df.columns.find(c => c.name === state.valueColumn);
    if (!idxCol || !pivCol || !valCol) {
      return { df, diagnostics: [`Column not found (${state.indexColumn}, ${state.pivotColumn}, or ${state.valueColumn})`] };
    }
    // Group by index key. The row labels keep their own type (a number column stays numbers), and a text value is a value, not a NaN.
    const groups = new Map<string, Map<string, CellValue[]>>();
    const indexOrder: string[] = [];
    const labels = new Map<string, CellValue>();
    for (let i = 0; i < df.rowCount; i++) {
      const raw = idxCol.values[i];
      const key = String(raw ?? "");
      const cat = String(pivCol.values[i] ?? "");
      if (!groups.has(key)) {
        groups.set(key, new Map());
        indexOrder.push(key);
        labels.set(key, raw ?? null);
      }
      const catMap = groups.get(key)!;
      if (!catMap.has(cat)) catMap.set(cat, []);
      catMap.get(cat)!.push(valCol.values[i] ?? null);
    }
    const deduped = [...new Set(indexOrder)];
    const indexValues: CellValue[] = deduped.map((key) => labels.get(key) ?? null);
    const isBlank = (v: CellValue): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
    let notNumbers = 0;
    const numbersOf = (cells: CellValue[]): number[] => {
      const out: number[] = [];
      for (const c of cells) {
        if (isBlank(c)) continue;
        const n = typeof c === "number" ? c : typeof c === "boolean" ? Number(c) : Number(String(c).replace(/,/g, ""));
        if (Number.isFinite(n)) out.push(n);
        else notNumbers++;
      }
      return out;
    };
    const pivotCols: Column[] = state.categories.map((cat) => {
      const values: CellValue[] = deduped.map((key) => {
        const cells = groups.get(key)?.get(cat) ?? [];
        if (state.aggFn === "first") return cells.find((c) => !isBlank(c)) ?? null;
        if (state.aggFn === "count") {
          const n = cells.filter((c) => !isBlank(c)).length;
          return cells.length === 0 ? null : n;
        }
        const nums = numbersOf(cells);
        if (nums.length === 0) return null;
        if (state.aggFn === "sum") return nums.reduce((a, b) => a + b, 0);
        if (state.aggFn === "mean") return nums.reduce((a, b) => a + b, 0) / nums.length;
        if (state.aggFn === "min") return Math.min(...nums);
        return Math.max(...nums);
      });
      const present = values.filter((v) => v !== null);
      const type: ColumnType = present.length > 0 && present.every((v) => typeof v === "number") ? (state.aggFn === "count" || present.every((v) => Number.isInteger(v)) ? "int64" : "float64") : present.length > 0 && present.every((v) => typeof v === "boolean") ? "boolean" : present.length === 0 ? "float64" : "string";
      return { name: `${state.pivotColumn}_${cat}`, type, values };
    });
    const resultColumns: Column[] = [
      { name: state.indexColumn, type: idxCol.type, values: indexValues },
      ...pivotCols,
    ];
    return { df: { columns: resultColumns, rowCount: deduped.length }, diagnostics: [`Pivoted ${df.rowCount} rows → ${deduped.length} rows, ${state.categories.length} categories`, ...(notNumbers > 0 ? [`${notNumbers} ${notNumbers === 1 ? "value is not a number" : "values are not numbers"} and left out of the ${state.aggFn === "mean" ? "average" : state.aggFn}.`] : [])] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(pivot);
export { pivot };
