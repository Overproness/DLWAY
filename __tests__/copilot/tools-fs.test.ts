import { describe, it, expect } from "vitest";
import { readFileTool, writeFileTool, editFileTool, multiEditFileTool, listFilesTool } from "../../lib/copilot/tools/fs";
import { makeMockContext } from "./mock-context";

describe("read_file", () => {
  it("returns cat -n style numbered lines", async () => {
    const ctx = makeMockContext({ files: { "a.py": "one\ntwo\nthree" } });
    const result = await readFileTool.execute({ path: "a.py" }, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.content as string).toContain("1\tone");
    expect(result.content as string).toContain("3\tthree");
    expect(ctx.turnReadPaths.has("a.py")).toBe(true);
  });

  it("errors with suggestions when the file is missing", async () => {
    const ctx = makeMockContext({ files: { "utils.py": "" } });
    const result = await readFileTool.execute({ path: "util.py" }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content as string).toContain("utils.py");
  });

  it("paginates with offset/limit and reports truncation", async () => {
    const lines = Array.from({ length: 10 }, (_, i) => `line${i}`).join("\n");
    const ctx = makeMockContext({ files: { "big.txt": lines } });
    const result = await readFileTool.execute({ path: "big.txt", offset: 0, limit: 3 }, ctx);
    expect(result.content as string).toContain("[File has 10 lines");
  });
});

describe("write_file", () => {
  it("creates a new file after approval", async () => {
    const ctx = makeMockContext({});
    const result = await writeFileTool.execute({ path: "new.py", content: "print(1)" }, ctx);
    expect(result.isError).toBeFalsy();
    expect(ctx.getFiles()["new.py"]).toBe("print(1)");
  });

  it("refuses to overwrite an unread existing file", async () => {
    const ctx = makeMockContext({ files: { "a.py": "old" } });
    const result = await writeFileTool.execute({ path: "a.py", content: "new" }, ctx);
    expect(result.isError).toBe(true);
    expect(ctx.getFiles()["a.py"]).toBe("old");
  });

  it("honors a rejection from requestPermission", async () => {
    const ctx = makeMockContext({
      requestPermission: async () => ({ allow: false, reason: "no thanks" }),
    });
    const result = await writeFileTool.execute({ path: "new.py", content: "x" }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content as string).toContain("no thanks");
    expect(ctx.getFiles()["new.py"]).toBeUndefined();
  });
});

describe("edit_file", () => {
  it("replaces a unique match", async () => {
    const ctx = makeMockContext({ files: { "a.py": "def foo():\n    return 1\n" } });
    ctx.turnReadPaths.add("a.py");
    const result = await editFileTool.execute({ path: "a.py", old_string: "return 1", new_string: "return 2" }, ctx);
    expect(result.isError).toBeFalsy();
    expect(ctx.getFiles()["a.py"]).toContain("return 2");
  });

  it("requires the file to have been read first", async () => {
    const ctx = makeMockContext({ files: { "a.py": "x = 1" } });
    const result = await editFileTool.execute({ path: "a.py", old_string: "x = 1", new_string: "x = 2" }, ctx);
    expect(result.isError).toBe(true);
  });

  it("errors when old_string isn't found", async () => {
    const ctx = makeMockContext({ files: { "a.py": "x = 1" } });
    ctx.turnReadPaths.add("a.py");
    const result = await editFileTool.execute({ path: "a.py", old_string: "y = 1", new_string: "y = 2" }, ctx);
    expect(result.isError).toBe(true);
  });

  it("errors on ambiguous match without replace_all", async () => {
    const ctx = makeMockContext({ files: { "a.py": "x = 1\nx = 1\n" } });
    ctx.turnReadPaths.add("a.py");
    const result = await editFileTool.execute({ path: "a.py", old_string: "x = 1", new_string: "x = 2" }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content as string).toMatch(/appears 2 times/);
  });

  it("replaces all occurrences when replace_all is set", async () => {
    const ctx = makeMockContext({ files: { "a.py": "x = 1\nx = 1\n" } });
    ctx.turnReadPaths.add("a.py");
    const result = await editFileTool.execute({ path: "a.py", old_string: "x = 1", new_string: "x = 2", replace_all: true }, ctx);
    expect(result.isError).toBeFalsy();
    expect(ctx.getFiles()["a.py"]).toBe("x = 2\nx = 2\n");
  });

  it("rejects a no-op edit", async () => {
    const ctx = makeMockContext({ files: { "a.py": "x = 1" } });
    ctx.turnReadPaths.add("a.py");
    const result = await editFileTool.execute({ path: "a.py", old_string: "x = 1", new_string: "x = 1" }, ctx);
    expect(result.isError).toBe(true);
  });
});

describe("multi_edit_file", () => {
  it("applies edits in order", async () => {
    const ctx = makeMockContext({ files: { "a.py": "a\nb\nc\n" } });
    ctx.turnReadPaths.add("a.py");
    const result = await multiEditFileTool.execute(
      { path: "a.py", edits: [{ old_string: "a", new_string: "1" }, { old_string: "b", new_string: "2" }] },
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(ctx.getFiles()["a.py"]).toBe("1\n2\nc\n");
  });

  it("rejects the whole batch if one edit fails", async () => {
    const ctx = makeMockContext({ files: { "a.py": "a\nb\nc\n" } });
    ctx.turnReadPaths.add("a.py");
    const result = await multiEditFileTool.execute(
      { path: "a.py", edits: [{ old_string: "a", new_string: "1" }, { old_string: "zzz", new_string: "2" }] },
      ctx,
    );
    expect(result.isError).toBe(true);
    // batch must not partially apply
    expect(ctx.getFiles()["a.py"]).toBe("a\nb\nc\n");
  });
});

describe("list_files", () => {
  it("lists direct files and subdirectory counts", async () => {
    const ctx = makeMockContext({ files: { "src/a.py": "", "src/b.py": "", "readme.md": "" } });
    const result = await listFilesTool.execute({}, ctx);
    expect(result.content as string).toContain("readme.md");
    expect(result.content as string).toContain("src/ (2 files)");
  });
});
