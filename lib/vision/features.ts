// Numbers that describe a picture, for models that learn from a table: how bright it is, how much of it is edge or mask, how many
// objects it holds and how sharp it is. Computed on whatever the operation stack produced, so "Canny, then edge_density" is a column.

import { connectedComponents, objects } from "./components";
import { histogram } from "./histogram";
import { laplacian } from "./filter";
import { toGray, type Raster } from "./image";
import { hog, lbpHistogram, resizeBilinear } from "./texture";

export const IMAGE_FEATURES = ["mean_intensity", "std_intensity", "white_fraction", "object_count", "largest_object_fraction", "sharpness", "histogram_8", "lbp_10", "hog_36"] as const;
export type ImageFeature = (typeof IMAGE_FEATURES)[number];

export const IMAGE_FEATURE_LABELS: Record<ImageFeature, string> = {
  mean_intensity: "Mean brightness (0–255)",
  std_intensity: "Brightness spread",
  white_fraction: "Share of white pixels (edge density on an edge map)",
  object_count: "Number of white objects",
  largest_object_fraction: "Largest object's share of the picture",
  sharpness: "Sharpness (variance of the Laplacian)",
  histogram_8: "Brightness histogram, 8 bins (8 columns)",
  lbp_10: "Texture: local binary pattern histogram (10 columns)",
  hog_36: "Shape: histogram of oriented gradients on a 32 × 32 picture (36 columns)",
};

export interface ImageFeatureOptions {
  /** Objects smaller than this many pixels are not counted. */
  minObjectArea?: number;
  /** A pixel above this counts as white. */
  whiteAbove?: number;
}

/** The named features of a picture. `histogram_8` adds histogram_8_0 … histogram_8_7, the fraction of pixels in each eighth of the brightness range. */
export function imageFeatures(image: Raster, names: readonly ImageFeature[], options: ImageFeatureOptions = {}): Record<string, number> {
  const g = toGray(image);
  const n = g.data.length || 1;
  const wants = new Set(names);
  const out: Record<string, number> = {};
  const white = options.whiteAbove ?? 127;
  if (wants.has("mean_intensity") || wants.has("std_intensity")) {
    let sum = 0;
    for (let i = 0; i < g.data.length; i++) sum += g.data[i];
    const mean = sum / n;
    if (wants.has("mean_intensity")) out.mean_intensity = mean;
    if (wants.has("std_intensity")) {
      let sq = 0;
      for (let i = 0; i < g.data.length; i++) sq += (g.data[i] - mean) ** 2;
      out.std_intensity = Math.sqrt(sq / n);
    }
  }
  if (wants.has("white_fraction") || wants.has("object_count") || wants.has("largest_object_fraction")) {
    const binary = new Uint8ClampedArray(g.data.length);
    let whites = 0;
    for (let i = 0; i < binary.length; i++) if (g.data[i] > white) { binary[i] = 255; whites++; }
    if (wants.has("white_fraction")) out.white_fraction = whites / n;
    if (wants.has("object_count") || wants.has("largest_object_fraction")) {
      const found = objects(connectedComponents({ ...g, data: binary }), options.minObjectArea ?? 1);
      if (wants.has("object_count")) out.object_count = found.length;
      if (wants.has("largest_object_fraction")) out.largest_object_fraction = found.reduce((m, c) => Math.max(m, c.area), 0) / n;
    }
  }
  if (wants.has("sharpness")) {
    if (g.width < 3 || g.height < 3) out.sharpness = 0;
    else {
      const l = laplacian(g).data;
      let mean = 0;
      for (let i = 0; i < l.length; i++) mean += l[i];
      mean /= l.length;
      let v = 0;
      for (let i = 0; i < l.length; i++) v += (l[i] - mean) ** 2;
      out.sharpness = v / l.length;
    }
  }
  if (wants.has("histogram_8")) {
    const h = histogram(g);
    for (let b = 0; b < 8; b++) {
      let s = 0;
      for (let v = b * 32; v < (b + 1) * 32; v++) s += h[v];
      out[`histogram_8_${b}`] = s / n;
    }
  }
  if (wants.has("lbp_10")) lbpHistogram(g, 8, 1, "uniform").forEach((share, i) => (out[`lbp_10_${i}`] = share));
  if (wants.has("hog_36")) {
    // A picture of any size gives 36 numbers: it is scaled to 32 × 32 and described in 2 × 2 cells of 16 pixels, nine directions each.
    hog(resizeBilinear(g, 32, 32), { orientations: 9, cell: 16, block: 1 }).forEach((v, i) => (out[`hog_36_${i}`] = v));
  }
  return out;
}
