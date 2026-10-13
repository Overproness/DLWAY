import type { SlashCommand, SlashCommandContext, SlashCommandResult } from "./types";
import { discoverCustomCommands, renderCustomCommand } from "./custom-commands";
import { discoverCustomAgents } from "./custom-agents";
import { ANTHROPIC_MODELS } from "./models";
import { getMonthlyUsageUsd } from "./usage";

function display(content: string): SlashCommandResult {
  return { type: "display", content };
}
function systemAction(message: string): SlashCommandResult {
  return { type: "system_action", message };
}
function agentPrompt(prompt: string): SlashCommandResult {
  return { type: "agent_prompt", prompt };
}
function uiAction(action: () => void): SlashCommandResult {
  return { type: "ui_action", action };
}

export const BUILTIN_COMMANDS: SlashCommand[] = [
  {
    name: "help",
    aliases: ["?"],
    description: "Show all available commands",
    execute: async (_args, ctx) => display(formatHelp(ctx)),
  },
  {
    name: "clear",
    aliases: [],
    description: "Clear conversation history, start fresh",
    execute: async (_args, ctx) => {
      ctx.clearSession();
      return systemAction("Cleared conversation.");
    },
  },
  {
    name: "new",
    aliases: [],
    description: "Start a new chat session",
    execute: async (_args, ctx) => {
      ctx.clearSession();
      return systemAction("Started a new chat.");
    },
  },
  {
    name: "compact",
    aliases: ["c"],
    description: "Compact/summarize the context window",
    args: "[instructions]",
    execute: async (args, ctx) => {
      await ctx.triggerCompaction(args.trim() || undefined);
      return systemAction("Context compacted.");
    },
  },
  {
    name: "cost",
    aliases: [],
    description: "Show detailed token usage and cost breakdown",
    execute: async (_args, ctx) => {
      const daily = ctx.getCurrentUsage();
      const monthly = getMonthlyUsageUsd();
      return display(
        [
          `Today: ${daily.turns} turns, ${daily.apiRequests} API requests`,
          `Tokens: ${daily.inputTokens.toLocaleString()} in / ${daily.outputTokens.toLocaleString()} out (${daily.cacheReadTokens.toLocaleString()} cached)`,
          `Cost today: $${daily.estimatedCostUsd.toFixed(4)}`,
          `Cost this month: $${monthly.toFixed(2)}`,
        ].join("\n"),
      );
    },
  },
  {
    name: "model",
    aliases: ["m"],
    description: "Switch model mid-conversation",
    args: "[model_name]",
    execute: async (args, ctx) => {
      const name = args.trim();
      if (!name) {
        const list = ANTHROPIC_MODELS.map((m) => `- ${m.id}${m.id === ctx.session?.model ? " (current)" : ""}: ${m.label}`).join("\n");
        return display(`Current model: ${ctx.session?.model ?? "(unset)"}\n\nAvailable:\n${list}`);
      }
      ctx.updateModel(name);
      return systemAction(`Switched model to ${name}.`);
    },
  },
  {
    name: "init",
    aliases: [],
    description: "Generate a DLWAY.md project memory file",
    execute: async () =>
      agentPrompt(
        "Create a DLWAY.md file at the project root summarizing this project's structure, conventions, build/run commands, and key files, so future agent sessions have useful context. Read the file tree first with list_files/glob.",
      ),
  },
  {
    name: "review",
    aliases: [],
    description: "Review code changes (vs git HEAD)",
    args: "[path]",
    execute: async (args) =>
      agentPrompt(
        `Review the changes in ${args.trim() || "all modified files (use git_diff)"} and flag correctness issues, risky patterns, and simplification opportunities.`,
      ),
  },
  {
    name: "status",
    aliases: [],
    description: "Show session status: turns, tokens, model, duration",
    execute: async (_args, ctx) => {
      if (!ctx.session) return display("No active session.");
      const s = ctx.session;
      return display(
        [
          `Session "${s.title}"`,
          `Model: ${s.model}`,
          `Turns: ${s.turns.length}`,
          `Tokens: ${s.usage.inputTokens.toLocaleString()} in / ${s.usage.outputTokens.toLocaleString()} out`,
          `Started: ${new Date(s.createdAt).toLocaleString()}`,
        ].join("\n"),
      );
    },
  },
  {
    name: "memory",
    aliases: [],
    description: "View DLWAY.md project memory (creates one if missing)",
    execute: async (_args, ctx) => {
      const content = ctx.getFiles()["DLWAY.md"];
      if (content) return display(content);
      return agentPrompt("Create a DLWAY.md file at the project root (see /init for what to include).");
    },
  },
  {
    name: "permissions",
    aliases: [],
    description: "Show current permission mode and session allowlist",
    execute: async (_args, ctx) => {
      const allow = ctx.sessionAllowlist?.length ? ctx.sessionAllowlist.join(", ") : "(none)";
      return display(`Permission mode: ${ctx.permissionMode ?? "ask"}\nAlways-allowed this session: ${allow}`);
    },
  },
  {
    name: "resume",
    aliases: [],
    description: "Resume a previous session",
    args: "[session_id]",
    execute: async () => display("Session resume isn't wired into the UI in this build, sessions aren't persisted across reloads yet."),
  },
  {
    name: "todo",
    aliases: [],
    description: "Show the current task list",
    execute: async (_args, ctx) => {
      const todos = ctx.todos ?? [];
      if (todos.length === 0) return display("No todos yet.");
      return display(todos.map((t) => `[${t.status}] ${t.content}`).join("\n"));
    },
  },
  {
    name: "undo",
    aliases: [],
    description: "Revert the last turn's changes",
    execute: async (_args, ctx) => {
      if (!ctx.revertLastTurn) return display("Nothing to undo.");
      ctx.revertLastTurn();
      return systemAction("Reverted the last turn's changes.");
    },
  },
  {
    name: "settings",
    aliases: [],
    description: "Open the Settings panel",
    execute: async (_args, ctx) => (ctx.openSettings ? uiAction(ctx.openSettings) : display("Settings isn't reachable from here.")),
  },
  {
    name: "fix",
    aliases: [],
    description: "Fix errors in the active file",
    execute: async (_args, ctx) => agentPrompt(`Fix the errors/diagnostics in ${ctx.activeFile ?? "the active file"}.`),
  },
  {
    name: "explain",
    aliases: [],
    description: "Explain the active file",
    execute: async (_args, ctx) => agentPrompt(`Explain ${ctx.activeFile ?? "the active file"}.`),
  },
  {
    name: "test",
    aliases: [],
    description: "Generate tests for the active file",
    execute: async (_args, ctx) => agentPrompt(`Write tests for ${ctx.activeFile ?? "the active file"}.`),
  },
  {
    name: "doc",
    aliases: [],
    description: "Add documentation to the active file",
    execute: async (_args, ctx) => agentPrompt(`Add comprehensive docstrings/comments to ${ctx.activeFile ?? "the active file"}.`),
  },
  {
    name: "export",
    aliases: [],
    description: "Export the current session transcript",
    args: "[format]",
    execute: async (args, ctx) => {
      const format = args.trim().toLowerCase() === "json" ? "json" : "markdown";
      if (!ctx.exportSession) return display("Export isn't available here.");
      ctx.exportSession(format);
      return systemAction(`Exporting session as ${format}...`);
    },
  },
  {
    name: "agents",
    aliases: [],
    description: "List custom subagent personas",
    execute: async (_args, ctx) => {
      const personas = discoverCustomAgents(ctx.getFiles());
      if (personas.length === 0) return display("No custom personas found in .dlway/agents/*.md.");
      return display(
        personas
          .map((p) => `- ${p.name}: ${p.description || "(no description)"}${p.tools.length ? ` [tools: ${p.tools.join(", ")}]` : ""}`)
          .join("\n"),
      );
    },
  },
  {
    name: "plan",
    aliases: [],
    description: "Toggle Plan Mode for the next message",
    execute: async (_args, ctx) => (ctx.togglePlanMode ? uiAction(ctx.togglePlanMode) : display("Plan mode toggle isn't available here.")),
  },
];

