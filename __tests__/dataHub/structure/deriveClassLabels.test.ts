import { describe, it, expect } from "vitest";
import { deriveClassLabelByImagePath, computeSplitClassStats } from "../../../lib/dataHub/structure/deriveClassLabels";
import { parseCocoJson } from "../../../lib/dataHub/structure/cocoLinks";

describe("lib/dataHub/structure/deriveClassLabels.ts", () => {
  it("labels an image by its single annotation's category name", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 10, image_id: 1, category_id: 3 }],
      categories: [{ id: 3, name: "cat" }],
    }))!;
    const labels = deriveClassLabelByImagePath(parsed, ["images/a.jpg"]);
    expect(labels).toEqual({ "images/a.jpg": "cat" });
  });

  it("picks the category with the MOST annotations as the dominant label for a multi-object image", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [
        { id: 10, image_id: 1, category_id: 1 }, // dog
        { id: 11, image_id: 1, category_id: 2 }, // cat
        { id: 12, image_id: 1, category_id: 2 }, // cat again — 2 cats vs 1 dog
      ],
      categories: [{ id: 1, name: "dog" }, { id: 2, name: "cat" }],
    }))!;
    const labels = deriveClassLabelByImagePath(parsed, ["a.jpg"]);
    expect(labels["a.jpg"]).toBe("cat");
  });

  it("breaks a tied count by first-seen order in annotations[], deterministically", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [
        { id: 10, image_id: 1, category_id: 5 }, // "bird" seen first
        { id: 11, image_id: 1, category_id: 7 }, // "fish" seen second, tied 1-1
      ],
      categories: [{ id: 5, name: "bird" }, { id: 7, name: "fish" }],
    }))!;
    const labels = deriveClassLabelByImagePath(parsed, ["a.jpg"]);
    expect(labels["a.jpg"]).toBe("bird");
  });

  it("falls back to the stringified category id when no categories[] array resolves a name", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 10, image_id: 1, category_id: 9 }],
    }))!;
    const labels = deriveClassLabelByImagePath(parsed, ["a.jpg"]);
    expect(labels["a.jpg"]).toBe("9");
  });

  it("leaves an image with zero real annotations absent from the map, not labeled null/undefined", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "b.jpg" }],
      annotations: [{ id: 10, image_id: 1, category_id: 1 }], // only image 1 has an annotation
      categories: [{ id: 1, name: "cat" }],
    }))!;
    const labels = deriveClassLabelByImagePath(parsed, ["a.jpg", "b.jpg"]);
    expect(labels).toEqual({ "a.jpg": "cat" });
    expect("b.jpg" in labels).toBe(false);
  });

  it("resolves by basename regardless of the COCO file_name's own declared path prefix", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "train2017/0001.jpg" }],
      annotations: [{ id: 10, image_id: 1, category_id: 1 }],
      categories: [{ id: 1, name: "cat" }],
    }))!;
    const labels = deriveClassLabelByImagePath(parsed, ["street-scenes/images/0001.jpg"]);
    expect(labels).toEqual({ "street-scenes/images/0001.jpg": "cat" });
  });

  it("leaves an image absent when its file_name doesn't resolve to any real tree path", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "missing.jpg" }],
      annotations: [{ id: 10, image_id: 1, category_id: 1 }],
      categories: [{ id: 1, name: "cat" }],
    }))!;
    const labels = deriveClassLabelByImagePath(parsed, ["a.jpg"]);
    expect(labels).toEqual({});
  });

  it("ignores an annotation with a non-numeric category_id rather than crashing", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 10, image_id: 1 }], // no category_id at all
    }))!;
    const labels = deriveClassLabelByImagePath(parsed, ["a.jpg"]);
    expect(labels).toEqual({});
  });
});

describe("lib/dataHub/structure/deriveClassLabels.ts computeSplitClassStats", () => {
  it("reports every distinct class present in a split, not just each image's dominant class", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [
        { id: 10, image_id: 1, category_id: 1 }, // cat
        { id: 11, image_id: 1, category_id: 2 }, // dog — same image, a second real class
      ],
      categories: [{ id: 1, name: "cat" }, { id: 2, name: "dog" }],
    }))!;
    const stats = computeSplitClassStats(parsed, ["a.jpg"], { "a.jpg": "train" }, ["train", "val"]);
    const train = stats.find((s) => s.split === "train")!;
    expect(train.classesPresent).toEqual(["cat", "dog"]); // both, even though dominant-class logic would pick only one
  });

  it("computes a real, correct avg-objects-per-image across a split's images", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "b.jpg" }],
      annotations: [
        { id: 10, image_id: 1, category_id: 1 },
        { id: 11, image_id: 1, category_id: 1 },
        { id: 12, image_id: 1, category_id: 1 }, // a.jpg: 3 objects
        { id: 13, image_id: 2, category_id: 1 }, // b.jpg: 1 object
      ],
      categories: [{ id: 1, name: "cat" }],
    }))!;
    const stats = computeSplitClassStats(parsed, ["a.jpg", "b.jpg"], { "a.jpg": "train", "b.jpg": "train" }, ["train"]);
    expect(stats[0].avgObjectsPerImage).toBe(2); // (3+1)/2
  });

  it("reports 0 (not NaN) avg-objects-per-image for a split with no resolvable images", () => {
    const parsed = parseCocoJson(JSON.stringify({ images: [], annotations: [] }))!;
    const stats = computeSplitClassStats(parsed, [], {}, ["train"]);
    expect(stats[0].avgObjectsPerImage).toBe(0);
    expect(stats[0].classesPresent).toEqual([]);
  });

  it("computes a real 'missing classes' list, classes present elsewhere but absent from this split", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "b.jpg" }],
      annotations: [
        { id: 10, image_id: 1, category_id: 1 }, // cat, in train
        { id: 11, image_id: 2, category_id: 2 }, // dog, in val
      ],
      categories: [{ id: 1, name: "cat" }, { id: 2, name: "dog" }],
    }))!;
    const stats = computeSplitClassStats(parsed, ["a.jpg", "b.jpg"], { "a.jpg": "train", "b.jpg": "val" }, ["train", "val"]);
    const train = stats.find((s) => s.split === "train")!;
    const val = stats.find((s) => s.split === "val")!;
    expect(train.missingClasses).toEqual(["dog"]); // train has cat only, missing dog (present in val)
    expect(val.missingClasses).toEqual(["cat"]); // symmetric
  });

  it("reports no missing classes when every split shares the same class set", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "b.jpg" }],
      annotations: [
        { id: 10, image_id: 1, category_id: 1 },
        { id: 11, image_id: 2, category_id: 1 },
      ],
      categories: [{ id: 1, name: "cat" }],
    }))!;
    const stats = computeSplitClassStats(parsed, ["a.jpg", "b.jpg"], { "a.jpg": "train", "b.jpg": "val" }, ["train", "val"]);
    for (const s of stats) expect(s.missingClasses).toEqual([]);
  });

  it("excludes a path with no split assignment from every split's stats", () => {
    const parsed = parseCocoJson(JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }, { id: 2, file_name: "unassigned.jpg" }],
      annotations: [
        { id: 10, image_id: 1, category_id: 1 },
        { id: 11, image_id: 2, category_id: 2 }, // this image's path has no split entry below
      ],
      categories: [{ id: 1, name: "cat" }, { id: 2, name: "dog" }],
    }))!;
    const stats = computeSplitClassStats(parsed, ["a.jpg", "unassigned.jpg"], { "a.jpg": "train" }, ["train"]);
    expect(stats[0].classesPresent).toEqual(["cat"]); // "dog" never counted — its image has no split
  });
});
