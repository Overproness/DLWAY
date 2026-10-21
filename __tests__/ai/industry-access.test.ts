import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IndustryAiCard } from "@/components/studio/settings/IndustryAiCard";
import { agentControlsSchema, effectivePolicy, policyLayerSchema, restrictionsSchema, type EffectiveAiPolicy } from "@/lib/ai/policy";
import { publishAiPolicy } from "@/lib/ai/policy-state";
import { canViewAiSettingsSection } from "@/lib/ai/settings-access";
import { searchFeatures } from "@/lib/search/catalog";

vi.mock("@/lib/account-store", () => ({ useAccountStore: { getState: () => ({ getValidToken: async () => "test-token" }) } }));
vi.mock("@/lib/ai/policy-client", () => ({
  connectIndustryGateway: vi.fn(), disconnectIndustryGateway: vi.fn(), gatewayConnected: () => false, refreshAiPolicy: vi.fn(),
}));

function policy(role: EffectiveAiPolicy["role"] = null, mode: EffectiveAiPolicy["mode"] = "normal") {
  return effectivePolicy(policyLayerSchema.parse({ mode, ...(mode === "industry-gateway" ? { gatewayOrigin: "https://company.test" } : {}) }), null,
    restrictionsSchema.parse({}), agentControlsSchema.parse({}), { organizationId: role ? "company" : null, role });
}

afterEach(() => publishAiPolicy(null));

describe("personal and company AI settings", () => {
  it.each([null, policy()])("hides industry content and search results until company access is verified", current => {
    publishAiPolicy(current);
    expect(renderToStaticMarkup(createElement(IndustryAiCard))).toBe("");
    expect(canViewAiSettingsSection("ai-industry", current)).toBe(false);
    expect(canViewAiSettingsSection("copilot", current)).toBe(true);
    for (const query of ["", "industry", "company gateway"]) {
      expect(searchFeatures(query, "settings", current).some(result => result.destination.section === "ai-industry")).toBe(false);
    }
  });

  it.each(["member", "admin", "owner"] as const)("preserves company settings for a provisioned %s before industry policy is enabled", role => {
    const current = policy(role);
    expect(canViewAiSettingsSection("ai-industry", current)).toBe(true);
    expect(searchFeatures("Industry policy", "settings", current)[0].destination.section).toBe("ai-industry");
  });

  it("lets company members connect a gateway without exposing administration", () => {
    publishAiPolicy(policy("member", "industry-gateway"));
    const html = renderToStaticMarkup(createElement(IndustryAiCard));
    expect(html).toContain("Connect gateway");
    expect(html).not.toContain("Edit organization policy");
    expect(html).not.toContain("Organization members");
  });

  it.each(["admin", "owner"] as const)("shows organization administration to a company %s", role => {
    publishAiPolicy(policy(role));
    const html = renderToStaticMarkup(createElement(IndustryAiCard));
    expect(html).toContain("Edit organization policy");
    expect(html).toContain("Organization members");
  });

  it("retains company installation settings without granting organization administration", () => {
    const current = policy(null, "industry-self-hosted");
    publishAiPolicy(current);
    expect(canViewAiSettingsSection("ai-industry", current)).toBe(true);
    const html = renderToStaticMarkup(createElement(IndustryAiCard));
    expect(html).toContain("Company-hosted Studio");
    expect(html).not.toContain("Edit organization policy");
  });
});
