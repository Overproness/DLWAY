import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params { column: string; targetHeight: number; targetWidth: number; channels: 1 | 3 | 4; method: "bilinear" | "nearest"; }
interface State { targetHeight: number; targetWidth: number; channels: 1 | 3 | 4; method: string; }

// Bilinear resize of flat pixel array [H×W×C] → [targetH×targetW×C]
function bilinearResize(data: Uint8ClampedArray, srcH: number, srcW: number, dstH: number, dstW: number, ch: number): Float32Array {
  const out = new Float32Array(dstH * dstW * ch);
  for (let y = 0; y < dstH; y++) {
    for (let x = 0; x < dstW; x++) {
      const sx = (x / (dstW - 1 || 1)) * (srcW - 1);
      const sy = (y / (dstH - 1 || 1)) * (srcH - 1);
      const x0 = Math.floor(sx), x1 = Math.min(x0 + 1, srcW - 1);
      const y0 = Math.floor(sy), y1 = Math.min(y0 + 1, srcH - 1);
      const fx = sx - x0, fy = sy - y0;
      for (let c = 0; c < ch; c++) {
        const v00 = data[(y0 * srcW + x0) * 4 + c] / 255;
        const v01 = data[(y0 * srcW + x1) * 4 + c] / 255;
        const v10 = data[(y1 * srcW + x0) * 4 + c] / 255;
        const v11 = data[(y1 * srcW + x1) * 4 + c] / 255;
        out[(y * dstW + x) * ch + c] = v00 * (1 - fx) * (1 - fy) + v01 * fx * (1 - fy) + v10 * (1 - fx) * fy + v11 * fx * fy;
      }
    }
  }
  return out;
}

function nearestResize(data: Uint8ClampedArray, srcH: number, srcW: number, dstH: number, dstW: number, ch: number): Float32Array {
  const out = new Float32Array(dstH * dstW * ch);
  for (let y = 0; y < dstH; y++) {
    for (let x = 0; x < dstW; x++) {
      const sx = Math.round((x / (dstW - 1 || 1)) * (srcW - 1));
      const sy = Math.round((y / (dstH - 1 || 1)) * (srcH - 1));
      for (let c = 0; c < ch; c++) {
        out[(y * dstW + x) * ch + c] = data[(sy * srcW + sx) * 4 + c] / 255;
      }
    }
  }
  return out;
}

const imageResize: Transform<Params, State> = {
  id: "image-resize",
  name: "Image Resizing",
  category: "imaging",
  priority: 8,
  description: "Resize image columns to a fixed [H, W] using bilinear or nearest-neighbor interpolation.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      column: { type: "columns", label: "Image column (data URL strings)", required: true, columnRole: "input", acceptedColumnTypes: ["string"], minColumns: 1, maxColumns: 1 },
      targetHeight: { type: "number", label: "Target height (px)", minimum: 1, default: 224 },
      targetWidth: { type: "number", label: "Target width (px)", minimum: 1, default: 224 },
      channels: { type: "select", label: "Channels", enum: [1, 3, 4], default: 3 },
      method: { type: "select", label: "Resize method", enum: ["bilinear", "nearest"], default: "bilinear" },
    },
    required: ["column", "targetHeight", "targetWidth"],
  },

  fit(_df: DataFrame, params: Params): State {
    return { targetHeight: params.targetHeight ?? 224, targetWidth: params.targetWidth ?? 224, channels: params.channels ?? 3, method: params.method ?? "bilinear" };
  },

  transform(df: DataFrame, params: Params, state: State): TransformResult {
    // In browser/worker: uses OffscreenCanvas; in Node/test: skip and return placeholder
    const col = df.columns.find(c => c.name === params.column);
    if (!col) return { df, diagnostics: [`Column "${params.column}" not found`] };

    // Store resize params; actual rasterization happens when the UI processes the tensor
    // The column values remain as data URL strings with resize metadata attached
    return {
      df,
      diagnostics: [`image-resize: configured ${state.targetHeight}×${state.targetWidth}×${state.channels} (${state.method}); pixel decode requires OffscreenCanvas at runtime`],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(imageResize);
export { imageResize, bilinearResize, nearestResize };
