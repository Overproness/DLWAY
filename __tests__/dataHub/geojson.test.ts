import { describe, it, expect } from "vitest";
import { parseGeoJSON } from "../../lib/dataHub/parse/geojson";

describe("parseGeoJSON", () => {
  it("flattens a FeatureCollection into property columns + a geometry column", () => {
    const doc = {
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { name: "A", pop: 100 }, geometry: { type: "Point", coordinates: [1, 2] } },
        { type: "Feature", properties: { name: "B", pop: 200 }, geometry: { type: "Point", coordinates: [3, 4] } },
      ],
    };
    const { headers, rows } = parseGeoJSON(JSON.stringify(doc));
    expect(headers).toEqual(expect.arrayContaining(["name", "pop", "geometry"]));
    expect(rows).toHaveLength(2);
    const get = (i: number, h: string) => rows[i][headers.indexOf(h)];
    expect(get(0, "name")).toBe("A");
    expect(get(0, "geometry")).toBe(JSON.stringify({ type: "Point", coordinates: [1, 2] }));
  });

  it("wraps a single Feature as one row", () => {
    const doc = { type: "Feature", properties: { x: 1 }, geometry: { type: "Point", coordinates: [0, 0] } };
    const { rows } = parseGeoJSON(JSON.stringify(doc));
    expect(rows).toHaveLength(1);
  });

  it("wraps a bare geometry object with empty properties", () => {
    const doc = { type: "Point", coordinates: [5, 5] };
    const { headers, rows } = parseGeoJSON(JSON.stringify(doc));
    expect(rows).toHaveLength(1);
    expect(rows[0][headers.indexOf("geometry")]).toBe(JSON.stringify(doc));
  });

  it("flattens nested properties with dot-joined names", () => {
    const doc = {
      type: "Feature",
      properties: { meta: { source: "census" } },
      geometry: { type: "Point", coordinates: [0, 0] },
    };
    const { headers, rows } = parseGeoJSON(JSON.stringify(doc));
    expect(headers).toContain("meta.source");
    expect(rows[0][headers.indexOf("meta.source")]).toBe("census");
  });
});
