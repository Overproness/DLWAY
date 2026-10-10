// What the agent route accepts: the checks on a request from the browser, kept apart from the route so they can be tested without a server.

import type { CopilotProvider } from "./providerRoute";

const MODEL_ID_RE = /^claude-[a-zA-Z0-9.\-]+$/;
const AI_OBSERVABILITY_ID_RE = /^[A-Za-z0-9\-_~.@()!':|]+$/;
export const MAX_MESSAGES_BYTES = 2 * 1024 * 1024;
export const MAX_TOOLS = 64;
const MAX_TOKENS_MIN = 1024;
const MAX_TOKENS_MAX = 64000;

export interface AgentProxyRequest {
  apiKey: string;
  model: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  system: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messages: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tools: any[];
  maxTokens: number;
  effort?: "low" | "medium" | "high";
  thinkingBudgetTokens?: number;
  provider: CopilotProvider;
  baseUrl?: string;
  aiSessionId?: string;
  aiTraceId?: string;
}

const PROVIDERS: CopilotProvider[] = ["anthropic", "anthropic-compatible", "openai-compatible"];

export function validateAgentProxyRequest(body: unknown): { ok: true; value: AgentProxyRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Invalid request body" };
  const b = body as Partial<AgentProxyRequest>;
  const provider: CopilotProvider = PROVIDERS.includes(b.provider as CopilotProvider) ? (b.provider as CopilotProvider) : "anthropic";
  const custom = provider !== "anthropic";

  if (typeof b.apiKey !== "string" || !b.apiKey.trim()) {
    return { ok: false, error: "Missing API key" };
  }
  // Anthropic's own keys have a shape that is checked; another service's keys are whatever that service issues.
  if (provider === "anthropic" && !b.apiKey.startsWith("sk-ant-")) {
    return { ok: false, error: "Missing or malformed Anthropic API key" };
  }
  if (custom && (typeof b.baseUrl !== "string" || !/^https?:\/\//.test(b.baseUrl))) {
    return { ok: false, error: `Missing or invalid baseUrl for the ${provider === "openai-compatible" ? "OpenAI-compatible" : "Anthropic-compatible"} provider` };
  }
  if (typeof b.model !== "string" || !b.model.trim()) {
    return { ok: false, error: "Missing model id" };
  }
  if (provider === "anthropic" && !MODEL_ID_RE.test(b.model)) {
    return { ok: false, error: "Invalid model id" };
  }
  if (!Array.isArray(b.messages)) {
    return { ok: false, error: "messages must be an array" };
  }
  if (JSON.stringify(b.messages).length > MAX_MESSAGES_BYTES) {
    return { ok: false, error: "messages payload too large" };
  }
  if (!Array.isArray(b.tools) || b.tools.length > MAX_TOOLS) {
    return { ok: false, error: `tools must be an array of at most ${MAX_TOOLS} entries` };
  }
  if (!Array.isArray(b.system)) {
    return { ok: false, error: "system must be an array of text blocks" };
  }
  if (b.aiSessionId !== undefined && (typeof b.aiSessionId !== "string" || !AI_OBSERVABILITY_ID_RE.test(b.aiSessionId))) {
    return { ok: false, error: "Invalid AI observability session ID" };
  }
  if (b.aiTraceId !== undefined && (typeof b.aiTraceId !== "string" || !AI_OBSERVABILITY_ID_RE.test(b.aiTraceId))) {
    return { ok: false, error: "Invalid AI observability trace ID" };
  }
  const maxTokens = Math.min(MAX_TOKENS_MAX, Math.max(MAX_TOKENS_MIN, Number(b.maxTokens) || MAX_TOKENS_MIN));

  return {
    ok: true,
    value: {
      apiKey: b.apiKey,
      model: b.model,
      system: b.system,
      messages: b.messages,
      tools: b.tools,
      maxTokens,
      effort: b.effort,
      thinkingBudgetTokens: typeof b.thinkingBudgetTokens === "number" ? b.thinkingBudgetTokens : undefined,
      provider,
      baseUrl: b.baseUrl,
      aiSessionId: b.aiSessionId,
      aiTraceId: b.aiTraceId,
    },
  };
}
