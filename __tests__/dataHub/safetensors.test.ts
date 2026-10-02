import { describe, it, expect } from "vitest";
import { parseSafetensors } from "../../lib/dataHub/parse/safetensors";

// Hand-builds a spec-valid safetensors file: u64-LE header length + JSON
// header (name -> {dtype, shape, data_offsets}) + raw tensor bytes.
function buildSafetensors(tensors: Record<string, { dtype: string; shape: number[]; bytes: number }>): ArrayBuffer {
  let offset = 0;
  const header: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(tensors)) {
    header[name] = { dtype: spec.dtype, shape: spec.shape, data_offsets: [offset, offset + spec.bytes] };
    offset += spec.bytes;
  }
  const headerJson = new TextEncoder().encode(JSON.stringify(header));
  const buf = new Uint8Array(8 + headerJson.length + offset);
  new DataView(buf.buffer).setUint32(0, headerJson.length, true);
  buf.set(headerJson, 8);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe("parseSafetensors", () => {
  it("lists every tensor with dtype/shape/bytes", () => {
    const buffer = buildSafetensors({
      "layer.weight": { dtype: "F32", shape: [4, 8], bytes: 128 },
      "layer.bias": { dtype: "F32", shape: [8], bytes: 32 },
    });
    const result = parseSafetensors(buffer);
    expect(result.headers).toEqual(["array_name", "dtype", "shape", "elements", "bytes"]);
    expect(result.rows).toHaveLength(2);
    const byName = Object.fromEntries(result.rows.map((r) => [r[0], r]));
    expect(byName["layer.weight"]).toEqual(["layer.weight", "F32", "[4,8]", 32, 128]);
    expect(byName["layer.bias"]).toEqual(["layer.bias", "F32", "[8]", 8, 32]);
  });

  it("ignores the __metadata__ entry", () => {
    const buffer = buildSafetensors({ w: { dtype: "F32", shape: [1], bytes: 4 } });
    const view = new Uint8Array(buffer);
    const headerLen = new DataView(buffer).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(view.subarray(8, 8 + headerLen)));
    header.__metadata__ = { framework: "pt" };
    const newHeaderBytes = new TextEncoder().encode(JSON.stringify(header));
    const rebuilt = new Uint8Array(8 + newHeaderBytes.length + 4);
    new DataView(rebuilt.buffer).setUint32(0, newHeaderBytes.length, true);
    rebuilt.set(newHeaderBytes, 8);
    const result = parseSafetensors(rebuilt.buffer);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0][0]).toBe("w");
  });

  it("rejects a buffer that isn't valid safetensors", () => {
    const garbage = new TextEncoder().encode("not safetensors").buffer;
    expect(() => parseSafetensors(garbage as ArrayBuffer)).toThrow();
  });
});
