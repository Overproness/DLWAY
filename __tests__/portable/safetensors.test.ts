import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SafetensorsError, f32, i64, readSafetensors, toFloat32, toNumbers, writeSafetensors, type TensorMap } from "@/lib/portable/weights/safetensors";
import { pythonCanRun, python, runPython } from "./projectOnDisk";

const sample = (): TensorMap =>
  new Map([
    ["conv.weight", f32([2, 1, 2, 2], [1.5, -2.25, 3, 0, 4.5, 5, -6, 7])],
    ["conv.bias", f32([2], [0.1, -0.2])],
    ["bn.num_batches_tracked", i64([], [7])],
  ]);

/** A file with this header JSON and these data bytes, built by hand so malformed ones can be made. */
function raw(header: unknown, data: number[] = [], lengthOverride?: bigint): Uint8Array {
  const json = new TextEncoder().encode(typeof header === "string" ? header : JSON.stringify(header));
  const out = new Uint8Array(8 + json.length + data.length);
  new DataView(out.buffer).setBigUint64(0, lengthOverride ?? BigInt(json.length), true);
  out.set(json, 8);
  out.set(data, 8 + json.length);
  return out;
}

describe("safetensors, reading and writing", () => {
  it("round-trips float and integer tensors, shapes and metadata", () => {
    const file = writeSafetensors(sample(), { format: "pt", writer: "dlway" });
    const { tensors, metadata } = readSafetensors(file);
    expect(metadata).toEqual({ format: "pt", writer: "dlway" });
    expect([...tensors.keys()].sort()).toEqual(["bn.num_batches_tracked", "conv.bias", "conv.weight"]);
    expect(tensors.get("conv.weight")!.shape).toEqual([2, 1, 2, 2]);
    expect(Array.from(toFloat32(tensors.get("conv.weight")!))).toEqual([1.5, -2.25, 3, 0, 4.5, 5, -6, 7]);
    expect(Array.from(toNumbers(tensors.get("bn.num_batches_tracked")!))).toEqual([7]);
    expect(tensors.get("bn.num_batches_tracked")!.shape).toEqual([]);
    expect(tensors.get("bn.num_batches_tracked")!.dtype).toBe("I64");
  });

  it("is deterministic and laid out as the format says: a header length that is a multiple of 8, tensors in name order", () => {
    const a = writeSafetensors(sample());
    expect(Buffer.from(writeSafetensors(sample())).equals(Buffer.from(a))).toBe(true);
    const length = Number(new DataView(a.buffer).getBigUint64(0, true));
    expect(length % 8).toBe(0);
    const header = JSON.parse(new TextDecoder().decode(a.subarray(8, 8 + length)));
    expect(Object.keys(header)).toEqual(["bn.num_batches_tracked", "conv.bias", "conv.weight"]);
    expect(header["conv.bias"].data_offsets).toEqual([8, 16]);
    // Inserting the tensors in another order makes the same file.
    expect(Buffer.from(writeSafetensors(new Map([...sample()].reverse()))).equals(Buffer.from(a))).toBe(true);
  });

  it("keeps float32 precision exactly, and an empty file is a valid empty file", () => {
    const values = [Math.fround(0.1), Math.fround(1 / 3), -0, Infinity, Math.fround(1e-38), Math.fround(3.4e38)];
    const back = toFloat32(readSafetensors(writeSafetensors(new Map([["x", f32([6], values)]]))).tensors.get("x")!);
    expect(Array.from(back).map((v) => Object.is(v, -0))).toEqual(values.map((v) => Object.is(v, -0)));
    expect(Array.from(back)).toEqual(values);
    expect(readSafetensors(writeSafetensors(new Map())).tensors.size).toBe(0);
  });

  describe("refuses a file it cannot trust, saying what is wrong", () => {
    const bad = (file: Uint8Array, message: RegExp) => {
      expect(() => readSafetensors(file)).toThrow(SafetensorsError);
      expect(() => readSafetensors(file)).toThrow(message);
    };
    const one = { x: { dtype: "F32", shape: [2], data_offsets: [0, 8] } };

    it("a file that is too short, or whose header claims more than there is, or an absurd header", () => {
      bad(new Uint8Array(4), /shorter than its 8-byte/);
      bad(raw(one, [], BigInt(10000)), /claims 10000 bytes/);
      bad(raw(one, [], BigInt(2) ** BigInt(40)), /too large/);
    });
    it("a header that is not JSON, not an object, or not UTF-8", () => {
      bad(raw("{ nope"), /not valid UTF-8 JSON/);
      bad(raw("[1,2]"), /not a JSON object/);
      const notUtf8 = new Uint8Array(8 + 2);
      new DataView(notUtf8.buffer).setBigUint64(0, BigInt(2), true);
      notUtf8.set([0xff, 0xfe], 8);
      bad(notUtf8, /not valid UTF-8 JSON/);
    });
    it("a dtype this format does not use, a bad shape, bad offsets", () => {
      bad(raw({ x: { dtype: "F16", shape: [2], data_offsets: [0, 4] } }, [0, 0, 0, 0]), /dtype "F16"; this reader accepts F32 and I64 only/);
      bad(raw({ x: { dtype: "F32", shape: [-1], data_offsets: [0, 0] } }), /invalid shape/);
      bad(raw({ x: { dtype: "F32", shape: [1.5], data_offsets: [0, 0] } }), /invalid shape/);
      bad(raw({ x: { dtype: "F32", shape: [2], data_offsets: [0] } }), /invalid data_offsets/);
      bad(raw({ x: { dtype: "F32", shape: [2], data_offsets: [4, 0] } }, new Array(8).fill(0)), /outside the 8 bytes/);
    });
    it("tensors that run past the data, have the wrong size for their shape, overlap, leave a gap, or leave data over", () => {
      bad(raw(one, [0, 0, 0, 0]), /outside the 4 bytes of data/);
      bad(raw({ x: { dtype: "F32", shape: [3], data_offsets: [0, 8] } }, new Array(8).fill(0)), /has 8 bytes, but a F32 tensor of shape \[3\] has 12/);
      bad(raw({ a: { dtype: "F32", shape: [2], data_offsets: [0, 8] }, b: { dtype: "F32", shape: [2], data_offsets: [4, 12] } }, new Array(12).fill(0)), /overlap or leave a gap/);
      bad(raw({ a: { dtype: "F32", shape: [1], data_offsets: [0, 4] }, b: { dtype: "F32", shape: [1], data_offsets: [8, 12] } }, new Array(12).fill(0)), /overlap or leave a gap/);
      bad(raw(one, new Array(12).fill(0)), /4 bytes of data belong to no tensor/);
    });
    it("metadata that is not strings", () => {
      bad(raw({ __metadata__: { n: 1 } }), /__metadata__\.n must be a string/);
      bad(raw({ __metadata__: 5 }), /__metadata__ must be an object/);
    });
  });

  it("refuses to write what it would write wrongly", () => {
    expect(() => f32([2], [1])).toThrow(/has 2 values, not 1/);
    expect(() => i64([1], [1.5])).toThrow(/not a safe integer/);
    expect(() => writeSafetensors(new Map([["__metadata__", f32([1], [1])]]))).toThrow(/cannot be called __metadata__/);
    expect(() => writeSafetensors(new Map([["x", { dtype: "F32", shape: [2], bytes: new Uint8Array(4) }]]))).toThrow(/4 bytes for shape/);
  });
});

