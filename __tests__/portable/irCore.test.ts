import { describe, expect, it } from "vitest";
import { outputSize, samePads, spatialPads, spatialSize, windowCount } from "@/lib/portable/ir/core";
import { IrShapeError, checkInputShape, inferIrShapes, opOutputShape } from "@/lib/portable/ir/shapes";
import { fromCanonical, inversePerm, permutedShape, toCanonical, transpose } from "@/lib/portable/ir/weightLayout";
import { inferShapes } from "@/lib/research/generation/shapeInference";
import type { ArchitectureSpec } from "@/lib/research/types";
import type { Ir, IrOp } from "@/lib/portable/schema";

describe("shared size arithmetic", () => {
  const grid: [number, number, number][] = [];
  for (const size of [1, 2, 3, 5, 6, 7, 8, 10, 28, 31, 32]) for (const kernel of [1, 2, 3, 4, 5, 7]) for (const stride of [1, 2, 3, 4]) grid.push([size, kernel, stride]);

  it("gives a 'same' output of ceil(size / stride) cells, which is what Research's inference has always assumed", () => {
    for (const [size, kernel, stride] of grid) {
      expect(outputSize(size, kernel, stride, "same"), `${size}/${kernel}/${stride}`).toBe(Math.ceil(size / stride));
      const [before, after] = samePads(size, kernel, stride);
      expect(windowCount(size, kernel, stride, before, after)).toBe(Math.ceil(size / stride));
      // The odd cell of padding goes after, never before.
      expect(after - before === 0 || after - before === 1, `${size}/${kernel}/${stride}`).toBe(true);
    }
  });

  it("gives 'valid' and numeric padding the textbook size", () => {
    for (const [size, kernel, stride] of grid) {
      expect(outputSize(size, kernel, stride, "valid")).toBe(Math.floor((size - kernel) / stride) + 1);
      expect(outputSize(size, kernel, stride, 2)).toBe(Math.floor((size + 4 - kernel) / stride) + 1);
    }
  });

  it("spreads a dilated window", () => {
    expect(windowCount(10, 3, 1, 0, 0, 2)).toBe(6);
    expect(samePads(10, 3, 1, 2)).toEqual([2, 2]);
    expect(spatialSize(10, 3, 1, 2, 2, 2)).toBe(10);
  });

  it("writes the four amounts of a 'same' padding as top, left, bottom, right", () => {
    expect(spatialPads("same", 10, 6, [4, 3], [3, 2])).toEqual([1, 0, 2, 1]);
    expect(spatialPads("valid", 10, 6, [4, 3], [3, 2])).toEqual([0, 0, 0, 0]);
  });

  it("leaves Research's inferred shapes as they were", () => {
    const spec = (c1: object, c2: object) =>
      ({
        inputShape: [9, 9, 3], layout: "NHWC", outputId: "head",
        operations: [
          { id: "c1", kind: "conv2d", inputs: ["input"], params: { filters: 4, kernelSize: 3, ...c1 } },
          { id: "p1", kind: "maxpool2d", inputs: ["c1"], params: { kernelSize: 2, stride: 2, padding: "valid" } },
          { id: "c2", kind: "conv2d", inputs: ["p1"], params: { filters: 6, kernelSize: 3, stride: 1, ...c2 } },
          { id: "f", kind: "flatten", inputs: ["c2"], params: {} },
          { id: "head", kind: "dense", inputs: ["f"], params: { units: 5 } },
        ],
      }) as unknown as ArchitectureSpec;
    const shapes = (architecture: ArchitectureSpec, target: string) => inferShapes(architecture, target as never).operations.map((o) => o.shape);
    // TF.js: 9 → ceil(9/2)=5 → pooled 2 → 'same' keeps 2 → 2·2·6=24 → 5.
    expect(shapes(spec({ stride: 2, padding: "same" }, { padding: "same" }), "tfjs")).toEqual([[5, 5, 4], [2, 2, 4], [2, 2, 6], [24], [5]]);
    // PyTorch, which takes a number of cells and refuses a strided 'same': 9 → 9 → pooled 4 → padding 1 keeps 4 → 4·4·6=96 → 5.
    expect(shapes(spec({ stride: 1, padding: "same" }, { padding: 1 }), "pytorch")).toEqual([[9, 9, 4], [4, 4, 4], [4, 4, 6], [96], [5]]);
    expect(() => shapes(spec({ stride: 2, padding: "same" }, { padding: "same" }), "pytorch")).toThrow(/strided same padding/);
    expect(() => shapes(spec({ stride: 1, padding: "same" }, { padding: 1 }), "tfjs")).toThrow(/numeric padding is native-only/);
  });
});

