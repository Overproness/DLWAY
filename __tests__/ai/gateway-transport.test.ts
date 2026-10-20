import { afterEach, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { effectivePolicy, agentControlsSchema, restrictionsSchema, policyLayerSchema } from "@/lib/ai/policy";
import { publishAiPolicy } from "@/lib/ai/policy-state";
import { connectIndustryGateway, disconnectIndustryGateway, installAiNetworkGuard, saveGlobalAiSettings } from "@/lib/ai/policy-client";
import { setAiSwitch } from "@/lib/ai/switches";
vi.mock("@/lib/account-store", () => ({ useAccountStore: { getState: () => ({ getValidToken: async () => "public-account-token" }) } }));
let cleanup = () => {};
afterEach(() => { cleanup(); disconnectIndustryGateway(); publishAiPolicy(null); vi.unstubAllGlobals(); });
it("holds project and external requests until a cold Studio session has verified its policy", async () => {
  const dom = new JSDOM("", { url: "https://studio.public.test/studio/data" }), win = dom.window;
  vi.stubGlobal("window", win); vi.stubGlobal("document", win.document); vi.stubGlobal("navigator", win.navigator); vi.stubGlobal("XMLHttpRequest", win.XMLHttpRequest); vi.stubGlobal("localStorage", win.localStorage); vi.stubGlobal("Event", win.Event);
  const network = vi.fn(async () => Response.json({ ok: true })); win.fetch = network;
  publishAiPolicy(null); cleanup = installAiNetworkGuard();
  for (const destination of ["/api/studio/database/connections", "/api/analytics", "https://external.test/runtime"]) await expect(win.fetch(destination)).rejects.toThrow(/policy/);
  expect(() => new win.XMLHttpRequest().open("POST", "https://external.test")).toThrow(/policy/);
  expect(() => new win.WebSocket("wss://external.test")).toThrow(/policy/);
  expect(network).not.toHaveBeenCalled();
  await win.fetch("/api/studio/ai/settings"); await win.fetch("/api/user/me");
  expect(network).toHaveBeenCalledTimes(2); dom.window.close();
});
it("sends company payloads directly to the internal gateway and blocks external fallback, XHR, and sockets", async () => {
  const dom = new JSDOM("", { url: "https://studio.public.test" }), win = dom.window;
  vi.stubGlobal("window", win); vi.stubGlobal("document", win.document); vi.stubGlobal("navigator", win.navigator); vi.stubGlobal("XMLHttpRequest", win.XMLHttpRequest); vi.stubGlobal("localStorage", win.localStorage); vi.stubGlobal("Event", win.Event);
  const layer = policyLayerSchema.parse({ mode: "industry-gateway", gatewayOrigin: "https://gateway.company.test", providerOrigins: ["https://model.company.test"], networkOrigins: ["https://gateway.company.test"], models: ["internal"] });
  const policy = effectivePolicy(layer, null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
  const internal = effectivePolicy(policyLayerSchema.parse({ ...layer, mode: "industry-self-hosted" }), null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
  const requests: { url: string; body: string; authorization: string | null }[] = [];
  win.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(new URL(String(input), win.location.origin), init);
    const body = ["POST", "PATCH"].includes(request.method) ? await request.clone().text() : "";
    requests.push({ url: request.url, body, authorization: request.headers.get("authorization") });
    if (request.url.includes("/ai/settings")) {
      const selected = request.url.startsWith("https://gateway.") ? internal : policy;
      if (request.method === "PATCH") { selected.controls = JSON.parse(body).controls; selected.restrictions = JSON.parse(body).restrictions; }
      return Response.json({ policy: selected });
    }
    return Response.json({ ok: true });
  }) as typeof fetch;
  publishAiPolicy(policy); cleanup = installAiNetworkGuard(); vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => win.fetch(...args));
  await expect(win.fetch("/api/studio/database/connections")).rejects.toThrow(/gateway/);
  await connectIndustryGateway("short-lived-company-token");
  await win.fetch("/api/studio/ai/agent/turn", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer public-account-token" }, body: JSON.stringify({ companyPayload: "private-company-value" }) });
  const payloads = requests.filter(request => request.body.includes("private-company-value")); expect(payloads).toHaveLength(1); expect(payloads[0].url).toBe("https://gateway.company.test/api/studio/ai/agent/turn"); expect(payloads[0].authorization).toBe("Bearer short-lived-company-token");
  expect(requests.filter(request => request.url.startsWith(win.location.origin)).every(request => request.url.endsWith("/ai/settings") && !request.body)).toBe(true);
  const saved = await saveGlobalAiSettings({ ...policy.controls, excludedColumns: ["private_company_revenue"] });
  expect(saved.controls.excludedColumns).toEqual(["private_company_revenue"]);
  const privateRules = requests.filter(request => request.body.includes("private_company_revenue"));
  expect(privateRules).toHaveLength(1); expect(privateRules[0].url).toBe("https://gateway.company.test/api/studio/ai/settings");
  expect(requests.filter(request => request.url.startsWith(win.location.origin)).every(request => !request.body.includes("private_company_revenue"))).toBe(true);
  await expect(win.fetch("https://external.test/api", { body: "private", method: "POST" })).rejects.toThrow(/blocked/);
  expect(() => new win.XMLHttpRequest().open("POST", "https://external.test")).toThrow(/blocked/);
  expect(() => new win.WebSocket("wss://external.test")).toThrow(/blocked/);
  publishAiPolicy({ ...policy, restrictions: { off: ["all"], projects: {} } });
  await expect(win.fetch("/api/studio/ai/models", { method: "POST", body: "{}" })).rejects.toThrow(/Disabled/);
  await win.fetch("/api/studio/database/connections", { method: "GET" });
  dom.window.close();
});
it("aborts only the disabled project's Copilot streams and preserves independently enabled surfaces", async () => {
  const dom = new JSDOM("", { url: "https://studio.public.test" }), win = dom.window;
  vi.stubGlobal("window", win); vi.stubGlobal("document", win.document); vi.stubGlobal("navigator", win.navigator); vi.stubGlobal("XMLHttpRequest", win.XMLHttpRequest); vi.stubGlobal("localStorage", win.localStorage); vi.stubGlobal("Event", win.Event);
  const policy = effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
  const signals: AbortSignal[] = [];
  win.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init!.signal!; signals.push(signal);
    return new Response(new ReadableStream({ start(controller) { signal.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true }); } }));
  }) as typeof fetch;
  publishAiPolicy(policy); cleanup = installAiNetworkGuard();
  const copilot = await win.fetch("/api/studio/copilot", { headers: { "X-Studio-Project": "one" } });
  const agent = await win.fetch("/api/studio/ai/agent/turn", { headers: { "X-Studio-Project": "one" } });
  const other = await win.fetch("/api/studio/copilot", { headers: { "X-Studio-Project": "two" } });
  setAiSwitch("copilot", false, { projectId: "one" });
  await expect(copilot.body!.getReader().read()).rejects.toThrow("Aborted");
  expect(signals.map(signal => signal.aborted)).toEqual([true, false, false]);
  await expect(win.fetch("/api/studio/copilot", { headers: { "X-Studio-Project": "one" } })).rejects.toThrow(/Disabled/);
  setAiSwitch("all", false);
  for (const path of ["/api/studio/ai/models", "/api/studio/ai/test", "/api/studio/ai/completion", "/api/studio/ai/agent/turn", "/api/studio/research/task"]) await expect(win.fetch(path)).rejects.toThrow(/Disabled/);
  await expect(agent.body!.getReader().read()).rejects.toThrow("Aborted");
  await expect(other.body!.getReader().read()).rejects.toThrow("Aborted"); dom.window.close();
});
it("explains denied browser network permission without trying a fallback endpoint", async () => {
  const dom = new JSDOM("", { url: "https://studio.public.test" }), win = dom.window;
  vi.stubGlobal("window", win); vi.stubGlobal("document", win.document); vi.stubGlobal("navigator", win.navigator); vi.stubGlobal("XMLHttpRequest", win.XMLHttpRequest); vi.stubGlobal("localStorage", win.localStorage); vi.stubGlobal("Event", win.Event);
  Object.defineProperty(win.navigator, "permissions", { value: { query: vi.fn(async () => ({ state: "denied" })) } });
  const policy = effectivePolicy(policyLayerSchema.parse({ mode: "industry-gateway", gatewayOrigin: "https://gateway.company.test" }), null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
  const network = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => { throw new TypeError("Failed to fetch"); }); win.fetch = network;
  publishAiPolicy(policy); cleanup = installAiNetworkGuard();
  await expect(connectIndustryGateway("short-lived-company-token")).rejects.toThrow(/denied company-network access/);
  expect(network).toHaveBeenCalledTimes(1); expect(network.mock.calls[0][0]).toBe("https://gateway.company.test/api/studio/ai/settings"); dom.window.close();
});
