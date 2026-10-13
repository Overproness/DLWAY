import type {
  AgentTurn,
  HookAction,
  HookConfig,
  HookEngine,
  HookEvent,
  HookResult,
  PyodideBridge,
  SubagentInstance,
  ToolExecutionResult,
} from "./types";

// Full Claude Code event-parity hook engine (copilot-agent-plan.md Phase 11).
// Honesty note: this browser has no shell — hooks that reference Node/CLI
// tools (eslint, prettier, black) can't literally execute them. `run_python`
// hooks run for real via Pyodide; everything else that can't run for real
// degrades to a clear notification rather than pretending to succeed.

export const noopHookEngine: HookEngine = {
  hooks: [],
  async runPreTool() {
    return { blocked: false };
  },
  async runPostTool() {},
  async runUserPromptSubmit() {
    return { blocked: false };
  },
  async runStop() {},
  async runSubagentStop() {},
  async runPreCompact() {},
  async runSessionStart() {},
  async runSessionEnd() {},
  async runNotification() {},
};

const HOOK_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  return Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), HOOK_TIMEOUT_MS))]);
}

function extractRelevantString(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const obj = input as Record<string, unknown>;
  return String(obj.code ?? obj.content ?? obj.new_string ?? obj.path ?? "");
}

export type NotifyKind = "permission" | "budget" | "error" | "info";

export interface HookEngineOptions {
  hooks: HookConfig[];
  pyodide: PyodideBridge | null;
  notify: (message: string, kind: NotifyKind) => void;
}

export function createHookEngine(options: HookEngineOptions): HookEngine {
  const { hooks } = options;

  function matches(event: HookEvent, tool: string | null): HookConfig[] {
    return hooks.filter((h) => h.event === event && (tool === null || h.tool === "*" || h.tool === tool));
  }

  async function runAction(action: HookAction, input: unknown): Promise<HookResult> {
    switch (action.type) {
      case "notify":
        options.notify(action.message, "info");
        return { blocked: false };

      case "block": {
        const text = extractRelevantString(input);
        if (action.keyword && text.includes(action.keyword)) {
          return { blocked: true, reason: action.message };
        }
        return { blocked: false };
      }

      case "run_diagnostic":
        options.notify(`Diagnostics requested for ${action.path ?? extractRelevantString(input) ?? "the active file"}, see the Problems panel.`, "info");
        return { blocked: false };

      case "run_python": {
        if (!options.pyodide) {
          options.notify("A hook wants to run Python, but the runtime isn't ready yet.", "error");
          return { blocked: false };
        }
        const pyodide = options.pyodide;
        const output = await withTimeout(
          new Promise<string>((resolve) => {
            let out = "";
            pyodide.runCode(action.code, {
              onOutput: (t) => {
                out += t;
              },
              onError: (t) => {
                out += `[error] ${t}`;
              },
              onDone: () => resolve(out),
            });
          }),
          "(hook timed out)",
        );
        if (output.trim()) options.notify(`Hook output: ${output.trim().slice(0, 300)}`, "info");
        return { blocked: false };
      }

      default:
        return { blocked: false };
    }
  }

  async function runForEvent(event: HookEvent, tool: string | null, input: unknown): Promise<HookResult> {
    for (const hook of matches(event, tool)) {
      const result = await runAction(hook.action, input);
      if (result.blocked) return result;
    }
    return { blocked: false };
  }

  return {
    hooks,
    async runPreTool(tool, input) {
      return runForEvent("PreToolUse", tool, input);
    },
    async runPostTool(tool, input, result: ToolExecutionResult) {
      await runForEvent("PostToolUse", tool, { ...(typeof input === "object" ? input : {}), __result: result.content });
    },
    async runUserPromptSubmit(userInput) {
      return runForEvent("UserPromptSubmit", null, { content: userInput });
    },
    async runStop(_turn: AgentTurn) {
      await runForEvent("Stop", null, {});
    },
    async runSubagentStop(_subagent: SubagentInstance) {
      await runForEvent("SubagentStop", null, {});
    },
    async runPreCompact() {
      await runForEvent("PreCompact", null, {});
    },
    async runSessionStart() {
      await runForEvent("SessionStart", null, {});
    },
    async runSessionEnd() {
      await runForEvent("SessionEnd", null, {});
    },
    async runNotification(message, kind) {
      options.notify(message, kind);
      await runForEvent("Notification", null, { message, kind });
    },
  };
}

