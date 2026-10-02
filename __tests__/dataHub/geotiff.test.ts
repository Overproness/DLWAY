import { describe, it, expect } from "vitest";
import UTIF from "utif2";
import { readGeoTiffMeta } from "../../lib/dataHub/parse/geotiff";

// geotiff.js has no simple writer for constructing a georeferenced fixture in this
// environment, so this covers the (very common) non-georeferenced case: an ordinary
// TIFF should be reported as not georeferenced rather than erroring.
describe("readGeoTiffMeta", () => {
  it("reports georeferenced:false for a plain (non-geo) TIFF", async () => {
    const rgba = new Uint8Array(2 * 2 * 4).fill(200);
    const encoded = UTIF.encodeImage(rgba, 2, 2);
    const buffer = encoded instanceof ArrayBuffer ? encoded : new Uint8Array(encoded).buffer;
    const meta = await readGeoTiffMeta(buffer);
    expect(meta.georeferenced).toBe(false);
    expect(meta.bbox).toBeUndefined();
  });

  it("does not throw on garbage input", async () => {
    const garbage = new TextEncoder().encode("not a tiff").buffer;
    const meta = await readGeoTiffMeta(garbage as ArrayBuffer);
    expect(meta.georeferenced).toBe(false);
  });
});
