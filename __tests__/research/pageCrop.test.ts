// Which part of a page is cut out to check a value against, and when a cited span counts as doubtful.
import { describe, expect, it } from "vitest";
import { cropRegion, touchesDoubt } from "@/lib/research/pageCrop";

const page = { width: 612, height: 792 };
const block = { bbox: [72, 100, 468, 40] as [number, number, number, number], lines: [{ start: 0, end: 20, bbox: [72, 100, 468, 12] as [number, number, number, number] }, { start: 21, end: 50, bbox: [72, 128, 300, 12] as [number, number, number, number] }] };

describe("cropRegion", () => {
  it("shows the cited line with room around it, not the whole paragraph", () => {
    const region = cropRegion(block, { start: 25, end: 30 }, page)!;
    // The second line (y 128, 12 high): a margin of 6 above and below (half the line, and not less than 6), 14 either side.
    expect(region[1]).toBeCloseTo(128 - 6, 6);
    expect(region[3]).toBeCloseTo(12 + 2 * 6, 6);
    expect(region[0]).toBeCloseTo(72 - 14, 6);
    expect(region[2]).toBeCloseTo(300 + 28, 6);
  });

  it("shows the whole block when there is no span, or the block has no lines", () => {
    expect(cropRegion({ bbox: block.bbox }, { start: 1, end: 2 }, page)![3]).toBeGreaterThan(40);
    expect(cropRegion(block, null, page)![3]).toBeGreaterThan(40);
  });

  it("keeps the region inside the page", () => {
    const edge = cropRegion({ bbox: [2, 3, 20, 8] }, null, page, { minWidth: 100 })!;
    expect(edge[0]).toBe(0);
    expect(edge[1]).toBe(0);
    const far = cropRegion({ bbox: [600, 785, 10, 5] }, null, page)!;
    expect(far[0] + far[2]).toBeLessThanOrEqual(page.width);
    expect(far[1] + far[3]).toBeLessThanOrEqual(page.height);
  });

  it("widens a short line so there is something around it to read", () => {
    const region = cropRegion({ bbox: [300, 400, 30, 10] }, null, page)!;
    expect(region[2]).toBeGreaterThanOrEqual(220);
  });

  it("has no region for a block that is not on the page", () => {
    expect(cropRegion({ bbox: [0, 0, 0, 0] }, null, page)).toBeNull();
    expect(cropRegion({ bbox: [10, 10, 50, 0] }, null, page)).toBeNull();
  });

  it("has no region for a box that lies off the page entirely", () => {
    expect(cropRegion({ bbox: [900, 900, 40, 10] }, null, page)).toBeNull();
  });
});

describe("touchesDoubt", () => {
  const doubtful = { uncertain: [[10, 14], [30, 33]] as [number, number][] };
  it("is true when the cited span overlaps a doubtful range, even partly", () => {
    expect(touchesDoubt(doubtful, { start: 8, end: 11 })).toBe(true);
    expect(touchesDoubt(doubtful, { start: 12, end: 40 })).toBe(true);
  });
  it("is false for a span beside them, touching only at an edge, or a block with none", () => {
    expect(touchesDoubt(doubtful, { start: 14, end: 30 })).toBe(false);
    expect(touchesDoubt(doubtful, { start: 0, end: 10 })).toBe(false);
    expect(touchesDoubt({}, { start: 0, end: 100 })).toBe(false);
  });
});
