import { describe, it, expect } from "vitest";
import { verifyCocoDetectionFromText } from "../../../lib/dataHub/structure/verifyCocoDetection";

describe("lib/dataHub/structure/verifyCocoDetection.ts", () => {
  it("reports unverified for text that isn't valid COCO JSON", () => {
    const result = verifyCocoDetectionFromText("not json at all", ["images/a.jpg"]);
    expect(result.verified).toBe(false);
    expect(result.confidence).toBe(0);
  });

  it("reports unverified for valid JSON missing the images[]/annotations[] arrays", () => {
    const result = verifyCocoDetectionFromText(JSON.stringify({ foo: "bar" }), ["images/a.jpg"]);
    expect(result.verified).toBe(false);
  });

  it("computes a real 1.0 confidence when every declared image resolves to a real tree file", () => {
    const coco = { images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "b.jpg" }], annotations: [] };
    const result = verifyCocoDetectionFromText(JSON.stringify(coco), ["images/a.jpg", "images/b.jpg"]);
    expect(result.verified).toBe(true);
    expect(result.confidence).toBe(1);
  });

  it("computes a real, non-1.0 confidence when only some declared images resolve", () => {
    const coco = { images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "missing.jpg" }], annotations: [] };
    const result = verifyCocoDetectionFromText(JSON.stringify(coco), ["images/a.jpg"]);
    expect(result.verified).toBe(true);
    expect(result.confidence).toBeCloseTo(0.5, 2);
  });

  it("computes 0 confidence when the JSON is structurally valid COCO but nothing resolves", () => {
    const coco = { images: [{ id: 1, file_name: "nowhere.jpg" }], annotations: [] };
    const result = verifyCocoDetectionFromText(JSON.stringify(coco), ["images/a.jpg"]);
    expect(result.verified).toBe(true);
    expect(result.confidence).toBe(0);
  });

  it("reports verified:true with 0 confidence for an empty images[] array, distinct from unverified", () => {
    const result = verifyCocoDetectionFromText(JSON.stringify({ images: [], annotations: [] }), ["images/a.jpg"]);
    expect(result.verified).toBe(true);
    expect(result.confidence).toBe(0);
    expect(result.reason).toContain("empty");
  });

  it("matches by basename regardless of the declared file_name's own path prefix", () => {
    const coco = { images: [{ id: 1, file_name: "train2017/000001.jpg" }], annotations: [] };
    const result = verifyCocoDetectionFromText(JSON.stringify(coco), ["street-scenes/images/000001.jpg"]);
    expect(result.confidence).toBe(1);
  });
});
