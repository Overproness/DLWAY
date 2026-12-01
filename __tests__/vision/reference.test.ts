// lib/vision against OpenCV: every picture and number here was produced by scripts/build-vision-fixtures.py and committed.
// Exact steps (grey, HSV, thresholds, morphology, histogram, components) must match to the byte. Steps where OpenCV uses
// fixed-point arithmetic for 8-bit pictures (the blurs) may differ by one grey level; Canny must agree on at least 99 % of pixels.
import { describe, it, expect } from "vitest";
import ref from "../fixtures/vision/reference.json";
import {
  fromRgb, gray, toGray, rgbToHsv, colorMask, boxBlur, gaussianBlur, medianBlur, gaussianKernel, sobel, scharr, laplacian,
  findContours, contourArea, arcLength, boundingRect, convexHull, approxPolyDP, drawContours, shapeMeasures, traceShapes,
  canny, autoCannyThresholds, threshold, otsuThreshold, adaptiveThreshold, structuringElement, morphology, histogram,
  equalizeHistogram, bilateralFilter, clahe, localBinaryPattern, hog, houghLines, houghCircles, drawHoughCircles, drawHoughLines, connectedComponents, objects, imageFeatures, applyStack, applyStep, stepProblem, toOpenCvPython, defaultStep, OPERATIONS,
  type Raster, type MorphOp, type KernelShape, type ThresholdMode,
} from "../../lib/vision";

const { width: W, height: H } = ref;
const rgb = fromRgb(W, H, ref.rgb);
const grey = gray(W, H, ref.gray);

/** Fraction of positions that differ, and the largest difference. */
function compare(actual: ArrayLike<number>, expected: ArrayLike<number>): { diff: number; max: number } {
  expect(actual.length).toBe(expected.length);
  let differing = 0;
  let max = 0;
  for (let i = 0; i < expected.length; i++) {
    const d = Math.abs(actual[i] - expected[i]);
    if (d > 0) differing++;
    if (d > max) max = d;
  }
  return { diff: differing / expected.length, max };
}

const exact = (actual: ArrayLike<number>, expected: ArrayLike<number>) => expect(compare(actual, expected).max).toBe(0);
/** Colour pictures hold alpha as a fourth channel; the references are one channel. */
const planeOf = (image: Raster, c: number): number[] => Array.from({ length: W * H }, (_, i) => image.data[i * 4 + c]);

describe("grey and colour", () => {
  it("the test picture is what the reference made", () => {
    expect(rgb.data.length).toBe(W * H * 4);
    expect(grey.data.length).toBe(W * H);
  });
  it("grey uses OpenCV's integer weights and matches exactly", () => exact(toGray(rgb).data, ref.gray));
  it("HSV matches OpenCV's 8-bit convention exactly", () => {
    const hsv = rgbToHsv(rgb);
    for (let c = 0; c < 3; c++) {
      const expected = Array.from({ length: W * H }, (_, i) => ref.hsv[i * 3 + c]);
      exact(planeOf(hsv, c), expected);
    }
  });
  it("a colour mask matches cv2.inRange", () => {
    const mask = colorMask(rgb, { hue: [ref.inrange.lo[0], ref.inrange.hi[0]], saturation: [ref.inrange.lo[1], ref.inrange.hi[1]], value: [ref.inrange.lo[2], ref.inrange.hi[2]] });
    exact(mask.data, ref.inrange.mask);
    expect(mask.data.some((v) => v === 255)).toBe(true);
  });
});

