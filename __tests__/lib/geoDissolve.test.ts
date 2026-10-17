// The union of polygons: shared borders disappear, overlaps count once, holes stay holes, and shapes that only touch at a corner or not at all stay apart.
import { describe, expect, it } from "vitest";
import { dissolve } from "../../lib/geo/dissolve";
import type { Geometry, Position } from "../../lib/geo/geometry";

const square = (x: number, y: number, w = 1, h = 1): Geometry => ({ type: "Polygon", coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]] });

/** Planar area of a polygon or multipolygon: outer rings minus holes. */
function planarArea(g: Geometry | null): number {
  if (!g) return 0;
  const ring = (r: Position[]): number => Math.abs(r.reduce((s, p, i) => s + (p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1]), 0)) / 2;
  const poly = (rings: Position[][]): number => ring(rings[0]) - rings.slice(1).reduce((s, h) => s + ring(h), 0);
  return g.type === "Polygon" ? poly(g.coordinates) : g.type === "MultiPolygon" ? g.coordinates.reduce((s, p) => s + poly(p), 0) : 0;
}

describe("dissolve", () => {
  it("joins two squares that share a side into one rectangle with no inner edge", () => {
    const out = dissolve([square(0, 0), square(1, 0)])!;
    expect(out.type).toBe("Polygon");
    expect(planarArea(out)).toBeCloseTo(2, 12);
    // The corners of a 2 × 1 rectangle, and nothing at (1, 0) or (1, 1) where the shared side was cut.
    const ring = (out as { coordinates: Position[][] }).coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(new Set(ring.map((p) => `${p}`))).toEqual(new Set(["0,0", "1,0", "2,0", "2,1", "1,1", "0,1"]));
  });

  it("counts an overlap once: 4 + 4 − 1 = 7", () => {
    const out = dissolve([square(0, 0, 2, 2), square(1, 1, 2, 2)])!;
    expect(out.type).toBe("Polygon");
    expect(planarArea(out)).toBeCloseTo(7, 12);
  });

  it("works when the shared border is cut at different points on the two sides", () => {
    // A tall block of one square and, beside it, two shorter ones that share its side only in pieces.
    const out = dissolve([square(0, 0, 1, 2), square(1, 0, 1, 1), square(1, 1, 1, 1)])!;
    expect(out.type).toBe("Polygon");
    expect(planarArea(out)).toBeCloseTo(4, 12);
    expect((out as { coordinates: Position[][] }).coordinates).toHaveLength(1);
  });

  it("leaves a hole where a ring of shapes surrounds one", () => {
    // Eight squares around the middle one.
    const ring = [] as Geometry[];
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) if (!(x === 1 && y === 1)) ring.push(square(x, y));
    const out = dissolve(ring)!;
    expect(out.type).toBe("Polygon");
    expect((out as { coordinates: Position[][] }).coordinates).toHaveLength(2);
    expect(planarArea(out)).toBeCloseTo(8, 12);
    // Fill the middle and the hole goes.
    const full = dissolve([...ring, square(1, 1)])!;
    expect((full as { coordinates: Position[][] }).coordinates).toHaveLength(1);
    expect(planarArea(full)).toBeCloseTo(9, 12);
  });

  it("keeps shapes that are apart, or touch only at a corner, as separate parts", () => {
    const apart = dissolve([square(0, 0), square(5, 5)])!;
    expect(apart.type).toBe("MultiPolygon");
    expect(planarArea(apart)).toBeCloseTo(2, 12);
    const corner = dissolve([square(0, 0), square(1, 1)])!;
    expect(corner.type).toBe("MultiPolygon");
    expect((corner as { coordinates: Position[][][] }).coordinates).toHaveLength(2);
    expect(planarArea(corner)).toBeCloseTo(2, 12);
  });

  it("agrees with inclusion–exclusion for many overlapping rectangles", () => {
    // A staircase of rectangles whose union can be counted by columns.
    const shapes: Geometry[] = [];
    const heights = [3, 5, 2, 6, 4];
    heights.forEach((h, i) => shapes.push(square(i * 1.5, 0, 2, h)));
    const out = dissolve(shapes)!;
    // Column by column: the tallest rectangle over each stretch of x.
    const xs = [...new Set(heights.flatMap((_, i) => [i * 1.5, i * 1.5 + 2]))].sort((a, b) => a - b);
    let expected = 0;
    for (let k = 0; k + 1 < xs.length; k++) {
      const mid = (xs[k] + xs[k + 1]) / 2;
      expected += (xs[k + 1] - xs[k]) * Math.max(0, ...heights.map((h, i) => (mid > i * 1.5 && mid < i * 1.5 + 2 ? h : 0)));
    }
    expect(planarArea(out)).toBeCloseTo(expected, 9);
  });

  it("takes MultiPolygons and ignores what is not a polygon; nothing in gives null", () => {
    const multi: Geometry = { type: "MultiPolygon", coordinates: [(square(0, 0) as { coordinates: Position[][] }).coordinates, (square(1, 0) as { coordinates: Position[][] }).coordinates] };
    expect(planarArea(dissolve([multi, { type: "Point", coordinates: [3, 3] }]))).toBeCloseTo(2, 12);
    expect(dissolve([])).toBeNull();
    expect(dissolve([{ type: "Point", coordinates: [0, 0] }])).toBeNull();
  });

  it("is the same whichever order the shapes come in", () => {
    const shapes = [square(0, 0, 2, 2), square(1, 1, 2, 2), square(3, 0, 1, 2), square(0, 2, 1, 1)];
    const a = planarArea(dissolve(shapes));
    expect(planarArea(dissolve([...shapes].reverse()))).toBeCloseTo(a, 12);
    expect(planarArea(dissolve([shapes[2], shapes[0], shapes[3], shapes[1]]))).toBeCloseTo(a, 12);
  });
});
