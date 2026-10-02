import { describe, it, expect } from "vitest";
import { matchesGlob } from "../../../lib/dataHub/structure/glob";

describe("lib/dataHub/structure/glob.ts", () => {
  it("* matches within one path segment only", () => {
    expect(matchesGlob("images/*.jpg", "images/0001.jpg")).toBe(true);
    expect(matchesGlob("images/*.jpg", "images/train/0001.jpg")).toBe(false);
  });

  it("** matches across zero or more path segments", () => {
    expect(matchesGlob("images/**/*.jpg", "images/0001.jpg")).toBe(true);
    expect(matchesGlob("images/**/*.jpg", "images/train/0001.jpg")).toBe(true);
    expect(matchesGlob("images/**/*.jpg", "images/train/sub/0001.jpg")).toBe(true);
    expect(matchesGlob("images/**/*.jpg", "labels/0001.jpg")).toBe(false);
  });

  it("leading ** matches from the root at any depth", () => {
    expect(matchesGlob("**/*.json", "annotations.json")).toBe(true);
    expect(matchesGlob("**/*.json", "a/b/c.json")).toBe(true);
    expect(matchesGlob("**/*.json", "a/b/c.txt")).toBe(false);
  });

  it("? matches exactly one character, not a slash", () => {
    expect(matchesGlob("img?.jpg", "img1.jpg")).toBe(true);
    expect(matchesGlob("img?.jpg", "img12.jpg")).toBe(false);
    expect(matchesGlob("a?b", "a/b")).toBe(false);
  });

  it("a literal path with no wildcards only matches itself exactly", () => {
    expect(matchesGlob("annotations.json", "annotations.json")).toBe(true);
    expect(matchesGlob("annotations.json", "sub/annotations.json")).toBe(false);
  });

  it("regex-special characters in the pattern are treated literally, not as regex syntax", () => {
    expect(matchesGlob("data(v1).csv", "data(v1).csv")).toBe(true);
    expect(matchesGlob("data(v1).csv", "dataXv1Y.csv")).toBe(false);
  });
});
