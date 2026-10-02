import { describe, it, expect, vi } from "vitest";
import { parseSlashInput, findCommand, getAllCommands } from "../../lib/copilot/slash-commands";
import type { SlashCommandContext } from "../../lib/copilot/types";

function makeCtx(overrides: Partial<SlashCommandContext> = {}): SlashCommandContext {
  return {
    session: null,
    activeFile: "main.py",
    getFiles: () => ({}),
    updateModel: vi.fn(),
    clearSession: vi.fn(),
    openSettings: vi.fn(),
    triggerCompaction: vi.fn(async () => {}),
    getCurrentUsage: () => ({
      date: "2026-01-01",
      turns: 0,
      apiRequests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0,
    }),
    ...overrides,
  };
}

describe("parseSlashInput", () => {
  it("parses a bare command", () => {
    expect(parseSlashInput("/help")).toEqual({ name: "help", args: "" });
  });

  it("parses a command with arguments", () => {
    expect(parseSlashInput("/compact focus on the schema")).toEqual({ name: "compact", args: "focus on the schema" });
  });

  it("returns null for non-slash input", () => {
    expect(parseSlashInput("hello there")).toBeNull();
  });

  it("lowercases the command name", () => {
    expect(parseSlashInput("/Model claude-opus-4-8")).toEqual({ name: "model", args: "claude-opus-4-8" });
  });
});

describe("built-in commands", () => {
  it("/clear calls clearSession", async () => {
    const ctx = makeCtx();
    const cmd = findCommand({}, "clear")!;
    const result = await cmd.execute("", ctx);
    expect(ctx.clearSession).toHaveBeenCalled();
    expect(result.type).toBe("system_action");
  });

  it("/model with no args displays the model list", async () => {
    const ctx = makeCtx();
    const cmd = findCommand({}, "model")!;
    const result = await cmd.execute("", ctx);
    expect(result.type).toBe("display");
    expect((result as { content: string }).content).toContain("claude-sonnet-5");
  });

  it("/model with an arg calls updateModel", async () => {
    const ctx = makeCtx();
    const cmd = findCommand({}, "model")!;
    await cmd.execute("claude-opus-4-8", ctx);
    expect(ctx.updateModel).toHaveBeenCalledWith("claude-opus-4-8");
  });

  it("/fix produces an agent_prompt referencing the active file", async () => {
    const ctx = makeCtx({ activeFile: "train.py" });
    const cmd = findCommand({}, "fix")!;
    const result = await cmd.execute("", ctx);
    expect(result.type).toBe("agent_prompt");
    expect((result as { prompt: string }).prompt).toContain("train.py");
  });

  it("/undo displays a message when nothing to revert", async () => {
    const ctx = makeCtx({ revertLastTurn: undefined });
    const cmd = findCommand({}, "undo")!;
    const result = await cmd.execute("", ctx);
    expect(result.type).toBe("display");
  });

  it("resolves unknown commands to undefined", () => {
    expect(findCommand({}, "notacommand")).toBeUndefined();
  });
});

describe("custom command merging", () => {
  it("built-ins win on name collision with a custom command", () => {
    const files = { ".dlway/commands/help.md": "---\ndescription: custom help\n---\nCustom body" };
    const commands = getAllCommands(files);
    const helpCommands = commands.filter((c) => c.name === "help");
    expect(helpCommands).toHaveLength(1);
    expect(helpCommands[0].description).toBe("Show all available commands");
  });

  it("includes a non-colliding custom command", () => {
    const files = { ".dlway/commands/deploy-check.md": "---\ndescription: Run deploy checklist\n---\nDo the checklist." };
    const commands = getAllCommands(files);
    expect(commands.some((c) => c.name === "deploy-check")).toBe(true);
  });
});
