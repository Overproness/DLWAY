import { describe, it, expect } from "vitest";
import { tableFromArrays, tableToIPC } from "apache-arrow";
import { parseArrow } from "../../lib/dataHub/parse/arrow";

function buildArrowBuffer(): ArrayBuffer {
  const table = tableFromArrays({
    id: new Int32Array([1, 2, 3]),
    name: ["Alice", "Bob", "Carol"],
  });
  const ipc = tableToIPC(table, "file");
  return ipc.buffer.slice(ipc.byteOffset, ipc.byteOffset + ipc.byteLength) as ArrayBuffer;
}

describe("parseArrow", () => {
  it("reads an Arrow IPC file into headers/rows", () => {
    const buffer = buildArrowBuffer();
    const result = parseArrow(buffer);
    expect(result.headers).toEqual(["id", "name"]);
    expect(result.rows).toEqual([
      [1, "Alice"],
      [2, "Bob"],
      [3, "Carol"],
    ]);
    expect(result.truncated).toBe(false);
  });

  it("caps rows at the given limit and marks the result truncated", () => {
    const buffer = buildArrowBuffer();
    const result = parseArrow(buffer, 2);
    expect(result.rows).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it("preserves integers beyond JavaScript's safe range as decimal text", () => {
    const ipc = tableToIPC(tableFromArrays({ id: new BigInt64Array([BigInt(42), BigInt("9007199254740993")]) }));
    expect(parseArrow(ipc.buffer.slice(ipc.byteOffset, ipc.byteOffset + ipc.byteLength) as ArrayBuffer).rows).toEqual([[42], ["9007199254740993"]]);
  });
});
