import { describe, it, expect } from "vitest";
import {
  CANVAS_MAX,
  CANVAS_MIN,
  DEFAULT_CANVAS,
  ZOOM_MAX,
  ZOOM_MIN,
  canvasSizeFor,
  clampCanvasSize,
  clampZoom,
  fitWidgetsToCanvas,
  fitZoom,
  presetIdFor,
  stepZoom,
} from "../../components/studio/dashboard/canvasView";

const w = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe("clampCanvasSize", () => {
  it("keeps the page inside the allowed bounds", () => {
    expect(clampCanvasSize({ width: 10, height: 99999 })).toEqual({ width: CANVAS_MIN.width, height: CANVAS_MAX.height });
  });

  it("rounds to whole pixels and falls back to the default for junk", () => {
    expect(clampCanvasSize({ width: 800.6, height: 600.2 })).toEqual({ width: 801, height: 600 });
    expect(clampCanvasSize({ width: Number.NaN })).toEqual(DEFAULT_CANVAS);
  });
});

describe("presetIdFor", () => {
  it("names a preset size and calls anything else custom", () => {
    expect(presetIdFor({ width: 1280, height: 720 })).toBe("16:9");
    expect(presetIdFor({ width: 1281, height: 720 })).toBe("custom");
  });
});

describe("canvasSizeFor", () => {
  it("uses the saved size when there is one", () => {
    expect(canvasSizeFor({ width: 900, height: 500 }, [w(0, 0, 3000, 3000)])).toEqual({ width: 900, height: 500 });
  });

  it("defaults to 16:9 for an empty page", () => {
    expect(canvasSizeFor(undefined, [])).toEqual(DEFAULT_CANVAS);
  });

  it("grows the default so charts on an older dashboard stay inside the page", () => {
    expect(canvasSizeFor(undefined, [w(1500, 100, 320, 280)])).toEqual({ width: 1844, height: 720 });
  });
});

describe("fitWidgetsToCanvas", () => {
  it("returns the same array when everything already fits", () => {
    const widgets = [w(10, 10, 100, 100)];
    const result = fitWidgetsToCanvas(widgets, { width: 800, height: 600 });
    expect(result.moved).toBe(0);
    expect(result.widgets).toBe(widgets);
  });

  it("moves a chart that hangs over the edge back inside", () => {
    const result = fitWidgetsToCanvas([w(700, 500, 320, 280)], { width: 800, height: 600 });
    expect(result.moved).toBe(1);
    expect(result.widgets[0]).toMatchObject({ x: 480, y: 320, width: 320, height: 280 });
  });

  it("shrinks a chart that is bigger than the page", () => {
    const result = fitWidgetsToCanvas([w(0, 0, 2000, 900)], { width: 800, height: 600 });
    expect(result.widgets[0]).toMatchObject({ x: 0, y: 0, width: 800, height: 600 });
  });
});

describe("zoom", () => {
  it("steps through the preset levels and stops at the ends", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(ZOOM_MAX, 1)).toBe(ZOOM_MAX);
    expect(stepZoom(ZOOM_MIN, -1)).toBe(ZOOM_MIN);
  });

  it("steps from a zoom that is between levels", () => {
    expect(stepZoom(0.6, 1)).toBe(0.67);
    expect(stepZoom(0.6, -1)).toBe(0.5);
  });

  it("clamps to the allowed range", () => {
    expect(clampZoom(10)).toBe(ZOOM_MAX);
    expect(clampZoom(0)).toBe(ZOOM_MIN);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it("fits the page to the viewport but never above 100%", () => {
    expect(fitZoom({ width: 1048, height: 800 }, { width: 2000, height: 1000 })).toBeCloseTo(0.5, 5);
    expect(fitZoom({ width: 5000, height: 5000 }, { width: 800, height: 600 })).toBe(1);
    expect(fitZoom({ width: 0, height: 0 }, { width: 800, height: 600 })).toBe(1);
  });
});
