import { describe, it, expect } from "vitest";
import { dispatchTabularParse } from "../../lib/dataHub/workers/tabularDispatch";

describe("dispatchTabularParse", () => {
  it("parses csv", () => {
    const result = dispatchTabularParse("csv", "a,b\n1,2\n");
    expect(result).toEqual({ kind: "tabular", headers: ["a", "b"], rows: [[1, 2]] });
  });

  it("parses tsv", () => {
    const result = dispatchTabularParse("tsv", "a\tb\n1\t2\n");
    expect(result).toEqual({ kind: "tabular", headers: ["a", "b"], rows: [[1, 2]] });
  });

  it("parses json (array of records)", () => {
    const result = dispatchTabularParse("json", JSON.stringify([{ a: 1, b: "x" }, { a: 2, b: "y" }]));
    expect(result).toEqual({
      kind: "tabular",
      headers: ["a", "b"],
      rows: [
        [1, "x"],
        [2, "y"],
      ],
    });
  });

  it("throws a clear error for an unsupported format id", () => {
    expect(() => dispatchTabularParse("parquet", "irrelevant")).toThrow(/Unsupported format/);
  });

  it("a real delimiter override now applies to csv, not just psv", () => {
    const result = dispatchTabularParse("csv", "a;b\n1;2\n", { delimiter: ";" });
    expect(result).toEqual({ kind: "tabular", headers: ["a", "b"], rows: [[1, 2]] });
  });

  it("a real delimiter override now applies to tsv too", () => {
    const result = dispatchTabularParse("tsv", "a|b\n1|2\n", { delimiter: "|" });
    expect(result).toEqual({ kind: "tabular", headers: ["a", "b"], rows: [[1, 2]] });
  });

  it("hasHeaderRow/inferTypes overrides reach csv/tsv/psv through the dispatch layer", () => {
    expect(dispatchTabularParse("csv", "1,2\n", { hasHeaderRow: false })).toEqual({
      kind: "tabular",
      headers: ["column_1", "column_2"],
      rows: [[1, 2]],
    });
    expect(dispatchTabularParse("psv", "a|b\n1|2\n", { inferTypes: false })).toEqual({
      kind: "tabular",
      headers: ["a", "b"],
      rows: [["1", "2"]],
    });
  });

  it("hasHeaderRow/inferTypes are ignored for a non-delimited format (no crash, no effect)", () => {
    const result = dispatchTabularParse("json", JSON.stringify([{ a: 1 }]), { hasHeaderRow: false, inferTypes: false });
    expect(result).toEqual({ kind: "tabular", headers: ["a"], rows: [[1]] });
  });
});
