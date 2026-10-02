import { describe, it, expect } from "vitest";
import UTIF from "utif2";
import { readTiffMeta } from "../../lib/dataHub/parse/tiff";

function buildTiffBuffer(width: number, height: number): ArrayBuffer {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const encoded = UTIF.encodeImage(rgba, width, height);
  return encoded instanceof ArrayBuffer ? encoded : new Uint8Array(encoded).buffer;
}

describe("readTiffMeta", () => {
  it("reads width/height from the IFD tags without decoding pixels", () => {
    const buffer = buildTiffBuffer(4, 3);
    const meta = readTiffMeta(buffer);
    expect(meta.width).toBe(4);
    expect(meta.height).toBe(3);
    expect(meta.pageCount).toBe(1);
  });
});
