import { describe, it, expect } from "vitest";
import { computeTreeId, splitAssetPath } from "../../../lib/dataHub/model/types";

describe("computeTreeId", () => {
  it("is deterministic for the same entries regardless of input order", () => {
    const a = computeTreeId([
      { path: "a.csv", blobHash: "sha256-1" },
      { path: "b.csv", blobHash: "sha256-2" },
    ]);
    const b = computeTreeId([
      { path: "b.csv", blobHash: "sha256-2" },
      { path: "a.csv", blobHash: "sha256-1" },
    ]);
    expect(a).toBe(b);
  });

  it("differs when a blob hash changes", () => {
    const a = computeTreeId([{ path: "a.csv", blobHash: "sha256-1" }]);
    const b = computeTreeId([{ path: "a.csv", blobHash: "sha256-2" }]);
    expect(a).not.toBe(b);
  });

  it("differs when a path changes", () => {
    const a = computeTreeId([{ path: "a.csv", blobHash: "sha256-1" }]);
    const b = computeTreeId([{ path: "b.csv", blobHash: "sha256-1" }]);
    expect(a).not.toBe(b);
  });

  it("handles a null blobHash (directory-only entries) without throwing", () => {
    expect(() => computeTreeId([{ path: "dir", blobHash: null }])).not.toThrow();
  });

  it("returns an empty-tree id for an empty entry list", () => {
    expect(computeTreeId([])).toMatch(/^tree-[0-9a-f]{8}$/);
  });
});

describe("splitAssetPath", () => {
  it("splits a nested path into parent and name", () => {
    expect(splitAssetPath("images/train/0001.png")).toEqual({ parentPath: "images/train", name: "0001.png" });
  });

  it("returns an empty parentPath for a root-level file", () => {
    expect(splitAssetPath("data.csv")).toEqual({ parentPath: "", name: "data.csv" });
  });

  it("handles a single-level directory path", () => {
    expect(splitAssetPath("images/0001.png")).toEqual({ parentPath: "images", name: "0001.png" });
  });
});
