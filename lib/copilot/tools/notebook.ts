import { z } from "zod";
import type { ToolContext } from "../types";
import { errorResult, okResult, type ToolModule } from "./tool-module";

// Bridges to a notebook runner via the same request/response custom-event
// pattern workspace-store.ts already uses for saved models
// (studio:requestSavedModels / a "state" event back). NOTE: as of this
// writing there is no NotebookRunner component in this codebase — the plan
// this was built from assumed one already existed. These tools are wired
// and ready, but will time out with a clear error until a notebook runner
// actually listens for `studio:notebookRead` / `studio:notebookEdit` and
// replies on `studio:notebookState`.

export interface NotebookCellSnapshot {
  index: number;
  type: "code" | "markdown";
  source: string;
  output?: string;
}

const BRIDGE_TIMEOUT_MS = 3000;

function requestNotebookState(
  eventName: "studio:notebookRead" | "studio:notebookEdit",
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  detail: any,
): Promise<NotebookCellSnapshot[] | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(finish.bind(null, null), BRIDGE_TIMEOUT_MS);

    function finish(cells: NotebookCellSnapshot[] | null) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener("studio:notebookState", handler);
      resolve(cells);
    }

    function handler(e: Event) {
      const d = (e as CustomEvent).detail;
      finish(Array.isArray(d?.cells) ? d.cells : null);
    }

    window.addEventListener("studio:notebookState", handler);
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  });
}

function formatCells(cells: NotebookCellSnapshot[]): string {
  if (cells.length === 0) return "(empty notebook)";
  return cells
    .map((c) => `[${c.index}] ${c.type}\n${c.source}${c.output ? `\n--- output ---\n${c.output}` : ""}`)
    .join("\n\n");
}

const NO_RUNNER_MESSAGE =
  "No notebook runner responded. This workspace doesn't have an active notebook open (or notebook support isn't wired up yet).";

const notebookReadSchema = z.object({ path: z.string().optional() });

export const notebookReadTool: ToolModule = {
  definition: {
    name: "notebook_read",
    description: "Read the cells (and last outputs) of the active notebook.",
    input_schema: {
      type: "object",
      properties: { path: { type: "string", description: "Optional notebook path; defaults to the active one." } },
    },
  },
  async execute(rawInput) {
    const parsed = notebookReadSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    const cells = await requestNotebookState("studio:notebookRead", { path: parsed.data.path });
    if (!cells) return errorResult(NO_RUNNER_MESSAGE);
    return okResult(formatCells(cells));
  },
};

const notebookCellEditSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), index: z.number().int().min(0), type: z.enum(["code", "markdown"]), source: z.string().min(1) }),
  z.object({ action: z.literal("edit"), index: z.number().int().min(0), source: z.string().min(1) }),
  z.object({ action: z.literal("delete"), index: z.number().int().min(0) }),
  z.object({ action: z.literal("execute"), index: z.number().int().min(0) }),
  z.object({ action: z.literal("move"), from: z.number().int().min(0), to: z.number().int().min(0) }),
]);

const notebookEditSchema = z.object({ edits: z.array(notebookCellEditSchema).min(1), path: z.string().optional() });

export const notebookEditTool: ToolModule = {
  definition: {
    name: "notebook_edit",
    description: "Add, edit, delete, move, or execute cells in the active notebook, in order.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Optional notebook path; defaults to the active one." },
        edits: {
          type: "array",
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: ["add", "edit", "delete", "execute", "move"] },
              index: { type: "number" },
              type: { type: "string", enum: ["code", "markdown"] },
              source: { type: "string" },
              from: { type: "number" },
              to: { type: "number" },
            },
            required: ["action"],
          },
        },
      },
      required: ["edits"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = notebookEditSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);

    const decision = await ctx.requestPermission({
      tool: "notebook_edit",
      summary: `${parsed.data.edits.length} notebook edit(s)`,
      detail: { code: JSON.stringify(parsed.data.edits, null, 2) },
    });
    if (!decision.allow) {
      return errorResult(`The user declined this action.${decision.reason ? ` Reason: ${decision.reason}` : ""}`);
    }

    const cells = await requestNotebookState("studio:notebookEdit", { path: parsed.data.path, edits: parsed.data.edits });
    if (!cells) return errorResult(NO_RUNNER_MESSAGE);
    return okResult(`Applied ${parsed.data.edits.length} edit(s).\n\n${formatCells(cells)}`);
  },
};
