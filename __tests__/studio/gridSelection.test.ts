import { describe, it, expect } from "vitest";
import {
  cellText,
  clampSelection,
  describeRange,
  inRange,
  navigate,
  rangeOf,
  rangeSize,
  selectAll,
  selectCell,
  selectColumn,
  selectRow,
  toClipboardText,
  type GridSelection,
  type NavOptions,
} from "../../components/studio/grid/selection";

const base: NavOptions = { rows: 100, cols: 5, page: 20, extend: false, jump: false };
const at = (row: number, col: number): GridSelection => ({ anchor: { row, col }, focus: { row, col } });

describe("moving the selection with the keyboard", () => {
  it("selects the top-left cell on the first key", () => {
    expect(navigate(null, "ArrowDown", base)).toEqual(at(0, 0));
  });

  it("moves one cell with the arrows and stays inside the table", () => {
    expect(navigate(at(3, 2), "ArrowDown", base)).toEqual(at(4, 2));
    expect(navigate(at(3, 2), "ArrowUp", base)).toEqual(at(2, 2));
    expect(navigate(at(3, 2), "ArrowLeft", base)).toEqual(at(3, 1));
    expect(navigate(at(3, 2), "ArrowRight", base)).toEqual(at(3, 3));
    expect(navigate(at(0, 0), "ArrowUp", base)).toEqual(at(0, 0));
    expect(navigate(at(0, 0), "ArrowLeft", base)).toEqual(at(0, 0));
    expect(navigate(at(99, 4), "ArrowDown", base)).toEqual(at(99, 4));
    expect(navigate(at(99, 4), "ArrowRight", base)).toEqual(at(99, 4));
  });

  it("goes to the edge with Ctrl (or Cmd)", () => {
    const jump = { ...base, jump: true };
    expect(navigate(at(40, 2), "ArrowUp", jump)).toEqual(at(0, 2));
    expect(navigate(at(40, 2), "ArrowDown", jump)).toEqual(at(99, 2));
    expect(navigate(at(40, 2), "ArrowLeft", jump)).toEqual(at(40, 0));
    expect(navigate(at(40, 2), "ArrowRight", jump)).toEqual(at(40, 4));
  });

  it("Home and End go to the start and end of the row, and with Ctrl to the corners", () => {
    expect(navigate(at(40, 2), "Home", base)).toEqual(at(40, 0));
    expect(navigate(at(40, 2), "End", base)).toEqual(at(40, 4));
    expect(navigate(at(40, 2), "Home", { ...base, jump: true })).toEqual(at(0, 0));
    expect(navigate(at(40, 2), "End", { ...base, jump: true })).toEqual(at(99, 4));
  });

  it("pages by the rows in view, keeping one in sight", () => {
    expect(navigate(at(40, 1), "PageDown", base)).toEqual(at(59, 1));
    expect(navigate(at(40, 1), "PageUp", base)).toEqual(at(21, 1));
    expect(navigate(at(5, 1), "PageUp", base)).toEqual(at(0, 1));
    expect(navigate(at(95, 1), "PageDown", base)).toEqual(at(99, 1));
    expect(navigate(at(10, 1), "PageDown", { ...base, page: 1 })).toEqual(at(11, 1));
  });

  it("grows the selection with Shift, keeping the anchor", () => {
    const extend = { ...base, extend: true };
    const one = navigate(at(3, 1), "ArrowDown", extend)!;
    expect(one.anchor).toEqual({ row: 3, col: 1 });
    expect(one.focus).toEqual({ row: 4, col: 1 });
    const two = navigate(one, "ArrowRight", extend)!;
    expect(rangeOf(two)).toEqual({ r0: 3, r1: 4, c0: 1, c1: 2 });
    // Moving back past the anchor flips the rectangle.
    const back = navigate(navigate(navigate(two, "ArrowUp", extend)!, "ArrowUp", extend)!, "ArrowLeft", extend)!;
    // anchor (3, 1); two ups and a left from focus (4, 2) leave the focus at (2, 1).
    expect(rangeOf(back)).toEqual({ r0: 2, r1: 3, c0: 1, c1: 1 });
    // Without Shift the selection collapses to the cell moved to.
    expect(navigate(two, "ArrowDown", base)).toEqual(at(5, 2));
  });

  it("has nothing to move in an empty grid", () => {
    expect(navigate(at(0, 0), "ArrowDown", { ...base, rows: 0 })).toBeNull();
    expect(navigate(null, "ArrowDown", { ...base, cols: 0 })).toBeNull();
  });
});

