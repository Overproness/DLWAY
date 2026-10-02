import { describe, it, expect } from "vitest";
import { stripRtf, parseRtf } from "../../lib/dataHub/parse/rtf";

describe("stripRtf", () => {
  it("strips control words and converts \\par to newlines", () => {
    const rtf = "{\\rtf1\\ansi Hello \\b world\\b0 \\par This is line two.}";
    const text = stripRtf(rtf);
    expect(text).toContain("Hello world");
    expect(text).toContain("This is line two.");
    expect(text).not.toContain("\\b");
    expect(text).not.toContain("\\rtf1");
  });

  it("decodes hex-escaped characters", () => {
    const rtf = "{\\rtf1 caf\\'e9}"; // hex e9 -> U+00E9 (e-acute)
    expect(stripRtf(rtf)).toBe("caf" + String.fromCharCode(0xe9));
  });

  it("drops font and color table destination groups", () => {
    const rtf = "{\\rtf1{\\fonttbl{\\f0 Arial;}}{\\colortbl;\\red0\\green0\\blue0;}Actual text}";
    const text = stripRtf(rtf);
    expect(text).toBe("Actual text");
  });
});

describe("parseRtf", () => {
  it("builds a single-row document table", () => {
    const { headers, rows } = parseRtf("{\\rtf1 Hello world}", "note.rtf");
    expect(headers).toEqual(["doc_id", "source_file", "location", "text", "char_count", "token_estimate"]);
    const textCol = headers.indexOf("text");
    expect(rows).toHaveLength(1);
    expect(rows[0][textCol]).toBe("Hello world");
  });
});
