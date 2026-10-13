import { PostHog } from "posthog-node";

const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;

const posthog = token && host
  ? new PostHog(token, { host, privacyMode: false, flushAt: 1, flushInterval: 0 })
  : null;

export interface AIGenerationCapture {
  distinctId: string;
  traceId: string;
  sessionId: string | null;
  provider: string;
  model: string;
  input: unknown;
  output: unknown;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs: number;
  stream?: boolean;
  httpStatus?: number;
  baseUrl?: string;
  requestUrl?: string;
  stopReason?: string | null;
  maxTokens?: number;
  tools?: unknown;
  isError?: boolean;
  error?: string;
}

function getClient(): PostHog | null {
  if (!posthog && process.env.NODE_ENV === "development") {
    const variable = token ? "NEXT_PUBLIC_POSTHOG_HOST" : "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN";
    throw new Error(
      `${variable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${variable} is configured`,
    );
  }
  return posthog;
}

export function getAIObservabilityClient(): PostHog | null {
  return getClient();
}

export async function captureAIGeneration(capture: AIGenerationCapture): Promise<void> {
  const client = getClient();
  if (!client) return;

  client.capture({
    distinctId: capture.distinctId,
    event: "$ai_generation",
    properties: {
      $ai_trace_id: capture.traceId,
      $ai_session_id: capture.sessionId,
      $ai_model: capture.model,
      $ai_provider: capture.provider,
      $ai_input: capture.input,
      $ai_input_tokens: capture.inputTokens ?? undefined,
      $ai_output_choices: capture.output,
      $ai_output_tokens: capture.outputTokens ?? undefined,
      $ai_latency: capture.latencyMs / 1000,
      $ai_stream: capture.stream,
      $ai_http_status: capture.httpStatus,
      $ai_base_url: capture.baseUrl,
      $ai_request_url: capture.requestUrl,
      $ai_stop_reason: capture.stopReason ?? undefined,
      $ai_max_tokens: capture.maxTokens,
      $ai_tools: capture.tools,
      $ai_is_error: capture.isError,
      $ai_error: capture.error,
    },
  });
  await client.flush();
}
