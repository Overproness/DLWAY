import { describe, it, expect } from "vitest";
import { parseTopoJSON } from "../../lib/dataHub/parse/topojson";

describe("parseTopoJSON", () => {
  it("converts topology objects to GeoJSON features and flattens them", () => {
    const topology = {
      type: "Topology",
      objects: {
        points: {
          type: "GeometryCollection",
          geometries: [
            { type: "Point", coordinates: [0, 0], properties: { name: "A" } },
            { type: "Point", coordinates: [1, 1], properties: { name: "B" } },
          ],
        },
      },
      arcs: [],
    };
    const { headers, rows } = parseTopoJSON(JSON.stringify(topology));
    expect(rows).toHaveLength(2);
    expect(headers).toContain("name");
    expect(headers).toContain("geometry");
    const nameCol = headers.indexOf("name");
    expect(rows.map((r) => r[nameCol]).sort()).toEqual(["A", "B"]);
  });

  it("merges features across multiple named objects", () => {
    const topology = {
      type: "Topology",
      objects: {
        a: { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [0, 0], properties: {} }] },
        b: { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [1, 1], properties: {} }] },
      },
      arcs: [],
    };
    const { rows } = parseTopoJSON(JSON.stringify(topology));
    expect(rows).toHaveLength(2);
  });
});