function formatHelp(ctx: SlashCommandContext): string {
  const custom = discoverCustomCommands(ctx.getFiles());
  const builtins = BUILTIN_COMMANDS.map((c) => `/${c.name}${c.args ? ` ${c.args}` : ""}: ${c.description}`).join("\n");
  const customList =
    custom.length > 0 ? `\n\nCustom commands (.dlway/commands/):\n${custom.map((c) => `/${c.name}: ${c.description || "(no description)"}`).join("\n")}` : "";
  return `${builtins}${customList}`;
}

export function getAllCommands(files: Record<string, string>): SlashCommand[] {
  const custom = discoverCustomCommands(files);
  const customCommands: SlashCommand[] = custom
    .filter((c) => !BUILTIN_COMMANDS.some((b) => b.name === c.name))
    .map((c) => ({
      name: c.name,
      aliases: [],
      description: c.description || `Custom command from ${c.path}`,
      args: c.argumentHint,
      execute: async (args: string) => ({ type: "agent_prompt" as const, prompt: renderCustomCommand(c, args) }),
    }));
  return [...BUILTIN_COMMANDS, ...customCommands];
}

export function findCommand(files: Record<string, string>, name: string): SlashCommand | undefined {
  const lower = name.toLowerCase();
  return getAllCommands(files).find((c) => c.name === lower || c.aliases.includes(lower));
}

export interface ParsedSlashInput {
  name: string;
  args: string;
}

export function parseSlashInput(input: string): ParsedSlashInput | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return null;
  const spaceIdx = trimmed.indexOf(" ");
  const name = (spaceIdx === -1 ? trimmed.slice(1) : trimmed.slice(1, spaceIdx)).toLowerCase();
  const args = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();
  return { name, args };
}
