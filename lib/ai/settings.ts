import { z } from "zod";
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from "./providers/registry";
import { getCredential, setCredential, deleteCredential } from "./credentials";
import type { AISettings } from "@/lib/account-store";
const KEY = "studio:ai:v2";
const profileSchema = z.object({ id: z.string(), name: z.string(), provider: z.enum(PROVIDER_IDS), endpoint: z.string(), model: z.string(), credentialRef: z.string(), rememberKey: z.boolean(), testedAt: z.number().nullable() }).strict();
const settingsSchema = z.object({ version: z.literal(2), profiles: z.array(profileSchema).min(1), activeProfileId: z.string(), preferences: z.record(z.string(), z.unknown()), research: z.object({ inheritCopilot: z.literal(true), maxRequests: z.number().int().positive(), maxTokens: z.number().int().positive(), shareImages: z.boolean() }).strict() }).strict();
export type ProviderProfile = z.infer<typeof profileSchema>;
export type AISettingsV2 = z.infer<typeof settingsSchema>;
export function readProviderSettings(): AISettingsV2 | null {
  if (typeof localStorage === "undefined") return null;
  try { return settingsSchema.parse(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { return null; }
}
export function writeProviderSettings(settings: AISettingsV2): void {
  const valid = settingsSchema.parse(settings);
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(valid));
  if (!readProviderSettings()) throw new Error("Provider settings could not be saved.");
  window.dispatchEvent(new CustomEvent("studio:aiSettingsChanged"));
}
function nonSecretPreferences(settings: AISettings): Record<string, unknown> {
  const preferences = { ...settings } as Record<string, unknown>;
  for (const key of ["apiKey", "provider", "baseUrl", "model", "profileId", "rememberKey"]) delete preferences[key];
  return preferences;
}
export function migrateProviderSettings(legacy: AISettings): AISettingsV2 {
  const existing = readProviderSettings(); if (existing) return existing;
  const remembered = typeof localStorage !== 'undefined' && localStorage.getItem('studio:ai') !== null;
  const profile: ProviderProfile = { id: "previous-copilot", name: remembered ? "Previous Copilot connection" : "Default connection", provider: legacy.provider, endpoint: legacy.provider === "anthropic" ? PROVIDERS.anthropic.endpoint : legacy.baseUrl, model: legacy.model, credentialRef: "previous-copilot", rememberKey: remembered, testedAt: null };
  const settings: AISettingsV2 = { version: 2, profiles: [profile], activeProfileId: profile.id, preferences: nonSecretPreferences(legacy), research: { inheritCopilot: true, maxRequests: 60, maxTokens: 250000, shareImages: false } };
  // A corrupt newer record stays available for recovery; a read must never replace it.
  if (typeof localStorage !== 'undefined' && localStorage.getItem(KEY) !== null) return settings;
  setCredential(profile.credentialRef, legacy.apiKey, remembered);
  writeProviderSettings(settings);
  if (typeof localStorage !== "undefined" && getCredential(profile.credentialRef) === legacy.apiKey) localStorage.removeItem("studio:ai");
  return settings;
}
export function resolveProviderSettings(fallback: AISettings, legacy: AISettings): AISettings {
  const settings = readProviderSettings() ?? (typeof localStorage === "undefined" ? null : migrateProviderSettings(legacy));
  if (!settings) return legacy;
  const profile = settings.profiles.find(p => p.id === settings.activeProfileId) ?? settings.profiles[0];
  return { ...fallback, ...settings.preferences, provider: profile.provider, baseUrl: profile.endpoint, model: profile.model, apiKey: getCredential(profile.credentialRef), profileId: profile.id, rememberKey: profile.rememberKey };
}
export function saveProviderFacade(settings: AISettings): void {
  const current = readProviderSettings() ?? migrateProviderSettings(settings);
  const profile = current.profiles.find(p => p.id === (settings.profileId ?? current.activeProfileId)) ?? current.profiles[0];
  const next = { ...profile, provider: settings.provider, endpoint: settings.baseUrl, model: settings.model, rememberKey: settings.rememberKey ?? profile.rememberKey };
  setCredential(next.credentialRef, settings.apiKey, next.rememberKey);
  writeProviderSettings({ ...current, activeProfileId: next.id, profiles: current.profiles.map(p => p.id === next.id ? next : p), preferences: nonSecretPreferences(settings) });
}
export function createProviderProfile(provider: ProviderId): ProviderProfile {
  const current = readProviderSettings(); if (!current) throw new Error("Open provider settings first.");
  const id = crypto.randomUUID(); const profile: ProviderProfile = { id, name: `${PROVIDERS[provider].label} connection`, provider, endpoint: PROVIDERS[provider].endpoint, model: "", credentialRef: id, rememberKey: false, testedAt: null };
  writeProviderSettings({ ...current, activeProfileId: id, profiles: [...current.profiles, profile] }); return profile;
}
export function selectProviderProfile(id: string): void { const current = readProviderSettings(); if (!current?.profiles.some(p => p.id === id)) throw new Error("Unknown connection."); writeProviderSettings({ ...current, activeProfileId: id }); }
export function removeProviderProfile(id: string): void { const current = readProviderSettings(); if (!current || current.profiles.length < 2) throw new Error("Keep at least one connection."); const profile = current.profiles.find(p => p.id === id); const profiles = current.profiles.filter(p => p.id !== id); writeProviderSettings({ ...current, profiles, activeProfileId: current.activeProfileId === id ? profiles[0].id : current.activeProfileId }); if (profile && !profiles.some(p => p.credentialRef === profile.credentialRef)) deleteCredential(profile.credentialRef); }
