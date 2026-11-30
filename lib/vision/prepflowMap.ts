// The Image Lab's operation stack as PrepFlow steps: which step does each operation, with which settings. The lab keeps no private
// pipeline, so a stack built with sliders can be repeated on a whole column of pictures by these steps, and the list shown beside
// the lab says exactly which ones.

import type { VisionStep } from "./pipeline";

export interface PrepFlowImageStep {
  transformId: string;
  params: Record<string, unknown>;
  summary: string;
}

/** The column of a table that most likely holds pictures: one named for them, else the media reference column a folder of pictures makes. Null when none looks like it. */
export function pictureColumnOf(columns: readonly string[]): string | null {
  const named = columns.find((c) => /^(image|images|img|picture|pictures|photo|photos|frame)$/i.test(c));
  return named ?? columns.find((c) => c === "media_ref") ?? null;
}

/** The PrepFlow step that does one operation of the lab. Each writes its result over the picture column, so the steps chain. */
export function prepFlowStepFor(step: VisionStep, column = "image"): PrepFlowImageStep {
  const base = { column: [column], output: "replace" };
  switch (step.op) {
    case "grayscale": return { transformId: "image-contrast", params: { ...base, method: "grayscale" }, summary: "Grey, contrast and brightness: convert to grey" };
    case "equalize": return { transformId: "image-contrast", params: { ...base, method: "equalize" }, summary: "Grey, contrast and brightness: equalise contrast" };
    case "brightness_contrast": return { transformId: "image-contrast", params: { ...base, method: "brightness_contrast", alpha: step.alpha, beta: step.beta }, summary: `Grey, contrast and brightness: ×${step.alpha}, +${step.beta}` };
    case "gamma": return { transformId: "image-contrast", params: { ...base, method: "gamma", gamma: step.value }, summary: `Grey, contrast and brightness: gamma ${step.value}` };
    case "clahe": return { transformId: "image-contrast", params: { ...base, method: "clahe", clipLimit: step.clipLimit, tiles: step.tiles }, summary: `Grey, contrast and brightness: local contrast ${step.clipLimit}/${step.tiles}` };
    case "invert": return { transformId: "image-contrast", params: { ...base, method: "invert" }, summary: "Grey, contrast and brightness: invert" };
    case "gaussian_blur": return { transformId: "image-blur", params: { ...base, method: "gaussian", size: step.size, sigma: step.sigma }, summary: `Blur or sharpen: Gaussian ${step.size}` };
    case "box_blur": return { transformId: "image-blur", params: { ...base, method: "box", size: step.size }, summary: `Blur or sharpen: box ${step.size}` };
    case "bilateral": return { transformId: "image-blur", params: { ...base, method: "bilateral", size: step.diameter, sigmaColor: step.sigmaColor, sigmaSpace: step.sigmaSpace }, summary: `Blur or sharpen: edge-keeping ${step.diameter}` };
    case "lbp": return { transformId: "image-texture", params: { ...base, points: step.points, radius: step.radius, lbpMethod: step.method }, summary: `Describe texture: local binary patterns (${step.method})` };
    case "contours": return { transformId: "image-shapes", params: { ...base, method: "contours", contourMode: step.mode, minArea: step.minArea, simplify: step.simplify }, summary: `Find outlines, lines and circles: outlines${step.mode === "all" ? " and holes" : ""}` };
    case "hough_lines": return { transformId: "image-shapes", params: { ...base, method: "lines", threshold: step.threshold, thetaDegrees: step.thetaDegrees }, summary: `Find outlines, lines and circles: lines needing ${step.threshold} votes` };
    case "hough_circles": return { transformId: "image-shapes", params: { ...base, method: "circles", minDist: step.minDist, cannyHigh: step.cannyHigh, accumulator: step.accumulator, minRadius: step.minRadius, maxRadius: step.maxRadius }, summary: "Find outlines, lines and circles: circles" };
    case "median_blur": return { transformId: "image-blur", params: { ...base, method: "median", size: step.size }, summary: `Blur or sharpen: median ${step.size}` };
    case "unsharp": return { transformId: "image-blur", params: { ...base, method: "sharpen", size: step.size, sigma: step.sigma, amount: step.amount }, summary: "Blur or sharpen: sharpen" };
    case "sobel": return { transformId: "image-edges", params: { ...base, method: "sobel", direction: step.direction, gain: step.gain }, summary: "Detect edges: Sobel" };
    case "scharr": return { transformId: "image-edges", params: { ...base, method: "scharr", direction: step.direction, gain: step.gain }, summary: "Detect edges: Scharr" };
    case "laplacian": return { transformId: "image-edges", params: { ...base, method: "laplacian", gain: step.gain }, summary: "Detect edges: Laplacian" };
    case "canny": return { transformId: "image-edges", params: { ...base, method: "canny", low: step.low, high: step.high, l2: step.l2, auto: step.auto }, summary: step.auto ? "Detect edges: Canny, automatic thresholds" : `Detect edges: Canny ${step.low}/${step.high}` };
    case "threshold": return { transformId: "image-threshold", params: { ...base, mode: step.mode.startsWith("otsu") ? "otsu" : "fixed", value: step.value, invert: step.mode === "binary_inv" || step.mode === "otsu_inv" }, summary: `Threshold: ${step.mode.startsWith("otsu") ? "Otsu" : step.value}` };
    case "adaptive_threshold": return { transformId: "image-threshold", params: { ...base, mode: step.method === "mean" ? "adaptive_mean" : "adaptive_gaussian", blockSize: step.blockSize, c: step.c, invert: step.invert }, summary: `Threshold: adaptive ${step.method}` };
    case "morphology": return { transformId: "image-morphology", params: { ...base, kind: step.kind, shape: step.shape, size: step.size, iterations: step.iterations }, summary: `Grow, shrink and clean shapes: ${step.kind}` };
    case "color_mask": return { transformId: "image-color-mask", params: { ...base, hueLow: step.hue[0], hueHigh: step.hue[1], satLow: step.saturation[0], satHigh: step.saturation[1], valLow: step.value[0], valHigh: step.value[1] }, summary: "Pick out a colour" };
  }
}
