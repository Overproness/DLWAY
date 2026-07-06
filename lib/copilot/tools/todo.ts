import { z } from "zod";
import type { ToolContext } from "../types";
import { errorResult, okResult, type ToolModule } from "./tool-module";

const todoItemSchema = z.object({
  id: z.string().min(1),
  content: z.string().min(1),
  status: z.enum(["pending", "in_progress", "done"]),
  priority: z.enum(["high", "medium", "low"]).optional(),
});

const todoWriteSchema = z.object({ todos: z.array(todoItemSchema) });

function formatTodos(todos: z.infer<typeof todoItemSchema>[]): string {
  if (todos.length === 0) return "(no todos)";
  const marker = { pending: "[ ]", in_progress: "[~]", done: "[x]" } as const;
  return todos.map((t) => `${marker[t.status]} ${t.content}${t.priority ? ` (${t.priority})` : ""}`).join("\n");
}

export const todoWriteTool: ToolModule = {
  definition: {
    name: "todo_write",
    description:
      "Replace the session's self-tracked task list. Call this to plan multi-step work and keep progress visible as you go.",
    input_schema: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              content: { type: "string" },
              status: { type: "string", enum: ["pending", "in_progress", "done"] },
              priority: { type: "string", enum: ["high", "medium", "low"] },
            },
            required: ["id", "content", "status"],
          },
        },
      },
      required: ["todos"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = todoWriteSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    ctx.sessionTodos.length = 0;
    ctx.sessionTodos.push(...parsed.data.todos);
    return okResult(formatTodos(parsed.data.todos));
  },
};

export const todoReadTool: ToolModule = {
  definition: {
    name: "todo_read",
    description: "Read the current session todo list.",
    input_schema: { type: "object", properties: {} },
  },
  async execute(_rawInput, ctx: ToolContext) {
    return okResult(formatTodos(ctx.sessionTodos));
  },
};
