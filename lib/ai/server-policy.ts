import connectDB from "@/lib/db";
import { AIError } from "./errors";
import { AiMembership, AiOrganization, AiPreference } from "./server-models";
import { agentControlsSchema, assertProviderAllowed, effectivePolicy, featureForAiPath, policyLayerSchema, policyOffReason, restrictionsSchema, type AiFeature, type EffectiveAiPolicy } from "./policy";
import { PROVIDERS, providerEndpoint, type ProviderId } from "./providers/registry";
import { boundedJson } from "./http";
import { reserveAiUsage } from "./server-usage";
import { connectionSchema, type AIConnection } from "./types";

export function installationPolicy() {
  // A malformed installation policy fails closed; it must never silently become normal mode.
  return policyLayerSchema.parse(process.env.STUDIO_AI_POLICY ? JSON.parse(process.env.STUDIO_AI_POLICY) : {});
}
export async function getServerAiPolicy(userId: string): Promise<EffectiveAiPolicy> {
  await connectDB();
  const [preference, membership] = await Promise.all([AiPreference.findOne({ userId }).lean(), AiMembership.findOne({ userId }).lean()]);
  const organization = membership ? await AiOrganization.findOne({ organizationId: membership.organizationId }).lean() : null;
  if (membership && !organization) throw new AIError("POLICY_UNAVAILABLE", "Your organization policy is unavailable.", false, 503);
  return effectivePolicy(installationPolicy(), organization ? policyLayerSchema.parse(organization.policy) : null,
    restrictionsSchema.parse(preference?.restrictions ?? {}), agentControlsSchema.parse(preference?.controls ?? {}),
    { organizationId: membership?.organizationId ?? null, role: membership?.role ?? null });
}
export function requestFeature(path: string): AiFeature | null {
  return featureForAiPath(path);
}
export function assertServerFeature(policy: EffectiveAiPolicy, feature: AiFeature, projectId?: string | null) {
  const reason = policyOffReason(policy, feature, projectId);
  if (reason) throw new AIError("AI_DISABLED", reason, false, 403);
}
export function assertServerProvider(policy: EffectiveAiPolicy, connection: { provider: string; baseUrl?: string; model?: string }) {
  const provider = connection.provider as ProviderId;
  if (!PROVIDERS[provider]) throw new AIError("SCHEMA_INVALID", "Unknown AI provider.");
  try { assertProviderAllowed(policy, providerEndpoint(provider, connection.baseUrl), connection.model); }
  catch (error) { throw new AIError("DESTINATION_BLOCKED", error instanceof Error ? error.message : "AI destination blocked.", false, 403); }
}
export function resolveInternalConnection(policy: EffectiveAiPolicy, requested: AIConnection): AIConnection {
  assertServerProvider(policy, requested);
  if (policy.mode === "normal") return requested;
  const configured = connectionSchema.array().parse(JSON.parse(process.env.STUDIO_INTERNAL_AI_CONNECTIONS ?? "[]"));
  const selected = configured.find(connection => connection.provider === requested.provider && providerEndpoint(connection.provider, connection.baseUrl) === providerEndpoint(requested.provider, requested.baseUrl) && connection.model === requested.model);
  if (!selected) throw new AIError("INTERNAL_MODEL_UNAVAILABLE", "The administrator must provision this internal model connection on the company gateway.", false, 503);
  return { ...selected, maxTokens: Math.min(selected.maxTokens, requested.maxTokens) };
}
export async function guardAiApiRequest(request: Request, userId: string): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/studio/")) return null;
  // These routes contain account/policy metadata only, and must remain usable when AI is off.
  if (path === "/api/studio/ai/settings" || path === "/api/studio/ai/policy" || path === "/api/studio/ai/policy/members") return null;
  if (path === "/api/studio/ai/agent/approvals" && request.method === "DELETE") return null;
  try {
    const policy = await getServerAiPolicy(userId);
    if (policy.mode === "industry-gateway") throw new AIError("INTERNAL_GATEWAY_REQUIRED", "Company data must be sent directly to the approved internal gateway, never through this hosted API.", false, 403);
    const feature = requestFeature(path);
    if (feature) {
      assertServerFeature(policy, feature, request.headers.get("x-studio-project"));
      if (request.method === "POST" && !path.endsWith("/approvals")) {
        const body = await boundedJson(request.clone(), 4 * 1024 * 1024) as Record<string, unknown>;
        const connection = (body.connection ?? body.settings ?? body) as { provider?: string; baseUrl?: string; model?: string; maxTokens?: number };
        if (connection.provider || connection.model) assertServerProvider(policy, { ...connection, ...(path.endsWith("/models") ? { model: undefined } : {}), provider: connection.provider ?? "anthropic" });
        if (feature === "copilot" && !/\/(web-search|web-fetch)$/.test(path) && ["anthropic", "anthropic-compatible", "openai-compatible"].includes(connection.provider ?? "anthropic")) {
          const inputBytes = new TextEncoder().encode(JSON.stringify(body)).byteLength;
          await reserveAiUsage(userId, feature, inputBytes + Math.min(64000, Math.max(256, Number(connection.maxTokens) || 4096)), policy);
        }
      }
    }
    if (policy.mode !== "normal") {
      const blocked = /\/(web-search|web-fetch|arxiv|huggingface|kaggle|publish|telemetry)(\/|$)/.test(path);
      if (blocked) throw new AIError("DESTINATION_BLOCKED", "External services are disabled by industry policy. Use an approved internal service.", false, 403);
    }
    return null;
  } catch (error) {
    const safe = error instanceof AIError ? error : new AIError("POLICY_UNAVAILABLE", "AI policy could not be verified. Retry when the policy service is available.", false, 503);
    return Response.json({ code: safe.code, error: safe.message, message: safe.message }, { status: safe.status });
  }
}
