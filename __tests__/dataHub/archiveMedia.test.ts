import { describe, expect, it } from "vitest";
import { archiveEntryFormat, describeArchiveImport, isArchiveJunk, isMediaFormat, nameList, sortArchiveEntries, type ArchiveImportReport } from "@/lib/dataHub/archiveMedia";
import { splitEntryPath } from "@/lib/dataHub/archivePath";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const text = (value: string) => new TextEncoder().encode(value);
const entry = (path: string, data: Uint8Array = JPEG) => ({ path, data });

describe("what an archive's entries are", () => {
  it("knows a picture from a table, by its bytes and its name", () => {
    expect(archiveEntryFormat("cat.1.jpg", JPEG)).toBe("image");
    expect(archiveEntryFormat("dog.png", PNG)).toBe("image");
    expect(archiveEntryFormat("labels.csv", text("id,label\n1,cat\n"))).toBe("csv");
    expect(isMediaFormat("image")).toBe(true);
    expect(isMediaFormat("csv")).toBe(false);
  });

  it("drops what a zip tool leaves behind", () => {
    expect(isArchiveJunk("__MACOSX/train/._cat.1.jpg")).toBe(true);
    expect(isArchiveJunk("train/cats/._cat.1.jpg")).toBe(true);
    expect(isArchiveJunk("train/.DS_Store")).toBe(true);
    expect(isArchiveJunk("train/Thumbs.db")).toBe(true);
    expect(isArchiveJunk("train/cats/cat.1.jpg")).toBe(false);
    expect(isArchiveJunk("")).toBe(true);
  });

  it("puts a set of pictures on one side, so they can become one table", () => {
    const entries = [
      entry("cats-and-dogs/train/cats/cat.1.jpg"),
      entry("cats-and-dogs/train/cats/cat.2.jpg"),
      entry("cats-and-dogs/train/dogs/dog.1.png", PNG),
      entry("cats-and-dogs/labels.csv", text("id,label\n1,cat\n")),
      entry("__MACOSX/cats-and-dogs/._labels.csv", text("junk")),
      entry("cats-and-dogs/train/cats/._cat.1.jpg", text("junk")),
    ];
    const sorted = sortArchiveEntries(entries, splitEntryPath);
    expect(sorted.media.map((m) => m.base)).toEqual(["cat.1.jpg", "cat.2.jpg", "dog.1.png"]);
    expect(sorted.media.map((m) => m.dir)).toEqual(["cats-and-dogs/train/cats", "cats-and-dogs/train/cats", "cats-and-dogs/train/dogs"]);
    expect(sorted.others.map((o) => o.base)).toEqual(["labels.csv"]);
    expect(sorted.skipped).toBe(2);
  });

  it("does not count 25,000 pictures as 25,000 of anything: they are one list", () => {
    const entries = Array.from({ length: 25000 }, (_, i) => entry(`train/${i % 2 ? "cats" : "dogs"}/${i}.jpg`));
    const sorted = sortArchiveEntries(entries, splitEntryPath);
    expect(sorted.media).toHaveLength(25000);
    expect(sorted.others).toHaveLength(0);
  });

  it("leaves a lone picture with the other files, in the archive's order", () => {
    const entries = [entry("data/a.csv", text("x\n1\n")), entry("data/photo.jpg"), entry("data/b.csv", text("y\n2\n"))];
    const sorted = sortArchiveEntries(entries, splitEntryPath);
    expect(sorted.media).toEqual([]);
    expect(sorted.others.map((o) => o.base)).toEqual(["a.csv", "photo.jpg", "b.csv"]);
  });

  it("passes over directory entries (no file name) without counting them as files left out", () => {
    const sorted = sortArchiveEntries([entry("train/", new Uint8Array(0)), entry("train/a.jpg"), entry("train/b.jpg")], splitEntryPath);
    expect(sorted.skipped).toBe(0);
    expect(sorted.media).toHaveLength(2);
    expect(sorted.others).toHaveLength(0);
  });
});

describe("what the person is told after an archive is imported", () => {
  const report = (patch: Partial<ArchiveImportReport> = {}): ArchiveImportReport => ({ archive: "cats-and-dogs.zip", mediaRows: 600, unreadable: [], separate: [], skipped: 0, ...patch });

  it("names the files that became datasets of their own, and says nothing was left out and that deleting them is the person's call", () => {
    const notice = describeArchiveImport(report({ separate: ["labels.csv", "README.txt"] }))!;
    expect(notice.title).toBe("cats-and-dogs.zip: 600 files are one dataset");
    expect(notice.description).toContain("labels.csv and README.txt were in it as well, and each is now a dataset of its own, so nothing in the archive was left out.");
    expect(notice.description).toContain("Delete any of them in the Data Hub if you do not need them.");
  });

  it("names the files that could not be read, and the files a zip tool added, so nothing goes unmentioned", () => {
    const notice = describeArchiveImport(report({ unreadable: ["cat.12.jpg"], skipped: 14 }))!;
    expect(notice.description).toContain("1 file could not be read, so it is not in the table: cat.12.jpg.");
    expect(notice.description).toContain("14 files that a zip tool adds for itself (such as __MACOSX and .DS_Store) were not imported.");
  });

  it("shortens a long list of names", () => {
    expect(nameList(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more");
    expect(nameList(["a", "b"])).toBe("a and b");
    expect(nameList(["a"])).toBe("a");
  });

  it("says nothing when a picture archive held only pictures, or an archive of tables became its tables", () => {
    expect(describeArchiveImport(report())).toBeNull();
    expect(describeArchiveImport(report({ mediaRows: 0, separate: ["a.csv", "b.csv"] }))).toBeNull();
  });

  it("still mentions the zip tool's files in an archive of tables", () => {
    expect(describeArchiveImport(report({ mediaRows: 0, separate: ["a.csv"], skipped: 2 }))?.description).toContain("2 files that a zip tool adds");
  });
});
