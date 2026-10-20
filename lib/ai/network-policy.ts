import type { AiPolicyLayer } from "./policy";
export const AI_NETWORK_COOKIE = "studio_ai_network";
export function industryConnectSources(policy: Pick<AiPolicyLayer, "mode" | "networkOrigins" | "providerOrigins" | "gatewayOrigin">, publicOrigin: string, worker = false): string[] {
  const internal = [...policy.networkOrigins, ...policy.providerOrigins, ...(policy.gatewayOrigin ? [policy.gatewayOrigin] : [])].map(value => new URL(value).origin);
  const sockets = internal.map(value => value.replace(/^https:/, "wss:"));
  const metadata = worker ? [] : ["/api/studio/ai/settings", "/api/studio/ai/policy", "/api/studio/ai/policy/members", "/api/user/me", "/api/auth/", "/api/account/"].map(path => publicOrigin + path);
  return [...new Set([...(policy.mode === "industry-self-hosted" ? ["'self'"] : metadata), ...internal, ...sockets, "blob:", "data:"])];
}
