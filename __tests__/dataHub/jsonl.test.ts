import { describe, it, expect } from "vitest";
import { parseJSONL, parseJSONLRows } from "../../lib/dataHub/parse/jsonl";

describe("parseJSONL", () => {
  it("parses one JSON object per line into a table", () => {
    const text = '{"a":1,"b":"x"}\n{"a":2,"b":"y"}\n';
    const { headers, rows } = parseJSONL(text);
    expect(headers).toEqual(["a", "b"]);
    expect(rows).toEqual([
      [1, "x"],
      [2, "y"],
    ]);
  });

  it("unions headers across rows with missing keys", () => {
    const text = '{"a":1}\n{"a":2,"b":"y"}\n';
    const { headers, rows } = parseJSONL(text);
    expect(headers).toEqual(["a", "b"]);
    expect(rows).toEqual([
      [1, ""],
      [2, "y"],
    ]);
  });

  it("ignores blank lines", () => {
    const text = '{"a":1}\n\n{"a":2}\n';
    const { rows } = parseJSONL(text);
    expect(rows).toHaveLength(2);
  });

  it("wraps bare scalar lines under a `value` key", () => {
    const text = '"hello"\n42\n';
    const { headers, rows } = parseJSONL(text);
    expect(headers).toEqual(["value"]);
    expect(rows).toEqual([["hello"], [42]]);
  });
});

describe("parseJSONLRows", () => {
  it("aligns rows to a fixed header list, ignoring extra keys", () => {
    const text = '{"a":1,"b":"x"}\n{"a":2,"c":"z"}\n';
    const rows = parseJSONLRows(text, ["a", "b"]);
    expect(rows).toEqual([
      [1, "x"],
      [2, ""],
    ]);
  });
});
