import { describe, it, expect, vi } from "vitest";
import { parseHooksFromMarkdown, createHookEngine, noopHookEngine } from "../../lib/copilot/hooks";

describe("parseHooksFromMarkdown", () => {
  it("returns nothing when there is no Hooks section", () => {
    expect(parseHooksFromMarkdown("# Project\n\nSome notes.")).toEqual([]);
  });

  it("parses After/Before tool subsections into PostToolUse/PreToolUse", () => {
    const md = `# Project

## Hooks

### After edit_file
- Check types

### Before run_python
- Block if code contains \`os.system(\`
`;
    const hooks = parseHooksFromMarkdown(md);
    expect(hooks).toHaveLength(2);
    expect(hooks[0]).toMatchObject({ tool: "edit_file", event: "PostToolUse", action: { type: "run_diagnostic" } });
    expect(hooks[1]).toMatchObject({ tool: "run_python", event: "PreToolUse" });
    expect(hooks[1].action.type).toBe("block");
  });

  it("parses On <Event> subsections for session/turn-level hooks", () => {
    const md = `## Hooks

### On SessionStart
- Run \`python: print("hi")\`
`;
    const hooks = parseHooksFromMarkdown(md);
    expect(hooks).toHaveLength(1);
    expect(hooks[0].event).toBe("SessionStart");
    expect(hooks[0].tool).toBe("*");
  });

  it("falls back to a notify action for CLI-tool references that can't actually run here", () => {
    const md = `## Hooks

### After write_file
- Run ESLint: \`eslint --fix {path}\`
`;
    const hooks = parseHooksFromMarkdown(md);
    expect(hooks[0].action.type).toBe("notify");
  });
});

describe("createHookEngine", () => {
  it("blocks a tool call when the keyword condition matches", async () => {
    const engine = createHookEngine({
      hooks: [{ tool: "run_python", event: "PreToolUse", action: { type: "block", keyword: "os.system(", message: "not allowed" } }],
      pyodide: null,
      notify: vi.fn(),
    });
    const result = await engine.runPreTool("run_python", { code: "os.system('rm -rf /')" });
    expect(result.blocked).toBe(true);
    expect(result.reason).toBe("not allowed");
  });

  it("does not block when the keyword is absent", async () => {
    const engine = createHookEngine({
      hooks: [{ tool: "run_python", event: "PreToolUse", action: { type: "block", keyword: "os.system(", message: "not allowed" } }],
      pyodide: null,
      notify: vi.fn(),
    });
    const result = await engine.runPreTool("run_python", { code: "print(1)" });
    expect(result.blocked).toBe(false);
  });

  it("calls notify for a notify action on PostToolUse", async () => {
    const notify = vi.fn();
    const engine = createHookEngine({
      hooks: [{ tool: "write_file", event: "PostToolUse", action: { type: "notify", message: "file written" } }],
      pyodide: null,
      notify,
    });
    await engine.runPostTool("write_file", { path: "a.py" }, { content: "ok" });
    expect(notify).toHaveBeenCalledWith("file written", "info");
  });

  it("ignores hooks for non-matching tools", async () => {
    const engine = createHookEngine({
      hooks: [{ tool: "edit_file", event: "PreToolUse", action: { type: "block", keyword: "x", message: "no" } }],
      pyodide: null,
      notify: vi.fn(),
    });
    const result = await engine.runPreTool("write_file", { content: "x" });
    expect(result.blocked).toBe(false);
  });

  it("wildcard tool matcher applies to every tool", async () => {
    const notify = vi.fn();
    const engine = createHookEngine({
      hooks: [{ tool: "*", event: "PostToolUse", action: { type: "notify", message: "any tool ran" } }],
      pyodide: null,
      notify,
    });
    await engine.runPostTool("read_file", {}, { content: "ok" });
    await engine.runPostTool("run_python", {}, { content: "ok" });
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("noopHookEngine never blocks and never throws", async () => {
    await expect(noopHookEngine.runPreTool("anything", {})).resolves.toEqual({ blocked: false });
    await expect(noopHookEngine.runUserPromptSubmit("hi")).resolves.toEqual({ blocked: false });
    await expect(noopHookEngine.runStop({ id: "1", blocks: [], apiMessages: [], status: "done", model: "x" })).resolves.toBeUndefined();
  });
});
