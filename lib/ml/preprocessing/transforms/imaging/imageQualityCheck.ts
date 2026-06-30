import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { column: string; varianceThreshold: number; mode: "flag" | "remove"; }
interface State { varianceThreshold: number; mode: string; }

const imageQualityCheck: Transform<Params, State> = {
  id: "image-quality-check",
  name: "Image Quality / Blur Detection",
  category: "imaging",
  priority: 7,
  description: "Detect blurry/low-quality images using Laplacian variance. Requires TF.js in worker.",
  workerRequired: true,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      column: { type: "columns", label: "Image column", required: true, columnRole: "input", acceptedColumnTypes: ["string"], minColumns: 1, maxColumns: 1 },
      varianceThreshold: { type: "number", label: "Laplacian variance threshold (< = blurry)", minimum: 0, default: 100 },
      mode: { type: "select", label: "On blur detected", enum: ["flag", "remove"], default: "flag" },
    },
    required: ["column"],
  },

  fit(_df: DataFrame, params: Params): State {
    return { varianceThreshold: params.varianceThreshold ?? 100, mode: params.mode ?? "flag" };
  },

  transform(df: DataFrame, params: Params, state: State): TransformResult {
    const col = df.columns.find(c => c.name === params.column);
    if (!col) return { df, diagnostics: [`Column "${params.column}" not found`] };
    // Pixel-level Laplacian convolution requires TF.js conv2d in worker
    // This stub records config; actual blur detection executed by the worker at runtime
    return {
      df: { ...df, columns: [...df.columns, { name: "is_blurry", type: "boolean", values: new Array(df.rowCount).fill(null) }] },
      diagnostics: [`image-quality-check: Laplacian variance threshold=${state.varianceThreshold}; requires worker decode`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(imageQualityCheck);
export { imageQualityCheck };
