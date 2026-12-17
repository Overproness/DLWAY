import { describe, expect, it } from "vitest";
import { toBuilderDataset } from "@/lib/ml/builderDataset";

const source = (rows: (string | number | boolean | null)[][], extra: Record<string, unknown> = {}) => {
  const headers = ["a", "b", "c"];
  return {
    id: "d1", name: "t", access: "inline", headers, rows,
    records: rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]]))),
    ...extra,
  } as never;
};

describe("the Model Builder's view of a dataset", () => {
  it("reuses rows and records that need no change, and converts the ones that do", () => {
    const clean = [1, "x", 2.5];
    const src = source([clean, [null, "y", true]]) as { rows: unknown[][]; records: Record<string, unknown>[] };
    const ds = toBuilderDataset(src as never);
    expect(ds.rows[0]).toBe(src.rows[0]);
    expect(ds.records[0]).toBe(src.records[0]);
    expect(ds.rows[1]).toEqual(["", "y", "true"]);
    expect(ds.records[1]).toEqual({ a: "", b: "y", c: "true" });
    // the source itself is unchanged
    expect(src.rows[1]).toEqual([null, "y", true]);
  });

  it("works rows and records out only when read, once, and they survive spreading and JSON", () => {
    let reads = 0;
    const rows = [[1, "x", 2]];
    const src = source(rows) as { rows: unknown[][] };
    const watched = new Proxy(src.rows, { get: (t, k, r) => { if (k === "map") reads++; return Reflect.get(t, k, r); } });
    (src as { rows: unknown }).rows = watched;
    const ds = toBuilderDataset(src as never);
    expect(reads).toBe(0);
    expect(ds.rows).toBe(ds.rows);
    expect(reads).toBe(1);
    expect({ ...ds }.rows).toEqual([[1, "x", 2]]);
    expect(JSON.parse(JSON.stringify(ds)).records).toEqual([{ a: 1, b: "x", c: 2 }]);
  });

  it("adds the split column named by the schema", () => {
    const ds = toBuilderDataset(source([[1, "x", "train"]], { mlSchema: { roles: [{ name: "c", role: "split" }] } }));
    expect(ds.headers).toEqual(["a", "b", "c", "split"]);
    expect(ds.rows[0]).toEqual([1, "x", "train", "train"]);
    expect(ds.records[0].split).toBe("train");
  });
});
