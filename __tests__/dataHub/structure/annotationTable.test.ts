import { describe, it, expect } from "vitest";
import { buildCocoAnnotationTable } from "../../../lib/dataHub/structure/annotationTable";
import { parseCocoJson } from "../../../lib/dataHub/structure/cocoLinks";

function cellsByName(df: ReturnType<typeof buildCocoAnnotationTable>, row: number): Record<string, unknown> {
  return Object.fromEntries(df.columns.map((c) => [c.name, c.values[row]]));
}

describe("lib/dataHub/structure/annotationTable.ts", () => {
  it("builds a minimal table (no category/bbox/area/iscrowd fields present anywhere) with just the base columns", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 10, image_id: 1 }],
    }))!;
    const df = buildCocoAnnotationTable(parsed, ["images/a.jpg"]);
    expect(df.rowCount).toBe(1);
    expect(df.columns.map((c) => c.name)).toEqual(["annotation_id", "image_id", "image_path"]);
    expect(cellsByName(df, 0)).toEqual({ annotation_id: 10, image_id: 1, image_path: "images/a.jpg" });
  });

  it("resolves image_path via basename matching, null when the image can't be resolved in the tree", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "train2017/0001.jpg" }, { id: 2, file_name: "missing.jpg" }],
      annotations: [{ id: 10, image_id: 1 }, { id: 11, image_id: 2 }],
    }))!;
    const df = buildCocoAnnotationTable(parsed, ["street-scenes/images/0001.jpg"]);
    expect(cellsByName(df, 0).image_path).toBe("street-scenes/images/0001.jpg");
    expect(cellsByName(df, 1).image_path).toBeNull();
  });

  it("adds bbox_x/y/width/height columns when any annotation has a real 4-number bbox", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 10, image_id: 1, bbox: [5, 6, 100, 200] }],
    }))!;
    const df = buildCocoAnnotationTable(parsed, []);
    expect(df.columns.map((c) => c.name)).toEqual(["annotation_id", "image_id", "image_path", "bbox_x", "bbox_y", "bbox_width", "bbox_height"]);
    expect(cellsByName(df, 0)).toMatchObject({ bbox_x: 5, bbox_y: 6, bbox_width: 100, bbox_height: 200 });
  });

  it("adds category_id and category_name columns when categories[] resolves the ids", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 10, image_id: 1, category_id: 3 }],
      categories: [{ id: 3, name: "cat" }, { id: 4, name: "dog" }],
    }))!;
    const df = buildCocoAnnotationTable(parsed, []);
    expect(df.columns.map((c) => c.name)).toEqual(["annotation_id", "image_id", "image_path", "category_id", "category_name"]);
    expect(cellsByName(df, 0)).toMatchObject({ category_id: 3, category_name: "cat" });
  });

  it("adds category_id but not category_name when annotations reference categories with no categories[] array to resolve names from", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 10, image_id: 1, category_id: 3 }],
    }))!;
    const df = buildCocoAnnotationTable(parsed, []);
    expect(df.columns.map((c) => c.name)).toEqual(["annotation_id", "image_id", "image_path", "category_id"]);
  });

  it("adds area and iscrowd columns when present, with per-row nulls for annotations missing them", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [
        { id: 10, image_id: 1, area: 500, iscrowd: 0 },
        { id: 11, image_id: 1 }, // no area/iscrowd on this one
      ],
    }))!;
    const df = buildCocoAnnotationTable(parsed, []);
    expect(df.columns.map((c) => c.name)).toEqual(["annotation_id", "image_id", "image_path", "area", "iscrowd"]);
    expect(cellsByName(df, 0)).toMatchObject({ area: 500, iscrowd: 0 });
    expect(cellsByName(df, 1)).toMatchObject({ area: null, iscrowd: null });
  });

  it("builds every optional column together for a full detection-style annotation set", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 10, image_id: 1, category_id: 3, bbox: [1, 2, 3, 4], area: 12, iscrowd: 0 }],
      categories: [{ id: 3, name: "cat" }],
    }))!;
    const df = buildCocoAnnotationTable(parsed, ["a.jpg"]);
    expect(df.columns.map((c) => c.name)).toEqual([
      "annotation_id", "image_id", "image_path", "category_id", "category_name",
      "bbox_x", "bbox_y", "bbox_width", "bbox_height", "area", "iscrowd",
    ]);
    expect(cellsByName(df, 0)).toEqual({
      annotation_id: 10, image_id: 1, image_path: "a.jpg", category_id: 3, category_name: "cat",
      bbox_x: 1, bbox_y: 2, bbox_width: 3, bbox_height: 4, area: 12, iscrowd: 0,
    });
  });

  it("preserves segmentation as a JSON-stringified column rather than dropping it", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [
        { id: 10, image_id: 1, segmentation: [[10, 10, 20, 10, 20, 20, 10, 20]] },
        { id: 11, image_id: 1 }, // no segmentation on this one
      ],
    }))!;
    const df = buildCocoAnnotationTable(parsed, []);
    expect(df.columns.map((c) => c.name)).toEqual(["annotation_id", "image_id", "image_path", "segmentation_json"]);
    const row0 = cellsByName(df, 0).segmentation_json as string;
    expect(JSON.parse(row0)).toEqual([[10, 10, 20, 10, 20, 20, 10, 20]]);
    expect(cellsByName(df, 1).segmentation_json).toBeNull();
  });

  it("preserves RLE-shaped segmentation (an object, not an array) just as faithfully", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 10, image_id: 1, segmentation: { counts: [5, 3, 5], size: [10, 10] } }],
    }))!;
    const df = buildCocoAnnotationTable(parsed, []);
    const row0 = cellsByName(df, 0).segmentation_json as string;
    expect(JSON.parse(row0)).toEqual({ counts: [5, 3, 5], size: [10, 10] });
  });

  it("preserves keypoints and num_keypoints as separate real columns", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [
        { id: 10, image_id: 1, keypoints: [100, 200, 2, 150, 210, 2], num_keypoints: 2 },
        { id: 11, image_id: 1 }, // no keypoints on this one
      ],
    }))!;
    const df = buildCocoAnnotationTable(parsed, []);
    expect(df.columns.map((c) => c.name)).toEqual(["annotation_id", "image_id", "image_path", "keypoints_json", "num_keypoints"]);
    const row0 = cellsByName(df, 0);
    expect(JSON.parse(row0.keypoints_json as string)).toEqual([100, 200, 2, 150, 210, 2]);
    expect(row0.num_keypoints).toBe(2);
    const row1 = cellsByName(df, 1);
    expect(row1.keypoints_json).toBeNull();
    expect(row1.num_keypoints).toBeNull();
  });

  it("builds segmentation/keypoints columns together with every other optional column for a full pose+detection annotation set", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{
        id: 10, image_id: 1, category_id: 3, bbox: [1, 2, 3, 4], area: 12, iscrowd: 0,
        segmentation: [[1, 1, 2, 2]], keypoints: [5, 5, 2], num_keypoints: 1,
      }],
      categories: [{ id: 3, name: "cat" }],
    }))!;
    const df = buildCocoAnnotationTable(parsed, ["a.jpg"]);
    expect(df.columns.map((c) => c.name)).toEqual([
      "annotation_id", "image_id", "image_path", "category_id", "category_name",
      "bbox_x", "bbox_y", "bbox_width", "bbox_height", "area", "iscrowd",
      "segmentation_json", "keypoints_json", "num_keypoints",
    ]);
  });

  it("produces zero rows (but still the right columns) for a file with no annotations", () => {
    const parsed = parseCocoJson(JSON.stringify({ images: [], annotations: [] }))!;
    const df = buildCocoAnnotationTable(parsed, []);
    expect(df.rowCount).toBe(0);
    expect(df.columns.map((c) => c.name)).toEqual(["annotation_id", "image_id", "image_path"]);
  });
});
