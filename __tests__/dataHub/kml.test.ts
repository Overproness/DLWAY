import { describe, it, expect, beforeAll } from "vitest";
import { JSDOM } from "jsdom";
import { zipSync } from "fflate";
import { parseKml } from "../../lib/dataHub/parse/kml";
import { parseKmz } from "../../lib/dataHub/parse/kmz";

beforeAll(() => {
  const dom = new JSDOM("");
  (globalThis as unknown as { DOMParser: typeof DOMParser }).DOMParser = dom.window.DOMParser;
});

const SAMPLE_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name>Point A</name>
      <Point><coordinates>1,2,0</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Point B</name>
      <Point><coordinates>3,4,0</coordinates></Point>
    </Placemark>
  </Document>
</kml>`;

describe("parseKml", () => {
  it("extracts placemarks as rows with a name property and geometry", () => {
    const { headers, rows } = parseKml(SAMPLE_KML);
    expect(rows).toHaveLength(2);
    expect(headers).toContain("name");
    expect(headers).toContain("geometry");
    const nameCol = headers.indexOf("name");
    expect(rows.map((r) => r[nameCol]).sort()).toEqual(["Point A", "Point B"]);
  });
});

describe("parseKmz", () => {
  it("finds and parses the .kml file inside the zip", () => {
    const zipped = zipSync({ "doc.kml": new TextEncoder().encode(SAMPLE_KML) });
    const buffer = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
    const { rows } = parseKmz(buffer);
    expect(rows).toHaveLength(2);
  });

  it("throws a clear error when no .kml file is present", () => {
    const zipped = zipSync({ "readme.txt": new TextEncoder().encode("not kml") });
    const buffer = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
    expect(() => parseKmz(buffer)).toThrow(/kml/i);
  });
});