describe.skipIf(!pythonCanRun())("safetensors, against the Python library", () => {
  it("is read by Python's safetensors (numpy and torch), with the same values, shapes, dtypes and metadata", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dlway-st-"));
    try {
      writeFileSync(join(dir, "ts.safetensors"), writeSafetensors(sample(), { writer: "dlway" }));
      const probe = await runPython(["-c", `
import json, sys
from safetensors import safe_open
from safetensors.torch import load_file
with safe_open(sys.argv[1], "pt") as f: meta = f.metadata()
t = load_file(sys.argv[1])
print(json.dumps({"meta": meta, "keys": sorted(t), "w": t["conv.weight"].flatten().tolist(), "shape": list(t["conv.weight"].shape), "dtype": {k: str(v.dtype) for k, v in t.items()}, "n": t["bn.num_batches_tracked"].item(), "nshape": list(t["bn.num_batches_tracked"].shape)}))
`, join(dir, "ts.safetensors")], dir);
      expect(probe.stderr).toBe("");
      const got = JSON.parse(probe.stdout);
      expect(got.meta).toEqual({ writer: "dlway" });
      expect(got.keys).toEqual(["bn.num_batches_tracked", "conv.bias", "conv.weight"]);
      expect(got.w).toEqual([1.5, -2.25, 3, 0, 4.5, 5, -6, 7]);
      expect(got.shape).toEqual([2, 1, 2, 2]);
      expect(got.dtype).toEqual({ "bn.num_batches_tracked": "torch.int64", "conv.bias": "torch.float32", "conv.weight": "torch.float32" });
      expect(got.n).toBe(7);
      expect(got.nshape).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads what Python's safetensors writes, including the integer batch counter", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dlway-st-"));
    try {
      const out = join(dir, "py.safetensors");
      const make = await runPython(["-c", `
import sys, torch
from safetensors.torch import save_file
save_file({"a.weight": torch.arange(6, dtype=torch.float32).reshape(2, 3) / 7, "b.num_batches_tracked": torch.tensor(42, dtype=torch.int64), "c": torch.zeros(0)}, sys.argv[1], metadata={"from": "python"})
`, out], dir);
      expect(make.stderr).toBe("");
      const { tensors, metadata } = readSafetensors(new Uint8Array(readFileSync(out)));
      expect(metadata).toEqual({ from: "python" });
      expect(tensors.get("a.weight")!.shape).toEqual([2, 3]);
      expect(Array.from(toFloat32(tensors.get("a.weight")!))).toEqual(Array.from({ length: 6 }, (_, i) => Math.fround(i / 7)));
      expect(Array.from(toNumbers(tensors.get("b.num_batches_tracked")!))).toEqual([42]);
      expect(tensors.get("c")!.shape).toEqual([0]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(python).toBeDefined();
  });
});
