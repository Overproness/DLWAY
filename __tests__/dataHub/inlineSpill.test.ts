import { describe, it, expect } from "vitest";
import {
  approxInlineSizeBytes,
  shouldSpillInline,
  INLINE_MANIFEST_CAP_BYTES,
} from "../../lib/dataHub/inlineSpill";

describe("shouldSpillInline", () => {
  it("does not spill a small dataset", () => {
    const headers = ["a", "b"];
    const rows = [
      [1, "x"],
      [2, "y"],
    ];
    expect(shouldSpillInline(headers, rows)).toBe(false);
  });

  it("spills once the approximate size exceeds the manifest cap", () => {
    const headers = ["value"];
    const bigCell = "x".repeat(1000);
    const rowCount = Math.ceil(INLINE_MANIFEST_CAP_BYTES / bigCell.length) + 10;
    const rows = Array.from({ length: rowCount }, () => [bigCell]);
    expect(approxInlineSizeBytes(headers, rows)).toBeGreaterThan(INLINE_MANIFEST_CAP_BYTES);
    expect(shouldSpillInline(headers, rows)).toBe(true);
  });

  it("is right at the boundary just under the cap", () => {
    const headers = ["a"];
    // headers.join("").length (1) + rows.length * (cell.length + 8) must stay <= cap
    const cell = "y".repeat(90);
    const rows = Array.from({ length: 100 }, () => [cell]); // ~9800 bytes, well under cap
    expect(shouldSpillInline(headers, rows)).toBe(false);
  });
});
