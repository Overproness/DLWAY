import { z } from "zod";
import type { ToolContext } from "../types";
import { computeDiff } from "../diff";
import { errorResult, okResult, type ToolModule } from "./tool-module";
import {
  catNumberedLines,
  isSafePath,
  MAX_READ_LINES,
  normalizeWorkspacePath,
  suggestSimilarPaths,
} from "./util";

function resolvePathOrError(rawPath: string): { ok: true; path: string } | { ok: false; error: string } {
  const path = normalizeWorkspacePath(rawPath);
  if (!path || !isSafePath(path)) {
    return { ok: false, error: `Invalid path: "${rawPath}"` };
  }
  return { ok: true, path };
}

function notFoundMessage(path: string, files: Record<string, string>): string {
  const suggestions = suggestSimilarPaths(path, Object.keys(files));
  const hint = suggestions.length > 0 ? ` Close matches: ${suggestions.join(", ")}` : "";
  return `File not found: ${path}. Use list_files or glob to see available files.${hint}`;
}

function diffLineCounts(diff: ReturnType<typeof computeDiff>): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const hunk of diff) {
    for (const line of hunk.lines) {
      if (line.type === "add") added++;
      else if (line.type === "remove") removed++;
    }
  }
  return { added, removed };
}

// ── read_file ────────────────────────────────────────────────────────────

const readFileSchema = z.object({
  path: z.string().min(1),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(MAX_READ_LINES).optional(),
});

export const readFileTool: ToolModule = {
  definition: {
    name: "read_file",
    description:
      "Read a workspace file, numbered like `cat -n`. Use offset/limit to page through large files.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Workspace-relative file path." },
        offset: { type: "number", description: "0-based line number to start from." },
        limit: { type: "number", description: `Max lines to return (default ${MAX_READ_LINES}).` },
      },
      required: ["path"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = readFileSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const resolved = resolvePathOrError(parsed.data.path);
    if (!resolved.ok) return errorResult(resolved.error);

    const files = ctx.getFiles();
    const content = files[resolved.path];
    if (content === undefined) return errorResult(notFoundMessage(resolved.path, files));

    ctx.turnReadPaths.add(resolved.path);
    const { text, truncated, totalLines } = catNumberedLines(
      content,
      parsed.data.offset ?? 0,
      parsed.data.limit ?? MAX_READ_LINES,
    );
    const notice = truncated
      ? `\n\n[File has ${totalLines} lines; showing a slice. Re-read with a larger offset to continue.]`
      : "";
    return okResult(text + notice);
  },
};

// ── write_file ───────────────────────────────────────────────────────────

const writeFileSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
});

export const writeFileTool: ToolModule = {
  definition: {
    name: "write_file",
    description:
      "Create a new file or overwrite an existing one with the given content. Existing files must be read first.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Workspace-relative file path." },
        content: { type: "string", description: "Full file content." },
      },
      required: ["path", "content"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = writeFileSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const resolved = resolvePathOrError(parsed.data.path);
    if (!resolved.ok) return errorResult(resolved.error);

    const files = ctx.getFiles();
    const existing = files[resolved.path];
    if (existing !== undefined && !ctx.turnReadPaths.has(resolved.path)) {
      return errorResult(`Read the file before overwriting it: ${resolved.path}`);
    }

    const diff = computeDiff(existing ?? "", parsed.data.content);
    const { added, removed } = diffLineCounts(diff);
    const summary =
      existing === undefined
        ? `Create ${resolved.path} (+${parsed.data.content.split("\n").length} lines)`
        : `Overwrite ${resolved.path} (+${added} -${removed})`;

    const decision = await ctx.requestPermission({ tool: "write_file", summary, detail: diff });
    if (!decision.allow) {
      return errorResult(`The user declined this action.${decision.reason ? ` Reason: ${decision.reason}` : ""}`);
    }

    await ctx.applyChanges({ [resolved.path]: parsed.data.content });
    return okResult(`Wrote ${new TextEncoder().encode(parsed.data.content).length} bytes to ${resolved.path}`);
  },
};

// ── edit_file ────────────────────────────────────────────────────────────

const editFileSchema = z.object({
  path: z.string().min(1),
  old_string: z.string().min(1),
  new_string: z.string(),
  replace_all: z.boolean().optional(),
});

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = 0;
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count++;
    idx += needle.length;
  }
  return count;
}

function replaceOccurrences(haystack: string, needle: string, replacement: string, all: boolean): string {
  if (!all) {
    const idx = haystack.indexOf(needle);
    return haystack.slice(0, idx) + replacement + haystack.slice(idx + needle.length);
  }
  return haystack.split(needle).join(replacement);
}

function contextSnippet(content: string, around: string, contextLines = 4): string {
  const idx = content.indexOf(around);
  if (idx === -1) return content.slice(0, 200);
  const before = content.slice(0, idx).split("\n");
  const startLine = Math.max(0, before.length - 1 - contextLines);
  const lines = content.split("\n");
  const centerLine = before.length - 1;
  const endLine = Math.min(lines.length - 1, centerLine + around.split("\n").length - 1 + contextLines);
  return lines
    .slice(startLine, endLine + 1)
    .map((l, i) => `${String(startLine + i + 1).padStart(6)}\t${l}`)
    .join("\n");
}

