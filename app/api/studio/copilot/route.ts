import { NextRequest } from "next/server";
import type { AISettings } from "@/lib/account-store";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { assertSafeExternalUrl, allowPrivateHostsFor } from "@/lib/net/ssrf-guard";
import { generateStructured } from "@/lib/ai/providers/transport";
import { errorEnvelope } from "@/lib/ai/errors";
import { captureAIGeneration } from "@/lib/posthog-ai";

export const runtime = "nodejs";
const RATE_LIMIT_PER_MINUTE = 20;

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface AIObservabilityContext {
  distinctId: string;
  traceId: string;
  sessionId: string;
}

async function captureStreamingGeneration(
  settings: AISettings,
  messages: ChatMessage[],
  observability: AIObservabilityContext,
  endpoint: string,
  output: string,
  startedAt: number,
  httpStatus: number,
  error?: string,
) {
  await captureAIGeneration({
    distinctId: observability.distinctId,
    traceId: observability.traceId,
    sessionId: observability.sessionId,
    provider: settings.provider,
    model: settings.model,
    input: messages,
    output: output ? [{ role: "assistant", content: output }] : [],
    latencyMs: Date.now() - startedAt,
    stream: true,
    httpStatus,
    baseUrl: cleanBaseUrl(settings.baseUrl),
    requestUrl: endpoint,
    maxTokens: settings.maxTokens,
    isError: Boolean(error),
    error,
  });
}

function streamChunk(text: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
}

function streamDone(): string {
  return "data: [DONE]\n\n";
}

function cleanBaseUrl(url: string): string {
  return (url || "https://api.openai.com/v1").replace(/\/+$/, "");
}

async function readError(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, 1000);
  } catch {
    return response.statusText;
  }
}

