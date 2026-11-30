import { useAccountStore } from "@/lib/account-store";
import { agentControlsSchema, approvedOrigin, effectiveAiPolicySchema, featureForAiPath, policyOffReason, type AgentControls, type AiFeature, type EffectiveAiPolicy } from "./policy";
import { abortAiFeature, getAiPolicySnapshot, publishAiPolicy, trackAiRequest } from "./policy-state";
import { AI_SWITCH_KEY, readAiRestrictions } from "./switches";
import { AIError } from "./errors";
import { industryConnectSources } from "./network-policy";
import { getActiveProjectId } from "@/lib/project-store";
import { guardOffline } from "./offline";

const CONTROLS_KEY = "studio:ai:controls:v1";
let gatewayToken: string | null = null;
let initializing: Promise<EffectiveAiPolicy> | null = null;
let originalFetch: typeof fetch | null = null;
export interface SharedAiUsage { requests: number; tokens: number; surfaces: Record<string, number>; costUsd: number | null; }
let sharedUsage: SharedAiUsage = { requests: 0, tokens: 0, surfaces: {}, costUsd: null };
export function getSharedAiUsage() { return sharedUsage; }
export function restrictWithGatewayPolicy(publicPolicy: EffectiveAiPolicy, internal: EffectiveAiPolicy): EffectiveAiPolicy {
  if (internal.mode !== "industry-self-hosted") throw new Error("The company gateway must enforce an internal-only installation policy.");
  const controls = { ...publicPolicy.controls };
  for (const key of ["maxRequests", "maxTokens", "repairAttempts", "sampleRows", "sampleBytes", "dailyRequests", "dailyTokens", "historyDays"] as const) controls[key] = Math.min(controls[key], internal.controls[key]);
  controls.shareSamples &&= internal.controls.shareSamples; controls.memory &&= internal.controls.memory;
  controls.excludedColumns = [...new Set([...controls.excludedColumns, ...internal.controls.excludedColumns])];
  controls.disabledDomains = [...new Set([...controls.disabledDomains, ...internal.controls.disabledDomains])];
  return { ...publicPolicy, controls, lockedOff: [...new Set([...publicPolicy.lockedOff, ...internal.lockedOff, ...internal.restrictions.off])], providerOrigins: publicPolicy.providerOrigins.filter(origin => internal.providerOrigins.includes(origin)), networkOrigins: publicPolicy.networkOrigins.filter(origin => internal.networkOrigins.includes(origin)), models: publicPolicy.models.filter(model => internal.models.includes(model)), dailyRequests: Math.min(publicPolicy.dailyRequests, internal.dailyRequests), dailyTokens: Math.min(publicPolicy.dailyTokens, internal.dailyTokens), policyVersion: `${publicPolicy.policyVersion}|gateway:${internal.policyVersion}` };
}
export function readAgentControls(): AgentControls {
  try { return agentControlsSchema.parse(JSON.parse(localStorage.getItem(CONTROLS_KEY) ?? "{}")); } catch { return agentControlsSchema.parse({}); }
}
// The last policy the server verified for this account, kept in the browser so that opening Studio does not wait on a request to learn what it may reach.
// It is a copy of what the server said and never the authority: the server enforces its own routes whatever this holds, a refresh replaces it as soon as
// one succeeds (on every load, every minute and on focus), and a copy of another account, an old one or a damaged one is ignored. A browser with no copy
// (the first visit, cleared site data) still waits for the first answer, because only the server knows whether this installation is company-restricted.
const POLICY_CACHE_KEY = "studio:ai:policy-cache:v1";
export const POLICY_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Keeps what the server said about the signed-in account. Never the merged company-gateway policy: its column names stay in memory only. */
function rememberAiPolicy(policy: EffectiveAiPolicy): void {
  const userId = useAccountStore.getState().user?.id;
  if (!userId) return;
  try { localStorage.setItem(POLICY_CACHE_KEY, JSON.stringify({ v: 1, userId, savedAt: Date.now(), policy })); } catch { /* A full or blocked store only means the next load asks the server first. */ }
}
export function readCachedAiPolicy(userId: string, now = Date.now()): EffectiveAiPolicy | null {
  try {
    const kept = JSON.parse(localStorage.getItem(POLICY_CACHE_KEY) ?? "null") as { v?: number; userId?: string; savedAt?: number; policy?: unknown } | null;
    if (!kept || kept.v !== 1 || kept.userId !== userId || typeof kept.savedAt !== "number" || now - kept.savedAt > POLICY_CACHE_MAX_AGE_MS || kept.savedAt > now + 60_000) return null;
    const parsed = effectiveAiPolicySchema.safeParse(kept.policy);
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}
/** Puts this account's last verified policy in force at once, unless a policy is already in force. Returns whether it did. */
export function applyCachedAiPolicy(userId: string): boolean {
  if (getAiPolicySnapshot()) return false;
  const kept = readCachedAiPolicy(userId);
  if (!kept) return false;
  publishAiPolicy(kept);
  return true;
}
export async function refreshAiPolicy(): Promise<EffectiveAiPolicy> {
  const token = await useAccountStore.getState().getValidToken();
  if (!token) throw new AIError("AUTH_REQUIRED", "Sign in to configure AI.", false, 401);
  const response = await fetch("/api/studio/ai/settings", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new AIError("POLICY_UNAVAILABLE", "AI settings could not be verified.", false, response.status);
  const result = await response.json() as { policy: EffectiveAiPolicy; usage: SharedAiUsage };
  let policy = result.policy; sharedUsage = result.usage ?? sharedUsage;
  if (policy.mode === "industry-gateway" && gatewayToken && policy.gatewayOrigin) {
    try {
      const gateway = await (originalFetch ?? fetch)(`${new URL(policy.gatewayOrigin).origin}/api/studio/ai/settings`, { headers: { Authorization: `Bearer ${gatewayToken}` }, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15000) });
      if (!gateway.ok) throw new Error("Company gateway policy could not be verified. Reconnect the gateway in AI settings.");
      const internal = await gateway.json(); policy = restrictWithGatewayPolicy(policy, internal.policy); sharedUsage = internal.usage ?? sharedUsage;
    } catch (error) { gatewayToken = null; abortAiFeature("all"); throw error; }
  }
  publishAiPolicy(policy);
  rememberAiPolicy(result.policy);
  if (policy.mode !== "normal" && typeof document !== "undefined") {
    const content = `connect-src ${industryConnectSources(policy, window.location.origin).join(" ")}; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ${policy.networkOrigins.join(" ")}${process.env.NODE_ENV !== "production" ? " 'unsafe-eval'" : ""}; img-src 'self' data: blob: ${policy.networkOrigins.join(" ")}; style-src 'self' 'unsafe-inline' ${policy.networkOrigins.join(" ")}; font-src 'self' data: ${policy.networkOrigins.join(" ")}; worker-src 'self' blob:; form-action 'self'`;
    // CSP policies intersect. A later settings change cannot silently loosen this document.
    if (![...document.querySelectorAll<HTMLMetaElement>("meta[data-studio-industry]")].some(meta => meta.content === content)) {
      const meta = document.createElement("meta"); meta.httpEquiv = "Content-Security-Policy"; meta.content = content; meta.dataset.studioIndustry = policy.mode; document.head.appendChild(meta);
    }
  }
  return policy;
}
export async function initializeAiPolicy(): Promise<EffectiveAiPolicy> {
  if (initializing) return initializing;
  initializing = (async () => {
    const local = readAiRestrictions();
    const policy = await refreshAiPolicy();
    // Existing explicit opt-outs always survive the first account-settings migration.
    const projects = { ...policy.restrictions.projects };
    for (const [id, off] of Object.entries(local.projects)) projects[id] = [...new Set([...(projects[id] ?? []), ...off])];
    const restrictions = { off: [...new Set([...policy.restrictions.off, ...local.off])], projects };
    localStorage.setItem(AI_SWITCH_KEY, JSON.stringify(restrictions));
    if (JSON.stringify(restrictions) !== JSON.stringify(policy.restrictions)) return saveGlobalAiSettings(policy.controls);
    localStorage.setItem(CONTROLS_KEY, JSON.stringify(policy.controls));
    return policy;
  })().finally(() => { initializing = null; });
  return initializing;
}
export async function saveGlobalAiSettings(controls: AgentControls = readAgentControls()): Promise<EffectiveAiPolicy> {
  const token = await useAccountStore.getState().getValidToken();
  if (!token) throw new AIError("AUTH_REQUIRED", "Sign in to save global AI settings.", false, 401);
  const parsed = agentControlsSchema.parse(controls);
  const current = getAiPolicySnapshot(), hosted = current?.mode === "industry-gateway";
  const restrictions = readAiRestrictions();
  let internal: EffectiveAiPolicy | undefined;
  if (hosted && gatewayToken && current.gatewayOrigin) {
    const gateway = await (originalFetch ?? fetch)(`${new URL(current.gatewayOrigin).origin}/api/studio/ai/settings`, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${gatewayToken}` }, body: JSON.stringify({ restrictions, controls: parsed }), redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15000) });
    const saved = await gateway.json(); if (!gateway.ok) throw new Error(saved.message ?? "Company AI restrictions could not be saved.");
    internal = saved.policy;
  } else if (hosted && JSON.stringify(parsed.excludedColumns) !== JSON.stringify(current.controls.excludedColumns)) throw new Error("Connect the company gateway before saving private column restrictions.");
  // Column names can reveal company schema. Only the company gateway receives them.
  const publicControls = hosted ? { ...parsed, excludedColumns: [] } : parsed;
  const response = await fetch("/api/studio/ai/settings", { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ restrictions, controls: publicControls }), signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? "AI settings could not be saved.");
  localStorage.setItem(CONTROLS_KEY, JSON.stringify(parsed));
  const effective = internal ? restrictWithGatewayPolicy(result.policy, internal) : hosted ? { ...result.policy, controls: { ...result.policy.controls, excludedColumns: parsed.excludedColumns } } : result.policy;
  publishAiPolicy(effective);
  rememberAiPolicy(result.policy);
  return effective;
}
export async function connectIndustryGateway(token: string): Promise<void> {
  const policy = getAiPolicySnapshot();
  if (policy?.mode !== "industry-gateway" || !policy.gatewayOrigin || !approvedOrigin(policy.gatewayOrigin, [policy.gatewayOrigin])) throw new Error("Your administrator must configure an HTTPS internal gateway first.");
  // Token stays in memory. No company credential is written to public settings or localStorage.
  let response: Response;
  try { response = await (originalFetch ?? fetch)(`${new URL(policy.gatewayOrigin).origin}/api/studio/ai/settings`, { headers: { Authorization: `Bearer ${token}` }, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15000) }); }
  catch {
    for (const permission of ["local-network", "loopback-network", "local-network-access"]) {
      let state: PermissionState | undefined;
      try { state = (await navigator.permissions?.query({ name: permission as PermissionName }))?.state; } catch { /* Unsupported permission names are expected across browsers. */ }
      if (state === "denied") throw new Error("Your browser denied company-network access. Allow local network access in this site's permissions, then reconnect the gateway.");
    }
    throw new Error("The company gateway could not be reached. Check its HTTPS certificate, allowed origins, browser network permission and service availability, then reconnect. No cloud fallback was attempted.");
  }
  if (!response.ok) throw new Error("Internal gateway authentication or connection failed.");
  const result = await response.json();
  if (result.policy?.mode !== "industry-self-hosted") throw new Error("The gateway must enforce an internal-only installation policy.");
  gatewayToken = token;
  await refreshAiPolicy();
}
export function gatewayConnected() { return gatewayToken !== null; }
export function disconnectIndustryGateway() { gatewayToken = null; abortAiFeature("all"); }
function pathFeature(path: string): AiFeature | null {
  return featureForAiPath(path);
}
/** Central browser transport guard, including old AI surfaces and non-AI data connectors. */
export function installAiNetworkGuard(): () => void {
  if (originalFetch || typeof window === "undefined") return () => {};
  const native = window.fetch.bind(window); originalFetch = native;
  const metadataPath = (path: string) => ["/api/studio/ai/settings", "/api/studio/ai/policy", "/api/studio/ai/policy/members", "/api/user/me"].includes(path) || path.startsWith("/api/auth/") || path.startsWith("/api/account/");
  const checkDestination = (raw: string) => {
    const policy = getAiPolicySnapshot();
    const url = new URL(raw.replace(/^wss:/, "https:").replace(/^ws:/, "http:"), window.location.href);
    const own = url.origin === window.location.origin;
    const metadata = metadataPath(url.pathname);
    if (!policy) {
      if (window.location.pathname.startsWith("/studio") && (!own || url.pathname.startsWith("/api/") && !metadata)) throw new AIError("POLICY_UNAVAILABLE", "Verify the workspace policy in AI settings before connecting a data service.", false, 503);
      return;
    }
    if (policy.mode === "normal") return;
    if (own && url.pathname === "/api/analytics") throw new AIError("DESTINATION_BLOCKED", "Usage analytics is disabled by industry policy.", false, 403);
    if (own && (policy.mode === "industry-self-hosted" || metadata || !url.pathname.startsWith("/api/"))) return;
    if (!approvedOrigin(url.href, [...policy.networkOrigins, ...policy.providerOrigins, ...(policy.gatewayOrigin ? [policy.gatewayOrigin] : [])])) throw new AIError("DESTINATION_BLOCKED", "Industry policy blocked this network destination.", false, 403);
  };
  /** Offline AI: logs the request and refuses it when it is AI traffic (see lib/ai/offline.ts). Does nothing while the switch is off. */
  const offline = (raw: string, method?: string, body?: unknown) => guardOffline({ url: new URL(raw.replace(/^wss:/, "https:").replace(/^ws:/, "http:"), window.location.href), method, body, ownOrigin: window.location.origin });
  const guarded: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    offline(url.href, init?.method ?? (input instanceof Request ? input.method : "GET"), init?.body ?? undefined);
    const policy = getAiPolicySnapshot();
    const feature = pathFeature(url.pathname);
    const projectId = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("x-studio-project") ?? getActiveProjectId();
    const requestController = new AbortController();
    const sourceSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = AbortSignal.any([requestController.signal, ...(sourceSignal ? [sourceSignal] : [])]);
    const done = feature ? trackAiRequest(feature, requestController, projectId) : () => {};
    let handedOff = false;
    const tracked = (response: Response) => {
      if (!feature || !response.body) return response;
      handedOff = true;
      const reader = response.body.getReader();
      return new Response(new ReadableStream({
        async pull(controller) { try { const next = await reader.read(); if (next.done) { done(); controller.close(); } else controller.enqueue(next.value); } catch (error) { done(); controller.error(error); } },
        async cancel(reason) { try { await reader.cancel(reason); } finally { done(); } },
      }), { status: response.status, statusText: response.statusText, headers: response.headers });
    };
    try {
      if (!policy) checkDestination(url.href);
      if (feature) {
        if (!policy) throw new AIError("POLICY_UNAVAILABLE", "AI policy must be loaded before sending data.", false, 503);
        const reason = policyOffReason(policy, feature, projectId);
        if (reason) throw new AIError("AI_DISABLED", reason, false, 403);
        const local = readAiRestrictions();
        const disabled = [...local.off, ...(projectId ? local.projects[projectId] ?? [] : [])];
        if (disabled.includes("all") || disabled.includes("model") || disabled.includes(feature) || feature === "inline" && disabled.includes("copilot")) throw new AIError("AI_DISABLED", "Disabled in AI settings.", false, 403);
      }
      if (policy && policy.mode !== "normal") {
        const own = url.origin === window.location.origin;
        const metadata = ["/api/studio/ai/settings", "/api/studio/ai/policy", "/api/studio/ai/policy/members"].includes(url.pathname);
        if (policy.mode === "industry-gateway" && own && url.pathname.startsWith("/api/studio/") && !metadata) {
          if (!policy.gatewayOrigin || !gatewayToken) throw new AIError("INTERNAL_GATEWAY_REQUIRED", "Connect the approved internal gateway in AI settings.", false, 403);
          const destination = `${new URL(policy.gatewayOrigin).origin}${url.pathname}${url.search}`;
          const request = new Request(input instanceof Request ? input : url, init);
          const headers = new Headers(request.headers); headers.set("Authorization", `Bearer ${gatewayToken}`);
          return tracked(await native(new Request(destination, { method: request.method, headers, body: ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer(), signal, redirect: "error", credentials: "omit" })));
        }
        const approved = [...policy.networkOrigins, ...policy.providerOrigins, ...(policy.gatewayOrigin ? [policy.gatewayOrigin] : [])];
        if (!own && !approvedOrigin(url.href, approved)) throw new AIError("DESTINATION_BLOCKED", "Industry policy blocked an external network destination.", false, 403);
        checkDestination(url.href);
        return tracked(await native(input, { ...init, signal, redirect: "error" }));
      }
      return tracked(await native(input, { ...init, signal }));
    } finally { if (!handedOff) done(); }
  };
  window.fetch = guarded;
  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(this: XMLHttpRequest, method: string, url: string | URL, ...args: unknown[]) {
    offline(String(url), method);
    checkDestination(String(url));
    return Reflect.apply(nativeOpen, this, [method, url, ...args]);
  } as typeof nativeOpen;
  const NativeSocket = window.WebSocket;
  class GuardedSocket extends NativeSocket { constructor(url: string | URL, protocols?: string | string[]) { offline(String(url), "GET"); checkDestination(String(url)); super(url, protocols); } }
  window.WebSocket = GuardedSocket;
  const nativeBeacon = navigator.sendBeacon?.bind(navigator);
  if (nativeBeacon) navigator.sendBeacon = (url, data) => { try { offline(String(url), "POST", data); checkDestination(String(url)); return nativeBeacon(url, data); } catch { return false; } };
  const changed = () => {
    const policy = getAiPolicySnapshot();
    if (policy) {
      for (const feature of ["all", "model", "globalAgent", "copilot", "research", "inline", "assist"] as const) if (policyOffReason(policy, feature)) abortAiFeature(feature);
      for (const [projectId, off] of Object.entries(policy.restrictions.projects)) for (const feature of off) abortAiFeature(feature, projectId);
    }
    const local = readAiRestrictions();
    for (const feature of local.off) abortAiFeature(feature);
    for (const [projectId, off] of Object.entries(local.projects)) for (const feature of off) abortAiFeature(feature, projectId);
  };
  const storage = (event: StorageEvent) => { if (event.key === AI_SWITCH_KEY) { changed(); window.dispatchEvent(new Event("studio:aiPolicyChanged")); } };
  window.addEventListener("studio:aiPolicyChanged", changed); window.addEventListener("storage", storage);
  return () => { if (window.fetch === guarded) window.fetch = native; XMLHttpRequest.prototype.open = nativeOpen; window.WebSocket = NativeSocket; if (nativeBeacon) navigator.sendBeacon = nativeBeacon; originalFetch = null; window.removeEventListener("studio:aiPolicyChanged", changed); window.removeEventListener("storage", storage); };
}