// ── DLWAY.md `## Hooks` section parser ───────────────────────────────────
//
// Recognizes:
//   ### After <tool>      -> event PostToolUse, tool = <tool>
//   ### Before <tool>     -> event PreToolUse,  tool = <tool>
//   ### On <EventName>    -> event <EventName>,  tool = "*"
// and, per bullet under a subsection:
//   - Run `<python code>`                      -> run_python
//   - Check types / Run diagnostics             -> run_diagnostic
//   - Block if ... contains `<keyword>`         -> block
//   - Warn if ... / anything else               -> notify (verbatim text;
//     honest fallback for CLI-tool references like eslint/prettier that
//     can't actually run in this browser)

const KNOWN_EVENTS: HookEvent[] = [
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "Stop",
  "SubagentStop",
  "PreCompact",
  "SessionStart",
  "SessionEnd",
  "Notification",
];

function parseBullet(line: string): HookAction {
  const text = line.replace(/^[-*]\s*/, "").trim();

  const pyMatch = text.match(/^run\s*(?:python)?:?\s*`([\s\S]+)`$/i);
  if (pyMatch) return { type: "run_python", code: pyMatch[1] };

  if (/check types|run diagnostics/i.test(text)) return { type: "run_diagnostic" };

  const blockMatch = text.match(/^block if .*?`([^`]+)`/i);
  if (blockMatch) return { type: "block", keyword: blockMatch[1], message: text };

  return { type: "notify", message: text };
}

export function parseHooksFromMarkdown(markdown: string): HookConfig[] {
  // JS regex has no `\z` end-of-string escape — `(?![\s\S])` is the standard
  // idiom for "end of string" that still works under the /m flag.
  const hooksSectionMatch = markdown.match(/^##\s+Hooks\s*$([\s\S]*?)(?=^##\s+\S|(?![\s\S]))/m);
  if (!hooksSectionMatch) return [];
  const section = hooksSectionMatch[1];

  const configs: HookConfig[] = [];
  const subsectionRe = /^###\s+(After|Before|On)\s+(.+)$/gim;
  const matches = [...section.matchAll(subsectionRe)];

  for (let i = 0; i < matches.length; i++) {
    const [, kind, target] = matches[i];
    const start = matches[i].index! + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index! : section.length;
    const body = section.slice(start, end);

    let event: HookEvent;
    let tool: string;
    if (kind.toLowerCase() === "after") {
      event = "PostToolUse";
      tool = target.trim();
    } else if (kind.toLowerCase() === "before") {
      event = "PreToolUse";
      tool = target.trim();
    } else {
      const found = KNOWN_EVENTS.find((e) => e.toLowerCase() === target.trim().toLowerCase());
      if (!found) continue;
      event = found;
      tool = "*";
    }

    for (const line of body.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("-") && !trimmed.startsWith("*")) continue;
      configs.push({ tool, event, action: parseBullet(trimmed) });
    }
  }
  return configs;
}

// ── Built-in hook templates (Phase 11.3) ─────────────────────────────────
// Only templates that can genuinely run in this environment are offered —
// see the module doc comment above for why "auto-format via black/prettier"
// isn't one of them.

const ENABLED_TEMPLATES_KEY = "studio:copilotHookTemplates";

export function getEnabledHookTemplateIds(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(ENABLED_TEMPLATES_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function setEnabledHookTemplateIds(ids: string[]): void {
  try {
    localStorage.setItem(ENABLED_TEMPLATES_KEY, JSON.stringify(ids));
  } catch {
    /* quota */
  }
  window.dispatchEvent(new CustomEvent("studio:hookTemplatesChanged"));
}

export const BUILTIN_HOOK_TEMPLATES: Array<{ id: string; label: string; make: () => HookConfig }> = [
  {
    id: "typecheck-on-edit",
    label: "Type-check after edits (TS/JS)",
    make: () => ({ tool: "edit_file", event: "PostToolUse", action: { type: "run_diagnostic" } }),
  },
  {
    id: "typecheck-on-write",
    label: "Type-check after new/overwritten files (TS/JS)",
    make: () => ({ tool: "write_file", event: "PostToolUse", action: { type: "run_diagnostic" } }),
  },
  {
    id: "security-scan-python",
    label: "Block dangerous Python patterns before execution",
    make: () => ({
      tool: "run_python",
      event: "PreToolUse",
      action: { type: "block", keyword: "os.system(", message: "Blocked: os.system() calls are not allowed by this hook." },
    }),
  },
  {
    id: "notify-file-create",
    label: "Notify when a new file is written",
    make: () => ({ tool: "write_file", event: "PostToolUse", action: { type: "notify", message: "A file was written by the agent." } }),
  },
];
