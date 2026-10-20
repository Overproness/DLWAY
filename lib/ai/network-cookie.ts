import { createHmac, timingSafeEqual } from "node:crypto";
import { policyLayerSchema, type AiPolicyLayer } from "./policy";
import { AI_NETWORK_COOKIE } from "./network-policy";

export function networkPolicyCookie(policy: AiPolicyLayer): string {
  if (policy.mode === "normal") return `${AI_NETWORK_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
  const secret = process.env.JWT_SECRET; if (!secret) throw new Error("JWT_SECRET is required to sign the industry network policy.");
  const boundary = { mode: policy.mode, providerOrigins: policy.providerOrigins, networkOrigins: policy.networkOrigins, gatewayOrigin: policy.gatewayOrigin, exp: Date.now() + 86400000 };
  // Browsers discard oversized cookies. A restrictive fallback is safer than losing the boundary.
  if (Buffer.byteLength(JSON.stringify(boundary)) > 2500) { boundary.providerOrigins = []; boundary.networkOrigins = []; }
  const payload = Buffer.from(JSON.stringify(boundary)).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${AI_NETWORK_COOKIE}=${payload}.${signature}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}
export function readNetworkPolicyCookie(cookie?: string): AiPolicyLayer | null {
  if (!cookie || !process.env.JWT_SECRET) return null;
  try {
    const [payload, signature] = cookie.split(".");
    const expected = createHmac("sha256", process.env.JWT_SECRET).update(payload).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const { exp, ...policy } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (exp < Date.now()) return null;
    return policyLayerSchema.parse(policy);
  } catch { return null; }
}
