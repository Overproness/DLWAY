import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { agentControlsSchema, effectivePolicy, policyLayerSchema, restrictionsSchema } from "@/lib/ai/policy";
import { publishAiPolicy } from "@/lib/ai/policy-state";
import { installAiNetworkGuard } from "@/lib/ai/policy-client";
import {
  clearRequestLog,
  exportRequestLog,
  getLocalModelOrigin,
  getRequestLog,
  isOfflineAi,
  loopbackOrigin,
  offlineSummary,
  offlineVerdict,
  recordRequest,
  REQUEST_LOG_LIMIT,
  setLocalModelOrigin,
  setOfflineAi,
  sizeOfBody,
} from "@/lib/ai/offline";

vi.mock("@/lib/account-store", () => ({ useAccountStore: { getState: () => ({ getValidToken: async () => "token" }) } }));

let cleanup = () => {};
let dom: JSDOM;
const network = vi.fn();

/** A Studio page at a public address with the normal AI policy and the guard installed, and the network replaced by a mock. */
function studio() {
  dom = new JSDOM("", { url: "https://studio.public.test/studio/data" });
  const win = dom.window;
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  vi.stubGlobal("navigator", win.navigator);
  vi.stubGlobal("XMLHttpRequest", win.XMLHttpRequest);
  vi.stubGlobal("localStorage", win.localStorage);
  vi.stubGlobal("Event", win.Event);
  network.mockReset();
  network.mockImplementation(async () => Response.json({ ok: true }));
  win.fetch = network as unknown as typeof fetch;
  publishAiPolicy(effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({})));
  cleanup = installAiNetworkGuard();
  return win;
}

beforeEach(() => clearRequestLog());
afterEach(() => {
  cleanup();
  cleanup = () => {};
  publishAiPolicy(null);
  vi.unstubAllGlobals();
  dom?.window.close();
});

it("accepts only an address on this computer for the local model", () => {
  expect(loopbackOrigin("http://127.0.0.1:11434")).toBe("http://127.0.0.1:11434");
  expect(loopbackOrigin("localhost:8080")).toBe("http://localhost:8080");
  expect(loopbackOrigin("http://localhost:1234/v1/chat/completions?x=1")).toBe("http://localhost:1234");
  expect(loopbackOrigin("http://[::1]:11434")).toBe("http://[::1]:11434");
  expect(loopbackOrigin("http://127.1.2.3:9")).toBe("http://127.1.2.3:9");
  for (const bad of ["https://127.0.0.1:11434", "http://192.168.1.20:11434", "http://my-server.lan:11434", "https://api.openai.com", "http://user:pw@127.0.0.1:1", "http://127.0.0.1.evil.test:80", "", "not a url"]) expect(loopbackOrigin(bad)).toBeNull();
});

it("classifies what Offline AI would do with each kind of request", () => {
  const own = "https://studio.public.test";
  const local = "http://127.0.0.1:11434";
  const at = (path: string) => new URL(path, own);
  expect(offlineVerdict(at("/api/studio/ai/agent/turn"), own, local)).toMatchObject({ kind: "ai", allowed: false });
  expect(offlineVerdict(at("/api/studio/copilot"), own, null)).toMatchObject({ kind: "ai", allowed: false });
  expect(offlineVerdict(at("/api/studio/research/extract"), own, null)).toMatchObject({ kind: "ai", allowed: false });
  expect(offlineVerdict(at("/api/analytics"), own, null)).toMatchObject({ kind: "analytics", allowed: false });
  expect(offlineVerdict(new URL("http://127.0.0.1:11434/v1/chat/completions"), own, local)).toEqual({ kind: "local-model", allowed: true, reason: null });
  // Another port on this computer is not the model the person chose.
  expect(offlineVerdict(new URL("http://127.0.0.1:9999/x"), own, local)).toMatchObject({ kind: "other", allowed: true });
  expect(offlineVerdict(at("/api/studio/ai/settings"), own, null)).toMatchObject({ kind: "other", allowed: true });
  expect(offlineVerdict(new URL("https://api.anthropic.com/v1/messages"), own, local)).toMatchObject({ kind: "other", allowed: true });
});

it("keeps the switch and the model address in the browser, and refuses an address that is not on this computer", () => {
  studio();
  expect(isOfflineAi()).toBe(false);
  expect(setOfflineAi(true)).toBe(true);
  expect(isOfflineAi()).toBe(true);
  expect(setLocalModelOrigin("http://192.168.0.9:11434")).toBeNull();
  expect(getLocalModelOrigin()).toBeNull();
  expect(setLocalModelOrigin("localhost:11434")).toBe("http://localhost:11434");
  expect(getLocalModelOrigin()).toBe("http://localhost:11434");
  expect(setLocalModelOrigin(null)).toBeNull();
  expect(getLocalModelOrigin()).toBeNull();
  setOfflineAi(false);
  expect(isOfflineAi()).toBe(false);
});

