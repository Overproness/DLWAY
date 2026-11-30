import type { AgentCallbacks, ToolContext, UsageTotals, CostEstimate } from "./types";
import { copilotAuthHeaders, SIGN_IN_MESSAGE } from "./authHeaders";
import type { CopilotProvider } from "./providerRoute";
import { estimateCostUsd } from "./models";
import { isLocalEndpoint } from "@/lib/ai/providers/registry";
import { parseSSEStream } from "./sse";
import { buildSystemPrompt, type SystemPromptParams } from "./system-prompt";
import { getToolDefinitions, executeTool, TOOL_CLASSIFICATION, type ToolAvailability } from "./tools";
import { resolveExitPlan } from "./tools/plan";
import { aiOffReason } from "@/lib/ai/switches";
import { isOfflineAi } from "@/lib/ai/offline";
import { localAgentEvents, offlineCopilotTarget } from "./offlineLocal";
import { aiTimer, trackAiCall, trackAiTool } from "@/lib/analytics/aiUsage";

export const DEFAULT_MAX_ITERATIONS = 25;

// ── streaming request → accumulated message ─────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ContentBlock = any;

export interface StreamResult {
  content: ContentBlock[];
  stopReason: string | null;
  usage: UsageTotals;
}

/** Permission requests flow through ToolContext.requestPermission, not through these callbacks. */
export type AgentLoopCallbacks = Omit<AgentCallbacks, "requestPermission">;

/** No-op callbacks for one-shot requests (e.g. compaction summaries) that don't drive the transcript UI. */
export const NOOP_LOOP_CALLBACKS: AgentLoopCallbacks = {
  onTextDelta() {},
  onThinkingDelta() {},
  onToolCallStart() {},
  onToolCallInput() {},
  onToolCallResult() {},
  onFileChange() {},
  onTodoUpdate() {},
  onSubagentStart() {},
  onSubagentDone() {},
  onImageOutput() {},
  onUsageUpdate() {},
  onApiRequest() {},
  onTurnComplete() {},
  onError() {},
};

type StreamRequest = Parameters<typeof streamRequest>[0];

/** The events of one request through DLWAY's Copilot route, which passes it to the provider set up in Settings. */
async function routeEvents(req: StreamRequest, signal: AbortSignal) {
  const response = await fetch("/api/studio/copilot/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await copilotAuthHeaders()) },
    body: JSON.stringify({
      apiKey: req.apiKey,
      model: req.model,
      system: req.system,
      messages: req.messages,
      tools: req.tools,
      maxTokens: req.maxTokens,
      provider: req.provider,
      baseUrl: req.baseUrl,
    }),
    signal,
  });

  if (response.status === 401) throw new Error(SIGN_IN_MESSAGE);
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error ?? `Agent request failed with status ${response.status}`);
  }
  return parseSSEStream(response.body);
}

