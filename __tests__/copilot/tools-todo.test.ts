import { describe, it, expect } from "vitest";
import { todoWriteTool, todoReadTool } from "../../lib/copilot/tools/todo";
import { makeMockContext } from "./mock-context";

describe("todo_write / todo_read", () => {
  it("replaces the todo list and todo_read reflects it", async () => {
    const ctx = makeMockContext({});
    await todoWriteTool.execute(
      { todos: [{ id: "1", content: "Write tests", status: "in_progress" }] },
      ctx,
    );
    expect(ctx.sessionTodos).toHaveLength(1);
    const read = await todoReadTool.execute({}, ctx);
    expect(read.content as string).toContain("Write tests");
    expect(read.content as string).toContain("[~]");
  });

  it("overwrites rather than appends on repeated calls", async () => {
    const ctx = makeMockContext({});
    await todoWriteTool.execute({ todos: [{ id: "1", content: "A", status: "pending" }] }, ctx);
    await todoWriteTool.execute({ todos: [{ id: "1", content: "A", status: "done" }] }, ctx);
    expect(ctx.sessionTodos).toHaveLength(1);
    expect(ctx.sessionTodos[0].status).toBe("done");
  });

  it("rejects invalid status values", async () => {
    const ctx = makeMockContext({});
    const result = await todoWriteTool.execute({ todos: [{ id: "1", content: "A", status: "bogus" }] }, ctx);
    expect(result.isError).toBe(true);
  });

  it("todo_read reports an empty list", async () => {
    const ctx = makeMockContext({});
    const result = await todoReadTool.execute({}, ctx);
    expect(result.content as string).toBe("(no todos)");
  });
});