it("with Offline AI on, refuses every AI route, XHR, socket and beacon, and never lets one reach the network", async () => {
  const win = studio();
  setOfflineAi(true);
  for (const path of ["/api/studio/ai/agent/turn", "/api/studio/copilot", "/api/studio/ai/completion", "/api/studio/ai/models", "/api/studio/research/task"]) {
    await expect(win.fetch(path, { method: "POST", body: JSON.stringify({ secret: "private-prompt" }) })).rejects.toThrow(/Offline AI is on/);
  }
  await expect(win.fetch("/api/analytics", { method: "POST", body: "{}" })).rejects.toThrow(/analytics is paused/);
  expect(() => new win.XMLHttpRequest().open("POST", "/api/studio/ai/completion")).toThrow(/Offline AI is on/);
  expect(network).not.toHaveBeenCalled();
});

it("lets the model on this computer through, and everything else the Studio does, and logs it all without a payload", async () => {
  const win = studio();
  setLocalModelOrigin("http://127.0.0.1:11434");
  setOfflineAi(true);
  await win.fetch("http://127.0.0.1:11434/v1/chat/completions?token=abc", { method: "POST", body: JSON.stringify({ messages: [{ content: "private-prompt-text" }] }) });
  await win.fetch("/api/studio/ai/settings");
  await expect(win.fetch("/api/studio/ai/agent/turn", { method: "POST", body: "x".repeat(2000) })).rejects.toThrow();
  const log = getRequestLog();
  expect(log.map((e) => [e.method, e.destination, e.kind, e.allowed])).toEqual([
    ["POST", "http://127.0.0.1:11434/v1/chat/completions", "local-model", true],
    ["GET", "https://studio.public.test/api/studio/ai/settings", "other", true],
    ["POST", "https://studio.public.test/api/studio/ai/agent/turn", "ai", false],
  ]);
  expect(log[0].bytes).toBeGreaterThan(20);
  expect(log[2].bytes).toBe(2000);
  expect(log[2].reason).toMatch(/Offline AI is on/);
  // No payload, no query string, no credential anywhere in what is kept or exported.
  const text = exportRequestLog() + JSON.stringify(log);
  expect(text).not.toMatch(/private-prompt|token=abc|Bearer|messages/);
  expect(offlineSummary(log, "http://127.0.0.1:11434")).toBe("Model on this computer (127.0.0.1:11434) · 1 local request · 1 blocked");
  expect(JSON.parse(exportRequestLog()).requests).toHaveLength(3);
});

it("logs nothing and blocks nothing while it is off", async () => {
  const win = studio();
  await win.fetch("/api/studio/ai/agent/turn", { method: "POST", body: "{}" });
  await win.fetch("/api/analytics", { method: "POST", body: "{}" });
  expect(network).toHaveBeenCalledTimes(2);
  expect(getRequestLog()).toEqual([]);
});

it("stops an AI request that is already running the moment it is turned on", async () => {
  const win = studio();
  network.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => new Response(new ReadableStream({ start(controller) { init!.signal!.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true }); } })));
  const running = await win.fetch("/api/studio/ai/agent/turn", { headers: { "X-Studio-Project": "one" } });
  setOfflineAi(true);
  await expect(running.body!.getReader().read()).rejects.toThrow("Aborted");
});

it("keeps the log to its limit, newest last, and clears it", () => {
  for (let i = 0; i < REQUEST_LOG_LIMIT + 25; i++) recordRequest({ method: "GET", destination: `https://x.test/${i}`, kind: "other", allowed: true, reason: null, bytes: 0 });
  const log = getRequestLog();
  expect(log).toHaveLength(REQUEST_LOG_LIMIT);
  expect(log[log.length - 1].destination).toBe(`https://x.test/${REQUEST_LOG_LIMIT + 24}`);
  clearRequestLog();
  expect(getRequestLog()).toEqual([]);
});

it("sizes the bodies the browser can size", () => {
  expect(sizeOfBody(undefined)).toBe(0);
  expect(sizeOfBody("héllo")).toBe(6);
  expect(sizeOfBody(new Uint8Array(10))).toBe(10);
  expect(sizeOfBody(new ArrayBuffer(7))).toBe(7);
  expect(sizeOfBody(new Blob(["abcd"]))).toBe(4);
  expect(sizeOfBody(new URLSearchParams({ a: "b" }))).toBe(3);
  expect(sizeOfBody(new ReadableStream())).toBeNull();
});