describe("IR shape inference", () => {
  const same = (pads: [number, number, number, number] = [0, 0, 0, 0]) => ({ mode: "explicit" as const, pads });
  const conv = (id: string, from: string, filters = 4, pads: [number, number, number, number] = [1, 1, 1, 1]): IrOp => ({ id, kind: "conv2d", inputs: [from], params: { filters, kernel: [3, 3], stride: [1, 1], padding: same(pads), dilation: [1, 1], bias: true } });
  const ir = (ops: IrOp[], input: Ir["input"] = { shape: [8, 8, 2], layout: "NHWC" }) => ({ input, ops });

  it("walks the ops in order and reports every shape", () => {
    const shapes = inferIrShapes(ir([conv("a", "input"), { id: "p", kind: "maxpool2d", inputs: ["a"], params: { kernel: [2, 2], stride: [2, 2], padding: same() } }, { id: "f", kind: "flatten", inputs: ["p"], params: {} }, { id: "d", kind: "dense", inputs: ["f"], params: { units: 3, bias: true } }]));
    expect([...shapes]).toEqual([["input", [8, 8, 2]], ["a", [8, 8, 4]], ["p", [4, 4, 4]], ["f", [64]], ["d", [3]]]);
  });

  it("names the op that cannot read its input", () => {
    const run = () => inferIrShapes(ir([conv("a", "input"), { id: "d", kind: "dense", inputs: ["a"], params: { units: 3, bias: true } }]));
    expect(run).toThrow(IrShapeError);
    try {
      run();
    } catch (error) {
      expect((error as IrShapeError).opId).toBe("d");
      expect((error as IrShapeError).message).toMatch(/^reads \[8, 8, 4\]/);
    }
  });

  it("rejects a window that does not fit, a misplaced image op, an unknown source and an input of the wrong rank", () => {
    expect(() => inferIrShapes(ir([conv("a", "input", 1, [1, 1, 1, 1])], { shape: [2, 2, 1], layout: "NHWC" }))).not.toThrow();
    expect(() => inferIrShapes(ir([conv("a", "input", 1, [0, 0, 0, 0])], { shape: [2, 2, 1], layout: "NHWC" }))).toThrow(/cannot fit a 3×3 window in \[2, 2, 1\]/);
    expect(() => inferIrShapes(ir([{ id: "a", kind: "conv2d", inputs: ["input"], params: { filters: 1, kernel: [5, 5], stride: [1, 1], padding: same(), dilation: [1, 1], bias: true } }], { shape: [2, 2, 1], layout: "NHWC" }))).toThrow(/cannot fit a 5×5 window/);
    expect(() => inferIrShapes(ir([conv("a", "input")], { shape: [12], layout: "NC" }))).toThrow(/needs an image/);
    expect(() => inferIrShapes(ir([conv("a", "ghost")]))).toThrow(/ghost/);
    expect(() => checkInputShape({ shape: [4, 4], layout: "NHWC" })).toThrow(/3 axes/);
    expect(() => checkInputShape({ shape: [4, 4, 1], layout: "NC" })).toThrow(/1 axes/);
  });

  it("adds equal shapes and joins on an axis, counted without the batch (negative axes from the end)", () => {
    const add: IrOp = { id: "s", kind: "add", inputs: ["a", "b"], params: {} };
    expect(inferIrShapes(ir([conv("a", "input"), conv("b", "input"), add])).get("s")).toEqual([8, 8, 4]);
    expect(() => inferIrShapes(ir([conv("a", "input"), conv("b", "input", 5), add]))).toThrow(/adds \[8, 8, 4\] to \[8, 8, 5\]/);
    const cat = (axis: number): IrOp => ({ id: "c", kind: "concat", inputs: ["a", "b"], params: { axis } });
    expect(inferIrShapes(ir([conv("a", "input", 3), conv("b", "input", 5), cat(2)])).get("c")).toEqual([8, 8, 8]);
    expect(inferIrShapes(ir([conv("a", "input", 3), conv("b", "input", 5), cat(-1)])).get("c")).toEqual([8, 8, 8]);
    expect(() => inferIrShapes(ir([conv("a", "input", 3), conv("b", "input", 5), cat(0)]))).toThrow(/differ on an axis other than 0/);
    expect(() => inferIrShapes(ir([conv("a", "input", 3), conv("b", "input", 5), cat(3)]))).toThrow(/no axis 3/);
  });

  it("takes global pooling to one number per channel, in either layout", () => {
    const gap: IrOp = { id: "g", kind: "globalavgpool2d", inputs: ["input"], params: {} };
    expect(opOutputShape(gap, [[8, 8, 2]], "NHWC")).toEqual([2]);
    expect(opOutputShape(gap, [[2, 8, 8]], "NCHW")).toEqual([2]);
  });
});

