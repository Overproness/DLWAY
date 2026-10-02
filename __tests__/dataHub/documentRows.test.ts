import { describe, it, expect } from "vitest";
import { buildDocumentTable } from "../../lib/dataHub/parse/documentRows";

describe("buildDocumentTable", () => {
  it("computes char_count and token_estimate from the text field", () => {
    const { headers, rows } = buildDocumentTable([
      { doc_id: "a", source_file: "a.txt", location: "page 1", text: "12345678" },
    ]);
    const charCol = headers.indexOf("char_count");
    const tokenCol = headers.indexOf("token_estimate");
    expect(rows[0][charCol]).toBe(8);
    expect(rows[0][tokenCol]).toBe(2); // ceil(8 / 4)
  });

  it("includes extra columns when provided", () => {
    const { headers, rows } = buildDocumentTable(
      [{ doc_id: "a", source_file: "a.srt", location: "0-1000ms", text: "hi", speaker: "Alice" }],
      ["speaker"],
    );
    expect(headers).toContain("speaker");
    expect(rows[0][headers.indexOf("speaker")]).toBe("Alice");
  });

  it("handles an empty row list", () => {
    const { headers, rows } = buildDocumentTable([]);
    expect(headers).toEqual(["doc_id", "source_file", "location", "text", "char_count", "token_estimate"]);
    expect(rows).toEqual([]);
  });
});
