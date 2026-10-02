import { describe, it, expect } from "vitest";
import { checkVocLinks } from "../../../lib/dataHub/structure/vocLinks";

describe("lib/dataHub/structure/vocLinks.ts", () => {
  it("links every image to a matching annotation by basename, regardless of directory prefix", () => {
    const images = ["VOCdevkit/VOC2012/JPEGImages/0001.jpg", "VOCdevkit/VOC2012/JPEGImages/0002.jpg"];
    const annotations = ["VOCdevkit/VOC2012/Annotations/0001.xml", "VOCdevkit/VOC2012/Annotations/0002.xml"];
    const report = checkVocLinks(images, annotations);
    expect(report.linkedCount).toBe(2);
    expect(report.imagesWithoutAnnotations).toEqual([]);
    expect(report.annotationsWithoutImages).toEqual([]);
  });

  it("reports an image with no matching annotation file as unlinked", () => {
    const images = ["JPEGImages/0001.jpg", "JPEGImages/0002.jpg"];
    const annotations = ["Annotations/0001.xml"];
    const report = checkVocLinks(images, annotations);
    expect(report.linkedCount).toBe(1);
    expect(report.imagesWithoutAnnotations).toEqual(["JPEGImages/0002.jpg"]);
  });

  it("reports an annotation file with no corresponding image as orphaned", () => {
    const images = ["JPEGImages/0001.jpg"];
    const annotations = ["Annotations/0001.xml", "Annotations/orphan.xml"];
    const report = checkVocLinks(images, annotations);
    expect(report.annotationsWithoutImages).toEqual(["Annotations/orphan.xml"]);
  });

  it("matches by basename alone, ignoring differing directory structure entirely", () => {
    const images = ["a/b/c/0001.jpg"];
    const annotations = ["totally/different/path/0001.xml"];
    const report = checkVocLinks(images, annotations);
    expect(report.linkedCount).toBe(1);
  });

  it("handles an empty image or annotation list without error", () => {
    expect(checkVocLinks([], []).totalImages).toBe(0);
    expect(checkVocLinks(["JPEGImages/a.jpg"], []).imagesWithoutAnnotations).toEqual(["JPEGImages/a.jpg"]);
    expect(checkVocLinks([], ["Annotations/a.xml"]).annotationsWithoutImages).toEqual(["Annotations/a.xml"]);
  });

  it("matches case-insensitively", () => {
    const images = ["JPEGImages/0001.JPG"];
    const annotations = ["Annotations/0001.xml"];
    const report = checkVocLinks(images, annotations);
    expect(report.linkedCount).toBe(1);
  });
});
