import type { DiffHunk, TodoItem, UsageTotals, CostEstimate } from "@/lib/copilot/types";

export type ToolCallStatus = "running" | "done" | "error" | "rejected";

export interface UIToolBlock {
  kind: "tool";
  id: string;
  name: string;
  input: unknown;
  status: ToolCallStatus;
  resultText?: string;
  images?: string[];
  diff?: DiffHunk[];
  durationMs?: number;
}

export interface UITextBlock {
  kind: "text";
  id: string;
  text: string;
  streaming: boolean;
}

export interface UIThinkingBlock {
  kind: "thinking";
  id: string;
  text: string;
  streaming: boolean;
}

export interface UITodoBlock {
  kind: "todo";
  todos: TodoItem[];
}

export interface UISummaryBlock {
  kind: "summary";
  usage: UsageTotals;
  cost: CostEstimate;
  iterations: number;
  model: string;
}

export interface UISubagentBlock {
  kind: "subagent";
  id: string;
  prompt: string;
  label: string;
  status: "running" | "done" | "error" | "aborted";
  result?: string;
}

export type UIBlock = UIToolBlock | UITextBlock | UIThinkingBlock | UITodoBlock | UISummaryBlock | UISubagentBlock;

export interface UIImageAttachment {
  data: string;
  mimeType: string;
}

export interface UITurn {
  id: string;
  role: "user" | "assistant";
  text?: string;
  images?: UIImageAttachment[];
  blocks?: UIBlock[];
  /** Whether this turn has made file changes that can still be reverted. */
  hasCheckpoint?: boolean;
}
