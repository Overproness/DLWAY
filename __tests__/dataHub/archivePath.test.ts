import { describe, it, expect } from "vitest";
import { splitEntryPath, archiveBaseName, joinFolderPath } from "../../lib/dataHub/archivePath";
import { delimiterForFormat } from "../../lib/dataHub/lineCursorFormat";

describe("splitEntryPath", () => {
  it("splits a nested path into dir and base", () => {
    expect(splitEntryPath("data/train.csv")).toEqual({ dir: "data", base: "train.csv" });
  });
  it("returns an empty dir for a top-level file", () => {
    expect(splitEntryPath("train.csv")).toEqual({ dir: "", base: "train.csv" });
  });
});

describe("archiveBaseName", () => {
  it("strips known archive extensions", () => {
    expect(archiveBaseName("dataset.zip")).toBe("dataset");
    expect(archiveBaseName("dataset.csv.gz")).toBe("dataset.csv");
    expect(archiveBaseName("shard.tar")).toBe("shard");
  });
  it("leaves unrelated names unchanged", () => {
    expect(archiveBaseName("dataset")).toBe("dataset");
  });
});

describe("joinFolderPath", () => {
  it("joins non-empty segments with /", () => {
    expect(joinFolderPath("a", "b", "c")).toBe("a/b/c");
  });
  it("skips empty/undefined segments", () => {
    expect(joinFolderPath(undefined, "a", "", "b")).toBe("a/b");
  });
  it("returns undefined when every segment is empty", () => {
    expect(joinFolderPath(undefined, "")).toBeUndefined();
  });
});

describe("delimiterForFormat", () => {
  it("maps known delimited formats", () => {
    expect(delimiterForFormat("csv")).toBe(",");
    expect(delimiterForFormat("tsv")).toBe("\t");
    expect(delimiterForFormat("psv")).toBe("|");
  });
  it("returns undefined for delimiter-free formats", () => {
    expect(delimiterForFormat("jsonl")).toBeUndefined();
    expect(delimiterForFormat("xml")).toBeUndefined();
  });
});