export const editFileTool: ToolModule = {
  definition: {
    name: "edit_file",
    description:
      "Replace an exact string in a file with another. The file must have been read this turn. Fails if old_string isn't found or (without replace_all) appears more than once.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        old_string: { type: "string", description: "Exact text to replace (whitespace-sensitive)." },
        new_string: { type: "string", description: "Replacement text." },
        replace_all: { type: "boolean", description: "Replace every occurrence instead of requiring exactly one." },
      },
      required: ["path", "old_string", "new_string"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = editFileSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const { path: rawPath, old_string, new_string, replace_all } = parsed.data;
    const resolved = resolvePathOrError(rawPath);
    if (!resolved.ok) return errorResult(resolved.error);

    const files = ctx.getFiles();
    const content = files[resolved.path];
    if (content === undefined) return errorResult(notFoundMessage(resolved.path, files));
    if (!ctx.turnReadPaths.has(resolved.path)) {
      return errorResult(`Read the file before editing it: ${resolved.path}`);
    }
    if (old_string === new_string) return errorResult("old_string and new_string are identical. Nothing to change.");

    const count = countOccurrences(content, old_string);
    if (count === 0) {
      return errorResult("old_string not found. Make sure whitespace and indentation match exactly.");
    }
    if (count > 1 && !replace_all) {
      return errorResult(`old_string appears ${count} times; provide more surrounding context or set replace_all.`);
    }

    const newContent = replaceOccurrences(content, old_string, new_string, Boolean(replace_all));
    const diff = computeDiff(content, newContent);
    const { added, removed } = diffLineCounts(diff);
    const decision = await ctx.requestPermission({
      tool: "edit_file",
      summary: `Edit ${resolved.path} (+${added} -${removed})`,
      detail: diff,
    });
    if (!decision.allow) {
      return errorResult(`The user declined this action.${decision.reason ? ` Reason: ${decision.reason}` : ""}`);
    }

    await ctx.applyChanges({ [resolved.path]: newContent });
    return okResult(contextSnippet(newContent, new_string));
  },
};

// ── multi_edit_file ──────────────────────────────────────────────────────

const multiEditSchema = z.object({
  path: z.string().min(1),
  edits: z
    .array(z.object({ old_string: z.string().min(1), new_string: z.string() }))
    .min(1),
});

export const multiEditFileTool: ToolModule = {
  definition: {
    name: "multi_edit_file",
    description:
      "Apply multiple exact-string edits to one file in a single call, in order. The whole batch is rejected if any edit fails.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        edits: {
          type: "array",
          items: {
            type: "object",
            properties: {
              old_string: { type: "string" },
              new_string: { type: "string" },
            },
            required: ["old_string", "new_string"],
          },
        },
      },
      required: ["path", "edits"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = multiEditSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const resolved = resolvePathOrError(parsed.data.path);
    if (!resolved.ok) return errorResult(resolved.error);

    const files = ctx.getFiles();
    const original = files[resolved.path];
    if (original === undefined) return errorResult(notFoundMessage(resolved.path, files));
    if (!ctx.turnReadPaths.has(resolved.path)) {
      return errorResult(`Read the file before editing it: ${resolved.path}`);
    }

    let working = original;
    for (let i = 0; i < parsed.data.edits.length; i++) {
      const { old_string, new_string } = parsed.data.edits[i];
      if (old_string === new_string) {
        return errorResult(`Edit ${i + 1} failed: old_string and new_string are identical.`);
      }
      const count = countOccurrences(working, old_string);
      if (count === 0) {
        return errorResult(`Edit ${i + 1} failed: old_string not found (whitespace/indentation must match exactly).`);
      }
      if (count > 1) {
        return errorResult(`Edit ${i + 1} failed: old_string appears ${count} times; make it more specific.`);
      }
      working = replaceOccurrences(working, old_string, new_string, false);
    }

    const diff = computeDiff(original, working);
    const { added, removed } = diffLineCounts(diff);
    const decision = await ctx.requestPermission({
      tool: "multi_edit_file",
      summary: `${parsed.data.edits.length} edits to ${resolved.path} (+${added} -${removed})`,
      detail: diff,
    });
    if (!decision.allow) {
      return errorResult(`The user declined this action.${decision.reason ? ` Reason: ${decision.reason}` : ""}`);
    }

    await ctx.applyChanges({ [resolved.path]: working });
    const summaries = parsed.data.edits.map((e, i) => `${i + 1}. ${contextSnippet(working, e.new_string, 2)}`);
    return okResult(`Applied ${parsed.data.edits.length} edits to ${resolved.path}:\n\n${summaries.join("\n\n")}`);
  },
};

// ── list_files ───────────────────────────────────────────────────────────

const listFilesSchema = z.object({ dir: z.string().optional() });

export const listFilesTool: ToolModule = {
  definition: {
    name: "list_files",
    description: "List immediate files and subdirectories under a workspace directory (default: root).",
    input_schema: {
      type: "object",
      properties: { dir: { type: "string", description: "Workspace-relative directory (default root)." } },
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = listFilesSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const dir = normalizeWorkspacePath(parsed.data.dir ?? "");
    const prefix = dir ? `${dir}/` : "";

    const files = ctx.getFiles();
    const directFiles: string[] = [];
    const subdirCounts = new Map<string, number>();

    for (const path of Object.keys(files)) {
      if (prefix && !path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (!rest) continue;
      const slashIdx = rest.indexOf("/");
      if (slashIdx === -1) {
        directFiles.push(rest);
      } else {
        const subdir = rest.slice(0, slashIdx);
        subdirCounts.set(subdir, (subdirCounts.get(subdir) ?? 0) + 1);
      }
    }

    if (directFiles.length === 0 && subdirCounts.size === 0) {
      return errorResult(`No files found under "${dir || "."}". Use glob to search more broadly.`);
    }

    const lines: string[] = [];
    for (const [subdir, count] of [...subdirCounts.entries()].sort()) {
      lines.push(`${subdir}/ (${count} file${count === 1 ? "" : "s"})`);
    }
    for (const file of directFiles.sort()) lines.push(file);
    return okResult(lines.join("\n"));
  },
};
