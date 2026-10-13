import { z } from "zod";
import { getStatuses, getHeadContent } from "@/lib/git-service";
import type { ToolContext } from "../types";
import { computeDiff, formatDiffForModel } from "../diff";
import { errorResult, okResult, type ToolModule } from "./tool-module";

const MAX_DIFF_OUTPUT_BYTES = 30 * 1024;

export const gitStatusTool: ToolModule = {
  definition: {
    name: "git_status",
    description: "Show which workspace files are modified, staged, added, or deleted relative to the last commit.",
    input_schema: { type: "object", properties: {} },
  },
  async execute() {
    let statuses;
    try {
      statuses = await getStatuses();
    } catch (err) {
      return errorResult(`git_status failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (statuses.length === 0) return okResult("Working tree clean, no changes.");
    const lines = statuses.map((s) => `${s.status}${s.staged ? " (staged)" : ""}${s.partiallyStaged ? " +unstaged" : ""}  ${s.path}`);
    return okResult(lines.join("\n"));
  },
};

const gitDiffSchema = z.object({ path: z.string().optional() });

export const gitDiffTool: ToolModule = {
  definition: {
    name: "git_diff",
    description: "Show a unified diff of uncommitted changes for a path, or the whole tree if no path is given.",
    input_schema: {
      type: "object",
      properties: { path: { type: "string", description: "Workspace-relative path; omit for all changed files." } },
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = gitDiffSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);

    const files = ctx.getFiles();
    const paths = parsed.data.path
      ? [parsed.data.path]
      : (await getStatuses().catch(() => [])).map((s) => s.path);

    if (paths.length === 0) return okResult("No changes to diff.");

    let output = "";
    for (const path of paths) {
      const head = (await getHeadContent(path).catch(() => null)) ?? "";
      const current = files[path] ?? "";
      if (head === current) continue;
      const hunks = computeDiff(head, current);
      const section = `--- a/${path}\n+++ b/${path}\n${formatDiffForModel(hunks)}\n`;
      if (output.length + section.length > MAX_DIFF_OUTPUT_BYTES) {
        output += "\n[diff truncated, narrow to a single path for the rest]";
        break;
      }
      output += section;
    }
    return okResult(output.trim() || "No differences from HEAD.");
  },
};
