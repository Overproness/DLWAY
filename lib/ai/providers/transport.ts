import { captureAIGeneration } from "@/lib/posthog-ai";
import { safeFetch } from "@/lib/net/safe-fetch";
import { allowPrivateHostsFor } from "@/lib/net/ssrf-guard";
import { PROVIDERS, providerEndpoint } from "./registry";
import { AIError } from "../errors";
import type { AIConnection, StructuredResult } from "../types";
import { RESEARCH_LIMITS } from "@/lib/research/limits";
import { BoundedSlots } from '@/lib/research/concurrency';
const upstreamSlots = new BoundedSlots(RESEARCH_LIMITS.aiCalls);

export interface AIObservabilityContext {
  distinctId: string;
  traceId: string;
  sessionId: string | null;
}

export function structuredRequest(connection: AIConnection, system: string, input: string, schema: Record<string, unknown>) {
  const base = providerEndpoint(connection.provider, connection.baseUrl); const protocol = PROVIDERS[connection.provider].protocol;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  let endpoint: string, body: Record<string, unknown>;
  if (protocol === "anthropic") {
    endpoint = `${base}${base.endsWith("/v1") ? "" : "/v1"}/messages`; headers["x-api-key"] = connection.apiKey; headers["anthropic-version"] = "2023-06-01";
    body = { model: connection.model, system: connection.provider === 'anthropic' ? system : system + '\nReturn JSON matching this schema: ' + JSON.stringify(schema), messages: [{ role: "user", content: input }], max_tokens: connection.maxTokens, ...(connection.provider === "anthropic" ? { output_config: { format: { type: "json_schema", schema } } } : {}) };
  } else if (protocol === "responses") {
    endpoint = `${base}/responses`; headers.Authorization = `Bearer ${connection.apiKey}`;
    body = { model: connection.model, instructions: system, input, max_output_tokens: connection.maxTokens, store: false, text: { format: { type: "json_schema", name: "research_stage", strict: true, schema } } };
  } else if (protocol === "gemini") {
    endpoint = `${base}/interactions`; headers["x-goog-api-key"] = connection.apiKey;
    body = { model: connection.model.replace(/^models\//, ""), system_instruction: system, input, store: false, generation_config: { max_output_tokens: connection.maxTokens }, response_format: { type: "text", mime_type: "application/json", schema } };
  } else {
    endpoint = `${base}/chat/completions`; headers.Authorization = `Bearer ${connection.apiKey}`;
    body = { model: connection.model, messages: [{ role: "system", content: `${system}\nReturn JSON matching this schema: ${JSON.stringify(schema)}` }, { role: "user", content: input }], max_tokens: connection.maxTokens, response_format: { type: "json_object" } };
  }
  return { endpoint, headers, body };
}
// Constraints unsupported by native grammar compilers remain enforced by Zod after transport.
export function providerSchema(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) return value.map(providerSchema) as unknown as Record<string, unknown>;
  if (!value || typeof value !== "object") return value as Record<string, unknown>;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "minItems", "maxItems", "pattern", "format"].includes(key)).map(([key, child]) => [key, typeof child === "object" && child !== null ? providerSchema(child) : child]));
}
export function parseStructuredJson(text: string): unknown {
  const trimmed = text.trim();
  // Compatible endpoints sometimes wrap the complete JSON document in one Markdown fence.
  // Accept that exact wrapper only; prose, partial documents and multiple blocks still fail.
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed);
  return JSON.parse(fenced ? fenced[1] : trimmed);
}
export async function generateStructured(connection: AIConnection, system: string, input: string, schema: Record<string, unknown>, signal?: AbortSignal, observability?: AIObservabilityContext): Promise<StructuredResult> {
  return upstreamSlots.run(() => performStructured(connection, system, input, schema, signal, observability), signal);
}
async function performStructured(connection: AIConnection, system: string, input: string, schema: Record<string, unknown>, signal?: AbortSignal, observability?: AIObservabilityContext): Promise<StructuredResult> {
  const started = Date.now(); const request = structuredRequest(connection, system, input, providerSchema(schema));
  const deadline = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(RESEARCH_LIMITS.deadlineMs)]);
  const response = await safeFetch(request.endpoint, { method: "POST", headers: request.headers, body: JSON.stringify(request.body), signal: deadline, maxBytes: RESEARCH_LIMITS.responseBytes, allowPrivate: allowPrivateHostsFor("AI_PROVIDER_ALLOW_PRIVATE_HOST") });
  if (!response.ok) {
    const code = response.status === 401 || response.status === 403 ? "PROVIDER_AUTH_FAILED" : response.status === 404 ? "MODEL_UNAVAILABLE" : response.status === 429 ? "RATE_LIMITED" : response.status === 400 ? "CAPABILITY_UNSUPPORTED" : "PROVIDER_FAILED";
    const retry = response.status === 429 || response.status >= 500;
    throw new AIError(code, response.status === 400 ? "The model rejected the structured-output request. Test a compatible model in Settings." : `Provider request failed (${response.status}).`, retry, response.status === 429 ? 429 : 502, Number(response.headers.get("retry-after") ?? 1) * 1000);
  }
  const json = await response.json(); let text = ""; let inputTokens: number | null = null, outputTokens: number | null = null;
  const protocol = PROVIDERS[connection.provider].protocol;
  if (protocol === "anthropic") {
    if (json.stop_reason === "max_tokens") throw new AIError("OUTPUT_TRUNCATED", "Provider output reached its token limit.");
    if (json.stop_reason === "refusal") throw new AIError("PROVIDER_REFUSAL", "Provider declined this extraction.");
    text = (json.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join(""); inputTokens = json.usage?.input_tokens ?? null; outputTokens = json.usage?.output_tokens ?? null;
  } else if (protocol === "responses") {
    if (json.status === "incomplete") throw new AIError("OUTPUT_TRUNCATED", "Provider returned incomplete output.");
    const content = (json.output ?? []).flatMap((o: { content?: unknown[] }) => o.content ?? []);
    if (content.some((c: { type: string }) => c.type === "refusal")) throw new AIError("PROVIDER_REFUSAL", "Provider declined this extraction.");
    text = content.filter((c: { type: string }) => c.type === "output_text").map((c: { text: string }) => c.text).join(""); inputTokens = json.usage?.input_tokens ?? null; outputTokens = json.usage?.output_tokens ?? null;
  } else if (protocol === "gemini") {
    if (json.status !== "completed") throw new AIError("OUTPUT_TRUNCATED", "Gemini did not complete the structured request.");
    text = (json.steps ?? []).filter((s: { type: string }) => s.type === "model_output").flatMap((s: { content: unknown[] }) => s.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join(""); inputTokens = json.usage?.total_input_tokens ?? null; outputTokens = json.usage?.total_output_tokens ?? null;
  } else {
    if (json.choices?.[0]?.finish_reason === "length") throw new AIError("OUTPUT_TRUNCATED", "Provider output reached its token limit.");
    text = json.choices?.[0]?.message?.content ?? ""; inputTokens = json.usage?.prompt_tokens ?? null; outputTokens = json.usage?.completion_tokens ?? null;
  }
  if (!text.trim()) throw new AIError("SCHEMA_INVALID", "Provider returned empty structured output.");
  if (observability) {
    await captureAIGeneration({
      distinctId: observability.distinctId,
      traceId: observability.traceId,
      sessionId: observability.sessionId,
      provider: connection.provider,
      model: connection.model,
      input: request.body,
      output: [{ role: "assistant", content: text }],
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - started,
      httpStatus: response.status,
      baseUrl: providerEndpoint(connection.provider, connection.baseUrl),
      requestUrl: request.endpoint,
      stopReason: json.stop_reason ?? json.status ?? json.choices?.[0]?.finish_reason ?? null,
      maxTokens: connection.maxTokens,
    });
  }
  try { return { data: parseStructuredJson(text), provider: connection.provider, model: connection.model, usage: { inputTokens, outputTokens, costUsd: null }, durationMs: Date.now() - started }; } catch { throw new AIError("SCHEMA_INVALID", "Provider returned invalid JSON. Return one complete JSON document with no prose."); }
}
export async function listProviderModels(connection: AIConnection, signal?: AbortSignal): Promise<string[]> {
  const base = providerEndpoint(connection.provider, connection.baseUrl); const protocol = PROVIDERS[connection.provider].protocol;
  const headers: Record<string, string> = protocol === "anthropic" ? { "x-api-key": connection.apiKey, "anthropic-version": "2023-06-01" } : protocol === "gemini" ? { "x-goog-api-key": connection.apiKey } : { Authorization: `Bearer ${connection.apiKey}` };
  const response = await safeFetch(`${base}${protocol === "anthropic" && !base.endsWith("/v1") ? "/v1" : ""}/models`, { headers, signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15000)]), maxBytes: 1024 * 1024, allowPrivate: allowPrivateHostsFor("AI_PROVIDER_ALLOW_PRIVATE_HOST") });
  if (!response.ok) throw new AIError("DISCOVERY_UNAVAILABLE", "Model discovery is unavailable. Enter the model ID and test it.");
  const json = await response.json(); return (json.data ?? json.models ?? []).map((model: { id?: string; name?: string }) => model.id ?? model.name).filter((id: unknown): id is string => typeof id === "string").slice(0, 1000);
}
