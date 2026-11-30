import { describe, expect, it } from "vitest";
import { commonFolder, pathWithin } from "../../../lib/objectStore/importJob";
import { extensionOf, fitsInStorage, rootFor, suggestName, summarize } from "../../../lib/objectStore/selection";
import type { ObjectEntry } from "../../../lib/objectStore/types";

const entry = (key: string, size = 100, extra: Partial<ObjectEntry> = {}): ObjectEntry => ({ key, size, etag: "e", lastModified: null, ...extra });

describe("the dataset's folder layout", () => {
  it("keeps the folders below the one the import started from", () => {
    expect(pathWithin("coco/images/a.jpg", "coco/")).toBe("images/a.jpg");
    expect(pathWithin("coco/images/a.jpg", "coco")).toBe("images/a.jpg");
    expect(pathWithin("coco/images/a.jpg", "")).toBe("coco/images/a.jpg");
    expect(pathWithin("other/a.jpg", "coco/")).toBe("other/a.jpg");
  });

  it("finds the deepest folder that holds everything", () => {
    expect(commonFolder(["a/b/x.csv", "a/b/c/y.csv"])).toBe("a/b/");
    expect(commonFolder(["a/x.csv", "b/y.csv"])).toBe("");
    expect(commonFolder(["only/one/file.csv"])).toBe("only/one/");
    expect(commonFolder([])).toBe("");
  });

  it("starts at the one folder that was picked as a whole, even when everything sits deeper", () => {
    expect(rootFor(["coco/images/a.jpg", "coco/images/b.jpg"], ["coco/"])).toBe("coco/");
    expect(rootFor(["coco/images/a.jpg", "coco/images/b.jpg"], [])).toBe("coco/images/");
    expect(rootFor(["a/x", "b/y"], ["a/", "b/"])).toBe("");
  });
});

describe("what is picked", () => {
  it("counts files and bytes, and leaves archived ones out", () => {
    const summary = summarize([entry("d/a.csv", 10), entry("d/b.csv", 20), entry("d/c.parquet", 30), entry("d/cold.csv", 99, { storageClass: "GLACIER" })], ["d/"]);
    expect(summary).toMatchObject({ count: 3, bytes: 60, archived: 1, root: "d/" });
    expect(summary.formats).toEqual([
      { extension: ".csv", count: 2 },
      { extension: ".parquet", count: 1 },
    ]);
    expect(summary.paths).toEqual(["a.csv", "b.csv", "c.parquet"]);
  });

  it("gives one file its own name as its path", () => {
    expect(summarize([entry("deep/er/data.csv")]).paths).toEqual(["data.csv"]);
  });

  it("reads extensions the way a person would", () => {
    expect(extensionOf("a/b/Photo.JPG")).toBe(".jpg");
    expect(extensionOf("a/b/archive.tar.gz")).toBe(".gz");
    expect(extensionOf("a/b/README")).toBe("(none)");
    expect(extensionOf("a/.hidden")).toBe("(none)");
  });

  it("names the dataset for its file when one was picked, else its folder, else the bucket", () => {
    expect(suggestName("data/", [entry("data/sales-2026.csv")], "bkt")).toBe("sales-2026");
    expect(suggestName("", [entry("sales-2026.tar.gz")], "bkt")).toBe("sales-2026.tar");
    expect(suggestName("coco/", [entry("coco/a"), entry("coco/b")], "bkt")).toBe("coco");
    expect(suggestName("a/b/", [entry("a/b/x.csv"), entry("a/b/y.csv")], "bkt")).toBe("b");
    expect(suggestName("", [entry("a/x"), entry("b/y")], "bkt")).toBe("bkt");
    expect(suggestName("", [], "bkt")).toBe("bkt");
  });

  it("checks the size against what the browser has left, by the 80% rule", () => {
    expect(fitsInStorage(800, 1000)).toBe(true);
    expect(fitsInStorage(801, 1000)).toBe(false);
    expect(fitsInStorage(10 ** 12, null)).toBe(true);
  });
});
