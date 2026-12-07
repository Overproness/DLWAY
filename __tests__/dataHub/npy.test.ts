import { describe, it, expect } from "vitest";
import { parseNpy } from "../../lib/dataHub/parse/npy";
import { parseNpz } from "../../lib/dataHub/parse/npz";
import { zipSync } from "fflate";

const MAGIC = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59];

// Hand-builds a spec-valid .npy v1.0 file (magic + version + header dict,
// padded so magic+version+header_len+header is a multiple of 64 bytes, per
// the documented NPY format) — there's no bundled writer to round-trip through.
function buildNpy(descr: string, shape: number[], data: Uint8Array): ArrayBuffer {
  const shapeStr = shape.length === 1 ? `(${shape[0]},)` : `(${shape.join(", ")})`;
  const bodyNoNewline = `{'descr': '${descr}', 'fortran_order': False, 'shape': ${shapeStr}, }`;
  const prefixLen = 10; // magic(6) + version(2) + headerLen(2), v1.0
  const totalLenWithNewline = prefixLen + bodyNoNewline.length + 1;
  const padding = (64 - (totalLenWithNewline % 64)) % 64;
  const header = bodyNoNewline + " ".repeat(padding) + "\n";
  const headerBytes = new TextEncoder().encode(header);

  const buf = new Uint8Array(prefixLen + headerBytes.length + data.length);
  buf.set(MAGIC, 0);
  buf[6] = 1;
  buf[7] = 0;
  new DataView(buf.buffer).setUint16(8, headerBytes.length, true);
  buf.set(headerBytes, prefixLen);
  buf.set(data, prefixLen + headerBytes.length);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

function f64Bytes(values: number[]): Uint8Array {
  const buf = new Uint8Array(values.length * 8);
  const view = new DataView(buf.buffer);
  values.forEach((v, i) => view.setFloat64(i * 8, v, true));
  return buf;
}

function i32Bytes(values: number[]): Uint8Array {
  const buf = new Uint8Array(values.length * 4);
  const view = new DataView(buf.buffer);
  values.forEach((v, i) => view.setInt32(i * 4, v, true));
  return buf;
}

describe("parseNpy", () => {
  it("parses a 1D float64 array as a single-column table", () => {
    const buffer = buildNpy("<f8", [4], f64Bytes([1.5, 2.5, 3.5, 4.5]));
    const result = parseNpy(buffer, "values.npy");
    expect(result.kind).toBe("tabular");
    expect(result.headers).toEqual(["values"]);
    expect(result.rows).toEqual([[1.5], [2.5], [3.5], [4.5]]);
  });

  it("parses a 2D int32 array as a multi-column table", () => {
    const buffer = buildNpy("<i4", [2, 3], i32Bytes([1, 2, 3, 4, 5, 6]));
    const result = parseNpy(buffer, "grid.npy");
    expect(result.kind).toBe("tabular");
    expect(result.headers).toEqual(["col_0", "col_1", "col_2"]);
    expect(result.rows).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });

  it("falls back to a tensor listing for a >2D array", () => {
    const buffer = buildNpy("<i4", [2, 2, 2], i32Bytes([1, 2, 3, 4, 5, 6, 7, 8]));
    const result = parseNpy(buffer, "cube.npy");
    expect(result.kind).toBe("tensor-listing");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0][2]).toBe("[2,2,2]");
  });

  it("reads an array up to the row limit and says when rows were left out (as Parquet, Arrow and Avro do)", () => {
    const values = Array.from({ length: 10 }, (_, i) => i);
    const one = buildNpy("<i4", [10], i32Bytes(values));
    const whole = parseNpy(one, "v.npy", 10);
    expect(whole.rows).toHaveLength(10);
    expect(whole.truncated).toBeUndefined();
    const cut = parseNpy(one, "v.npy", 4);
    expect(cut.rows).toEqual([[0], [1], [2], [3]]);
    expect(cut.truncated).toBe(true);
    const two = buildNpy("<i4", [5, 2], i32Bytes(values));
    const grid = parseNpy(two, "g.npy", 3);
    expect(grid.rows).toEqual([[0, 1], [2, 3], [4, 5]]);
    expect(grid.truncated).toBe(true);
    expect(parseNpy(two, "g.npy", 5).truncated).toBeUndefined();
  });

  it("makes at most the default limit of rows from a large array", () => {
    const big = buildNpy("<i4", [100_050], i32Bytes(Array.from({ length: 100_050 }, (_, i) => i)));
    const result = parseNpy(big, "big.npy");
    expect(result.rows).toHaveLength(100_000);
    expect(result.truncated).toBe(true);
  });

  it("rejects a buffer with a bad magic number", () => {
    const garbage = new TextEncoder().encode("not an npy file").buffer;
    expect(() => parseNpy(garbage as ArrayBuffer)).toThrow(/magic/);
  });
});

describe("parseNpz", () => {
  it("lists multiple arrays as a tensor listing", () => {
    const a = buildNpy("<f8", [3], f64Bytes([1, 2, 3]));
    const b = buildNpy("<i4", [2], i32Bytes([9, 8]));
    const zip = zipSync({ "a.npy": new Uint8Array(a), "b.npy": new Uint8Array(b) });
    const buffer = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
    const result = parseNpz(buffer);
    expect(result.kind).toBe("tensor-listing");
    const names = result.rows.map((r) => r[0]).sort();
    expect(names).toEqual(["a", "b"]);
  });

  it("opens a single-array npz as a tabular dataset", () => {
    const a = buildNpy("<f8", [3], f64Bytes([1.1, 2.2, 3.3]));
    const zip = zipSync({ "arr_0.npy": new Uint8Array(a) });
    const buffer = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
    const result = parseNpz(buffer);
    expect(result.kind).toBe("tabular");
    expect(result.rows).toEqual([[1.1], [2.2], [3.3]]);
  });

  it("rejects a zip with no .npy members", () => {
    const zip = zipSync({ "readme.txt": new TextEncoder().encode("nope") });
    const buffer = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
    expect(() => parseNpz(buffer)).toThrow(/npy/);
  });
});
