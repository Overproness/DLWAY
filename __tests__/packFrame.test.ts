import { describe, expect, it } from "vitest";
import { packFrame, unpackFrame } from "@/lib/ml/preprocessing/packFrame";
import type { DataFrame } from "@/lib/ml/preprocessing/types";

describe("a DataFrame packed for a worker", () => {
  it("comes back cell for cell, with typed arrays to transfer", () => {
    const df = {
      rowCount: 6,
      metadata: { columnFormats: { a: { kind: "number" } } },
      columns: [
        { name: "num", type: "float64", values: [1, -0, null, Number.NaN, 2.5, 1e300] },
        { name: "text", type: "string", values: ["a", "b", null, "a", "", "b"] },
        { name: "mixed", type: "string", values: ["a", 1, true, null, "x", undefined] },
        { name: "allnull", type: "string", values: [null, null, null, null, null, null] },
        { name: "bool", type: "boolean", values: [true, false, null, true, true, false], extra: 7 },
      ],
    } as unknown as DataFrame;
    const { frame, transfer } = packFrame(df);
    expect(transfer.length).toBeGreaterThanOrEqual(3);
    expect(structuredClone(frame)).toBeTruthy();
    expect(unpackFrame(structuredClone(frame))).toEqual(df);
    expect(Object.is((unpackFrame(frame).columns[0].values as number[])[1], -0)).toBe(true);
  });

  it("leaves an unpacked frame as it is", () => {
    const df = { rowCount: 0, columns: [] } as DataFrame;
    expect(unpackFrame(df)).toBe(df);
  });
});
