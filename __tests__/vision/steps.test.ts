// The computer-vision steps of PrepFlow, with the browser's picture reading and writing replaced by a small in-memory store, so
// what is tested is the step: which column it writes, what it measures, and that it gives OpenCV's result on a picture.
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import ref from "../fixtures/vision/reference.json";
import { fromRgb, gray, type Raster } from "../../lib/vision";

import "../../lib/ml/preprocessing/transforms";
import { setVisionIO } from "../../lib/ml/preprocessing/transforms/imaging/visionIO";

// The transforms are registered before a test file can replace a module, so the picture reading and writing is swapped here.
const store = { pictures: new Map<string, Raster>(), written: new Map<string, Raster>(), counter: 0 };
setVisionIO({
  read: async (cell) => store.pictures.get(cell) ?? null,
  write: async (raster, prefix) => {
    const key = `${prefix}-${++store.counter}`;
    store.written.set(key, raster);
    return key;
  },
});
afterAll(() => setVisionIO(null));
import { getTransform, getAllTransforms } from "../../lib/ml/preprocessing/registry";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const rgb = fromRgb(ref.width, ref.height, ref.rgb);
const binary = gray(ref.width, ref.height, ref.binary);

function frame(...cells: (string | null)[]): DataFrame {
  return { rowCount: cells.length, columns: [{ name: "id", type: "int64", values: cells.map((_, i) => i) }, { name: "photo", type: "string", values: cells }] };
}

async function run(id: string, df: DataFrame, params: Record<string, unknown>) {
  const t = getTransform(id)!;
  const { result } = await t.fitAsync!(df, params as never);
  return result;
}

beforeEach(() => {
  store.pictures.clear();
  store.written.clear();
  store.counter = 0;
  store.pictures.set("img-1", rgb);
  store.pictures.set("img-2", binary);
});

const names = (df: DataFrame) => df.columns.map((c) => c.name);
const written = (key: unknown) => store.written.get(String(key)) as Raster;
const cannyRef = (key: string) => (ref.canny as Record<string, number[]>)[key];

describe("the vision steps are registered", () => {
  it("nine, in the imaging group, each with a step the picture can run", () => {
    const ids = ["image-blur", "image-edges", "image-threshold", "image-morphology", "image-contrast", "image-color-mask", "image-measure", "image-texture", "image-shapes"];
    for (const id of ids) expect(getTransform(id)?.category, id).toBe("imaging");
    expect(getAllTransforms().filter((t) => t.category === "imaging")).toHaveLength(ids.length + 4);
  });
});

describe("edge detection", () => {
  it("Canny writes a new picture column after the photos, and what it wrote is cv2.Canny's result", async () => {
    const result = await run("image-edges", frame("img-1", "img-2"), { column: ["photo"], method: "canny", low: 50, high: 150 });
    expect(names(result.df)).toEqual(["id", "photo", "edges"]);
    const edges = written(result.df.columns[2].values[0]);
    expect(edges.channels).toBe(1);
    expect(Array.from(edges.data)).toEqual(cannyRef("50_150"));
    expect(result.df.columns[2].values[1]).not.toBe(result.df.columns[2].values[0]);
    expect(result.diagnostics[0]).toMatch(/Canny edges: 2 pictures/);
  });

  it("measures the share of edge pixels and the objects in the edge map, in columns beside it", async () => {
    const result = await run("image-edges", frame("img-1"), { column: ["photo"], method: "canny", low: 50, high: 150, features: ["white_fraction", "object_count"], minObjectArea: 5 });
    expect(names(result.df)).toEqual(["id", "photo", "edges", "edges_white_fraction", "edges_object_count"]);
    const expected = cannyRef("50_150").filter((v) => v === 255).length / cannyRef("50_150").length;
    expect(result.df.columns[3].values[0]).toBeCloseTo(expected, 12);
    expect(result.df.columns[4].values[0]).toBeGreaterThan(0);
  });

  it("replaces the photos when asked, and can add only the numbers", async () => {
    const replaced = await run("image-edges", frame("img-1"), { column: ["photo"], method: "sobel", output: "replace" });
    expect(names(replaced.df)).toEqual(["id", "photo"]);
    expect(replaced.df.columns[1].values[0]).not.toBe("img-1");
    store.written.clear();
    const only = await run("image-edges", frame("img-1"), { column: ["photo"], method: "canny", output: "numbers", features: ["white_fraction"] });
    expect(names(only.df)).toEqual(["id", "photo", "photo_white_fraction"]);
    expect(only.df.columns[1].values[0]).toBe("img-1");
    expect(store.written.size).toBe(0);
  });

  it("Sobel, Scharr and Laplacian give grey pictures", async () => {
    for (const method of ["sobel", "scharr", "laplacian"]) {
      store.written.clear();
      const result = await run("image-edges", frame("img-1"), { column: ["photo"], method });
      const picture = written(result.df.columns[2].values[0]);
      expect(picture.channels, method).toBe(1);
      expect(picture.data.some((v) => v > 0), method).toBe(true);
    }
  });
});

