import { z } from "zod";
import picomatch from "picomatch";
import type { ToolContext } from "../types";
import { errorResult, okResult, type ToolModule } from "./tool-module";

const MAX_GLOB_RESULTS = 200;
const MAX_GREP_MATCHES = 100;
const MAX_GREP_OUTPUT_BYTES = 20 * 1024;
const MAX_GREP_FILE_BYTES = 1024 * 1024;

function looksBinary(content: string): boolean {
  return content.includes("\0");
}

// ── glob ─────────────────────────────────────────────────────────────────

const globSchema = z.object({ pattern: z.string().min(1) });

export const globTool: ToolModule = {
  definition: {
    name: "glob",
    description: "Find workspace file paths matching a glob pattern (e.g. `src/**/*.py`).",
    input_schema: {
      type: "object",
      properties: { pattern: { type: "string" } },
      required: ["pattern"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = globSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);

    let isMatch: (path: string) => boolean;
    try {
      isMatch = picomatch(parsed.data.pattern);
    } catch (err) {
      return errorResult(`Invalid glob pattern: ${err instanceof Error ? err.message : String(err)}`);
    }

    const files = ctx.getFiles();
    const matches = Object.keys(files).filter((path) => isMatch(path));
    if (matches.length === 0) return errorResult(`No files match pattern "${parsed.data.pattern}".`);

    matches.sort();
    const truncated = matches.length > MAX_GLOB_RESULTS;
    const shown = matches.slice(0, MAX_GLOB_RESULTS);
    const notice = truncated
      ? `\n\n[${matches.length} matches; showing first ${MAX_GLOB_RESULTS}. Narrow your pattern for the rest.]`
      : "";
    return okResult(shown.join("\n") + notice);
  },
};

// ── grep ─────────────────────────────────────────────────────────────────

const grepSchema = z.object({
  pattern: z.string().min(1),
  glob: z.string().optional(),
  case_insensitive: z.boolean().optional(),
  context_lines: z.number().int().min(0).max(10).optional(),
  max_results: z.number().int().min(1).max(MAX_GREP_MATCHES).optional(),
});

export const grepTool: ToolModule = {
  definition: {
    name: "grep",
    description: "Search workspace file contents with a regular expression. Optionally filter by glob.",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "JavaScript regular expression source." },
        glob: { type: "string", description: "Optional glob to restrict which files are searched." },
        case_insensitive: { type: "boolean" },
        context_lines: { type: "number", description: "Lines of context around each match (0-10)." },
        max_results: { type: "number", description: `Max matches to return (default ${MAX_GREP_MATCHES}).` },
      },
      required: ["pattern"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = grepSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const { pattern, glob, case_insensitive, context_lines = 0 } = parsed.data;
    const maxResults = parsed.data.max_results ?? MAX_GREP_MATCHES;

    let regex: RegExp;
    try {
      regex = new RegExp(pattern, case_insensitive ? "i" : "");
    } catch (err) {
      return errorResult(`Invalid regular expression: ${err instanceof Error ? err.message : String(err)}`);
    }

    let isMatch: ((path: string) => boolean) | null = null;
    if (glob) {
      try {
        isMatch = picomatch(glob);
      } catch (err) {
        return errorResult(`Invalid glob pattern: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const files = ctx.getFiles();
    const results: string[] = [];
    let matchCount = 0;
    let outputBytes = 0;
    let truncated = false;

    outer: for (const path of Object.keys(files).sort()) {
      if (isMatch && !isMatch(path)) continue;
      const content = files[path];
      if (content.length > MAX_GREP_FILE_BYTES || looksBinary(content)) continue;

      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (!regex.test(lines[i])) continue;
        regex.lastIndex = 0;
        matchCount++;
        if (matchCount > maxResults) {
          truncated = true;
          break outer;
        }
        const start = Math.max(0, i - context_lines);
        const end = Math.min(lines.length - 1, i + context_lines);
        for (let j = start; j <= end; j++) {
          const marker = j === i ? ":" : "-";
          const entry = `${path}${marker}${j + 1}${marker} ${lines[j]}`;
          outputBytes += entry.length;
          results.push(entry);
        }
        if (context_lines > 0 && end < lines.length - 1) results.push("--");
        if (outputBytes > MAX_GREP_OUTPUT_BYTES) {
          truncated = true;
          break outer;
        }
      }
    }

    if (results.length === 0) return errorResult(`No matches for /${pattern}/.`);
    const notice = truncated ? "\n\n[results truncated, narrow your pattern]" : "";
    return okResult(results.join("\n") + notice);
  },
};
