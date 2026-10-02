import { describe, it, expect } from "vitest";
import { parseOnnxMetadata } from "../../lib/dataHub/parse/onnx";

// Minimal hand-rolled protobuf encoder, mirroring the decoder's field numbers
// (verified against onnx/onnx.proto): ModelProto ir_version=1, producer_name=2,
// graph=7, opset_import=8; GraphProto node=1, name=2, input=11, output=12;
// ValueInfoProto name=1; OperatorSetIdProto domain=1, version=2.
function varint(v: number): number[] {
  const out: number[] = [];
  let n = v;
  for (;;) {
    const b = n & 0x7f;
    n >>>= 7;
    if (n) out.push(b | 0x80);
    else {
      out.push(b);
      break;
    }
  }
  return out;
}
function tagBytes(field: number, wire: number): number[] {
  return varint((field << 3) | wire);
}
function ldField(field: number, payload: number[]): number[] {
  return [...tagBytes(field, 2), ...varint(payload.length), ...payload];
}
function varintField(field: number, value: number): number[] {
  return [...tagBytes(field, 0), ...varint(value)];
}
function strBytes(s: string): number[] {
  return Array.from(new TextEncoder().encode(s));
}

function buildValueInfo(name: string): number[] {
  return ldField(1, strBytes(name));
}
function buildOpset(domain: string, version: number): number[] {
  return [...ldField(1, strBytes(domain)), ...varintField(2, version)];
}
function buildGraph(name: string, inputs: string[], outputs: string[], nodeCount: number): number[] {
  let body: number[] = [];
  for (let i = 0; i < nodeCount; i++) body = [...body, ...ldField(1, [])]; // empty NodeProto
  body = [...body, ...ldField(2, strBytes(name))];
  for (const input of inputs) body = [...body, ...ldField(11, buildValueInfo(input))];
  for (const output of outputs) body = [...body, ...ldField(12, buildValueInfo(output))];
  return body;
}
function buildModel(): Uint8Array {
  let body: number[] = [];
  body = [...body, ...varintField(1, 8)]; // ir_version
  body = [...body, ...ldField(2, strBytes("pytorch"))]; // producer_name
  body = [...body, ...ldField(3, strBytes("2.1"))]; // producer_version
  body = [...body, ...ldField(8, buildOpset("ai.onnx", 17))]; // opset_import
  body = [...body, ...ldField(7, buildGraph("main_graph", ["input"], ["output"], 3))]; // graph
  return new Uint8Array(body);
}

describe("parseOnnxMetadata", () => {
  it("extracts ir_version, producer, opset, and graph inputs/outputs", () => {
    const bytes = buildModel();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const result = parseOnnxMetadata(buffer);
    const byKey = Object.fromEntries(result.rows.map((r) => [r[0], r[1]]));
    expect(byKey.ir_version).toBe("8");
    expect(byKey.producer).toBe("pytorch 2.1");
    expect(byKey.opset_imports).toBe("ai.onnx=17");
    expect(byKey.graph_name).toBe("main_graph");
    expect(byKey.node_count).toBe(3);
    expect(byKey.inputs).toBe("input");
    expect(byKey.outputs).toBe("output");
  });

  it("rejects a buffer with no graph field", () => {
    const bytes = new Uint8Array(varintField(1, 8));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    expect(() => parseOnnxMetadata(buffer)).toThrow(/graph/);
  });

  it("does not hang on garbage input", () => {
    const garbage = new TextEncoder().encode("not a protobuf message at all, just text").buffer;
    expect(() => parseOnnxMetadata(garbage as ArrayBuffer)).toThrow();
  });
});
