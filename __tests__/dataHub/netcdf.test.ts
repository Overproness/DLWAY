import { describe, it, expect } from "vitest";
import { readNetcdf } from "../../lib/dataHub/parse/netcdf";

// netcdfjs is read-only, so there's no library writer to round-trip through.
// This hand-builds a minimal, spec-valid NetCDF-3 classic file (CDF\x01 magic,
// dim_list/gatt_list/var_list records, big-endian NC_FLOAT data) — verified
// against netcdfjs's own reader before being used here.
const NC_DIMENSION = 10;
const NC_VARIABLE = 11;
const NC_FLOAT = 5;

function u32(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v, false);
  return b;
}
function f32(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, v, false);
  return b;
}
function nameBytes(str: string): Uint8Array {
  const bytes = new TextEncoder().encode(str);
  const padLen = Math.ceil(bytes.length / 4) * 4;
  const buf = new Uint8Array(4 + padLen);
  new DataView(buf.buffer).setUint32(0, bytes.length, false);
  buf.set(bytes, 4);
  return buf;
}
function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

interface DimSpec {
  name: string;
  size: number;
}
interface VarSpec {
  name: string;
  dimIds: number[];
  data: number[];
}

function buildNetcdf3(dims: DimSpec[], vars: VarSpec[]): ArrayBuffer {
  const dimListBody = dims.length
    ? concatBytes(dims.flatMap((d) => [nameBytes(d.name), u32(d.size)]))
    : new Uint8Array(0);
  const dimList = dims.length
    ? concatBytes([u32(NC_DIMENSION), u32(dims.length), dimListBody])
    : concatBytes([u32(0), u32(0)]);

  const gattList = concatBytes([u32(0), u32(0)]);

  const varHeaderParts = vars.map((v) => {
    const vsize = v.data.length * 4;
    const head = concatBytes([
      nameBytes(v.name),
      u32(v.dimIds.length),
      ...v.dimIds.map((id) => u32(id)),
      u32(0),
      u32(0),
      u32(NC_FLOAT),
      u32(vsize),
    ]);
    return { head, vsize };
  });

  const varListHeaderLen = vars.length
    ? 8 + varHeaderParts.reduce((a, p) => a + p.head.length + 4, 0)
    : 8;
  const preVarListLen = 8 + dimList.length + gattList.length;
  const headerTotal = preVarListLen + varListHeaderLen;

  let offset = headerTotal;
  const varEntries = varHeaderParts.map((p) => {
    const entry = concatBytes([p.head, u32(offset)]);
    offset += p.vsize;
    return entry;
  });
  const varList = vars.length
    ? concatBytes([u32(NC_VARIABLE), u32(vars.length), ...varEntries])
    : concatBytes([u32(0), u32(0)]);

  const header = concatBytes([
    new TextEncoder().encode("CDF"),
    new Uint8Array([1]),
    u32(0),
    dimList,
    gattList,
    varList,
  ]);

  const dataChunks = vars.map((v) => concatBytes(v.data.map(f32)));
  const full = concatBytes([header, ...dataChunks]);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength) as ArrayBuffer;
}

describe("readNetcdf", () => {
  it("opens a file with a single 1D variable as a tabular dataset", async () => {
    const buffer = buildNetcdf3([{ name: "x", size: 3 }], [{ name: "temp", dimIds: [0], data: [1.5, 2.5, 3.5] }]);
    const result = await readNetcdf(buffer);
    expect(result.kind).toBe("tabular");
    expect(result.headers).toEqual(["temp"]);
    expect(result.rows).toEqual([[1.5], [2.5], [3.5]]);
  });

  it("opens a file with a single 2D variable as a tabular dataset", async () => {
    const buffer = buildNetcdf3(
      [
        { name: "y", size: 2 },
        { name: "x", size: 3 },
      ],
      [{ name: "grid", dimIds: [0, 1], data: [1, 2, 3, 4, 5, 6] }],
    );
    const result = await readNetcdf(buffer);
    expect(result.kind).toBe("tabular");
    expect(result.headers).toEqual(["col_0", "col_1", "col_2"]);
    expect(result.rows).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });

  it("falls back to a tensor listing when multiple variables are present", async () => {
    const buffer = buildNetcdf3(
      [
        { name: "x", size: 3 },
        { name: "y", size: 2 },
      ],
      [
        { name: "temp", dimIds: [0], data: [1.5, 2.5, 3.5] },
        { name: "grid", dimIds: [1, 0], data: [1, 2, 3, 4, 5, 6] },
      ],
    );
    const result = await readNetcdf(buffer);
    expect(result.kind).toBe("tensor-listing");
    expect(result.headers).toEqual(["array_name", "dtype", "shape", "elements", "bytes"]);
    const names = result.rows.map((r) => r[0]).sort();
    expect(names).toEqual(["grid", "temp"]);
  });

  it("rejects cleanly on garbage input instead of hanging", async () => {
    const garbage = new TextEncoder().encode("not a netcdf file").buffer;
    await expect(readNetcdf(garbage as ArrayBuffer)).rejects.toThrow();
  });
});
