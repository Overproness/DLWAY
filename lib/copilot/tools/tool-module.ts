import type { ToolContext, ToolDefinition, ToolExecutionResult } from "../types";

export interface ToolModule {
  definition: ToolDefinition;
  execute(input: unknown, ctx: ToolContext): Promise<ToolExecutionResult>;
}

export function errorResult(content: string): ToolExecutionResult {
  return { content, isError: true };
}

export function okResult(content: string): ToolExecutionResult {
  return { content };
}
