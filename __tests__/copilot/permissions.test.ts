import { describe, it, expect } from "vitest";
import { createPermissionEngine } from "../../lib/copilot/permissions";
import type { PermissionDecision, PermissionRequest } from "../../lib/copilot/types";

describe("createPermissionEngine", () => {
  it("auto-approves read-only tools regardless of mode", async () => {
    const engine = createPermissionEngine("ask", async () => ({ allow: false }), new AbortController().signal);
    const decision = await engine.requestPermission({ tool: "read_file", summary: "read", detail: [] });
    expect(decision.allow).toBe(true);
  });

  it("prompts for file_mutating tools in ask mode", async () => {
    let prompted = false;
    const engine = createPermissionEngine(
      "ask",
      async () => {
        prompted = true;
        return { allow: true };
      },
      new AbortController().signal,
    );
    await engine.requestPermission({ tool: "write_file", summary: "write", detail: [] });
    expect(prompted).toBe(true);
  });

  it("auto-approves file_mutating tools in auto-edits mode without prompting", async () => {
    let prompted = false;
    const engine = createPermissionEngine(
      "auto-edits",
      async () => {
        prompted = true;
        return { allow: true };
      },
      new AbortController().signal,
    );
    const decision = await engine.requestPermission({ tool: "edit_file", summary: "edit", detail: [] });
    expect(decision.allow).toBe(true);
    expect(prompted).toBe(false);
  });

  it("still asks for execution tools in auto-edits mode", async () => {
    let prompted = false;
    const engine = createPermissionEngine(
      "auto-edits",
      async () => {
        prompted = true;
        return { allow: false };
      },
      new AbortController().signal,
    );
    await engine.requestPermission({ tool: "run_python", summary: "run", detail: { code: "1" } });
    expect(prompted).toBe(true);
  });

  it("auto-approves everything in auto-all mode", async () => {
    const engine = createPermissionEngine("auto-all", async () => ({ allow: false }), new AbortController().signal);
    const decision = await engine.requestPermission({ tool: "run_python", summary: "run", detail: { code: "1" } });
    expect(decision.allow).toBe(true);
  });

  it("remembers 'always allow' grants for the rest of the session", async () => {
    let promptCount = 0;
    const onPrompt = async (): Promise<PermissionDecision> => {
      promptCount++;
      return { allow: true, always: true };
    };
    const engine = createPermissionEngine("ask", onPrompt, new AbortController().signal);
    await engine.requestPermission({ tool: "write_file", summary: "1", detail: [] });
    await engine.requestPermission({ tool: "write_file", summary: "2", detail: [] });
    expect(promptCount).toBe(1);
    expect(engine.sessionAllowlist.has("write_file")).toBe(true);
  });

  it("shares the allowlist across engines when a Set is passed in", async () => {
    const shared = new Set<string>();
    const engine1 = createPermissionEngine("ask", async () => ({ allow: true, always: true }), new AbortController().signal, shared);
    await engine1.requestPermission({ tool: "write_file", summary: "1", detail: [] });

    let prompted = false;
    const engine2 = createPermissionEngine(
      "ask",
      async () => {
        prompted = true;
        return { allow: false };
      },
      new AbortController().signal,
      shared,
    );
    const decision = await engine2.requestPermission({ tool: "write_file", summary: "2", detail: [] });
    expect(decision.allow).toBe(true);
    expect(prompted).toBe(false);
  });

  it("always prompts for exit_plan even with an always-allow grant on file_mutating tools", async () => {
    let planPrompted = false;
    const onPrompt = async (req: PermissionRequest): Promise<PermissionDecision> => {
      if (req.tool === "exit_plan") planPrompted = true;
      return { allow: true, always: true };
    };
    const engine = createPermissionEngine("ask", onPrompt, new AbortController().signal);
    await engine.requestPermission({ tool: "exit_plan", summary: "plan", detail: { plan: "do x" } });
    await engine.requestPermission({ tool: "exit_plan", summary: "plan2", detail: { plan: "do y" } });
    expect(planPrompted).toBe(true);
    expect(engine.sessionAllowlist.has("exit_plan")).toBe(false);
  });

  it("auto-rejects when the abort signal is already fired", async () => {
    const controller = new AbortController();
    controller.abort();
    const engine = createPermissionEngine("ask", async () => ({ allow: true }), controller.signal);
    const decision = await engine.requestPermission({ tool: "write_file", summary: "x", detail: [] });
    expect(decision.allow).toBe(false);
  });
});
