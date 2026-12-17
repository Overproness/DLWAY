import { describe, expect, it } from "vitest";
import { dataFrameCsvForParquet, dataFrameCsvPartsForParquet } from "@/lib/dataHub/engine/dataFrameToParquet";
import type { DataFrame } from "@/lib/ml/preprocessing/types";

// The way the CSV was written before it was made faster, kept here to check the new code gives exactly the same text.
function oldCell(value: unknown, type: string): string {
  if (value === null || value === undefined) return "";
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    const day = type === "datetime" ? new Date(value) : null;
    text = day && !Number.isNaN(day.getTime()) ? day.toISOString().replace("T", " ").replace("Z", "") : String(value);
  } else if (typeof value === "boolean") text = value ? "true" : "false";
  else text = String(value);
  if ((type === "float64" || type === "int64") && typeof value !== "number") text = text.trim();
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function oldCsv(df: DataFrame): string {
  const lines = [df.columns.map((_, i) => `c${i}`).join(",")];
  for (let r = 0; r < df.rowCount; r++) lines.push(df.columns.map((c) => oldCell(c.values[r], c.type)).join(","));
  return lines.join("\n") + "\n";
}

describe("the CSV a DataFrame is handed to the engine as", () => {
  it("is the same whether made at once or in slices, with quoting, empty cells, numbers, booleans and dates", async () => {
    const rows = 5000;
    const df = {
      rowCount: rows,
      columns: [
        { name: "n", type: "float64", values: Array.from({ length: rows }, (_, i) => (i % 7 === 0 ? null : i % 11 === 0 ? Number.NaN : i / 3)) },
        { name: "t", type: "string", values: Array.from({ length: rows }, (_, i) => (i % 5 === 0 ? 'a, "b"\nc' : i % 3 === 0 ? 42 : `x${i}`)) },
        { name: "b", type: "boolean", values: Array.from({ length: rows }, (_, i) => (i % 4 === 0 ? null : i % 2 === 0)) },
        { name: "d", type: "datetime", values: Array.from({ length: rows }, (_, i) => Date.UTC(2026, 0, 1 + (i % 30))) },
        { name: "i", type: "int64", values: Array.from({ length: rows }, (_, i) => (i % 9 === 0 ? " 12 " : i)) },
      ],
    } as unknown as DataFrame;
    const expected = oldCsv(df);
    const whole = dataFrameCsvForParquet(df);
    const parts = await dataFrameCsvPartsForParquet(df);
    expect(parts.length).toBeGreaterThan(1);
    expect(whole).toBe(expected);
    expect(parts.join("")).toBe(expected);
    const encoded = await dataFrameCsvPartsForParquet(df, { encode: true });
    expect(await new Blob(encoded as BlobPart[]).text()).toBe(expected);
    expect(whole).toContain('"a, ""b""\nc"');
    expect(whole).toContain("2026-01-01 00:00:00.000");
  });
});
