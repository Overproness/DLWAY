import type { ToolClass, ToolContext, ToolDefinition, ToolExecutionResult } from "../types";
import { errorResult } from "./tool-module";
import { aiOffReason } from "@/lib/ai/switches";
import { getActiveProjectId } from "@/lib/project-store";
import { getAiPolicySnapshot } from "@/lib/ai/policy-state";
import { readFileTool, writeFileTool, editFileTool, multiEditFileTool, listFilesTool } from "./fs";
import { globTool, grepTool } from "./search";
import { runPythonTool } from "./python";
import { webFetchTool, webSearchTool } from "./web";
import { gitStatusTool, gitDiffTool } from "./git";
import { openInEditorTool, getDiagnosticsTool } from "./editor";
import { todoWriteTool, todoReadTool } from "./todo";
import { exitPlanTool } from "./plan";
import { taskTool } from "./task";
import { notebookReadTool, notebookEditTool } from "./notebook";
import {
  pipelinesListTool,
  pipelinesGetTool,
  pipelinesRunSummaryTool,
  pipelinesOperationsTool,
  pipelinesAssetsTool,
  pipelinesSaveDraftTool,
  pipelinesRunTool,
} from "./pipelines";
import { deploymentsListTool, deploymentsGetTool, deploymentsCreateTool, deploymentsCheckTool, deploymentsPublishTool } from "./deployments";
import type { ToolModule } from "./tool-module";

export const TOOL_CLASSIFICATION: Record<string, ToolClass> = {
  read_file: "read_only",
  list_files: "read_only",
  glob: "read_only",
  grep: "read_only",
  git_status: "read_only",
  git_diff: "read_only",
  get_diagnostics: "read_only",
  open_in_editor: "read_only",
  web_fetch: "read_only",
  web_search: "read_only",
  todo_read: "read_only",
  notebook_read: "read_only",
  exit_plan: "read_only",
  pipelines_list: "read_only",
  pipelines_get: "read_only",
  pipelines_run_summary: "read_only",
  pipelines_operations: "read_only",
  pipelines_assets: "read_only",
  deployments_list: "read_only",
  deployments_get: "read_only",
  // Builds and checks in memory: it sends nothing anywhere and keeps nothing.
  deployments_check: "read_only",
  todo_write: "state_mutating",
  write_file: "file_mutating",
  edit_file: "file_mutating",
  multi_edit_file: "file_mutating",
  notebook_edit: "file_mutating",
  // Saves a draft in the project (never publishes or runs), so it asks like any other edit.
  pipelines_save_draft: "file_mutating",
  // Makes a record in the project (no build, nothing sent), so it asks like any other edit.
  deployments_create: "file_mutating",
  // Starts real work that writes outputs, so it asks like code execution does.
  pipelines_run: "execution",
  // Sends a build to another service (Hugging Face, GitHub, a folder): it asks like code execution does.
  deployments_publish: "execution",
  run_python: "execution",
  task: "spawning",
};

const ALL_TOOLS: Record<string, ToolModule> = {
  read_file: readFileTool,
  write_file: writeFileTool,
  edit_file: editFileTool,
  multi_edit_file: multiEditFileTool,
  list_files: listFilesTool,
  glob: globTool,
  grep: grepTool,
  run_python: runPythonTool,
  web_fetch: webFetchTool,
  web_search: webSearchTool,
  git_status: gitStatusTool,
  git_diff: gitDiffTool,
  open_in_editor: openInEditorTool,
  get_diagnostics: getDiagnosticsTool,
  todo_write: todoWriteTool,
  todo_read: todoReadTool,
  exit_plan: exitPlanTool,
  task: taskTool,
  notebook_read: notebookReadTool,
  notebook_edit: notebookEditTool,
  pipelines_list: pipelinesListTool,
  pipelines_get: pipelinesGetTool,
  pipelines_run_summary: pipelinesRunSummaryTool,
  pipelines_operations: pipelinesOperationsTool,
  pipelines_assets: pipelinesAssetsTool,
  pipelines_save_draft: pipelinesSaveDraftTool,
  pipelines_run: pipelinesRunTool,
  deployments_list: deploymentsListTool,
  deployments_get: deploymentsGetTool,
  deployments_create: deploymentsCreateTool,
  deployments_check: deploymentsCheckTool,
  deployments_publish: deploymentsPublishTool,
};

export interface ToolAvailability {
  pythonAvailable: boolean;
  gitAvailable: boolean;
  /** Phase 4B: when true, only read-only tools + exit_plan are exposed to the model. */
  planMode?: boolean;
  /** Phase 9: whether the `task` tool (subagent spawning) is offered. Off for subagents themselves (no nesting). */
  subagentEnabled?: boolean;
  /** Phase 13: whether notebook_read/notebook_edit are offered. */
  notebookAvailable?: boolean;
  /** Phase 9.6: named-persona tool-subset restriction. Undefined = no restriction. */
  allowedTools?: string[];
  /** Phase 10: dynamically-discovered MCP tool definitions, appended after built-ins. */
  mcpTools?: ToolDefinition[];
}

export function getToolDefinitions(opts: ToolAvailability): ToolDefinition[] {
  const defs: ToolDefinition[] = [];
  for (const [name, mod] of Object.entries(ALL_TOOLS)) {
    if (name === "exit_plan") {
      if (opts.planMode) defs.push(mod.definition);
      continue;
    }
    if (opts.planMode && TOOL_CLASSIFICATION[name] !== "read_only") continue;
    if (name === "run_python" && !opts.pythonAvailable) continue;
    if ((name === "git_status" || name === "git_diff") && !opts.gitAvailable) continue;
    if (name === "task" && !opts.subagentEnabled) continue;
    if ((name === "notebook_read" || name === "notebook_edit") && !opts.notebookAvailable) continue;
    if (opts.allowedTools && !opts.allowedTools.includes(name)) continue;
    defs.push(mod.definition);
  }
  if (!opts.planMode) defs.push(...(opts.mcpTools ?? []));
  return defs;
}

export async function executeTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolExecutionResult> {
  ctx.abortSignal.throwIfAborted();
  const disabled = aiOffReason("copilot", getActiveProjectId());
  if (disabled) return errorResult(disabled);
  const policy = getAiPolicySnapshot();
  if (policy && policy.mode !== "normal" && (name.startsWith("mcp_") || ["run_python", "task", "web_search", "web_fetch", "deployments_publish"].includes(name))) return errorResult("Industry policy blocks this tool. Use approved internal execution services.");
  if (name.startsWith("mcp_")) {
    if (!ctx.mcpTools) return errorResult(`MCP tool "${name}" called but no MCP servers are connected.`);
    return ctx.mcpTools.executeTool(name, input);
  }
  const mod = ALL_TOOLS[name];
  if (!mod) return errorResult(`Unknown tool: ${name}`);
  return mod.execute(input, ctx);
}
