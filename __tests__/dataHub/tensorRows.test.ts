import { describe, it, expect } from "vitest";
import { arrayToTable, buildTensorListTable } from "../../lib/dataHub/parse/tensorRows";

describe("buildTensorListTable", () => {
  it("lists each array as a row with name/dtype/shape/elements/bytes", () => {
    const { headers, rows } = buildTensorListTable([
      { name: "a", dtype: "float32", shape: [2, 3], elements: 6, bytes: 24 },
      { name: "b", dtype: "int64", shape: [10], elements: 10, bytes: 80 },
    ]);
    expect(headers).toEqual(["array_name", "dtype", "shape", "elements", "bytes"]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(["a", "float32", "[2,3]", 6, 24]);
    expect(rows[1]).toEqual(["b", "int64", "[10]", 10, 80]);
  });
});

describe("arrayToTable", () => {
  it("flattens a 1D typed array into a single-column table", () => {
    const { headers, rows } = arrayToTable(new Float64Array([1.5, 2.5, 3.5]), [3], "value");
    expect(headers).toEqual(["value"]);
    expect(rows).toEqual([[1.5], [2.5], [3.5]]);
  });

  it("flattens a flat row-major 2D array using shape", () => {
    const flat = [1, 2, 3, 4, 5, 6];
    const { headers, rows } = arrayToTable(flat, [2, 3]);
    expect(headers).toEqual(["col_0", "col_1", "col_2"]);
    expect(rows).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });

  it("handles a nested array-of-arrays for 2D data", () => {
    const nested = [
      [1, 2],
      [3, 4],
      [5, 6],
    ];
    const { headers, rows } = arrayToTable(nested, [3, 2]);
    expect(headers).toEqual(["col_0", "col_1"]);
    expect(rows).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);
  });

  it("stringifies bigint cells", () => {
    const { rows } = arrayToTable([BigInt(1), BigInt(2)], [2], "value");
    expect(rows).toEqual([["1"], ["2"]]);
  });
});
