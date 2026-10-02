import { describe, it, expect } from "vitest";
import { readDroppedEntries } from "../../lib/dataHub/dropEntries";

interface MockEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?(success: (file: File) => void): void;
  createReader?(): {
    readEntries(success: (entries: MockEntry[]) => void): void;
  };
}

function makeFile(name: string): File {
  return new File(["x"], name, { type: "text/plain" });
}

function fileEntry(name: string): MockEntry {
  return {
    isFile: true,
    isDirectory: false,
    name,
    file(success: (file: File) => void) {
      success(makeFile(name));
    },
  };
}

function dirEntry(name: string, children: MockEntry[]): MockEntry {
  let read = false;
  return {
    isFile: false as const,
    isDirectory: true as const,
    name,
    createReader() {
      return {
        readEntries(success: (entries: MockEntry[]) => void) {
          // Real FileSystemDirectoryReader requires repeated calls until empty;
          // simulate that by returning everything once, then empty forever after.
          if (read) {
            success([]);
            return;
          }
          read = true;
          success(children);
        },
      };
    },
  };
}

function fakeDataTransfer(entries: { kind: "file"; entry?: unknown; file?: File }[]) {
  return {
    items: entries.map((e) => ({
      kind: e.kind,
      webkitGetAsEntry: () => e.entry ?? null,
      getAsFile: () => e.file ?? null,
    })),
  } as unknown as DataTransfer;
}

describe("readDroppedEntries", () => {
  it("reads top-level dropped files with no folder path", async () => {
    const dt = fakeDataTransfer([{ kind: "file", entry: fileEntry("a.csv") }]);
    const result = await readDroppedEntries(dt);
    expect(result).toEqual([{ file: expect.any(File), folderPath: undefined }]);
    expect(result[0].file.name).toBe("a.csv");
  });

  it("walks a dropped folder and attaches the folder path to its files", async () => {
    const folder = dirEntry("myfolder", [fileEntry("a.csv"), fileEntry("b.csv")]);
    const dt = fakeDataTransfer([{ kind: "file", entry: folder }]);
    const result = await readDroppedEntries(dt);
    expect(result).toHaveLength(2);
    expect(result.map((r) => r.folderPath)).toEqual(["myfolder", "myfolder"]);
    expect(result.map((r) => r.file.name).sort()).toEqual(["a.csv", "b.csv"]);
  });

  it("walks nested subfolders, joining folder paths with /", async () => {
    const inner = dirEntry("inner", [fileEntry("c.csv")]);
    const outer = dirEntry("outer", [fileEntry("a.csv"), inner]);
    const dt = fakeDataTransfer([{ kind: "file", entry: outer }]);
    const result = await readDroppedEntries(dt);
    const byName = Object.fromEntries(result.map((r) => [r.file.name, r.folderPath]));
    expect(byName["a.csv"]).toBe("outer");
    expect(byName["c.csv"]).toBe("outer/inner");
  });

  it("falls back to getAsFile when webkitGetAsEntry is unavailable", async () => {
    const dt = fakeDataTransfer([{ kind: "file", file: makeFile("plain.csv") }]);
    const result = await readDroppedEntries(dt);
    expect(result).toEqual([{ file: expect.any(File), folderPath: undefined }]);
  });

  it("ignores non-file drag items", async () => {
    const dt = {
      items: [{ kind: "string", webkitGetAsEntry: () => null, getAsFile: () => null }],
    } as unknown as DataTransfer;
    const result = await readDroppedEntries(dt);
    expect(result).toEqual([]);
  });
});
