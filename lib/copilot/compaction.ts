import { streamRequest, NOOP_LOOP_CALLBACKS } from "./agent-loop";
import type { CopilotProvider } from "./providerRoute";

export const COMPACTION_INPUT_TOKEN_THRESHOLD = 150_000;
const KEEP_LAST_N_TURNS = 2;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ApiMessage = any;

/** Cheaper first lever: stub out tool_result content more than 2 turns back. */
export function elideOldToolResults(messages: ApiMessage[], turnStartIndices: number[], keepLastNTurns = KEEP_LAST_N_TURNS): ApiMessage[] {
  if (turnStartIndices.length <= keepLastNTurns) return messages;
  const cutoff = turnStartIndices[turnStartIndices.length - keepLastNTurns];
  return messages.map((m, i) => {
    if (i >= cutoff || m.role !== "user" || !Array.isArray(m.content)) return m;
    const hasToolResult = m.content.some((b: { type?: string }) => b.type === "tool_result");
    if (!hasToolResult) return m;
    return {
      ...m,
      content: m.content.map((b: { type?: string; tool_use_id?: string }) =>
        b.type === "tool_result" ? { ...b, content: "[result elided to save context]" } : b,
      ),
    };
  });
}

export interface CompactionResult {
  messages: ApiMessage[];
  summaryText: string;
  /** Recomputed turn-start indices for the new (shorter) `messages` array. */
  turnStartIndices: number[];
}

/**
 * Full compaction: summarizes everything before the last `keepLastNTurns` real
 * user turns into one synthetic "[Session summary]" user message, via one
 * extra (tool-free) model call.
 */
export async function compactSession(params: {
  apiMessages: ApiMessage[];
  turnStartIndices: number[];
  model: string;
  apiKey: string;
  maxTokens: number;
  /** The conversation that owns this compaction trace. */
  aiSessionId: string;
  /** Which service answers (and where): the summary is asked of the one the session is using. */
  provider?: CopilotProvider;
  baseUrl?: string;
  customInstructions?: string;
  signal: AbortSignal;
  keepLastNTurns?: number;
}): Promise<CompactionResult> {
  const keepLastNTurns = params.keepLastNTurns ?? KEEP_LAST_N_TURNS;
  if (params.turnStartIndices.length <= keepLastNTurns) {
    return { messages: params.apiMessages, summaryText: "", turnStartIndices: params.turnStartIndices };
  }
  const cutoff = params.turnStartIndices[params.turnStartIndices.length - keepLastNTurns];
  const toSummarize = params.apiMessages.slice(0, cutoff);
  const toKeep = params.apiMessages.slice(cutoff);
  if (toSummarize.length === 0) {
    return { messages: params.apiMessages, summaryText: "", turnStartIndices: params.turnStartIndices };
  }

  const instruction = params.customInstructions
    ? `Summarize this session's work so far for continuity: key decisions, files changed, open items. Focus especially on: ${params.customInstructions}`
    : "Summarize this session's work so far for continuity: key decisions, files changed, open items.";

  const response = await streamRequest(
    {
      apiKey: params.apiKey,
      model: params.model,
      system: [{ type: "text", text: "You produce concise, factual session summaries for context-window compaction. No preamble." }],
      messages: [...toSummarize, { role: "user", content: [{ type: "text", text: instruction }] }],
      tools: [],
      maxTokens: Math.min(params.maxTokens, 4096),
      provider: params.provider,
      baseUrl: params.baseUrl,
      aiSessionId: params.aiSessionId,
      aiTraceId: crypto.randomUUID(),
    },
    NOOP_LOOP_CALLBACKS,
    params.signal,
  );

  const summaryText =
    response.content
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((b: any) => b.type === "text")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((b: any) => b.text)
      .join("\n")
      .trim() || "(no summary produced)";

  const summaryMessage = { role: "user", content: [{ type: "text", text: `[Session summary]\n${summaryText}` }] };
  const keptStartIndices = params.turnStartIndices.slice(-keepLastNTurns).map((idx) => idx - cutoff + 1);
  return { messages: [summaryMessage, ...toKeep], summaryText, turnStartIndices: keptStartIndices };
}
