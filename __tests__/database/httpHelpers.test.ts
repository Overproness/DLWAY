import { describe, it, expect } from "vitest";
import { buildPaginatedUrl, extractRecordsAtPath, recordsToRows } from "../../lib/database/adapters/httpHelpers";

describe("extractRecordsAtPath", () => {
  it("returns the root array when no path is given", () => {
    const json = [{ a: 1 }, { a: 2 }];
    expect(extractRecordsAtPath(json)).toEqual(json);
  });

  it("navigates a dot path to a nested array", () => {
    const json = { data: { items: [{ id: 1 }] } };
    expect(extractRecordsAtPath(json, "data.items")).toEqual([{ id: 1 }]);
  });

  it("throws a clear error when the path is missing", () => {
    expect(() => extractRecordsAtPath({ data: {} }, "data.items")).toThrow(/items/);
  });

  it("throws when the resolved value isn't an array", () => {
    expect(() => extractRecordsAtPath({ data: { items: "nope" } }, "data.items")).toThrow(/array/);
  });
});

describe("buildPaginatedUrl", () => {
  it("adds no query params for strategy 'none'", () => {
    const url = buildPaginatedUrl("https://api.example.com/items", { strategy: "none", limit: 50, offset: 0 });
    expect(url).toBe("https://api.example.com/items");
  });

  it("adds offset/limit params for the 'offset' strategy", () => {
    const url = buildPaginatedUrl("https://api.example.com/items", { strategy: "offset", limit: 50, offset: 100 });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("offset")).toBe("100");
    expect(parsed.searchParams.get("limit")).toBe("50");
  });

  it("computes a 1-based page number for the 'page' strategy", () => {
    const url = buildPaginatedUrl("https://api.example.com/items", { strategy: "page", limit: 25, offset: 50 });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("page")).toBe("3");
    expect(parsed.searchParams.get("limit")).toBe("25");
  });

  it("honors custom param names", () => {
    const url = buildPaginatedUrl("https://api.example.com/items", {
      strategy: "page",
      pageParam: "pageNumber",
      limitParam: "pageSize",
      limit: 10,
      offset: 0,
    });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("pageNumber")).toBe("1");
    expect(parsed.searchParams.get("pageSize")).toBe("10");
  });
});

describe("recordsToRows", () => {
  it("unions keys across heterogeneous records and flattens nested values", () => {
    const records = [
      { id: 1, name: "a", tags: ["x", "y"] },
      { id: 2, extra: true },
    ];
    const { columns, rows } = recordsToRows(records);
    const columnNames = columns.map((c) => c.name);
    expect(columnNames).toEqual(["id", "name", "tags", "extra"]);
    expect(rows[0].tags).toBe(JSON.stringify(["x", "y"]));
    expect(rows[1].name).toBe("");
    expect(rows[1].extra).toBe("true");
  });
});