async function openAICompatible(settings: AISettings, messages: ChatMessage[], observability: AIObservabilityContext) {
  const startedAt = Date.now();
  const base = cleanBaseUrl(settings.baseUrl);
  const validated = await assertSafeExternalUrl(base, {
    allowedProtocols: ["https:", "http:"],
    allowPrivateAddress: allowPrivateHostsFor("AI_PROVIDER_ALLOW_PRIVATE_HOST"),
  });
  if (!validated.ok) {
    return Response.json({ error: `Invalid AI provider base URL: ${validated.error}` }, { status: 400 });
  }
  const endpoint = `${base}/chat/completions`;
  const upstream = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: settings.model,
      messages,
      stream: true,
      temperature: settings.temperature ?? 0.2,
      max_tokens: settings.maxTokens ?? 2048,
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const error = await readError(upstream);
    await captureStreamingGeneration(settings, messages, observability, endpoint, "", startedAt, upstream.status || 502, error);
    return Response.json({ error }, { status: upstream.status || 502 });
  }

  const decoder = new TextDecoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstream.body!.getReader();
      let buffer = "";
      let output = "";
      let streamError: string | undefined;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value);
          buffer += decoder.decode(value, { stream: true });
          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const event = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            for (const line of event.split(/\r?\n/)) {
              if (!line.startsWith("data:")) continue;
              const raw = line.slice(5).trim();
              if (!raw || raw === "[DONE]") continue;
              try {
                const content = JSON.parse(raw).choices?.[0]?.delta?.content;
                if (typeof content === "string") output += content;
              } catch {
                // Preserve the provider stream even if an individual event is malformed.
              }
            }
            boundary = buffer.indexOf("\n\n");
          }
        }
      } catch (error) {
        streamError = error instanceof Error ? error.message : String(error);
        controller.error(error);
      } finally {
        await captureStreamingGeneration(settings, messages, observability, endpoint, output, startedAt, upstream.status, streamError);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

async function anthropic(
  settings: AISettings,
  messages: ChatMessage[],
  observability: AIObservabilityContext,
  endpoint = "https://api.anthropic.com/v1/messages",
) {
  const startedAt = Date.now();
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n");
  const chatMessages = messages
    .filter((message) => message.role !== "system")
    .map((message) => ({
      role: message.role,
      content: message.content,
    }));

  const upstream = await fetch(endpoint, {
    method: "POST",
    headers: {
      "x-api-key": settings.apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: settings.model,
      system,
      messages: chatMessages,
      max_tokens: settings.maxTokens ?? 8192,
      stream: true,
      // Current Claude models (Opus 4.x, Sonnet 5, Haiku 4.5) reject
      // temperature/top_p/top_k with a 400 — never send sampling params here.
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const error = await readError(upstream);
    await captureStreamingGeneration(settings, messages, observability, endpoint, "", startedAt, upstream.status || 502, error);
    return Response.json({ error }, { status: upstream.status || 502 });
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const stream = new ReadableStream({
    async start(controller) {
      const reader = upstream.body!.getReader();
      let buffer = "";
      let output = "";
      let streamError: string | undefined;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let boundary = buffer.indexOf("\n\n");
          while (boundary !== -1) {
            const event = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);

            for (const line of event.split(/\r?\n/)) {
              if (!line.startsWith("data:")) continue;
              const raw = line.slice(5).trim();
              if (!raw || raw === "[DONE]") continue;

              try {
                const parsed = JSON.parse(raw);
                const text =
                  parsed.type === "content_block_delta" &&
                  parsed.delta?.type === "text_delta"
                    ? parsed.delta.text
                    : "";
                if (text) {
                  output += text;
                  controller.enqueue(encoder.encode(streamChunk(text)));
                }
              } catch {
                // Ignore malformed partial provider events.
              }
            }

            boundary = buffer.indexOf("\n\n");
          }
        }
        controller.enqueue(encoder.encode(streamDone()));
      } catch (error) {
        streamError = error instanceof Error ? error.message : String(error);
        controller.enqueue(encoder.encode(streamChunk(`\n\nCopilot stream failed: ${streamError}`)));
        controller.enqueue(encoder.encode(streamDone()));
      } finally {
        await captureStreamingGeneration(settings, messages, observability, endpoint, output, startedAt, upstream.status, streamError);
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (!auth.ok) return auth.response;

  if (!rateLimit(`copilot-chat:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
    return Response.json({ error: "Rate limit exceeded. Try again shortly." }, { status: 429 });
  }

  const body = (await request.json()) as {
    settings?: AISettings;
    messages?: ChatMessage[];
    aiSessionId?: string;
    aiTraceId?: string;
  };
  const settings = body.settings;
  const messages = body.messages ?? [];
  const observability: AIObservabilityContext = {
    distinctId: auth.user.id,
    sessionId: body.aiSessionId ?? crypto.randomUUID(),
    traceId: body.aiTraceId ?? crypto.randomUUID(),
  };

  if (!settings?.apiKey?.trim()) {
    return Response.json({ error: "Missing AI API key" }, { status: 400 });
  }
  if (!settings.model?.trim()) {
    return Response.json({ error: "Missing AI model" }, { status: 400 });
  }

  if (settings.provider === "anthropic") {
    return anthropic(settings, messages, observability);
  }
  if (settings.provider === "gemini") {
    try {
      const result = await generateStructured({ provider: "gemini", baseUrl: settings.baseUrl, apiKey: settings.apiKey, model: settings.model, maxTokens: settings.maxTokens }, "Answer the chat in the answer field.", JSON.stringify(messages), { type: "object", properties: { answer: { type: "string" } }, required: ["answer"], additionalProperties: false }, request.signal, observability);
      const answer = (result.data as { answer?: string }).answer; if (typeof answer !== "string") return Response.json({ error: "Gemini returned an invalid chat response." }, { status: 502 });
      return new Response(streamChunk(answer) + streamDone(), { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" } });
    } catch (error) { return Response.json({ error: errorEnvelope(error).message }, { status: 502 }); }
  }
  if (settings.provider === "anthropic-compatible") {
    // Anthropic's Messages API at the address the person typed (Kimi Code, a gateway): the SDK adds /v1/messages to the base URL, and so does this.
    const base = (settings.baseUrl || "").replace(/\/+$/, "");
    const validated = await assertSafeExternalUrl(base, {
      allowedProtocols: ["https:", "http:"],
      allowPrivateAddress: allowPrivateHostsFor("AI_PROVIDER_ALLOW_PRIVATE_HOST"),
    });
    if (!validated.ok) {
      return Response.json({ error: `Invalid AI provider base URL: ${validated.error}` }, { status: 400 });
    }
    return anthropic(settings, messages, observability, `${base}/v1/messages`);
  }
  return openAICompatible(settings, messages, observability);
}
