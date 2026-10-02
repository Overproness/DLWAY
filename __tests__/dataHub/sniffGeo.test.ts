import { describe, it, expect } from "vitest";
import { sniffFormat } from "../../lib/dataHub/formats/sniff";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("sniffFormat content detection for geospatial formats", () => {
  it("detects a GeoJSON FeatureCollection saved as .json", () => {
    const geojson = JSON.stringify({ type: "FeatureCollection", features: [] });
    const result = sniffFormat({ name: "data.json", size: geojson.length, head: bytes(geojson) });
    expect(result.formatId).toBe("geojson");
    expect(result.matchedBy).toBe("content");
  });

  it("detects a Topology saved as .json", () => {
    const topo = JSON.stringify({ type: "Topology", objects: {}, arcs: [] });
    const result = sniffFormat({ name: "data.json", size: topo.length, head: bytes(topo) });
    expect(result.formatId).toBe("topojson");
  });

  it("matches .geojson by extension even without distinctive content up front", () => {
    const geojson = JSON.stringify({ type: "FeatureCollection", features: [] });
    const result = sniffFormat({ name: "data.geojson", size: geojson.length, head: bytes(geojson) });
    expect(result.formatId).toBe("geojson");
  });
});
