import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildLineIndex } from "@/lib/dataHub/parse/lineIndex";
import { dataRowIndex } from "@/lib/dataHub/lineCursorFormat";
import { openCursorForSource } from "@/lib/dataHub/cursor";
import type { CursorDataSource } from "@/lib/dataHub/types";

const { getBlob } = vi.hoisted(() => ({ getBlob: vi.fn() }));
vi.mock("@/lib/dataHub/storage", () => ({ getBlob }));
vi.mock("@/lib/dataHub/storage/opfs", () => ({ getBlobByHash: vi.fn() }));
vi.mock("@/lib/project-store", () => ({ getActiveProject: () => null }));
beforeEach(() => vi.clearAllMocks());

describe("real cursor row windows", () => {
  async function source(text: string, format: string, headers: string[], delimiter?: string) {
    const file = new File([text], `data.${format}`);
    getBlob.mockResolvedValue(file);
    const raw = await buildLineIndex(file, undefined, undefined, { quoteAware: format !== "jsonl", ignoreEmptyLines: format === "jsonl" });
    const index = dataRowIndex(raw, format, delimiter);
    const cursor = await openCursorForSource({ id: "qa", access: "cursor", blobKey: "qa", headers, formatId: format, rowIndex: index, totalRows: index.totalRows } as CursorDataSource);
    return { cursor, index };
  }

  it("excludes a CSV header, honors the chosen delimiter, and reads the final unterminated row", async () => {
    const { cursor } = await source('species;length\nsetosa;5.1\nvirginica;6.3', "csv", ["species", "length"], ";");
    expect(cursor.totalRows).toBe(2);
    expect(await cursor.getRows(0, 1)).toEqual([["setosa", 5.1]]);
    expect(await cursor.getRows(1, 2)).toEqual([["virginica", 6.3]]);
    expect(await cursor.getRows(2, 3)).toEqual([]);
    expect(await cursor.getRows(0, 0)).toEqual([]);
  });

  it("keeps the first JSONL observation and ignores blank lines and JSON-escaped quotes", async () => {
    const text = '\n{"id":1,"note":"a\\\"b"}\n \n{"id":2,"note":"last"}\n\n';
    const { cursor } = await source(text, "jsonl", ["id", "note"]);
    expect(cursor.totalRows).toBe(2);
    expect(await cursor.getSampleRows(5)).toEqual([[1, 'a"b'], [2, "last"]]);
    expect(await cursor.getRows(1, 2)).toEqual([[2, "last"]]);
  });

  it("does not count an empty/header-only CSV as a data row", async () => {
    expect((await source("a,b\n", "csv", ["a", "b"])).cursor.totalRows).toBe(0);
    expect(await (await source("", "csv", [])).cursor.getRows(0, 10)).toEqual([]);
  });

  it("normalizes legacy physical-row counts exactly once", () => {
    const index = dataRowIndex({ offsets: [0, 4, 8], totalRows: 2 }, "csv");
    expect(index.totalRows).toBe(1);
    expect(dataRowIndex(index, "csv")).toBe(index);
  });

  it("preserves large integer text rather than rounding it in a cursor", async () => {
    const { cursor } = await source("id\n9007199254740993\n", "csv", ["id"]);
    expect(await cursor.getRows(0, 1)).toEqual([["9007199254740993"]]);
  });
});
