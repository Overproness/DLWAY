import { parquetMetadata, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { describe, expect, it } from "vitest";
import { writeParquet } from "@/lib/portable/data/parquet";

const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
const read = (bytes: Uint8Array) => parquetReadObjects({ file: buffer(bytes), compressors });

describe("the Parquet writer", () => {
  const columns = [
    { name: "a", type: "double" as const, values: [1, -2.5, 0, 1e300, -0, 3.141592653589793] },
    { name: "label", type: "string" as const, values: ["cat", "dog", "", "überfall", "日本語", "😀 emoji"] },
  ];

  it("writes a file that hyparquet reads back exactly, with its schema and row count", async () => {
    const bytes = writeParquet(columns);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("PAR1");
    expect(String.fromCharCode(...bytes.slice(-4))).toBe("PAR1");
    const metadata = parquetMetadata(buffer(bytes));
    expect(Number(metadata.num_rows)).toBe(6);
    expect(metadata.schema.slice(1).map((s) => [s.name, s.type, s.converted_type])).toEqual([["a", "DOUBLE", undefined], ["label", "BYTE_ARRAY", "UTF8"]]);
    const rows = await read(bytes);
    expect(rows.map((r) => r.a)).toEqual([1, -2.5, 0, 1e300, -0, 3.141592653589793]);
    expect(Object.is(rows[4].a, -0)).toBe(true);
    expect(rows.map((r) => r.label)).toEqual(["cat", "dog", "", "überfall", "日本語", "😀 emoji"]);
  });

  it("makes the same bytes from the same table, every time", () => {
    expect(Buffer.from(writeParquet(columns)).toString("hex")).toBe(Buffer.from(writeParquet(columns)).toString("hex"));
  });

  it("splits a long table into row groups of a fixed size, and reads back whole", async () => {
    const n = 25;
    const bytes = writeParquet(
      [{ name: "i", type: "double", values: Array.from({ length: n }, (_, i) => i) }, { name: "s", type: "string", values: Array.from({ length: n }, (_, i) => `row ${i}`) }],
      { rowGroupSize: 10 },
    );
    const metadata = parquetMetadata(buffer(bytes));
    expect(metadata.row_groups.map((g) => Number(g.num_rows))).toEqual([10, 10, 5]);
    const rows = await read(bytes);
    expect(rows).toHaveLength(n);
    expect(rows[24]).toEqual({ i: 24, s: "row 24" });
  });

  it("handles a column with many rows (list headers past 15 entries, varints past 127)", async () => {
    const n = 300;
    const values = Array.from({ length: n }, (_, i) => i * 1.5);
    const rows = await read(writeParquet([{ name: "x".repeat(200), type: "double", values }]));
    expect(rows.map((r) => Object.values(r)[0])).toEqual(values);
  });

  it("refuses what it cannot write honestly", () => {
    expect(() => writeParquet([])).toThrow(/at least one column/);
    expect(() => writeParquet([{ name: "a", type: "double", values: [] }])).toThrow(/at least one row/);
    expect(() => writeParquet([{ name: "a", type: "double", values: [1] }, { name: "a", type: "double", values: [1] }])).toThrow(/distinct/);
    expect(() => writeParquet([{ name: "a", type: "double", values: [1, 2] }, { name: "b", type: "double", values: [1] }])).toThrow(/has 1 rows/);
    expect(() => writeParquet([{ name: "a", type: "double", values: [NaN] }])).toThrow(/not a finite number/);
    expect(() => writeParquet([{ name: "a", type: "string", values: [1 as unknown as string] }])).toThrow(/string was expected/);
  });
});
