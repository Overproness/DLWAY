import { describe, it, expect } from "vitest";
import { sniffFormat } from "../../lib/dataHub/formats/sniff";
import "../../lib/dataHub/formats";

function bytes(arr: number[]): Uint8Array {
  return new Uint8Array(arr);
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0];

describe("sniffFormat for ZIP-based containers", () => {
  // xlsx/docx/epub/kmz/npz are themselves ZIP containers and share its magic
  // bytes; none of them register their own magic, so without extension-based
  // refinement they'd all be misdetected as a generic zip archive.
  it.each(["xlsx", "docx", "epub", "kmz", "npz"])(
    "does not misdetect a plain .%s file as generic zip",
    (ext) => {
      const result = sniffFormat({ name: `file.${ext}`, size: 100, head: bytes(ZIP_MAGIC) });
      expect(result.formatId).toBe(ext);
    },
  );

  it("detects a plain .zip file as zip", () => {
    const result = sniffFormat({ name: "archive.zip", size: 100, head: bytes(ZIP_MAGIC) });
    expect(result.formatId).toBe("zip");
  });
});
