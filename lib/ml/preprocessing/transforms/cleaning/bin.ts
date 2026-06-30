import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  method: "equiwidth" | "equidepth";
  bins: number;
  columns?: string[];
  labels?: string[];
  returnType: "integer" | "label";
}
interface State {
  edges: Record<string, number[]>;
  labels: string[];
  returnType: string;
}

function percentile(sorted: number[], p: number): number {
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function binarySearchBin(edges: number[], value: number): number {
  let lo = 0, hi = edges.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (edges[mid] <= value) lo = mid; else hi = mid - 1;
  }
  return lo;
}

const bin: Transform<Params, State> = {
  id: "bin",
  name: "Equi-Width and Equi-Depth Binning",
  category: "cleaning",
  priority: 9,
  description: "Discretize continuous values into equal-width or equal-frequency bins.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      method: { type: "select", label: "Method", enum: ["equiwidth", "equidepth"], default: "equiwidth" },
      bins: { type: "number", label: "Number of bins", minimum: 2, maximum: 100, default: 5 },
      columns: { type: "multiselect", label: "Columns (empty = all numeric)", default: [], columnRole: "input", acceptedColumnTypes: ["float64", "int64"] },
      returnType: { type: "select", label: "Output type", enum: ["integer", "label"], default: "integer" },
    },
    required: ["method", "bins"],
  },

  fit(df: DataFrame, params: Params): State {
    const targets = params.columns?.length
      ? df.columns.filter(c => params.columns!.includes(c.name))
      : df.columns.filter(c => c.type === "float64" || c.type === "int64");
    const edgesMap: Record<string, number[]> = {};
    for (const col of targets) {
      const nums = col.values.filter((v): v is number => v != null && typeof v === "number");
      if (nums.length === 0) continue;
      const sorted = [...nums].sort((a, b) => a - b);
      const edges: number[] = [];
      if (params.method === "equiwidth") {
        const min = sorted[0], max = sorted[sorted.length - 1];
        const step = (max - min) / params.bins;
        for (let i = 0; i <= params.bins; i++) edges.push(min + i * step);
      } else {
        for (let i = 0; i <= params.bins; i++) edges.push(percentile(sorted, i / params.bins));
        // Deduplicate edges for equal-depth with tied values
        for (let i = 1; i < edges.length; i++) {
          if (edges[i] <= edges[i - 1]) edges[i] = edges[i - 1] + Number.EPSILON;
        }
      }
      edges[0] = -Infinity;
      edges[edges.length - 1] = Infinity;
      edgesMap[col.name] = edges;
    }
    const defaultLabels = params.labels?.length === params.bins
      ? params.labels
      : Array.from({ length: params.bins }, (_, i) => `bin_${i}`);
    return { edges: edgesMap, labels: defaultLabels, returnType: params.returnType };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const columns = df.columns.map(col => {
      const edges = state.edges[col.name];
      if (!edges) return col;
      const values = col.values.map(v => {
        if (v == null || typeof v !== "number") return null;
        const idx = binarySearchBin(edges, v);
        return state.returnType === "label" ? (state.labels[idx] ?? `bin_${idx}`) : idx;
      });
      return { ...col, type: state.returnType === "label" ? "string" as const : "int64" as const, values };
    });
    return { df: { ...df, columns }, diagnostics: [`Binned ${Object.keys(state.edges).length} columns into ${state.labels.length} bins`] };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(bin);
export { bin };
