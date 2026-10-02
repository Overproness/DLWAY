import { describe, it, expect } from "vitest";
import { parseObjMeta, parseStlMeta, parsePlyMeta, parseGltfMeta, parseGlbMeta } from "../../lib/dataHub/parse/mesh";

describe("parseObjMeta", () => {
  it("counts vertex/face/normal/texcoord lines", () => {
    const obj = [
      "v 0 0 0",
      "v 1 0 0",
      "v 0 1 0",
      "vn 0 0 1",
      "vt 0 0",
      "f 1 2 3",
    ].join("\n");
    const result = parseObjMeta(obj);
    const byKey = Object.fromEntries(result.rows.map((r) => [r[0], r[1]]));
    expect(byKey.vertex_count).toBe(3);
    expect(byKey.face_count).toBe(1);
    expect(byKey.normal_count).toBe(1);
    expect(byKey.texcoord_count).toBe(1);
  });
});

describe("parseStlMeta", () => {
  it("reads the triangle count from a binary STL header", () => {
    const triangleCount = 2;
    const buf = new Uint8Array(84 + triangleCount * 50);
    new DataView(buf.buffer).setUint32(80, triangleCount, true);
    const result = parseStlMeta(buf.buffer);
    const byKey = Object.fromEntries(result.rows.map((r) => [r[0], r[1]]));
    expect(byKey.format).toBe("STL (binary)");
    expect(byKey.triangle_count).toBe(2);
    expect(byKey.vertex_count).toBe(6);
  });

  it("counts facets in an ASCII STL", () => {
    const ascii = `solid test
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 1 0 0
vertex 0 1 0
endloop
endfacet
endsolid test`;
    const buffer = new TextEncoder().encode(ascii).buffer;
    const result = parseStlMeta(buffer as ArrayBuffer);
    const byKey = Object.fromEntries(result.rows.map((r) => [r[0], r[1]]));
    expect(byKey.format).toBe("STL (ASCII)");
    expect(byKey.triangle_count).toBe(1);
  });
});

describe("parsePlyMeta", () => {
  it("reads vertex/face counts from the ASCII header", () => {
    const header = `ply
format ascii 1.0
element vertex 8
property float x
element face 6
property list uchar int vertex_indices
end_header
`;
    const buffer = new TextEncoder().encode(header).buffer;
    const result = parsePlyMeta(buffer as ArrayBuffer);
    const byKey = Object.fromEntries(result.rows.map((r) => [r[0], r[1]]));
    expect(byKey.format).toBe("PLY (ascii)");
    expect(byKey.vertex_count).toBe(8);
    expect(byKey.face_count).toBe(6);
  });

  it("rejects a file missing the ply magic", () => {
    const buffer = new TextEncoder().encode("not a ply file").buffer;
    expect(() => parsePlyMeta(buffer as ArrayBuffer)).toThrow(/ply/i);
  });
});

describe("parseGltfMeta / parseGlbMeta", () => {
  it("summarizes a JSON glTF document", () => {
    const doc = {
      asset: { version: "2.0", generator: "test" },
      meshes: [{}, {}],
      accessors: [{ count: 10 }, { count: 20 }],
      materials: [{}],
    };
    const result = parseGltfMeta(JSON.stringify(doc));
    const byKey = Object.fromEntries(result.rows.map((r) => [r[0], r[1]]));
    expect(byKey.mesh_count).toBe(2);
    expect(byKey.material_count).toBe(1);
    expect(byKey.accessor_element_count).toBe(30);
  });

  it("summarizes a binary GLB document", () => {
    const doc = { asset: { version: "2.0" }, meshes: [{}], accessors: [{ count: 5 }] };
    const json = new TextEncoder().encode(JSON.stringify(doc));
    const paddedLen = Math.ceil(json.length / 4) * 4;
    const padded = new Uint8Array(paddedLen);
    padded.set(json);
    padded.fill(0x20, json.length); // space-pad JSON chunk per glTF spec

    const totalLen = 12 + 8 + padded.length;
    const buf = new Uint8Array(totalLen);
    const view = new DataView(buf.buffer);
    view.setUint32(0, 0x46546c67, true); // "glTF"
    view.setUint32(4, 2, true); // version
    view.setUint32(8, totalLen, true);
    view.setUint32(12, padded.length, true); // chunk length
    view.setUint32(16, 0x4e4f534a, true); // "JSON"
    buf.set(padded, 20);

    const result = parseGlbMeta(buf.buffer);
    const byKey = Object.fromEntries(result.rows.map((r) => [r[0], r[1]]));
    expect(byKey.format).toBe("glTF (binary)");
    expect(byKey.mesh_count).toBe(1);
    expect(byKey.accessor_element_count).toBe(5);
  });

  it("rejects a GLB with a bad magic", () => {
    const buf = new Uint8Array(20);
    expect(() => parseGlbMeta(buf.buffer)).toThrow(/magic/);
  });
});