describe("how a TF.js tensor becomes a canonical one", () => {
  it("transposes a matrix and a convolution kernel", () => {
    expect([...transpose([1, 2, 3, 4, 5, 6], [2, 3], [1, 0])]).toEqual([1, 4, 2, 5, 3, 6]);
    // [kh, kw, in, out] = [1, 2, 2, 3] → [out, in, kh, kw]; element (kx, i, o) lands at [o, i, 0, kx].
    const kernel = Array.from({ length: 12 }, (_, n) => n); // index = kx·6 + i·3 + o
    const canonical = transpose(kernel, [1, 2, 2, 3], [3, 2, 0, 1]);
    for (let o = 0; o < 3; o++) for (let i = 0; i < 2; i++) for (let kx = 0; kx < 2; kx++) expect(canonical[((o * 2 + i) * 1 + 0) * 2 + kx]).toBe(kx * 6 + i * 3 + o);
    expect(permutedShape([3, 3, 2, 5], [3, 2, 0, 1])).toEqual([5, 2, 3, 3]);
    expect(inversePerm([3, 2, 0, 1])).toEqual([2, 3, 1, 0]);
    expect(() => transpose([1, 2], [2], [1])).toThrow(/permutation/);
  });

  it("reorders the rows a Dense layer reads after a Flatten, from H·W·C to C·H·W", () => {
    // h=2, w=2, c=3. TF.js column (y·w + x)·c + k is canonical column k·h·w + y·w + x.
    const [h, w, c] = [2, 2, 3];
    const parameter = { name: "d.weight", shape: [1, h * w * c], dtype: "float32" as const, tfjs: { layer: "L", var: "kernel", perm: [1, 0], flattenFrom: { hwc: [h, w, c] as [number, number, number] } } };
    const tf = Array.from({ length: h * w * c }, (_, n) => n); // kernel [in, out=1]: input row n
    const canonical = toCanonical(parameter, [h * w * c, 1], tf);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < c; k++) expect(canonical[k * h * w + y * w + x]).toBe((y * w + x) * c + k);
    expect(fromCanonical(parameter, canonical)).toEqual({ shape: [h * w * c, 1], data: Float32Array.from(tf) });
  });

  it("round-trips every kind of parameter, and refuses a tensor of the wrong shape", () => {
    const cases = [
      { shape: [4, 3, 2, 2], tfShape: [2, 2, 3, 4], perm: [3, 2, 0, 1] },
      { shape: [5, 7], tfShape: [7, 5], perm: [1, 0] },
      { shape: [6], tfShape: [6], perm: undefined },
    ];
    for (const { shape, tfShape, perm } of cases) {
      const parameter = { name: "x.weight", shape, dtype: "float32" as const, tfjs: { layer: "L", var: "kernel", ...(perm ? { perm } : {}) } };
      const data = Float32Array.from({ length: tfShape.reduce((a, b) => a * b, 1) }, (_, i) => i * 0.5 - 3);
      const back = fromCanonical(parameter, toCanonical(parameter, tfShape, data));
      expect(back.shape).toEqual(tfShape);
      expect(back.data).toEqual(data);
    }
    const parameter = { name: "x.weight", shape: [5, 7], dtype: "float32" as const, tfjs: { layer: "L", var: "kernel", perm: [1, 0] } };
    expect(() => toCanonical(parameter, [5, 7], new Float32Array(35))).toThrow(/not the \[5, 7\]/);
    expect(() => toCanonical({ name: "x.weight", shape: [1], dtype: "float32" }, [1], [0])).toThrow(/no TF.js counterpart/);
  });
});
