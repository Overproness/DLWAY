import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { agentControlsSchema, effectiveAiPolicySchema, effectivePolicy, policyLayerSchema, restrictionsSchema, type EffectiveAiPolicy } from "@/lib/ai/policy";
import { getAiPolicySnapshot, publishAiPolicy } from "@/lib/ai/policy-state";
import { applyCachedAiPolicy, installAiNetworkGuard, POLICY_CACHE_MAX_AGE_MS, readCachedAiPolicy, refreshAiPolicy } from "@/lib/ai/policy-client";

const account = vi.hoisted(() => ({ userId: "user-1" as string | undefined }));
vi.mock("@/lib/account-store", () => ({ useAccountStore: { getState: () => ({ user: account.userId ? { id: account.userId } : null, getValidToken: async () => "account-token" }) } }));

const CACHE_KEY = "studio:ai:policy-cache:v1";
const normal = () => effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
const company = () => effectivePolicy(policyLayerSchema.parse({ mode: "industry-self-hosted", networkOrigins: ["https://internal.company.test"], providerOrigins: ["https://model.company.test"], models: ["internal"] }), null,
  restrictionsSchema.parse({}), agentControlsSchema.parse({}), { organizationId: "company", role: "member" });

let win: JSDOM["window"];
let cleanup = () => {};
let network: ReturnType<typeof vi.fn>;

/** A browser tab: a page of Studio whose own server answers /api/studio/ai/settings with `served` (or fails when it is null) and everything else with ok. */
function openTab(served: EffectiveAiPolicy | null) {
  cleanup();
  network = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/studio/ai/settings")) return served ? Response.json({ policy: served, usage: { requests: 0, tokens: 0, surfaces: {}, costUsd: null } }) : new Response("down", { status: 503 });
    return Response.json({ ok: true });
  });
  win.fetch = network as unknown as typeof fetch;
  publishAiPolicy(null);
  cleanup = installAiNetworkGuard();
  vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => win.fetch(...args));
}
const askedTheServer = () => network.mock.calls.some(([input]) => String(input).includes("/api/studio/ai/settings"));
const keep = (entry: object) => win.localStorage.setItem(CACHE_KEY, JSON.stringify(entry));

beforeEach(() => {
  const dom = new JSDOM("", { url: "https://studio.public.test/studio/data" });
  win = dom.window;
  account.userId = "user-1";
  for (const [name, value] of Object.entries({ window: win, document: win.document, navigator: win.navigator, XMLHttpRequest: win.XMLHttpRequest, localStorage: win.localStorage, Event: win.Event })) vi.stubGlobal(name, value);
});
afterEach(() => { cleanup(); cleanup = () => {}; publishAiPolicy(null); vi.unstubAllGlobals(); win.close(); });

describe("the policy kept in the browser", () => {
  it("lets a new page load reach other sites at once, without asking the server first", async () => {
    openTab(normal());
    await refreshAiPolicy();
    expect(win.localStorage.getItem(CACHE_KEY)).toContain("user-1");

    // The next visit: nothing in memory, the server not asked yet. A cold session would refuse this.
    openTab(normal());
    await expect(win.fetch("https://huggingface.co/api/models")).rejects.toThrow(/policy/);
    expect(applyCachedAiPolicy("user-1")).toBe(true);
    await expect(win.fetch("https://huggingface.co/api/models")).resolves.toBeInstanceOf(Response);
    expect(askedTheServer()).toBe(false);
  });

  it("keeps a company's limits in force from the first request of the next visit", async () => {
    openTab(company());
    await refreshAiPolicy();

    openTab(company());
    expect(applyCachedAiPolicy("user-1")).toBe(true);
    expect(getAiPolicySnapshot()?.mode).toBe("industry-self-hosted");
    await expect(win.fetch("https://external.test/model")).rejects.toThrow(/blocked/);
    await expect(win.fetch("https://internal.company.test/data")).resolves.toBeInstanceOf(Response);
  });

  it("keeps the last answer when the server cannot be reached, instead of holding everything", async () => {
    openTab(normal());
    await refreshAiPolicy();

    openTab(null);
    applyCachedAiPolicy("user-1");
    await expect(refreshAiPolicy()).rejects.toThrow(/could not be verified/);
    await expect(win.fetch("https://huggingface.co/api/models")).resolves.toBeInstanceOf(Response);
  });

  it("replaces the kept copy as soon as the server says something else", async () => {
    openTab(normal());
    await refreshAiPolicy();

    openTab(company());
    applyCachedAiPolicy("user-1");
    await win.fetch("https://external.test/model");
    await refreshAiPolicy();
    await expect(win.fetch("https://external.test/model")).rejects.toThrow(/blocked/);
    expect(readCachedAiPolicy("user-1")?.mode).toBe("industry-self-hosted");
  });

  it("still waits for the first answer when the browser has nothing kept", async () => {
    openTab(normal());
    expect(applyCachedAiPolicy("user-1")).toBe(false);
    await expect(win.fetch("https://huggingface.co/api/models")).rejects.toThrow(/policy/);
    await expect(win.fetch("/api/studio/database/connections")).rejects.toThrow(/policy/);
  });

  it("does not use a copy that belongs to someone else, is old, is damaged or was changed by hand", () => {
    const good = { v: 1, userId: "user-1", savedAt: Date.now(), policy: normal() };
    keep(good);
    expect(readCachedAiPolicy("user-1")?.mode).toBe("normal");
    expect(readCachedAiPolicy("user-2")).toBeNull();
    expect(readCachedAiPolicy("user-1", Date.now() + POLICY_CACHE_MAX_AGE_MS + 60_000)).toBeNull();
    keep({ ...good, savedAt: Date.now() + 3_600_000 });
    expect(readCachedAiPolicy("user-1")).toBeNull();
    keep({ ...good, v: 2 });
    expect(readCachedAiPolicy("user-1")).toBeNull();
    keep({ ...good, policy: { ...normal(), mode: "everything-allowed" } });
    expect(readCachedAiPolicy("user-1")).toBeNull();
    keep({ ...good, policy: { ...normal(), extra: true } });
    expect(readCachedAiPolicy("user-1")).toBeNull();
    keep({ ...good, policy: { ...normal(), controls: { maxRequests: 0 } } });
    expect(readCachedAiPolicy("user-1")).toBeNull();
    win.localStorage.setItem(CACHE_KEY, "{not json");
    expect(readCachedAiPolicy("user-1")).toBeNull();
    win.localStorage.removeItem(CACHE_KEY);
    expect(readCachedAiPolicy("user-1")).toBeNull();
  });

  it("never replaces a policy that is already in force", () => {
    keep({ v: 1, userId: "user-1", savedAt: Date.now(), policy: normal() });
    publishAiPolicy(company());
    expect(applyCachedAiPolicy("user-1")).toBe(false);
    expect(getAiPolicySnapshot()?.mode).toBe("industry-self-hosted");
  });

  it("writes nothing when nobody is signed in", async () => {
    account.userId = undefined;
    openTab(normal());
    await refreshAiPolicy();
    expect(win.localStorage.getItem(CACHE_KEY)).toBeNull();
  });

  it("accepts exactly what the server builds, so the copy is not silently thrown away", () => {
    for (const policy of [normal(), company()]) expect(effectiveAiPolicySchema.parse(policy)).toEqual(policy);
  });
});
