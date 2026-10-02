import { describe, it, expect } from "vitest";
import { arraySource } from "../../../components/studio/grid/adapters/arraySource";
import { dataFrameSource } from "../../../components/studio/grid/adapters/dataFrameSource";
import { cursorSource } from "../../../components/studio/grid/adapters/cursorSource";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import type { DatasetCursor } from "../../../lib/dataHub/cursor";

describe("arraySource", () => {
  it("wraps headers/rows as columns/pages, with no sort/filter support", async () => {
    const source = arraySource("s1", ["a", "b"], [
      [1, "x"],
      [2, "y"],
      [3, "z"],
    ]);
    expect(source.totalRows).toBe(3);
    expect(source.columns).toEqual([
      { key: "a", label: "a" },
      { key: "b", label: "b" },
    ]);
    const page = await source.getPage(1, 2);
    expect(page).toEqual({ offset: 1, rows: [[2, "y"], [3, "z"]] });
    expect(source.sort([])).toBeUndefined();
    expect(source.filter({ column: "a", op: "eq", value: 1 })).toBeUndefined();
  });
});

function makeDataFrame(): DataFrame {
  return {
    rowCount: 4,
    columns: [
      { name: "id", type: "int64", values: [3, 1, 4, 2] },
      { name: "label", type: "string", values: ["c", "a", "d", "b"] },
    ],
  };
}

describe("dataFrameSource", () => {
  it("reads rows in original order by default", async () => {
    const source = dataFrameSource("df", makeDataFrame());
    const page = await source.getPage(0, 4);
    expect(page.rows).toEqual([
      [3, "c"],
      [1, "a"],
      [4, "d"],
      [2, "b"],
    ]);
  });

  it("sort() returns a new source over a permutation index, ascending", async () => {
    const source = dataFrameSource("df", makeDataFrame());
    const sorted = source.sort([{ column: "id", desc: false }]);
    expect(sorted).toBeDefined();
    const page = await sorted!.getPage(0, 4);
    expect(page.rows.map((r) => r[0])).toEqual([1, 2, 3, 4]);
    expect(sorted!.id).not.toBe(source.id);
  });

  it("sort() descending", async () => {
    const source = dataFrameSource("df", makeDataFrame());
    const sorted = source.sort([{ column: "id", desc: true }]);
    const page = await sorted!.getPage(0, 4);
    expect(page.rows.map((r) => r[0])).toEqual([4, 3, 2, 1]);
  });

  it("filter() returns a new source restricted to matching rows", async () => {
    const source = dataFrameSource("df", makeDataFrame());
    const filtered = source.filter({ column: "id", op: "gt", value: 2 });
    expect(filtered).toBeDefined();
    expect(filtered!.totalRows).toBe(2);
    const page = await filtered!.getPage(0, 2);
    expect(page.rows.map((r) => r[0]).sort()).toEqual([3, 4]);
  });

  it("filter() on an unknown column returns undefined", () => {
    const source = dataFrameSource("df", makeDataFrame());
    expect(source.filter({ column: "nope", op: "eq", value: 1 })).toBeUndefined();
  });

  it("sort() with no keys returns an identity-order source", async () => {
    const source = dataFrameSource("df", makeDataFrame());
    const sorted = source.sort([{ column: "id", desc: false }])!;
    const backToIdentity = sorted.sort([]);
    const page = await backToIdentity!.getPage(0, 4);
    expect(page.rows.map((r) => r[0])).toEqual([3, 1, 4, 2]);
  });
});

describe("cursorSource", () => {
  function makeCursor(): DatasetCursor {
    return {
      totalRows: 5,
      headers: ["a", "b"],
      async getRows(start, end) {
        return Array.from({ length: end - start }, (_, i) => [start + i, `row${start + i}`]);
      },
      async getSampleRows(n) {
        return this.getRows(0, Math.min(n, 5));
      },
    };
  }

  it("exposes cursor headers as columns and totalRows as-is", () => {
    const source = cursorSource("c1", makeCursor());
    expect(source.totalRows).toBe(5);
    expect(source.columns).toEqual([
      { key: "a", label: "a" },
      { key: "b", label: "b" },
    ]);
  });

  it("getPage delegates to cursor.getRows and clamps at totalRows", async () => {
    const source = cursorSource("c1", makeCursor());
    const page = await source.getPage(3, 10);
    expect(page.offset).toBe(3);
    expect(page.rows).toEqual([
      [3, "row3"],
      [4, "row4"],
    ]);
  });

  it("sort/filter both report unsupported", () => {
    const source = cursorSource("c1", makeCursor());
    expect(source.sort([{ column: "a", desc: false }])).toBeUndefined();
    expect(source.filter({ column: "a", op: "eq", value: 1 })).toBeUndefined();
  });

  it("getPage rejects with AbortError if the signal is already aborted by the time it resolves", async () => {
    const controller = new AbortController();
    const cursor = makeCursor();
    const slowCursor: DatasetCursor = {
      ...cursor,
      async getRows(start, end) {
        controller.abort();
        return cursor.getRows(start, end);
      },
    };
    const source = cursorSource("c1", slowCursor);
    await expect(source.getPage(0, 2, controller.signal)).rejects.toThrow();
  });
});