describe("blur", () => {
  it("Gaussian kernels match cv2.getGaussianKernel", () => {
    for (const k of [3, 5, 7, 9, 11]) {
      const expected = (ref.gaussianKernels as Record<string, number[]>)[String(k)];
      const actual = gaussianKernel(k);
      // OpenCV rounds the kernel to steps of 1/256 for the 8-bit pictures it blurs, which it does for size 9; the others are the exact curve.
      const tolerance = k === 9 ? 1 / 256 : 1e-12;
      for (let i = 0; i < k; i++) expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(tolerance);
      expect(actual.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    }
  });
  const cases: [string, () => Raster, string][] = [
    ["box 3", () => boxBlur(grey, 3), "box3"],
    ["box 5", () => boxBlur(grey, 5), "box5"],
    ["Gaussian 5", () => gaussianBlur(grey, 5), "gauss5"],
    ["Gaussian 7", () => gaussianBlur(grey, 7), "gauss7"],
    ["Gaussian 9", () => gaussianBlur(grey, 9), "gauss9"],
    ["Gaussian 5, sigma 1.5", () => gaussianBlur(grey, 5, 1.5), "gauss5_s1_5"],
  ];
  for (const [name, run, key] of cases) {
    it(`${name} is within one grey level of OpenCV`, () => {
      const { max, diff } = compare(run().data, (ref.blur as Record<string, number[]>)[key]);
      expect(max).toBeLessThanOrEqual(1);
      expect(diff).toBeLessThan(0.25);
    });
  }
  it("median blur matches exactly", () => {
    exact(medianBlur(grey, 3).data, ref.blur.median3);
    exact(medianBlur(grey, 5).data, ref.blur.median5);
  });
  it("blurs each colour channel and leaves alpha alone", () => {
    const blurred = gaussianBlur(rgb, 5);
    expect(planeOf(blurred, 3).every((a) => a === 255)).toBe(true);
    const redPlane = gray(W, H, planeOf(rgb, 0));
    expect(compare(planeOf(blurred, 0), gaussianBlur(redPlane, 5).data).max).toBe(0);
  });
});

describe("gradients", () => {
  it("Sobel 3 × 3 in x and y matches exactly", () => {
    exact(sobel(grey, "x", 3).data, ref.gradients.sobel_dx3);
    exact(sobel(grey, "y", 3).data, ref.gradients.sobel_dy3);
  });
  it("Sobel 5 × 5 in x matches exactly", () => exact(sobel(grey, "x", 5).data, ref.gradients.sobel_dx5));
  it("Scharr matches exactly", () => {
    exact(scharr(grey, "x").data, ref.gradients.scharr_dx);
    exact(scharr(grey, "y").data, ref.gradients.scharr_dy);
  });
  it("Laplacian matches exactly", () => exact(laplacian(grey).data, ref.gradients.laplacian));
});

describe("Canny", () => {
  const cases: [string, { low: number; high: number; l2?: boolean }][] = [
    ["50_150", { low: 50, high: 150 }],
    ["50_150_l2", { low: 50, high: 150, l2: true }],
    ["30_90", { low: 30, high: 90 }],
    ["100_200", { low: 100, high: 200 }],
  ];
  for (const [key, options] of cases) {
    it(`thresholds ${options.low}/${options.high}${options.l2 ? " with the exact gradient length" : ""} agree with cv2.Canny`, () => {
      const edges = canny(grey, options);
      const expected = (ref.canny as Record<string, number[]>)[key];
      const { diff } = compare(edges.data, expected);
      expect(diff).toBeLessThan(0.01);
      expect(expected.some((v) => v === 255)).toBe(true);
      // The outcome is only 0 or 255.
      expect(edges.data.every((v) => v === 0 || v === 255)).toBe(true);
    });
  }
  it("the same decisions as OpenCV on every test picture, not just almost", () => {
    for (const [key, options] of cases) exact(canny(grey, options).data, (ref.canny as Record<string, number[]>)[key]);
  });
  it("a swapped pair of thresholds is put right", () => exact(canny(grey, { low: 150, high: 50 }).data, ref.canny["50_150"]));
  it("finds a vertical edge, thin, in the right place", () => {
    const picture = gray(16, 10);
    for (let y = 0; y < 10; y++) for (let x = 8; x < 16; x++) picture.data[y * 16 + x] = 200;
    const edges = canny(picture, { low: 50, high: 150 });
    const columns = new Set<number>();
    for (let y = 0; y < 10; y++) for (let x = 0; x < 16; x++) if (edges.data[y * 16 + x]) columns.add(x);
    expect([...columns].every((x) => x === 7 || x === 8)).toBe(true);
    expect(edges.data.filter((v) => v).length).toBeLessThanOrEqual(20);
  });
  it("finds nothing in a flat picture", () => expect(canny(gray(10, 10).data.fill(90) && gray(10, 10), { low: 10, high: 30 }).data.every((v) => v === 0)).toBe(true));
  it("automatic thresholds follow the median brightness", () => {
    const t = autoCannyThresholds(grey);
    expect(t.low).toBeLessThan(t.high);
    const median = [...grey.data].sort((a, b) => a - b)[grey.data.length >> 1];
    expect(t.low).toBe(Math.round(0.66 * median));
  });
});

describe("thresholds", () => {
  const modes: [string, ThresholdMode, string][] = [
    ["binary", "binary", "binary_100"],
    ["inverse", "binary_inv", "binary_inv_100"],
    ["truncate", "trunc", "trunc_100"],
    ["to zero", "tozero", "tozero_100"],
  ];
  for (const [name, mode, key] of modes) it(`${name} matches`, () => exact(threshold(grey, 100, mode).data, (ref.threshold as unknown as Record<string, number[]>)[key]));
  it("Otsu finds OpenCV's value and result", () => {
    const t = otsuThreshold(grey);
    expect(t).toBe(ref.threshold.otsu_value);
    exact(threshold(grey, t, "binary").data, ref.threshold.otsu);
  });
  it("adaptive thresholds match", () => {
    exact(adaptiveThreshold(grey, "mean", 11, 2).data, ref.threshold.adaptive_mean_11_2);
    exact(adaptiveThreshold(grey, "mean", 7, 5, true).data, ref.threshold.adaptive_mean_inv_7_5);
  });
  it("the Gaussian adaptive threshold agrees on all but a handful of pixels", () => {
    const { diff } = compare(adaptiveThreshold(grey, "gaussian", 11, 2).data, ref.threshold.adaptive_gauss_11_2);
    expect(diff).toBeLessThan(0.01);
  });
  it("refuses an even block size", () => expect(() => adaptiveThreshold(grey, "mean", 10, 2)).toThrow(/odd/));
});

describe("morphology", () => {
  const binary = gray(W, H, ref.binary);
  it("structuring elements match cv2.getStructuringElement", () => {
    const shapes: Record<string, [KernelShape, number, number]> = { rect3: ["rect", 3, 3], ellipse5: ["ellipse", 5, 5], cross3: ["cross", 3, 3], rect5x3: ["rect", 5, 3] };
    for (const [name, [shape, cols, rows]] of Object.entries(shapes)) {
      const k = structuringElement(shape, cols, rows);
      const expected = (ref.kernels as Record<string, { rows: number; cols: number; data: number[] }>)[name];
      expect([k.rows, k.cols]).toEqual([expected.rows, expected.cols]);
      expect(Array.from(k.data)).toEqual(expected.data);
    }
  });
  const kernel = (name: string) => {
    const [shape, size] = name.startsWith("ellipse") ? (["ellipse", 5] as const) : name.startsWith("cross") ? (["cross", 3] as const) : (["rect", 3] as const);
    return name === "rect5x3" ? structuringElement("rect", 5, 3) : structuringElement(shape, size);
  };
  for (const name of ["rect3", "ellipse5", "cross3", "rect5x3"]) {
    it(`erode and dilate with ${name} match`, () => {
      exact(morphology(binary, "erode", kernel(name)).data, (ref.morphology as Record<string, number[]>)[`erode_${name}`]);
      exact(morphology(binary, "dilate", kernel(name)).data, (ref.morphology as Record<string, number[]>)[`dilate_${name}`]);
    });
  }
  for (const name of ["rect3", "ellipse5"]) {
    for (const op of ["open", "close"] as MorphOp[]) it(`${op} with ${name} matches`, () => exact(morphology(binary, op, kernel(name)).data, (ref.morphology as Record<string, number[]>)[`${op}_${name}`]));
    for (const op of ["gradient", "tophat", "blackhat"] as MorphOp[]) it(`${op} of grey with ${name} matches`, () => exact(morphology(grey, op, kernel(name)).data, (ref.morphology as Record<string, number[]>)[`${op}_${name}`]));
  }
  it("repeats and works on grey pictures", () => {
    exact(morphology(binary, "erode", kernel("rect3"), 2).data, ref.morphology.erode_rect3_x2);
    exact(morphology(grey, "dilate", kernel("ellipse5")).data, ref.morphology.dilate_ellipse5_gray);
  });
});

describe("histogram and equalisation", () => {
  it("counts match cv2.calcHist", () => exact(histogram(grey), ref.histogram.counts));
  it("equalisation matches cv2.equalizeHist exactly", () => exact(equalizeHistogram(grey).data, ref.histogram.equalized));
  it("a picture of one brightness comes back unchanged", () => {
    const flat = gray(4, 4);
    flat.data.fill(77);
    expect(Array.from(equalizeHistogram(flat).data)).toEqual(new Array(16).fill(77));
  });
});

describe("connected components", () => {
  const binary = gray(W, H, ref.binary);
  for (const connectivity of [8, 4] as const) {
    it(`${connectivity}-connectivity matches cv2.connectedComponentsWithStats`, () => {
      const result = connectedComponents(binary, connectivity);
      const expected = ref.components[String(connectivity) as "8" | "4"];
      expect(result.count).toBe(expected.count);
      exact(result.labels, expected.labels);
      result.components.forEach((c, i) => {
        expect([c.left, c.top, c.width, c.height, c.area]).toEqual(expected.stats[i]);
        expect(c.centroidX).toBeCloseTo(expected.centroids[i][0], 9);
        expect(c.centroidY).toBeCloseTo(expected.centroids[i][1], 9);
      });
    });
  }
  it("counts objects above a minimum size", () => {
    const result = connectedComponents(binary, 8);
    expect(objects(result, 1)).toHaveLength(result.count - 1);
    expect(objects(result, 10_000)).toHaveLength(0);
  });
});

describe("features, the operation stack and the Python export", () => {
  it("describes a picture as numbers", () => {
    const f = imageFeatures(grey, ["mean_intensity", "std_intensity", "white_fraction", "object_count", "sharpness", "histogram_8"]);
    const mean = ref.gray.reduce((s, v) => s + v, 0) / ref.gray.length;
    expect(f.mean_intensity).toBeCloseTo(mean, 9);
    expect(f.white_fraction).toBeGreaterThan(0);
    expect(f.object_count).toBeGreaterThan(0);
    expect(f.sharpness).toBeGreaterThan(0);
    let total = 0;
    for (let b = 0; b < 8; b++) total += f[`histogram_8_${b}`];
    expect(total).toBeCloseTo(1, 12);
  });
  it("edge density of an edge map is the share of edge pixels", () => {
    const edges = canny(grey, { low: 50, high: 150 });
    const share = edges.data.filter((v) => v === 255).length / edges.data.length;
    expect(imageFeatures(edges, ["white_fraction"]).white_fraction).toBeCloseTo(share, 12);
  });
  it("a stack runs in order: grey, blur, Canny", () => {
    const edges = applyStack(rgb, [{ op: "grayscale" }, { op: "gaussian_blur", size: 5, sigma: 0 }, { op: "canny", low: 50, high: 150, l2: false, auto: false }]);
    expect(edges.channels).toBe(1);
    expect(edges.data.some((v) => v === 255)).toBe(true);
  });
  it("steps that need grey convert a colour picture themselves", () => {
    expect(applyStep(rgb, { op: "canny", low: 50, high: 150, l2: false, auto: false }).channels).toBe(1);
    expect(applyStep(rgb, { op: "threshold", mode: "otsu", value: 0 }).channels).toBe(1);
  });
  it("every operation has a default that runs on a colour picture", () => {
    for (const info of OPERATIONS) {
      const result = applyStep(rgb, defaultStep(info.op));
      expect(result.width).toBe(W);
      expect(result.height).toBe(H);
    }
  });
  it("says why a step cannot run", () => {
    expect(stepProblem({ op: "gaussian_blur", size: 4, sigma: 0 })).toMatch(/odd/);
    expect(stepProblem({ op: "canny", low: 100, high: 50, l2: false, auto: false })).toMatch(/high threshold/);
    expect(() => applyStep(rgb, { op: "median_blur", size: 2 })).toThrow(/odd/);
  });
  it("writes the same stack as OpenCV code", () => {
    const code = toOpenCvPython([{ op: "grayscale" }, { op: "gaussian_blur", size: 5, sigma: 0 }, { op: "canny", low: 50, high: 150, l2: false, auto: false }]).join("\n");
    expect(code).toContain("cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)");
    expect(code).toContain("cv2.GaussianBlur(img, (5, 5), 0)");
    expect(code).toContain("cv2.Canny(img, low, high, L2gradient=False)");
  });
});

describe("edge-keeping blur and local contrast", () => {
  const near = (actual: ArrayLike<number>, expected: ArrayLike<number>) => {
    const { diff, max } = compare(actual, expected);
    // OpenCV sums in single precision, and its SIMD path adds in another order: a result can be a grey level away, on a few pixels.
    expect(max).toBeLessThanOrEqual(1);
    expect(diff).toBeLessThan(0.01);
  };
  it("bilateral filter on a grey picture matches cv2.bilateralFilter", () => {
    near(bilateralFilter(grey, 9, 75, 75).data, ref.bilateral.gray_d9);
    near(bilateralFilter(grey, 11, 40, 40).data, ref.bilateral.gray_d11);
    near(bilateralFilter(grey, 0, 40, 2).data, ref.bilateral.gray_auto);
    near(bilateralFilter(grey, 7, 10, 3).data, ref.bilateral.gray_narrow);
  });
  it("bilateral filter on a colour picture uses the three channels together, as cv2 does, and keeps alpha", () => {
    for (const [key, d, c] of [["rgb_d7", 7, 60], ["rgb_d9", 9, 25]] as const) {
      const out = bilateralFilter(rgb, d, c, c);
      const expected = ref.bilateral[key];
      near([0, 1, 2].flatMap((ch) => planeOf(out, ch)), Array.from({ length: W * H * 3 }, (_, i) => expected[(i % (W * H)) * 3 + Math.floor(i / (W * H))]));
      expect(planeOf(out, 3).every((v) => v === 255)).toBe(true);
    }
  });
  it("bilateral filter leaves a flat picture alone and refuses a bad size", () => {
    const flat = gray(9, 9, new Array(81).fill(120));
    expect(Array.from(bilateralFilter(flat, 5, 30, 30).data)).toEqual(new Array(81).fill(120));
    expect(() => bilateralFilter(grey, -1, 30, 30)).toThrow(/diameter/);
  });
  it("CLAHE matches cv2.createCLAHE exactly, for tile counts that divide the picture, ones that do not and ones that divide only one side", () => {
    exact(clahe(grey, 2, 8).data, ref.clahe.c2_t8);
    exact(clahe(grey, 4, 4).data, ref.clahe.c4_t4);
    exact(clahe(grey, 1, 7).data, ref.clahe.c1_t7);
    exact(clahe(grey, 40, 2).data, ref.clahe.c40_t2);
    exact(clahe(grey, 3, 1).data, ref.clahe.c3_t1);
    exact(clahe(grey, 2, 5).data, ref.clahe.c2_t5);
  });
  it("CLAHE needs a grey picture, a positive limit and a whole number of tiles", () => {
    expect(() => clahe(rgb, 2, 8)).toThrow(/grey/);
    expect(() => clahe(grey, 0, 8)).toThrow(/clip/);
    expect(() => clahe(grey, 2, 0)).toThrow(/tiles/);
  });
});

describe("texture and shape descriptors against scikit-image", () => {
  // skimage holds its bin edges in single precision, so the descriptors agree to about seven digits.
  const closeTo = (actual: ArrayLike<number>, expected: ArrayLike<number>, tolerance = 1e-6) => {
    expect(actual.length).toBe(expected.length);
    let worst = 0;
    for (let i = 0; i < expected.length; i++) worst = Math.max(worst, Math.abs(actual[i] - expected[i]));
    expect(worst).toBeLessThan(tolerance);
  };
  it("local binary patterns equal skimage's for every method and neighbourhood", () => {
    exact(localBinaryPattern(grey, 8, 1, "default"), ref.lbp.default_8_1);
    exact(localBinaryPattern(grey, 8, 1, "ror"), ref.lbp.ror_8_1);
    exact(localBinaryPattern(grey, 8, 1, "uniform"), ref.lbp.uniform_8_1);
    exact(localBinaryPattern(grey, 16, 2, "uniform"), ref.lbp.uniform_16_2);
    exact(localBinaryPattern(grey, 4, 1, "default"), ref.lbp.default_4_1);
  });
  it("histograms of oriented gradients equal skimage's, block by block", () => {
    closeTo(hog(grey, { orientations: 9, cell: 8, block: 2 }), ref.hog.o9_c8_b2);
    closeTo(hog(grey, { orientations: 9, cell: 8, block: 1 }), ref.hog.o9_c8_b1);
    closeTo(hog(grey, { orientations: 6, cell: 10, block: 2 }), ref.hog.o6_c10_b2);
  });
  it("refuses what cannot be described, in words", () => {
    expect(() => hog(grey, { cell: 30, block: 2 })).toThrow(/fewer than a block/);
    expect(() => localBinaryPattern(grey, 1, 1)).toThrow(/neighbours/);
    expect(() => localBinaryPattern(rgb)).toThrow(/grey/);
  });
});

describe("straight lines (Hough) against cv2.HoughLines", () => {
  const edges = gray(W, H, ref.edges);
  it("finds the same lines, in the same order, at three resolutions", () => {
    for (const [key, rho, theta, threshold] of [["r1_t1_40", 1, Math.PI / 180, 40], ["r1_t1_25", 1, Math.PI / 180, 25], ["r2_t2_20", 2, (2 * Math.PI) / 180, 20]] as const) {
      const found = houghLines(edges, rho, theta, threshold).map((l) => [l.rho, l.theta]);
      const expected = ref.houghLines[key];
      expect(found.length, key).toBe(expected.length);
      found.forEach((l, i) => {
        expect(l[0], `${key} rho ${i}`).toBeCloseTo(expected[i][0], 4);
        expect(l[1], `${key} theta ${i}`).toBeCloseTo(expected[i][1], 5);
      });
    }
  });
  it("gives the strongest first and no more than asked", () => {
    const lines = houghLines(edges, 1, Math.PI / 180, 25);
    expect(lines.every((l, i) => i === 0 || l.votes <= lines[i - 1].votes)).toBe(true);
    expect(houghLines(edges, 1, Math.PI / 180, 25, 2)).toHaveLength(2);
    expect(houghLines(gray(10, 10), 1, Math.PI / 180, 1)).toEqual([]);
  });
});

describe("circles (Hough) against cv2.HoughCircles", () => {
  const picture = gray(ref.houghCircles.width, ref.houghCircles.height, ref.houghCircles.picture);
  it("finds the same circles: each centre within a pixel and a half of cv2's, and a radius near it", () => {
    const found = houghCircles(picture, ref.houghCircles.options);
    const expected = ref.houghCircles.circles;
    expect(found).toHaveLength(expected.length);
    for (const [x, y, radius] of expected) {
      const near = found.find((c) => Math.hypot(c.x - x, c.y - y) <= 1.5);
      expect(near, `a circle near (${x}, ${y})`).toBeDefined();
      // cv2 reads these radii a little small (19.9 for a circle drawn at 22); this reads them nearer the drawn size, so the two differ by a few pixels at most.
      expect(Math.abs(near!.radius - radius)).toBeLessThanOrEqual(4);
    }
  });
  it("finds the true centres and sizes of drawn circles, strongest first, and none in a blank picture", () => {
    const found = houghCircles(picture, ref.houghCircles.options);
    const truth = [[82, 62, 22], [30, 34, 14], [60, 20, 8]];
    for (const [x, y, radius] of truth) {
      const c = found.find((f) => Math.hypot(f.x - x, f.y - y) <= 2)!;
      expect(c, `circle at ${x},${y}`).toBeDefined();
      // Edge pixels sit on both sides of a drawn outline, so the radius is read within a couple of pixels.
      expect(Math.abs(c.radius - radius)).toBeLessThanOrEqual(2.5);
    }
    expect(found[0].votes).toBeGreaterThanOrEqual(found[found.length - 1].votes);
    expect(houghCircles(gray(50, 50), { minDist: 10 })).toEqual([]);
    expect(() => houghCircles(picture, { minDist: 0 })).toThrow(/least distance/);
  });
  it("draws what it found, and the lines it found, as white on black", () => {
    const circles = drawHoughCircles(120, 100, houghCircles(picture, ref.houghCircles.options));
    expect(circles.data.some((v) => v === 255)).toBe(true);
    const lines = drawHoughLines(W, H, houghLines(gray(W, H, ref.edges), 1, Math.PI / 180, 40));
    expect(lines.data.filter((v) => v === 255).length).toBeGreaterThan(30);
  });
});

describe("contour tracing", () => {
  const { picture, results, measures, drawn, width, height } = ref.contours;
  const shapes = gray(width, height, picture);

  it("gives cv2.findContours' outlines, order and hierarchy in every mode", () => {
    for (const mode of ["external", "list", "ccomp", "tree"] as const) {
      for (const approx of ["none", "simple"] as const) {
        const expected = (results as unknown as Record<string, { contours: number[][][]; hierarchy: number[][] }>)[`${mode}_${approx}`];
        const found = findContours(shapes, mode, approx);
        expect(found.contours.map((c) => c.points), `${mode} ${approx}`).toEqual(expected.contours);
        expect(found.hierarchy, `${mode} ${approx}`).toEqual(expected.hierarchy);
      }
    }
  });

  it("measures an outline as cv2 does, and draws the outlines the same", () => {
    for (const m of measures) {
      const points = m.points as [number, number][];
      expect(contourArea(points)).toBeCloseTo(m.area, 6);
      expect(arcLength(points)).toBeCloseTo(m.length, 3);
      const box = boundingRect(points);
      expect([box.x, box.y, box.width, box.height]).toEqual(m.box);
      expect(contourArea(convexHull(points))).toBeCloseTo(m.hull, 6);
      expect(shapeMeasures(points).corners).toBe(m.corners);
      expect(approxPolyDP(points, 3, true)).toEqual(m.poly3);
    }
    expect(Array.from(drawContours(width, height, findContours(shapes, "external", "simple").contours.map((c) => c.points)).data)).toEqual(drawn);
  });

  it("tells shapes apart by their measures, counts holes, and leaves out what is too small", () => {
    const img = gray(60, 40);
    const fill = (x0: number, y0: number, x1: number, y1: number, value = 255) => {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) img.data[y * 60 + x] = value;
    };
    fill(2, 2, 21, 21);
    fill(8, 8, 15, 15, 0); // a hole in the square
    for (let y = 0; y < 20; y++) fill(40 - Math.floor(y / 2), 5 + y, 40 + Math.floor(y / 2), 5 + y); // a triangle
    fill(55, 35, 55, 35); // a speck
    const all = traceShapes(img, 0);
    expect(all.shapes).toHaveLength(3);
    expect(all.holes).toBe(1);
    const big = traceShapes(img, 10);
    expect(big.shapes).toHaveLength(2);
    expect(big.shapes[0].measures).toMatchObject({ area: 361, corners: 4, solidity: 1 });
    expect(big.shapes[0].holes).toBe(1);
    expect(big.shapes[1].measures.corners).toBe(3);
    const f = imageFeatures(img, ["outline_count", "hole_count", "outline_corners", "outline_aspect"], { minObjectArea: 10 });
    expect(f).toEqual({ outline_count: 2, hole_count: 1, outline_corners: 4, outline_aspect: 1 });
    // With nothing traced the measures are numbers, not missing.
    expect(imageFeatures(gray(8, 8), ["outline_count", "outline_circularity"])).toEqual({ outline_count: 0, outline_circularity: 0 });
  });

  it("runs as an operation of the stack and writes its OpenCV code", () => {
    const step = { op: "contours" as const, mode: "external" as const, minArea: 0, simplify: 0 };
    expect(Array.from(applyStep(shapes, step).data)).toEqual(drawn);
    // Only outlines enclosing at least the smallest area are drawn: the speck and the line go.
    expect(applyStep(shapes, { ...step, minArea: 20 }).data.filter((v) => v === 255).length).toBeLessThan(drawn.filter((v) => v === 255).length);
    const code = toOpenCvPython([{ op: "grayscale" }, { op: "contours", mode: "all", minArea: 5, simplify: 2 }]).join("\n");
    expect(code).toContain("cv2.findContours(img, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)");
    expect(code).toContain("cv2.contourArea(c) >= 5");
    expect(code).toContain("cv2.approxPolyDP(c, 0.02 * cv2.arcLength(c, True), True)");
    expect(code).toContain("cv2.drawContours(canvas, found, -1, 255, 1)");
    expect(stepProblem({ ...step, simplify: 30 })).toMatch(/0 to 20/);
    expect(defaultStep("contours")).toEqual(step);
  });
});

