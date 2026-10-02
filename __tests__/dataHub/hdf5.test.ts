import { describe, it, expect } from "vitest";
import { readHdf5 } from "../../lib/dataHub/parse/hdf5";

// h5wasm can both write and read, so these fixtures are genuine round-trips
// through the library's own writer rather than hand-built bytes.
async function buildFixture(build: (file: import("h5wasm").File) => void): Promise<ArrayBuffer> {
  const h5wasm = await import("h5wasm");
  const Module = await h5wasm.ready;
  const { FS } = Module;
  const name = `/fixture_${Math.random().toString(36).slice(2)}.h5`;
  const file = new h5wasm.File(name, "w");
  build(file);
  file.close();
  const bytes = FS.readFile(name) as Uint8Array;
  FS.unlink(name);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe("readHdf5", () => {
  it("opens a file with a single 1D dataset as a tabular dataset", async () => {
    const buffer = await buildFixture((file) => {
      file.create_dataset({ name: "values", data: [1.5, 2.5, 3.5, 4.5] });
    });
    const result = await readHdf5(buffer, "fixture.h5");
    expect(result.kind).toBe("tabular");
    expect(result.headers).toEqual(["values"]);
    expect(result.rows).toEqual([[1.5], [2.5], [3.5], [4.5]]);
  });

  it("opens a file with a single 2D dataset as a tabular dataset", async () => {
    const buffer = await buildFixture((file) => {
      file.create_dataset({ name: "grid", data: [1, 2, 3, 4, 5, 6], shape: [2, 3], dtype: "<i8" });
    });
    const result = await readHdf5(buffer, "fixture.h5");
    expect(result.kind).toBe("tabular");
    expect(result.headers).toEqual(["col_0", "col_1", "col_2"]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toEqual([1, 2, 3]);
    expect(result.rows[1]).toEqual([4, 5, 6]);
  });

  it("falls back to a tensor listing when multiple datasets are present", async () => {
    const buffer = await buildFixture((file) => {
      file.create_dataset({ name: "a", data: [1, 2, 3] });
      file.create_group("group1");
      (file.get("group1") as import("h5wasm").Group).create_dataset({ name: "b", data: [4, 5] });
    });
    const result = await readHdf5(buffer, "fixture.h5");
    expect(result.kind).toBe("tensor-listing");
    expect(result.headers).toEqual(["array_name", "dtype", "shape", "elements", "bytes"]);
    expect(result.rows).toHaveLength(2);
    const names = result.rows.map((r) => r[0]).sort();
    expect(names).toEqual(["a", "group1/b"]);
  });

  it("falls back to a tensor listing for a >2D dataset", async () => {
    const buffer = await buildFixture((file) => {
      file.create_dataset({ name: "cube", data: [1, 2, 3, 4, 5, 6, 7, 8], shape: [2, 2, 2], dtype: "<i8" });
    });
    const result = await readHdf5(buffer, "fixture.h5");
    expect(result.kind).toBe("tensor-listing");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0][0]).toBe("cube");
    expect(result.rows[0][2]).toBe("[2,2,2]");
  });

  it("rejects cleanly on garbage input instead of hanging", async () => {
    const garbage = new TextEncoder().encode("not an hdf5 file").buffer;
    await expect(readHdf5(garbage as ArrayBuffer, "garbage.h5")).rejects.toThrow();
  });
});
