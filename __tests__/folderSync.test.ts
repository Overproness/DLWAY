import { describe, expect, it } from "vitest";
import { planFolderSync, treeFromListing } from "@/lib/studio/folderSync";
import { freePath, placeIncoming } from "@/lib/studio/importFiles";

describe("keeping the Explorer in step with the folder", () => {
  const base = {
    stamps: new Map([["a.py", "1:1"], ["b.py", "1:1"], ["c.py", "1:1"]]),
    contents: { "a.py": "a", "b.py": "b", "c.py": "edited", "draft.py": "new" },
    originals: { "a.py": "a", "b.py": "b", "c.py": "c" },
    skipped: new Set<string>(),
    folders: [] as string[],
  };

  it("reads new and changed files, removes deleted ones and keeps unsaved work", () => {
    const plan = planFolderSync({ ...base, listing: { files: [{ path: "a.py", stamp: "2:2" }, { path: "new.csv", stamp: "1:1" }], folders: ["data"] } });
    expect(plan.read.sort()).toEqual(["a.py", "new.csv"]);
    expect(plan.removed).toEqual(["b.py"]);
    expect(plan.keep.sort()).toEqual(["c.py", "draft.py"]);
    expect(plan.foldersChanged).toBe(true);
  });

  it("finds nothing to do when the folder has not changed", () => {
    const plan = planFolderSync({ ...base, contents: { "a.py": "a" }, originals: { "a.py": "a" }, listing: { files: [{ path: "a.py", stamp: "1:1" }], folders: [] } });
    expect(plan).toEqual({ read: [], removed: [], keep: [], foldersChanged: false });
  });

  it("builds the tree folders first, with notes", () => {
    const tree = treeFromListing({ files: [{ path: "z.py" }, { path: "data/b.csv" }, { path: "data/a.png" }], folders: ["data", "empty"] }, new Map([["data/a.png", "binary · 1 MB"]]));
    expect(tree.map((t) => t.name)).toEqual(["data", "empty", "z.py"]);
    expect(tree[0].children?.map((t) => [t.name, t.note])).toEqual([["data/a.png", "binary · 1 MB"], ["data/b.csv", undefined]]);
  });
});

describe("bringing files in", () => {
  const file = new File(["x"], "x");
  it("never overwrites: a taken name gets a number", () => {
    const taken = new Set(["data.csv", "data (1).csv", "notes"]);
    expect(freePath("data.csv", (p) => taken.has(p))).toBe("data (2).csv");
    expect(freePath("README", (p) => p === "README")).toBe("README (1)");
  });

  it("keeps a dropped folder together and renames it as a whole", () => {
    const placed = placeIncoming(
      [{ path: "notes/a.md", file }, { path: "notes/b.md", file }, { path: "a.md", file }, { path: "a.md", file }],
      "src",
      (p) => p === "src/notes" || p === "src/a.md",
    );
    expect(placed.map((p) => p.to)).toEqual(["src/notes (1)/a.md", "src/notes (1)/b.md", "src/a (1).md", "src/a (2).md"]);
  });
});
