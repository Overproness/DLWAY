import { NextRequest } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { toOpenAIMessages, toOpenAITools, createOpenAIToAnthropicAdapter } from "@/lib/copilot/provider-adapter";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { assertSafeExternalUrl, allowPrivateHostsFor } from "@/lib/net/ssrf-guard";

// Agent-mode route: a thin streaming proxy. The agent loop lives in the
// browser (lib/copilot/agent-loop.ts) — this route just relays one raw
// Anthropic-shaped SSE stream per loop iteration so every call stays short
// enough for Vercel's serverless model. See copilot-agent-plan.md Phase 1.
//
// Phase 14 (optional): an `openai-compatible` provider branch translates to
// OpenAI's chat-completions wire format and re-emits Anthropic-shaped events,
// so the browser-side agent loop never needs to know which provider answered.

export const runtime = "nodejs";
export const maxDuration = 300;

const MODEL_ID_RE = /^claude-[a-zA-Z0-9.\-]+$/;
const MAX_MESSAGES_BYTES = 2 * 1024 * 1024;
const MAX_TOOLS = 64;
const MAX_TOKENS_MIN = 1024;
const MAX_TOKENS_MAX = 64000;

interface AgentProxyRequest {
  apiKey: string;
  model: string;
  system: Anthropic.Messages.TextBlockParam[];
  messages: Anthropic.Messages.MessageParam[];
  tools: Anthropic.Messages.ToolUnion[];
  maxTokens: number;
  effort?: "low" | "medium" | "high";
  thinkingBudgetTokens?: number;
  provider?: "anthropic" | "openai-compatible";
  baseUrl?: string;
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
} as const;

function sseEvent(data: unknown): string {
  return `data: ${JSON.stringify(data)}\n\n`;
}

function describeApiError(err: unknown): { status: number; type: string; message: string; retryAfter?: string } {
  if (err instanceof Anthropic.APIError) {
    const retryAfter = err.headers?.["retry-after"];
    return {
      status: err.status ?? 502,
      type: err.name,
      message: err.message,
      ...(retryAfter ? { retryAfter } : {}),
    };
  }
  if (err instanceof Error) {
    return { status: 500, type: err.name, message: err.message };
  }
  return { status: 500, type: "UnknownError", message: String(err) };
}

function validate(body: unknown): { ok: true; value: AgentProxyRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Invalid request body" };
  const b = body as Partial<AgentProxyRequest>;
  const isOpenAICompatible = b.provider === "openai-compatible";

  if (typeof b.apiKey !== "string" || !b.apiKey.trim()) {
    return { ok: false, error: "Missing API key" };
  }
  if (!isOpenAICompatible && !b.apiKey.startsWith("sk-ant-")) {
    return { ok: false, error: "Missing or malformed Anthropic API key" };
  }
  if (isOpenAICompatible && (typeof b.baseUrl !== "string" || !/^https?:\/\//.test(b.baseUrl))) {
    return { ok: false, error: "Missing or invalid baseUrl for the OpenAI-compatible provider" };
  }
  if (typeof b.model !== "string" || !b.model.trim()) {
    return { ok: false, error: "Missing model id" };
  }
  if (!isOpenAICompatible && !MODEL_ID_RE.test(b.model)) {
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
      provider: isOpenAICompatible ? "openai-compatible" : "anthropic",
      baseUrl: b.baseUrl,
    },
  };
}

function cleanBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

const RATE_LIMIT_PER_MINUTE = 20;

