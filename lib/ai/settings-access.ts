import type { EffectiveAiPolicy } from "./policy";

export type AiSettingsIdentity = Pick<EffectiveAiPolicy, "mode" | "organizationId" | "role">;

/** Membership comes from the server; personal accounts never opt themselves into company settings. */
export function canViewIndustrySettings(policy: AiSettingsIdentity | null | undefined): boolean {
  return !!policy && (policy.mode !== "normal" || !!policy.organizationId);
}

export function canViewAiSettingsSection(section: string | undefined, policy: AiSettingsIdentity | null | undefined): boolean {
  return section !== "ai-industry" || canViewIndustrySettings(policy);
}
