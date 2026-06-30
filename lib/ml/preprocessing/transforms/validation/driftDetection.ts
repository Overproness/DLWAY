import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { columns?: string[]; bins: number; threshold: number; }
interface State {
  columns: string[];
  bins: number;
  threshold: number;
  referenceDist: Record<string, { edges: number[]; frequencies: number[] }>;
}

function buildHistogram(values: (number | string | boolean | null)[], edges: number[]): number[] {
  const counts = new Array<number>(edges.length - 1).fill(0);
  let total = 0;
  for (const v of values) {
    if (v == null || typeof v !== "number") continue;
    total++;
    let bin = 0;
    for (let i = 1; i < edges.length; i++) {
      if (v <= edges[i]) { bin = i - 1; break; }
      bin = edges.length - 2;
    }
    counts[bin]++;
  }
  return total > 0 ? counts.map(c => c / total) : counts;
}

function klDivergence(p: number[], q: number[]): number {
  const eps = 1e-10;
  let kl = 0;
  for (let i = 0; i < p.length; i++) {
    if (p[i] > 0) kl += p[i] * Math.log((p[i] + eps) / (q[i] + eps));
  }
  return kl;
}

const driftDetection: Transform<Params, State> = {
  id: "drift-detection",
  name: "Feature Drift Detection",
  category: "validation",
  priority: 8,
  description: "Detect distribution drift in numeric features using KL divergence against a reference distribution.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      columns: { type: "multiselect", label: "Columns (empty = all numeric)", default: [], columnRole: "input", acceptedColumnTypes: ["float64", "int64"] },
      bins: { type: "number", label: "Histogram bins", minimum: 2, default: 20 },
      threshold: { type: "number", label: "KL divergence alert threshold", minimum: 0, default: 0.1 },
    },
  },

  fit(df: DataFrame, params: Params): State {
    const targets = params.columns?.length
      ? params.columns
      : df.columns.filter(c => c.type === "float64" || c.type === "int64").map(c => c.name);

    const bins = params.bins ?? 20;
    const referenceDist: State["referenceDist"] = {};

    for (const colName of targets) {
      const col = df.columns.find(c => c.name === colName);
      if (!col) continue;
      const nums = col.values.filter((v): v is number => v != null && typeof v === "number");
      if (nums.length === 0) continue;
      let min = Infinity, max = -Infinity;
      for (const v of nums) { if (v < min) min = v; if (v > max) max = v; }
      const range = max - min || 1;
      const edges = Array.from({ length: bins + 1 }, (_, i) => min + (i / bins) * range);
      const frequencies = buildHistogram(col.values, edges);
      referenceDist[colName] = { edges, frequencies };
    }

    return { columns: targets, bins, threshold: params.threshold ?? 0.1, referenceDist };
  },

  transform(df: DataFrame, _params: Params, state: State): TransformResult {
    const diagnostics: string[] = [];
    let passed = true;

    for (const colName of state.columns) {
      const ref = state.referenceDist[colName];
      if (!ref) continue;
      const col = df.columns.find(c => c.name === colName);
      if (!col) continue;
      const currentFreq = buildHistogram(col.values, ref.edges);
      const kl = klDivergence(currentFreq, ref.frequencies);
      if (kl > state.threshold) {
        diagnostics.push(`DRIFT: "${colName}" KL=${kl.toFixed(4)} > threshold=${state.threshold}`);
        passed = false;
      } else {
        diagnostics.push(`OK: "${colName}" KL=${kl.toFixed(4)}`);
      }
    }

    return { df, diagnostics, assertionPassed: passed };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(driftDetection);
export { driftDetection };