describe("choosing cells", () => {
  it("a click selects a cell, a Shift-click grows the selection from where it started", () => {
    const first = selectCell({ row: 2, col: 1 }, null, false);
    expect(first).toEqual(at(2, 1));
    expect(rangeOf(selectCell({ row: 5, col: 3 }, first, true))).toEqual({ r0: 2, r1: 5, c0: 1, c1: 3 });
    expect(selectCell({ row: 5, col: 3 }, first, false)).toEqual(at(5, 3));
    expect(selectCell({ row: 5, col: 3 }, null, true)).toEqual(at(5, 3));
  });

  it("selects a column or a row whole, and several by Shift", () => {
    expect(rangeOf(selectColumn(2, 100, null, false)!)).toEqual({ r0: 0, r1: 99, c0: 2, c1: 2 });
    expect(rangeOf(selectColumn(4, 100, selectColumn(1, 100, null, false), true)!)).toEqual({ r0: 0, r1: 99, c0: 1, c1: 4 });
    expect(rangeOf(selectRow(7, 5, null, false)!)).toEqual({ r0: 7, r1: 7, c0: 0, c1: 4 });
    expect(rangeOf(selectRow(2, 5, selectRow(6, 5, null, false), true)!)).toEqual({ r0: 2, r1: 6, c0: 0, c1: 4 });
    expect(selectColumn(0, 0, null, false)).toBeNull();
    expect(selectRow(0, 0, null, false)).toBeNull();
  });

  it("selects everything", () => {
    expect(rangeOf(selectAll(100, 5)!)).toEqual({ r0: 0, r1: 99, c0: 0, c1: 4 });
    expect(selectAll(0, 5)).toBeNull();
  });

  it("knows which cells are in a range and how big it is", () => {
    const range = { r0: 2, r1: 4, c0: 1, c1: 2 };
    expect(inRange(range, 3, 2)).toBe(true);
    expect(inRange(range, 5, 2)).toBe(false);
    expect(inRange(range, 3, 0)).toBe(false);
    expect(rangeSize(range)).toEqual({ rows: 3, cols: 2, cells: 6 });
    expect(describeRange(range)).toBe("3 rows × 2 columns");
    expect(describeRange({ r0: 1, r1: 1, c0: 1, c1: 1 })).toBe("1 cell");
    expect(describeRange({ r0: 1, r1: 1, c0: 0, c1: 3 })).toBe("1 row × 4 columns");
    expect(describeRange({ r0: 0, r1: 1999, c0: 0, c1: 0 })).toBe(`${(2000).toLocaleString()} rows × 1 column`);
  });

  it("keeps the selection inside a grid that shrank, and drops it when nothing is left", () => {
    const wide = { anchor: { row: 80, col: 4 }, focus: { row: 90, col: 2 } };
    expect(clampSelection(wide, 50, 3)).toEqual({ anchor: { row: 49, col: 2 }, focus: { row: 49, col: 2 } });
    expect(clampSelection(wide, 200, 5)).toEqual(wide);
    expect(clampSelection(wide, 0, 5)).toBeNull();
    expect(clampSelection(null, 10, 10)).toBeNull();
  });
});

describe("copying", () => {
  it("writes a missing value as nothing and anything else as its own text", () => {
    expect(cellText(null)).toBe("");
    expect(cellText(true)).toBe("true");
    expect(cellText(false)).toBe("false");
    expect(cellText(0)).toBe("0");
    expect(cellText(3.5)).toBe("3.5");
    expect(cellText("é→日本")).toBe("é→日本");
  });

  it("makes tab-separated lines, quoting what would break them", () => {
    expect(toClipboardText([["a", "b"], ["1", ""]])).toBe("a\tb\n1\t");
    expect(toClipboardText([["has\ttab", 'say "hi"', "two\nlines"]])).toBe('"has\ttab"\t"say ""hi"""\t"two\nlines"');
    expect(toClipboardText([])).toBe("");
  });
});
