// Which wire protocol Copilot speaks to which kind of provider, in one place. Three kinds:
//   · "anthropic"            — Anthropic's own API (the key starts sk-ant-, the model is a claude-… id).
//   · "anthropic-compatible" — any other service that answers Anthropic's Messages API at a base URL of its own (Kimi Code's documented endpoint, a
//                              gateway in front of Claude). Same agent loop, same tool use — only the address, key and model name differ.
//   · "openai-compatible"    — a chat-completions API; the loop's messages are translated, and tool use is less reliable (chat mode only in the UI).

export type CopilotProvider = import("@/lib/ai/providers/registry").ProviderId;

/** Providers whose answers are Anthropic-shaped, so the agent loop (tool use) can run on them unchanged. */
export function speaksAnthropic(provider: CopilotProvider | undefined): boolean {
  return provider === undefined || provider === "anthropic" || provider === "anthropic-compatible";
}
/** All registered providers can use locally validated structured actions when native tool streaming is unavailable. */
export function supportsToolAgent(provider: CopilotProvider | undefined): boolean {
  return provider === undefined || ["anthropic", "anthropic-compatible", "openai", "openai-compatible", "gemini", "deepseek"].includes(provider);
}

/** Providers that need a base URL the person typed. */
export function needsBaseUrl(provider: CopilotProvider | undefined): boolean {
  return provider === "anthropic-compatible" || provider === "openai-compatible";
}

/** What a request to the agent route carries to name its provider: nothing extra for Anthropic itself, the base URL for the others. */
export function providerRoute(settings: { provider: CopilotProvider; baseUrl: string }): { provider: CopilotProvider; baseUrl?: string } {
  return settings.provider === "anthropic" ? { provider: "anthropic" } : { provider: settings.provider, baseUrl: settings.baseUrl };
}

/** The model for a call that has no model of its own (a summary, a sub-task): the one typed in settings for a custom provider, the agent default for Anthropic. */
export function fallbackModel(settings: { provider: CopilotProvider; model: string }, agentDefault: string): string {
  return settings.provider === "anthropic" ? agentDefault : settings.model.trim() || agentDefault;
}
