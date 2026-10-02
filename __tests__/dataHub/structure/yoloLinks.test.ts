import { describe, it, expect } from "vitest";
import { checkYoloLinks } from "../../../lib/dataHub/structure/yoloLinks";

describe("lib/dataHub/structure/yoloLinks.ts", () => {
  it("links every image to its real derived label path", () => {
    const images = ["ds/images/train/0001.jpg", "ds/images/train/0002.jpg"];
    const labels = ["ds/labels/train/0001.txt", "ds/labels/train/0002.txt"];
    const report = checkYoloLinks(images, labels);
    expect(report.linkedCount).toBe(2);
    expect(report.imagesWithoutLabels).toEqual([]);
    expect(report.labelsWithoutImages).toEqual([]);
  });

  it("reports an image with no matching label file as unlinked", () => {
    const images = ["ds/images/train/0001.jpg", "ds/images/train/0002.jpg"];
    const labels = ["ds/labels/train/0001.txt"]; // 0002's label is missing
    const report = checkYoloLinks(images, labels);
    expect(report.linkedCount).toBe(1);
    expect(report.imagesWithoutLabels).toEqual(["ds/images/train/0002.jpg"]);
  });

  it("reports a label file with no corresponding image as orphaned", () => {
    const images = ["ds/images/train/0001.jpg"];
    const labels = ["ds/labels/train/0001.txt", "ds/labels/train/orphan.txt"];
    const report = checkYoloLinks(images, labels);
    expect(report.labelsWithoutImages).toEqual(["ds/labels/train/orphan.txt"]);
  });

  it("reports every image unlinked when there's no images/ segment to derive a label path from", () => {
    const images = ["flat/0001.jpg"]; // no "images" directory segment
    const labels = ["flat/0001.txt"];
    const report = checkYoloLinks(images, labels);
    expect(report.imagesWithoutLabels).toEqual(["flat/0001.jpg"]);
    expect(report.linkedCount).toBe(0);
  });

  it("handles an empty image or label list without error", () => {
    expect(checkYoloLinks([], []).totalImages).toBe(0);
    expect(checkYoloLinks(["ds/images/a.jpg"], []).imagesWithoutLabels).toEqual(["ds/images/a.jpg"]);
    expect(checkYoloLinks([], ["ds/labels/a.txt"]).labelsWithoutImages).toEqual(["ds/labels/a.txt"]);
  });

  it("matches case-insensitively, matching yoloLabelPathFor's own case-insensitive segment matching", () => {
    const images = ["ds/Images/train/0001.jpg"];
    const labels = ["ds/labels/train/0001.TXT"];
    const report = checkYoloLinks(images, labels);
    expect(report.linkedCount).toBe(1);
  });
});