describe("texture and shape as columns of numbers", () => {
  it("gives a ten-bin texture histogram that sums to one and a 36-number shape descriptor for a picture of any size", () => {
    const f = imageFeatures(grey, ["lbp_10", "hog_36"]);
    const lbp = Array.from({ length: 10 }, (_, i) => f[`lbp_10_${i}`]);
    expect(lbp.every((v) => v >= 0)).toBe(true);
    expect(lbp.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(Object.keys(f).filter((k) => k.startsWith("hog_36_"))).toHaveLength(36);
    expect(Object.values(f).every((v) => Number.isFinite(v))).toBe(true);
    // A bigger picture of the same scene still gives 36 numbers.
    const big = gray(96, 80, Array.from({ length: 96 * 80 }, (_, i) => ((i % 96) * 3 + Math.floor(i / 96)) % 256));
    expect(Object.keys(imageFeatures(big, ["hog_36"]))).toHaveLength(36);
  });
  it("writes the code for the new operations", () => {
    const code = toOpenCvPython([{ op: "grayscale" }, { op: "lbp", points: 8, radius: 1, method: "uniform" }]).join("\n");
    expect(code).toContain("from skimage.feature import local_binary_pattern");
    expect(toOpenCvPython([{ op: "grayscale" }, { op: "hough_lines", threshold: 40, thetaDegrees: 1 }]).join("\n")).toContain("cv2.HoughLines(img, 1, np.pi * 1 / 180, 40)");
    expect(toOpenCvPython([{ op: "grayscale" }, { op: "hough_circles", minDist: 20, cannyHigh: 100, accumulator: 25, minRadius: 5, maxRadius: 60 }]).join("\n")).toContain("cv2.HoughCircles(img, cv2.HOUGH_GRADIENT, 1, 20, param1=100, param2=25, minRadius=5, maxRadius=60)");
    expect(stepProblem({ op: "hough_circles", minDist: 20, cannyHigh: 100, accumulator: 25, minRadius: 30, maxRadius: 20 })).toMatch(/largest radius/);
    expect(stepProblem({ op: "lbp", points: 1, radius: 1, method: "uniform" })).toMatch(/2 to 16/);
  });
});

