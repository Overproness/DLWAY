import { NextRequest } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { Anthropic as PostHogAnthropic } from "@posthog/ai/anthropic";
import { captureAIGeneration, getAIObservabilityClient } from "@/lib/posthog-ai";
import { toOpenAIMessages, toOpenAITools, createOpenAIToAnthropicAdapter } from "@/lib/copilot/provider-adapter";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { assertSafeExternalUrl, allowPrivateHostsFor } from "@/lib/net/ssrf-guard";
import { validateAgentProxyRequest, type AgentProxyRequest } from "@/lib/copilot/agentProxyRequest";

// Agent-mode route: a thin streaming proxy. The agent loop lives in the
// browser (lib/copilot/agent-loop.ts) — this route just relays one raw
// Anthropic-shaped SSE stream per loop iteration so every call stays short
// enough for Vercel's serverless model. See copilot-agent-plan.md Phase 1.
//
// Phase 14 (optional): an `openai-compatible` provider branch translates to
// OpenAI's chat-completions wire format and re-emits Anthropic-shaped events,
// so the browser-side agent loop never needs to know which provider answered.
// An `anthropic-compatible` provider (Kimi Code's documented endpoint, a gateway in
// front of Claude) needs no translation at all: the same Anthropic SDK, pointed at the
// base URL the person typed, with the key and model name that service issued.

export const runtime = "nodejs";
export const maxDuration = 300;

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

interface AIObservabilityContext {
  distinctId: string;
  traceId: string;
  sessionId: string;
}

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

  let parsed: ReturnType<typeof validateAgentProxyRequest>;
  try {
    parsed = validateAgentProxyRequest(await request.json());
  } catch {
    return Response.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }
  const body = parsed.value;
  const traceId = body.aiTraceId ?? crypto.randomUUID();
  const sessionId = body.aiSessionId ?? crypto.randomUUID();
  const observabilityProperties = { $ai_session_id: sessionId };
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
    return handleOpenAICompatible(request, body, encoder, {
      distinctId: auth.user.id,
      traceId,
      sessionId,
    });
  }

  let baseURL: string | undefined;
  if (body.provider === "anthropic-compatible") {
    // The address is whatever the person typed, and this server will call it: the same guard as the OpenAI-compatible provider.
    const validatedBaseUrl = await assertSafeExternalUrl(cleanBaseUrl(body.baseUrl!), {
      allowedProtocols: ["https:", "http:"],
      allowPrivateAddress: allowPrivateHostsFor("AI_PROVIDER_ALLOW_PRIVATE_HOST"),
    });
    if (!validatedBaseUrl.ok) {
      return Response.json({ error: `Invalid baseUrl: ${validatedBaseUrl.error}` }, { status: 400 });
    }
    baseURL = cleanBaseUrl(body.baseUrl!);
  }
  const posthog = getAIObservabilityClient();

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
        const message = {
          model: body.model,
          system: body.system,
          messages: body.messages,
          tools: body.tools.length > 0 ? body.tools : undefined,
          max_tokens: body.maxTokens,
          ...(body.thinkingBudgetTokens
            ? { thinking: { type: "enabled" as const, budget_tokens: body.thinkingBudgetTokens } }
            : {}),
          // No temperature/top_p/top_k — current Claude models reject sampling
          // params outright (Phase 0.2). effort is intentionally omitted here
          // until Phase 3.5/output_config support lands for the models in use.
        };
        const posthogMessage = {
          ...message,
          posthogDistinctId: auth.user.id,
          posthogTraceId: traceId,
          posthogProperties: observabilityProperties,
        };
        const messageStream = posthog
          ? new PostHogAnthropic({ apiKey: body.apiKey, ...(baseURL ? { baseURL } : {}), posthog }).messages.stream(
              posthogMessage,
              { signal: request.signal },
            )
          : new Anthropic({ apiKey: body.apiKey, ...(baseURL ? { baseURL } : {}) }).messages.stream(message, { signal: request.signal });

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
        if (posthog) {
          try {
            await posthog.flush();
          } catch {
            // Analytics delivery must not break the model stream.
          }
        }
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

async function handleOpenAICompatible(
  request: NextRequest,
  body: AgentProxyRequest,
  encoder: TextEncoder,
  observability: AIObservabilityContext,
): Promise<Response> {
  const startedAt = Date.now();
  const endpoint = `${cleanBaseUrl(body.baseUrl!)}/chat/completions`;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let output = "";
      let streamError: string | undefined;
      let httpStatus = 502;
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

        httpStatus = upstream.status;
        if (!upstream.ok || !upstream.body) {
          const text = await upstream.text().catch(() => upstream.statusText);
          streamError = text.slice(0, 1000);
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
                const text = chunk.choices?.[0]?.delta?.content;
                if (typeof text === "string") output += text;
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
        streamError = err instanceof Error ? err.message : String(err);
        if (!closed) {
          controller.enqueue(
            encoder.encode(sseEvent({ type: "proxy_error", error: { status: 502, type: "ProxyError", message: streamError } })),
          );
        }
      } finally {
        request.signal.removeEventListener("abort", finish);
        await captureAIGeneration({
          distinctId: observability.distinctId,
          traceId: observability.traceId,
          sessionId: observability.sessionId,
          provider: "openai-compatible",
          model: body.model,
          input: [{ role: "system", content: body.system }, ...body.messages],
          output: output ? [{ role: "assistant", content: output }] : [],
          latencyMs: Date.now() - startedAt,
          stream: true,
          httpStatus,
          baseUrl: cleanBaseUrl(body.baseUrl!),
          requestUrl: endpoint,
          maxTokens: body.maxTokens,
          tools: body.tools,
          isError: Boolean(streamError),
          error: streamError,
        });
        finish();
      }
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
