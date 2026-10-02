import { describe, it, expect } from "vitest";
import { parseCocoJson, checkCocoLinks } from "../../../lib/dataHub/structure/cocoLinks";

describe("lib/dataHub/structure/cocoLinks.ts", () => {
  describe("parseCocoJson", () => {
    it("parses a well-formed COCO file", () => {
      const parsed = parseCocoJson(JSON.stringify({
        images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "b.jpg" }],
        annotations: [{ id: 10, image_id: 1 }],
      }));
      expect(parsed).toEqual({
        images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "b.jpg" }],
        annotations: [{ id: 10, image_id: 1 }],
        rawAnnotations: [{ id: 10, image_id: 1 }],
        rawCategories: [],
      });
    });

    it("returns null for invalid JSON", () => {
      expect(parseCocoJson("{not json")).toBeNull();
    });

    it("returns null when images or annotations arrays are missing", () => {
      expect(parseCocoJson(JSON.stringify({ images: [] }))).toBeNull();
      expect(parseCocoJson(JSON.stringify({ annotations: [] }))).toBeNull();
      expect(parseCocoJson(JSON.stringify({}))).toBeNull();
    });

    it("returns null for JSON that isn't an object at all", () => {
      expect(parseCocoJson("[1,2,3]")).toBeNull();
      expect(parseCocoJson('"just a string"')).toBeNull();
    });

    it("rawAnnotations preserves every original field (bbox, category_id, ...), unlike the narrow annotations array", () => {
      const parsed = parseCocoJson(JSON.stringify({
        images: [{ id: 1, file_name: "a.jpg" }],
        annotations: [{ id: 10, image_id: 1, category_id: 3, bbox: [1, 2, 3, 4], area: 12, iscrowd: 0 }],
      }));
      expect(parsed?.annotations).toEqual([{ id: 10, image_id: 1 }]); // narrow shape, as before
      expect(parsed?.rawAnnotations).toEqual([{ id: 10, image_id: 1, category_id: 3, bbox: [1, 2, 3, 4], area: 12, iscrowd: 0 }]);
    });

    it("rawCategories parses categories[] when present, and is empty (not missing) when absent", () => {
      const withCategories = parseCocoJson(JSON.stringify({
        images: [], annotations: [], categories: [{ id: 1, name: "cat" }, { id: 2, name: "dog" }],
      }));
      expect(withCategories?.rawCategories).toEqual([{ id: 1, name: "cat" }, { id: 2, name: "dog" }]);

      const withoutCategories = parseCocoJson(JSON.stringify({ images: [], annotations: [] }));
      expect(withoutCategories?.rawCategories).toEqual([]);
    });

    it("drops a malformed entry instead of failing the whole parse", () => {
      const parsed = parseCocoJson(JSON.stringify({
        images: [{ id: 1, file_name: "a.jpg" }, { notAnImage: true }],
        annotations: [{ id: 10, image_id: 1 }, "not an object"],
      }));
      expect(parsed?.images).toEqual([{ id: 1, file_name: "a.jpg" }]);
      expect(parsed?.annotations).toEqual([{ id: 10, image_id: 1 }]);
    });
  });

  describe("checkCocoLinks", () => {
    it("reports a fully-linked, fully-matched dataset with zero issues", () => {
      const parsed = {
        images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "b.jpg" }],
        annotations: [{ id: 10, image_id: 1 }, { id: 11, image_id: 2 }],
      };
      const report = checkCocoLinks(parsed, ["images/a.jpg", "images/b.jpg"]);
      expect(report.totalImages).toBe(2);
      expect(report.linkedAnnotationCount).toBe(2);
      expect(report.unresolvedAnnotationIds).toEqual([]);
      expect(report.duplicateImageIds).toEqual([]);
      expect(report.imagesWithoutAnnotations).toEqual([]);
      expect(report.unmatchedImagePaths).toEqual([]);
      expect(report.unmatchedCocoFileNames).toEqual([]);
    });

    it("flags an annotation whose image_id has no matching image (labels internal failure)", () => {
      const parsed = {
        images: [{ id: 1, file_name: "a.jpg" }],
        annotations: [{ id: 10, image_id: 1 }, { id: 11, image_id: 999 }],
      };
      const report = checkCocoLinks(parsed, ["a.jpg"]);
      expect(report.linkedAnnotationCount).toBe(1);
      expect(report.unresolvedAnnotationIds).toEqual([11]);
    });

    it("flags duplicate image ids", () => {
      const parsed = {
        images: [{ id: 1, file_name: "a.jpg" }, { id: 1, file_name: "a2.jpg" }],
        annotations: [],
      };
      const report = checkCocoLinks(parsed, []);
      expect(report.duplicateImageIds).toEqual([1]);
    });

    it("reports images with zero annotations", () => {
      const parsed = {
        images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "b.jpg" }],
        annotations: [{ id: 10, image_id: 1 }],
      };
      const report = checkCocoLinks(parsed, ["a.jpg", "b.jpg"]);
      expect(report.imagesWithoutAnnotations).toEqual(["b.jpg"]);
    });

    it("matches images[].file_name to tree paths by basename, not full path", () => {
      const parsed = { images: [{ id: 1, file_name: "train2017/0001.jpg" }], annotations: [] };
      const report = checkCocoLinks(parsed, ["street-scenes/images/0001.jpg"]);
      expect(report.matchedImagePaths).toEqual(["street-scenes/images/0001.jpg"]);
      expect(report.unmatchedCocoFileNames).toEqual([]);
    });

    it("reports a COCO file_name with no matching tree file", () => {
      const parsed = { images: [{ id: 1, file_name: "missing.jpg" }], annotations: [] };
      const report = checkCocoLinks(parsed, ["images/other.jpg"]);
      expect(report.unmatchedCocoFileNames).toEqual(["missing.jpg"]);
      expect(report.unmatchedImagePaths).toEqual(["images/other.jpg"]);
    });

    it("reports a tree image with no matching COCO entry as unlinked", () => {
      const parsed = { images: [{ id: 1, file_name: "a.jpg" }], annotations: [] };
      const report = checkCocoLinks(parsed, ["a.jpg", "orphan.jpg"]);
      expect(report.unmatchedImagePaths).toEqual(["orphan.jpg"]);
    });
  });
});
