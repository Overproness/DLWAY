import { z } from "zod";
import { getMonacoInstance } from "@/lib/workspace-store";
import type { ToolContext } from "../types";
import { errorResult, okResult, type ToolModule } from "./tool-module";
import { normalizeWorkspacePath } from "./util";

const openInEditorSchema = z.object({ path: z.string().min(1), line: z.number().int().min(1).optional() });

export const openInEditorTool: ToolModule = {
  definition: {
    name: "open_in_editor",
    description: "Open a workspace file in the editor tab so the user can watch along.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        line: { type: "number", description: "1-based line to reveal, if supported." },
      },
      required: ["path"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = openInEditorSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const path = normalizeWorkspacePath(parsed.data.path);
    if (ctx.getFiles()[path] === undefined) return errorResult(`File not found: ${path}`);
    ctx.openFile(path);
    return okResult(`Opened ${path}.`);
  },
};

const MARKER_SEVERITY: Record<number, string> = { 1: "hint", 2: "info", 4: "warning", 8: "error" };

const getDiagnosticsSchema = z.object({ path: z.string().min(1) });

export const getDiagnosticsTool: ToolModule = {
  definition: {
    name: "get_diagnostics",
    description:
      "Read editor diagnostics (type errors, lint markers) for a file. Only covers files currently open in the editor.",
    input_schema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  async execute(rawInput) {
    const parsed = getDiagnosticsSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const path = normalizeWorkspacePath(parsed.data.path);

    const monaco = getMonacoInstance();
    if (!monaco) return errorResult("Editor is not ready yet.");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allMarkers: any[] = monaco.editor.getModelMarkers({});
    const matching = allMarkers.filter((m) => {
      const resourcePath = String(m.resource?.path ?? m.resource?.toString?.() ?? "");
      return resourcePath.endsWith(path) || resourcePath.includes(path);
    });

    if (matching.length === 0) {
      return okResult(
        `No diagnostics found for ${path}. Note: diagnostics are only available while a file is open in the editor.`,
      );
    }

    const lines = matching.map(
      (m) => `${MARKER_SEVERITY[m.severity] ?? m.severity} ${path}:${m.startLineNumber} ${m.message}`,
    );
    return okResult(lines.join("\n"));
  },
};
