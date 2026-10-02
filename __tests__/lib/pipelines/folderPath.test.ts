// Where a step may write inside the project folder. The rule that matters: whatever is typed, the result stays
// inside the project folder and never reaches git's or DLWAY's own files.

import { describe, it, expect } from "vitest";
import { MAX_FOLDER_DEPTH, MAX_SEGMENT_LENGTH, numberedName, parseFolderPath, safeFileName } from "../../../lib/pipelines/portability/folderPath";

const message = (input: string) => {
  const result = parseFolderPath(input);
  return result.ok ? null : result.message;
};

describe("parseFolderPath", () => {
  it("splits a relative path into its folders, whichever slash was used", () => {
    expect(parseFolderPath("exports/weekly")).toEqual({ ok: true, segments: ["exports", "weekly"] });
    expect(parseFolderPath("exports\\weekly\\")).toEqual({ ok: true, segments: ["exports", "weekly"] });
    expect(parseFolderPath("  results  ")).toEqual({ ok: true, segments: ["results"] });
    expect(parseFolderPath("a//b")).toEqual({ ok: true, segments: ["a", "b"] });
  });

  it("treats an empty path as the project folder itself", () => {
    expect(parseFolderPath("")).toEqual({ ok: true, segments: [] });
    expect(parseFolderPath("   ")).toEqual({ ok: true, segments: [] });
  });

  it("refuses anything that could leave the project folder", () => {
    expect(message("../outside")).toContain("must stay inside the project folder");
    expect(message("a/../../b")).toContain("must stay inside the project folder");
    expect(message("./here")).toContain("must stay inside the project folder");
    expect(message("/etc")).toContain("not an absolute path");
    expect(message("\\share\\x")).toContain("not an absolute path");
    expect(message("C:\\Users\\me")).toContain("not an absolute path");
    expect(message("d:/data")).toContain("not an absolute path");
  });

  it("keeps git's and DLWAY's own folders off limits, however they are spelled", () => {
    expect(message(".git")).toContain("belongs to git or DLWAY");
    expect(message(".GIT/hooks")).toContain("belongs to git or DLWAY");
    expect(message(".dlway/pipelines")).toContain("belongs to git or DLWAY");
    expect(message("node_modules")).toContain("belongs to git or DLWAY");
    expect(parseFolderPath("exports/.git").ok).toBe(true); // only the top level is reserved
  });

  it("refuses names a file system won't take", () => {
    expect(message("a<b")).toContain("can't be in a folder name");
    expect(message('quote"d')).toContain("can't be in a folder name");
    expect(message("what?")).toContain("can't be in a folder name");
    expect(message("tab\tbed")).toContain("can't be in a folder name");
    expect(message("trailing.")).toContain("ends with a dot or a space");
    expect(message("CON")).toContain("Windows reserves");
    expect(message("out/nul.txt")).toContain("Windows reserves");
  });

  it("limits how deep and how long", () => {
    expect(parseFolderPath(Array.from({ length: MAX_FOLDER_DEPTH }, () => "d").join("/")).ok).toBe(true);
    expect(message(Array.from({ length: MAX_FOLDER_DEPTH + 1 }, () => "d").join("/"))).toContain("at most");
    expect(message("x".repeat(MAX_SEGMENT_LENGTH + 1))).toContain("too long");
  });
});

describe("safeFileName", () => {
  it("keeps a good name and its extension", () => {
    expect(safeFileName("iris-v3.csv")).toBe("iris-v3.csv");
    expect(safeFileName("My model (final).dlway-model.json")).toBe("My model (final).dlway-model.json");
  });

  it("replaces what a file name can't hold", () => {
    expect(safeFileName('a<b>c:d"e|f?g*h.txt')).toBe("a_b_c_d_e_f_g_h.txt");
    expect(safeFileName("a/b\\c.txt")).toBe("a_b_c.txt");
    expect(safeFileName("  spaced   out  .txt")).toBe("spaced out .txt");
  });

  it("never returns an empty, dotted or reserved name", () => {
    expect(safeFileName("")).toBe("file");
    expect(safeFileName("..")).toBe("file");
    expect(safeFileName("...", "export")).toBe("export");
    expect(safeFileName("con")).toBe("_con");
    expect(safeFileName("aux.txt")).toBe("_aux.txt");
  });

  it("shortens a long name but keeps the extension", () => {
    const long = `${"n".repeat(300)}.csv`;
    const safe = safeFileName(long);
    expect(safe.length).toBe(MAX_SEGMENT_LENGTH);
    expect(safe.endsWith(".csv")).toBe(true);
  });
});

describe("numberedName", () => {
  it("numbers before the extension", () => {
    expect(numberedName("report.csv", 2)).toBe("report (2).csv");
    expect(numberedName("model.dlway-model.json", 3)).toBe("model.dlway-model (3).json");
    expect(numberedName("README", 2)).toBe("README (2)");
    expect(numberedName(".hidden", 2)).toBe(".hidden (2)");
  });
});
