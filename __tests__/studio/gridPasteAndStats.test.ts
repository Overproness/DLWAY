import { describe, it, expect } from "vitest";
import { parseClipboardText, selectionStats, toClipboardText } from "../../components/studio/grid/selection";

describe("pasting a block copied from a spreadsheet", () => {
  it("reads tabs as cell breaks and line breaks as row breaks", () => {
    expect(parseClipboardText("a\tb\nc\td")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseClipboardText("a\tb\r\nc\td\r\n")).toEqual([["a", "b"], ["c", "d"]]);
    expect(parseClipboardText("one")).toEqual([["one"]]);
    expect(parseClipboardText("")).toEqual([]);
  });

  it("keeps empty cells, and a quoted cell with a tab, a line break or a quote in it", () => {
    expect(parseClipboardText("a\t\tc")).toEqual([["a", "", "c"]]);
    expect(parseClipboardText('"x\ty"\t"line one\nline two"\t"say ""hi"""')).toEqual([["x\ty", "line one\nline two", 'say "hi"']]);
    const rows = [["plain", 'with "quote"', "tab\there", "a\nb"], ["", "2", "", "z"]];
    expect(parseClipboardText(toClipboardText(rows))).toEqual(rows);
  });
});

describe("the statistics of a selection", () => {
  const read = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

  it("counts what is filled and sums the numbers among them", () => {
    expect(selectionStats([1, 2, "3", "x", null, "", 4], read)).toEqual({ count: 5, numbers: 4, sum: 10, average: 2.5, min: 1, max: 4 });
  });

  it("only counts when no cell is a number", () => {
    expect(selectionStats(["a", "b", null], read)).toEqual({ count: 2, numbers: 0 });
    expect(selectionStats([], read)).toEqual({ count: 0, numbers: 0 });
  });
});