export async function streamRequest(
  req: {
    apiKey: string;
    model: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    system: any[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    messages: any[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tools: any[];
    maxTokens: number;
    /** Route to another service than Anthropic's own: an Anthropic-compatible endpoint, or (Phase 14, optional) an OpenAI-compatible backend. */
    provider?: CopilotProvider;
    baseUrl?: string;
  },
  callbacks: AgentLoopCallbacks,
  signal: AbortSignal,
): Promise<StreamResult> {
  // With Offline AI on, the model on this computer answers, called from the page itself; the provider set up in Settings is not used.
  const local = offlineCopilotTarget();
  const startedAt = aiTimer();
  const measured = { provider: local ? "local" : req.provider ?? "anthropic", model: local ? local.model : req.model };
  try {
    const result = await readAgentStream(local ? await localAgentEvents(local, req, signal) : await routeEvents(req, signal), callbacks);
    trackAiCall({ surface: "copilot", ...measured, inputTokens: result.usage.inputTokens + result.usage.cacheReadTokens + result.usage.cacheWriteTokens, outputTokens: result.usage.outputTokens, startedAt, ok: true });
    return result;
  } catch (error) {
    // A request the person stopped is not a failure of the model.
    if (!signal.aborted) trackAiCall({ surface: "copilot", ...measured, startedAt, ok: false });
    throw error;
  }
}

/** Reads one model response's events into its content blocks, stop reason and usage. */
async function readAgentStream(events: Awaited<ReturnType<typeof routeEvents>> | Awaited<ReturnType<typeof localAgentEvents>>, callbacks: AgentLoopCallbacks): Promise<StreamResult> {
  const blocks: ContentBlock[] = [];
  let stopReason: string | null = null;
  const usage: UsageTotals = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

  for await (const event of events) {
    if (event === "DONE") break;

    switch (event.type) {
      case "message_start": {
        const u = event.message?.usage;
        if (u) {
          usage.inputTokens = u.input_tokens ?? 0;
          usage.cacheReadTokens = u.cache_read_input_tokens ?? 0;
          usage.cacheWriteTokens = u.cache_creation_input_tokens ?? 0;
        }
        break;
      }
      case "content_block_start": {
        const block = event.content_block;
        blocks[event.index] =
          block.type === "tool_use"
            ? { type: "tool_use", id: block.id, name: block.name, input: {}, _inputJson: "" }
            : block.type === "thinking"
              ? { type: "thinking", thinking: "", signature: "" }
              : block.type === "text"
                ? { type: "text", text: "" }
                : { ...block };
        if (block.type === "tool_use") callbacks.onToolCallStart(block.id, block.name);
        break;
      }
      case "content_block_delta": {
        const block = blocks[event.index];
        if (!block) break;
        const delta = event.delta;
        if (delta.type === "text_delta") {
          block.text += delta.text;
          callbacks.onTextDelta(delta.text);
        } else if (delta.type === "thinking_delta") {
          block.thinking += delta.thinking;
          callbacks.onThinkingDelta(delta.thinking);
        } else if (delta.type === "signature_delta") {
          block.signature = (block.signature ?? "") + delta.signature;
        } else if (delta.type === "input_json_delta") {
          block._inputJson += delta.partial_json;
          callbacks.onToolCallInput(block.id, block._inputJson);
        }
        break;
      }
      case "content_block_stop": {
        const block = blocks[event.index];
        if (block?.type === "tool_use") {
          try {
            block.input = block._inputJson ? JSON.parse(block._inputJson) : {};
          } catch {
            block.input = {};
          }
          delete block._inputJson;
        }
        break;
      }
      case "message_delta": {
        stopReason = event.delta?.stop_reason ?? stopReason;
        if (event.usage) {
          // A chat-completions service reports its input count only at the end, with the rest.
          if (typeof event.usage.input_tokens === "number" && event.usage.input_tokens > 0) usage.inputTokens = event.usage.input_tokens;
          if (typeof event.usage.output_tokens === "number") usage.outputTokens = event.usage.output_tokens;
          if (typeof event.usage.cache_read_input_tokens === "number") usage.cacheReadTokens = event.usage.cache_read_input_tokens;
          if (typeof event.usage.cache_creation_input_tokens === "number") usage.cacheWriteTokens = event.usage.cache_creation_input_tokens;
        }
        callbacks.onUsageUpdate({ ...usage });
        break;
      }
      case "proxy_error": {
        throw new Error(event.error?.message ?? "Agent proxy error");
      }
      default:
        break;
    }
  }

  return { content: blocks.filter(Boolean), stopReason, usage };
}

// ── tool call batch execution ────────────────────────────────────────────

interface InteractionModeRef {
  current: "plan" | "normal";
}

async function runSingleTool(
  toolUse: { id: string; name: string; input: unknown },
  ctx: ToolContext,
  callbacks: AgentLoopCallbacks,
  interactionMode: InteractionModeRef,
  /** The tools this request offered. A model can name any tool it likes; only these run (plan mode and restricted subagents rely on it). */
  offered: ReadonlySet<string>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  if (!offered.has(toolUse.name)) {
    const refusal = { content: `The tool "${toolUse.name}" is not available in this request. Use only the tools listed.`, isError: true };
    callbacks.onToolCallResult(toolUse.id, refusal);
    return { type: "tool_result", tool_use_id: toolUse.id, content: refusal.content, is_error: true };
  }
  // Scope requestPermission so the UI can correlate an approval prompt back
  // to the tool_use block that triggered it (e.g. to attach a diff preview).
  const scopedCtx: ToolContext = {
    ...ctx,
    requestPermission: (req) => ctx.requestPermission({ ...req, toolCallId: toolUse.id }),
  };

  let execResult;
  const toolStartedAt = aiTimer();
  try {
    const preHook = await ctx.hooks.runPreTool(toolUse.name, toolUse.input);
    if (preHook.blocked) {
      execResult = { content: `Blocked by hook: ${preHook.reason ?? "policy"}`, isError: true };
    } else if (toolUse.name === "exit_plan") {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const plan = (toolUse.input as any)?.plan ?? "";
      const { result, approved } = await resolveExitPlan(plan, scopedCtx);
      execResult = result;
      if (approved) interactionMode.current = "normal";
    } else {
      execResult = await executeTool(toolUse.name, toolUse.input, scopedCtx);
      await ctx.hooks.runPostTool(toolUse.name, toolUse.input, execResult);
    }
  } catch (err) {
    execResult = { content: `Tool crashed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
  }
  trackAiTool({ surface: "copilot", tool: toolUse.name, startedAt: toolStartedAt, ok: !execResult.isError });
  callbacks.onToolCallResult(toolUse.id, execResult);
  return {
    type: "tool_result",
    tool_use_id: toolUse.id,
    content: execResult.content,
    ...(execResult.isError ? { is_error: true } : {}),
  };
}

async function executeToolBatch(
  toolUses: Array<{ id: string; name: string; input: unknown }>,
  ctx: ToolContext,
  callbacks: AgentLoopCallbacks,
  interactionMode: InteractionModeRef,
  offered: ReadonlySet<string>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any[]> {
  if (ctx.abortSignal.aborted) {
    return toolUses.map((t) => ({
      type: "tool_result",
      tool_use_id: t.id,
      content: "Cancelled by user",
      is_error: true,
    }));
  }

  const readOnly = toolUses.filter((t) => t.name !== "exit_plan" && TOOL_CLASSIFICATION[t.name] === "read_only");
  const rest = toolUses.filter((t) => t.name === "exit_plan" || TOOL_CLASSIFICATION[t.name] !== "read_only");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const resultMap = new Map<string, any>();
  await Promise.all(
    readOnly.map(async (t) => {
      resultMap.set(t.id, await runSingleTool(t, ctx, callbacks, interactionMode, offered));
    }),
  );
  for (const t of rest) {
    resultMap.set(t.id, await runSingleTool(t, ctx, callbacks, interactionMode, offered));
  }

  return toolUses.map((t) => resultMap.get(t.id));
}

// ── the turn loop ─────────────────────────────────────────────────────────

export interface RunAgentTurnParams {
  userInput: string;
  /** Phase 12: when set, replaces the plain-text user message (e.g. image + text blocks). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userContentBlocks?: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  priorApiMessages: any[];
  model: string;
  apiKey: string;
  maxTokens: number;
  maxIterations: number;
  planMode: boolean;
  ctx: ToolContext;
  toolAvailability: Omit<ToolAvailability, "planMode">;
  systemPromptParams: Omit<SystemPromptParams, "todos" | "planMode">;
  callbacks: AgentLoopCallbacks;
  signal: AbortSignal;
  /** Phase 14 (optional): route to an OpenAI-compatible backend instead of Anthropic. */
  provider?: CopilotProvider;
  baseUrl?: string;
  /** The project that is open, for the switch that turns the model off for one project (Settings). */
  projectId?: string | null;
}

export interface RunAgentTurnResult {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apiMessages: any[];
  status: "done" | "aborted" | "error";
  /** Sum of usage across every iteration this turn — the correct figure for cost. */
  usage: UsageTotals;
  cost: CostEstimate;
  iterations: number;
  /** Whether the turn ended still in plan mode (relevant for the next turn's default). */
  finalInteractionMode: "plan" | "normal";
  /** Most recent iteration's reported input_tokens — the correct figure for "how big is the context now" (compaction). */
  lastInputTokens: number;
}

/** Phase 6.1: reuses the previous iteration's prefix by marking the latest message's last block cacheable. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withCacheControlOnLast(messages: any[]): any[] {
  if (messages.length === 0) return messages;
  const last = messages[messages.length - 1];
  const content = Array.isArray(last.content) ? last.content : [{ type: "text", text: last.content }];
  if (content.length === 0) return messages;
  const newContent = content.map((b: Record<string, unknown>, i: number) =>
    i === content.length - 1 ? { ...b, cache_control: { type: "ephemeral" } } : b,
  );
  return [...messages.slice(0, -1), { ...last, content: newContent }];
}

export async function runAgentTurn(params: RunAgentTurnParams): Promise<RunAgentTurnResult> {
  const {
    userInput,
    priorApiMessages,
    model,
    apiKey,
    maxTokens,
    maxIterations,
    ctx,
    toolAvailability,
    systemPromptParams,
    callbacks,
    signal,
  } = params;

  // AI turned off for the workspace or the project (Settings): the model is not asked
  const off = aiOffReason("copilot", params.projectId);
  if (off) {
    callbacks.onError(off);
    return {
      apiMessages: priorApiMessages,
      status: "error",
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      cost: { inputCost: 0, outputCost: 0, cacheReadCost: 0, totalCost: 0, modelId: model },
      iterations: 0,
      finalInteractionMode: params.planMode ? "plan" : "normal",
      lastInputTokens: 0,
    };
  }

  const promptHook = await ctx.hooks.runUserPromptSubmit(userInput);
  if (promptHook.blocked) {
    callbacks.onError(`Blocked by hook: ${promptHook.reason ?? "policy"}`);
    return {
      apiMessages: priorApiMessages,
      status: "error",
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      cost: { inputCost: 0, outputCost: 0, cacheReadCost: 0, totalCost: 0, modelId: model },
      iterations: 0,
      finalInteractionMode: params.planMode ? "plan" : "normal",
      lastInputTokens: 0,
    };
  }

  const interactionMode: InteractionModeRef = { current: params.planMode ? "plan" : "normal" };
  const initialContent = params.userContentBlocks ?? userInput;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const messages: any[] = [...priorApiMessages, { role: "user", content: initialContent }];
  const totalUsage: UsageTotals = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  let lastInputTokens = 0;
  let iterations = 0;
  let status: "done" | "aborted" | "error" = "done";

  try {
    for (; iterations < maxIterations; iterations++) {
      if (signal.aborted) {
        status = "aborted";
        break;
      }

      const planMode = interactionMode.current === "plan";
      const tools = getToolDefinitions({ ...toolAvailability, planMode });
      const system = buildSystemPrompt({
        ...systemPromptParams,
        todos: ctx.sessionTodos,
        planMode,
        touchedPaths: ctx.turnReadPaths,
      });
      const requestMessages = withCacheControlOnLast(messages);

      callbacks.onApiRequest();
      const response = await streamRequest(
        { apiKey, model, system, messages: requestMessages, tools, maxTokens, provider: params.provider, baseUrl: params.baseUrl },
        callbacks,
        signal,
      );

      // Reasoning from a chat-completions model carries no signature and cannot be sent back to any provider; it was shown as it arrived.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      messages.push({ role: "assistant", content: response.content.filter((b: any) => !(b.type === "thinking" && !b.signature)) });
      totalUsage.inputTokens += response.usage.inputTokens;
      totalUsage.outputTokens += response.usage.outputTokens;
      totalUsage.cacheReadTokens += response.usage.cacheReadTokens;
      totalUsage.cacheWriteTokens += response.usage.cacheWriteTokens;
      lastInputTokens = response.usage.inputTokens + response.usage.cacheReadTokens + response.usage.cacheWriteTokens;

      if (response.stopReason === "tool_use") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const toolUses = response.content.filter((b: any) => b.type === "tool_use");
        if (toolUses.length === 0) break;

        const results = await executeToolBatch(toolUses, ctx, callbacks, interactionMode, new Set(tools.map((t) => t.name)));
        messages.push({ role: "user", content: results });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (toolUses.some((t: any) => t.name === "todo_write")) {
          callbacks.onTodoUpdate([...ctx.sessionTodos]);
        }
        continue;
      }
      if (response.stopReason === "pause_turn") continue;
      break; // end_turn, max_tokens, refusal, stop_sequence, or null
    }

    if (iterations >= maxIterations && status === "done") {
      messages.push({
        role: "assistant",
        content: [{ type: "text", text: "\n\n[Reached the iteration limit for this turn, say \"continue\" to keep going.]" }],
      });
    }
  } catch (err) {
    status = "error";
    callbacks.onError(err instanceof Error ? err.message : String(err));
  }

  if (signal.aborted && status === "done") status = "aborted";

  // A model on this machine costs nothing, whatever its name would price at.
  const totalCost = isOfflineAi() || (params.provider && isLocalEndpoint(params.provider, params.baseUrl)) ? 0 : estimateCostUsd(totalUsage.inputTokens, totalUsage.outputTokens, totalUsage.cacheReadTokens, model);
  const cost: CostEstimate = { inputCost: 0, outputCost: 0, cacheReadCost: 0, totalCost, modelId: model };

  if (status === "done") {
    await ctx.hooks.runStop({ id: "", blocks: [], apiMessages: messages, status: "done", model });
  }
  callbacks.onTurnComplete({ iterations, usage: totalUsage, cost, durationMs: 0 });

  return {
    apiMessages: messages,
    status,
    usage: totalUsage,
    cost,
    iterations,
    finalInteractionMode: interactionMode.current,
    lastInputTokens,
  };
}
