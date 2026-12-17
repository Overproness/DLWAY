import { describe, expect, it } from "vitest";
import { bridgeToDataFrame } from "@/lib/ml/preprocessing/dataframeBridge";

// The conversion as it was before it was made faster, kept to check the new one gives the same columns.
function old(headers: string[], rows: unknown[][], types: Record<string, string>) {
  return headers.map((name, colIdx) => {
    const type = types[name] ?? "unknown";
    const raw = rows.map((row) => row[colIdx] ?? null);
    const values =
      type === "float64" || type === "int64"
        ? raw.map((v) => { if (v === null || v === "") return null; const n = Number(v); return Number.isNaN(n) ? null : n; })
        : type === "boolean"
          ? raw.map((v) => (v === null || v === "" ? null : v === true || v === "true" || v === "1" || v === 1))
          : raw.map((v) => (v === null || v === "" ? null : String(v)));
    return { name, type, values };
  });
}

describe("rows into a DataFrame", () => {
  it("gives the same columns as before for every kind of cell", () => {
    const headers = ["f", "i", "b", "d", "t", "u"];
    const types: Record<string, string> = { f: "float64", i: "int64", b: "boolean", d: "datetime", t: "string" };
    const cells = [null, undefined, "", "1.5", " 2 ", "x", 3, Number.NaN, true, false, "true", "1", 1, 0, "2026-01-01"];
    const rows = Array.from({ length: 60 }, (_, r) => headers.map((_, c) => cells[(r * 7 + c * 3) % cells.length]));
    rows.push(["1"]); // a short row: the missing cells are null
    const schema = { columns: Object.entries(types).map(([name, type]) => ({ name, type })) } as never;
    const df = bridgeToDataFrame(headers, rows as never, schema);
    expect(df.rowCount).toBe(rows.length);
    expect(df.columns).toEqual(old(headers, rows, types));
  });
});
