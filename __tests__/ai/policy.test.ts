import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { agentControlsSchema, assertProviderAllowed, effectivePolicy, featureForAiPath, policyLayerSchema, policyOffReason, restrictionsSchema } from "@/lib/ai/policy";
import { isAiEnabled, setAiSwitch } from "@/lib/ai/switches";
import { abortAiFeature, publishAiPolicy, trackAiRequest } from "@/lib/ai/policy-state";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { industryConnectSources } from "@/lib/ai/network-policy";
beforeEach(() => { installLocalStorageShim(); publishAiPolicy(null); });
afterEach(() => { publishAiPolicy(null); uninstallLocalStorageShim(); });
describe("global AI policy", () => {
  it("preserves legacy provider and rule opt-outs without coupling Copilot to the global agent", () => {
    setAiSwitch("model", false); expect(isAiEnabled("copilot")).toBe(false); expect(isAiEnabled("globalAgent")).toBe(false); expect(isAiEnabled("research")).toBe(false); expect(isAiEnabled("assist")).toBe(true);
    setAiSwitch("model", true); setAiSwitch("copilot", false);
    expect(isAiEnabled("inline")).toBe(false); expect(isAiEnabled("globalAgent")).toBe(true);
    setAiSwitch("research", false); expect(isAiEnabled("globalAgent")).toBe(true);
  });
  it("applies the master switch to all assistants and keeps individual preferences", () => {
    setAiSwitch("research", false); setAiSwitch("all", false);
    for (const feature of ["assist", "copilot", "inline", "globalAgent", "research"] as const) expect(isAiEnabled(feature)).toBe(false);
    setAiSwitch("all", true); expect(isAiEnabled("research")).toBe(false); expect(isAiEnabled("copilot")).toBe(true);
  });
  it("project settings can only restrict global settings", () => {
    setAiSwitch("globalAgent", false, { projectId: "one" }); expect(isAiEnabled("globalAgent", "one")).toBe(false); expect(isAiEnabled("globalAgent", "two")).toBe(true);
    setAiSwitch("globalAgent", false); setAiSwitch("globalAgent", true, { projectId: "one" }); expect(isAiEnabled("globalAgent", "one")).toBe(false);
  });
  it("installation and organization restrictions intersect and cannot be relaxed by users", () => {
    const installation = policyLayerSchema.parse({ mode: "industry-self-hosted", providerOrigins: ["https://ai.company.test"], networkOrigins: ["https://compute.company.test"], models: ["internal-model"], off: ["research"], dailyTokens: 10000 });
    const organization = policyLayerSchema.parse({ mode: "industry-self-hosted", providerOrigins: ["https://external.test"], models: ["internal-model"], dailyTokens: 5000 });
    const combined = effectivePolicy(installation, organization, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
    expect(combined.providerOrigins).toEqual([]); expect(combined.dailyTokens).toBe(5000); expect(policyOffReason(combined, "research")).toMatch(/administrator/);
    expect(() => assertProviderAllowed(combined, "https://external.test", "internal-model")).toThrow(/internal AI/);
    const permitted = effectivePolicy(installation, null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
    expect(() => assertProviderAllowed(permitted, "https://ai.company.test/v1", "internal-model")).not.toThrow();
    expect(() => assertProviderAllowed(permitted, "https://ai.company.test.evil.test/v1", "internal-model")).toThrow();
    expect(() => assertProviderAllowed(permitted, "https://ai.company.test", "other-model")).toThrow(/model/);
  });
  it("revokes only affected AI requests, including dependent inline completions", () => {
    const copilot = new AbortController(), global = new AbortController(), inline = new AbortController();
    const cleanup = [trackAiRequest("copilot", copilot), trackAiRequest("globalAgent", global), trackAiRequest("inline", inline)];
    abortAiFeature("copilot"); expect(copilot.signal.aborted).toBe(true); expect(inline.signal.aborted).toBe(true); expect(global.signal.aborted).toBe(false); cleanup.forEach(fn => fn());
  });
  it("invalidates approvals when installation rules change even if its operator keeps the same revision", () => {
    const restrictions = restrictionsSchema.parse({}), controls = agentControlsSchema.parse({});
    const before = effectivePolicy(policyLayerSchema.parse({ revision: 0 }), null, restrictions, controls);
    const after = effectivePolicy(policyLayerSchema.parse({ revision: 0, off: ["research"] }), null, restrictions, controls);
    expect(after.policyVersion).not.toBe(before.policyVersion);
  });
  it("binds server routes to their actual feature and isolates hosted industry workers from public APIs", () => {
    expect(featureForAiPath("/api/studio/research/task")).toBe("research"); expect(featureForAiPath("/api/studio/ai/agent/turn")).toBe("globalAgent"); expect(featureForAiPath("/api/studio/ai/completion")).toBe("inline");
    const sources = industryConnectSources(policyLayerSchema.parse({ mode: "industry-gateway", gatewayOrigin: "https://gateway.company.test" }), "https://studio.public.test", true);
    expect(sources).not.toContain("'self'"); expect(sources.some(value => value.includes("studio.public.test"))).toBe(false); expect(sources).toContain("https://gateway.company.test");
  });
});
