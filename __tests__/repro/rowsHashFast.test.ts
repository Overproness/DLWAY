import { describe, expect, it } from "vitest";
import { matrixHash, rowMatrix, rowsHash } from "@/lib/repro/capsule/capture";

describe("rowsHash", () => {
  it("hashes the same text as matrixHash over rowMatrix", async () => {
    const headers = ["a", "b", "c", "d", "missing"];
    const records: Record<string, unknown>[] = [];
    for (let i = 0; i < 4500; i++) records.push({ a: i, b: `x"${i}\\`, c: i % 3 === 0 ? null : i / 7, d: { z: 1, y: [i, NaN, undefined] }, e: "ignored" });
    records.push({ a: NaN, b: true, c: -0, d: new Date(0), missing: undefined });
    records.push({ a: Infinity, b: "é ", c: undefined, d: [{ q: 2, p: 1 }] });
    expect(await rowsHash(headers, records)).toBe(await matrixHash(headers, rowMatrix(headers, records)));
  });
  it("handles an empty table", async () => {
    expect(await rowsHash(["a"], [])).toBe(await matrixHash(["a"], []));
  });
});

describe("rowsHash from the rows records were made from", () => {
  it("is the same hash", async () => {
    const { noteRecordRows } = await import("@/lib/ml/recordRows");
    const headers = ["x", "y"];
    const rows: unknown[][] = Array.from({ length: 3000 }, (_, i) => [i, i % 3 === 0 ? null : `v${i}`]);
    const made = rows.map((row) => ({ x: row[0], y: row[1] }));
    noteRecordRows(made, () => ({ headers, rows }));
    expect(await rowsHash(headers, made)).toBe(await matrixHash(headers, rowMatrix(headers, made)));
    expect(await rowsHash(["y", "x"], made)).toBe(await matrixHash(["y", "x"], rowMatrix(["y", "x"], made)));
  });
});
