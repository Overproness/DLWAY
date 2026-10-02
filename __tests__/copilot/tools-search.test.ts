import { describe, it, expect } from "vitest";
import { globTool, grepTool } from "../../lib/copilot/tools/search";
import { makeMockContext } from "./mock-context";

describe("glob", () => {
  it("matches nested paths with **", async () => {
    const ctx = makeMockContext({ files: { "src/a/x.py": "", "src/b/y.py": "", "readme.md": "" } });
    const result = await globTool.execute({ pattern: "src/**/*.py" }, ctx);
    expect(result.content as string).toContain("src/a/x.py");
    expect(result.content as string).toContain("src/b/y.py");
    expect(result.content as string).not.toContain("readme.md");
  });

  it("reports an error for no matches", async () => {
    const ctx = makeMockContext({ files: { "a.py": "" } });
    const result = await globTool.execute({ pattern: "*.ts" }, ctx);
    expect(result.isError).toBe(true);
  });

  it("surfaces invalid pattern errors", async () => {
    const ctx = makeMockContext({ files: { "a.py": "" } });
    const result = await globTool.execute({ pattern: "[" }, ctx);
    expect(result.isError).toBe(true);
  });
});

describe("grep", () => {
  it("finds matches with path:line: text format", async () => {
    const ctx = makeMockContext({ files: { "a.py": "def foo():\n    return 1\n" } });
    const result = await grepTool.execute({ pattern: "def \\w+" }, ctx);
    expect(result.content as string).toContain("a.py");
    expect(result.content as string).toContain("def foo()");
  });

  it("restricts by glob filter", async () => {
    const ctx = makeMockContext({ files: { "a.py": "target", "b.ts": "target" } });
    const result = await grepTool.execute({ pattern: "target", glob: "*.py" }, ctx);
    expect(result.content as string).toContain("a.py");
    expect(result.content as string).not.toContain("b.ts");
  });

  it("rejects an invalid regular expression", async () => {
    const ctx = makeMockContext({ files: { "a.py": "x" } });
    const result = await grepTool.execute({ pattern: "(" }, ctx);
    expect(result.isError).toBe(true);
  });

  it("skips binary-looking files (NUL byte heuristic)", async () => {
    const nulChar = String.fromCharCode(0);
    const ctx = makeMockContext({ files: { "bin.dat": `${nulChar}target` } });
    const result = await grepTool.execute({ pattern: "target" }, ctx);
    expect(result.isError).toBe(true);
  });
});
