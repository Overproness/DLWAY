import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { parseXlsx } from "../../lib/dataHub/parse/xlsx";

function buildWorkbookBuffer(): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([
    ["id", "name", "score"],
    [1, "Alice", 90.5],
    [2, "Bob", 85],
  ]);
  const ws2 = XLSX.utils.aoa_to_sheet([
    ["x", "y"],
    [10, 20],
  ]);
  XLSX.utils.book_append_sheet(wb, ws1, "Sheet1");
  XLSX.utils.book_append_sheet(wb, ws2, "Sheet2");
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx" });
  return out as ArrayBuffer;
}

describe("parseXlsx", () => {
  it("parses the first sheet by default", () => {
    const buffer = buildWorkbookBuffer();
    const result = parseXlsx(buffer);
    expect(result.activeSheet).toBe("Sheet1");
    expect(result.sheetNames).toEqual(["Sheet1", "Sheet2"]);
    expect(result.headers).toEqual(["id", "name", "score"]);
    expect(result.rows).toEqual([
      [1, "Alice", 90.5],
      [2, "Bob", 85],
    ]);
  });

  it("parses a specific sheet when requested", () => {
    const buffer = buildWorkbookBuffer();
    const result = parseXlsx(buffer, "Sheet2");
    expect(result.activeSheet).toBe("Sheet2");
    expect(result.headers).toEqual(["x", "y"]);
    expect(result.rows).toEqual([[10, 20]]);
  });

  it("falls back to the first sheet for an unknown sheet name", () => {
    const buffer = buildWorkbookBuffer();
    const result = parseXlsx(buffer, "DoesNotExist");
    expect(result.activeSheet).toBe("Sheet1");
  });
});