describe("other steps", () => {
  it("Otsu thresholding gives cv2's black and white picture", async () => {
    const result = await run("image-threshold", frame("img-1"), { column: ["photo"], mode: "otsu" });
    expect(Array.from(written(result.df.columns[2].values[0]).data)).toEqual(ref.threshold.otsu);
    expect(names(result.df)[2]).toBe("binary");
  });

  it("a new column is not given the name of one that is there", async () => {
    const once = await run("image-blur", frame("img-1"), { column: ["photo"], method: "gaussian", size: 5, outputColumn: "photo" });
    expect(names(once.df)).toEqual(["id", "photo"]);
  });

  it("morphology, contrast and colour mask run on a picture", async () => {
    const morph = await run("image-morphology", frame("img-2"), { column: ["photo"], kind: "erode", shape: "rect", size: 3, iterations: 1 });
    expect(Array.from(written(morph.df.columns[2].values[0]).data)).toEqual(ref.morphology.erode_rect3);
    const equalised = await run("image-contrast", frame("img-1"), { column: ["photo"], method: "equalize" });
    expect(Array.from(written(equalised.df.columns[2].values[0]).data)).toEqual(ref.histogram.equalized);
    const mask = await run("image-color-mask", frame("img-1"), { column: ["photo"], hueLow: 20, hueHigh: 40, satLow: 100, satHigh: 255, valLow: 100, valHigh: 255 });
    expect(Array.from(written(mask.df.columns[2].values[0]).data)).toEqual(ref.inrange.mask);
  });

  it("measuring leaves the pictures alone and names its columns after the photo column", async () => {
    const result = await run("image-measure", frame("img-1", "img-2"), { column: ["photo"], features: ["mean_intensity", "histogram_8"] });
    expect(names(result.df).slice(0, 4)).toEqual(["id", "photo", "photo_mean_intensity", "photo_histogram_8_0"]);
    expect(names(result.df)).toHaveLength(2 + 1 + 8);
    expect(store.written.size).toBe(0);
    const mean = ref.gray.reduce((s, v) => s + v, 0) / ref.gray.length;
    expect(result.df.columns[2].values[0]).toBeCloseTo(mean, 9);
  });

  it("a picture that cannot be read is left empty and counted", async () => {
    const result = await run("image-blur", frame("img-1", "missing", null), { column: ["photo"], method: "box", size: 3, features: ["mean_intensity"] });
    expect(result.df.columns[2].values[1]).toBeNull();
    expect(result.df.columns[2].values[2]).toBeNull();
    expect(result.df.columns[3].values[1]).toBeNull();
    expect(result.diagnostics.join(" ")).toMatch(/1 picture could not be read/);
  });
});

describe("tracing outlines", () => {
  it("draws the outlines of the white shapes and counts the shapes from the picture going in, not from the drawing", async () => {
    store.pictures.set("img-3", gray(ref.contours.width, ref.contours.height, ref.contours.picture));
    const result = await run("image-shapes", frame("img-3"), { column: ["photo"], method: "contours", features: ["outline_count", "hole_count", "white_fraction"], minObjectArea: 10 });
    expect(names(result.df)).toEqual(["id", "photo", "shapes", "shapes_outline_count", "shapes_hole_count", "shapes_white_fraction"]);
    const drawing = written(result.df.columns[2].values[0]);
    expect(Array.from(drawing.data)).toEqual(ref.contours.drawn);
    // The square with a hole, the square inside that hole, the disc, the triangle and the bar at the edge enclose at least 10 pixels; the line and the speck do not.
    expect(result.df.columns[3].values[0]).toBe(5);
    expect(result.df.columns[4].values[0]).toBe(1);
    // Other numbers are still read from the picture the step makes.
    expect(result.df.columns[5].values[0]).toBeCloseTo(ref.contours.drawn.filter((v) => v === 255).length / ref.contours.drawn.length, 12);
    expect(result.diagnostics[0]).toMatch(/Outlines \(contour tracing\)/);
  });
});

describe("settings", () => {
  it("say what is wrong in plain words", () => {
    const check = (id: string, params: Record<string, unknown>) => getTransform(id)!.validateParams?.(params as never) ?? null;
    expect(check("image-edges", { method: "canny" })).toMatch(/image column/);
    expect(check("image-blur", { column: ["photo"], method: "gaussian", size: 4 })).toMatch(/odd/);
    expect(check("image-morphology", { column: ["photo"], kind: "open", shape: "rect", size: 3, iterations: 0 })).toMatch(/Repeat/);
    expect(check("image-measure", { column: ["photo"], features: [] })).toMatch(/at least one number/);
    expect(check("image-edges", { column: ["photo"], method: "canny", low: 100, high: 50 })).toMatch(/high threshold/);
    expect(check("image-edges", { column: ["photo"], method: "canny" })).toBeNull();
  });

  it("the Node-side check does not need a browser and says the work happens when the flow runs", () => {
    const result = getTransform("image-edges")!.fitTransform(frame("img-1"), { column: ["photo"], method: "canny" } as never).result;
    expect(result.df.rowCount).toBe(1);
    expect(result.diagnostics[0]).toMatch(/processed in the browser/);
  });
});