// Generous upper bound on the *whole* request body (messages + tools +
// system + everything else JSON-encodes to). Checked against Content-Length
// before the body is ever parsed, so an oversized request is rejected
// without paying to JSON.parse() it first. This is a fast-path only — a
// client can omit or lie about Content-Length, so validate()'s own
// MAX_MESSAGES_BYTES check after parsing remains the actual enforcement.
const MAX_REQUEST_BODY_BYTES = 4 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (!auth.ok) return auth.response;

  if (!rateLimit(`copilot-agent:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
    return Response.json({ error: "Rate limit exceeded. Try again shortly." }, { status: 429 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES) {
    return Response.json({ error: "Request body too large" }, { status: 413 });
  }

  let parsed: ReturnType<typeof validate>;
  try {
    parsed = validate(await request.json());
  } catch {
    return Response.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }
  const body = parsed.value;
  const encoder = new TextEncoder();

  if (body.provider === "openai-compatible") {
    const validatedBaseUrl = await assertSafeExternalUrl(cleanBaseUrl(body.baseUrl!), {
      allowedProtocols: ["https:", "http:"],
      // Self-hosted local LLM servers (Ollama, LM Studio, vLLM, ...) commonly
      // live on http://localhost or a private LAN address — see allowPrivateHostsFor.
      allowPrivateAddress: allowPrivateHostsFor("AI_PROVIDER_ALLOW_PRIVATE_HOST"),
    });
    if (!validatedBaseUrl.ok) {
      return Response.json({ error: `Invalid baseUrl: ${validatedBaseUrl.error}` }, { status: 400 });
    }
    return handleOpenAICompatible(request, body, encoder);
  }

  const client = new Anthropic({ apiKey: body.apiKey });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const onAbort = () => {
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      };
      request.signal.addEventListener("abort", onAbort);

      try {
        const messageStream = client.messages.stream(
          {
            model: body.model,
            system: body.system,
            messages: body.messages,
            tools: body.tools.length > 0 ? body.tools : undefined,
            max_tokens: body.maxTokens,
            ...(body.thinkingBudgetTokens
              ? { thinking: { type: "enabled", budget_tokens: body.thinkingBudgetTokens } }
              : {}),
            // No temperature/top_p/top_k — current Claude models reject sampling
            // params outright (Phase 0.2). effort is intentionally omitted here
            // until Phase 3.5/output_config support lands for the models in use.
          },
          { signal: request.signal },
        );

        for await (const event of messageStream) {
          if (closed) break;
          controller.enqueue(encoder.encode(sseEvent(event)));
        }
        if (!closed) {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        }
      } catch (err) {
        if (!closed) {
          controller.enqueue(encoder.encode(sseEvent({ type: "proxy_error", error: describeApiError(err) })));
        }
      } finally {
        request.signal.removeEventListener("abort", onAbort);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      }
    },
    cancel() {
      // Client disconnected — the SDK call above observes request.signal directly.
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}

async function handleOpenAICompatible(request: NextRequest, body: AgentProxyRequest, encoder: TextEncoder): Promise<Response> {
  const endpoint = `${cleanBaseUrl(body.baseUrl!)}/chat/completions`;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const finish = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      request.signal.addEventListener("abort", finish, { once: true });

      try {
        const upstream = await fetch(endpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${body.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: body.model,
            messages: toOpenAIMessages(body.system, body.messages),
            tools: body.tools.length > 0 ? toOpenAITools(body.tools) : undefined,
            max_tokens: body.maxTokens,
            stream: true,
          }),
          signal: request.signal,
        });

        if (!upstream.ok || !upstream.body) {
          const text = await upstream.text().catch(() => upstream.statusText);
          controller.enqueue(
            encoder.encode(sseEvent({ type: "proxy_error", error: { status: upstream.status, type: "UpstreamError", message: text.slice(0, 1000) } })),
          );
          finish();
          return;
        }

        const adapter = createOpenAIToAnthropicAdapter();
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const rawEvent = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            for (const line of rawEvent.split(/\r?\n/)) {
              if (!line.startsWith("data:")) continue;
              const payload = line.slice(5).trim();
              if (!payload || payload === "[DONE]") continue;
              try {
                const chunk = JSON.parse(payload);
                for (const event of adapter.feed(chunk)) {
                  if (closed) break;
                  controller.enqueue(encoder.encode(sseEvent(event)));
                }
              } catch {
                /* partial/malformed chunk — skip */
              }
            }
            boundary = buffer.indexOf("\n\n");
          }
        }
        if (!closed) controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } catch (err) {
        if (!closed) {
          controller.enqueue(
            encoder.encode(sseEvent({ type: "proxy_error", error: { status: 502, type: "ProxyError", message: err instanceof Error ? err.message : String(err) } })),
          );
        }
      } finally {
        request.signal.removeEventListener("abort", finish);
        finish();
      }
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
