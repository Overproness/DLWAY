import type * as Monaco from "monaco-editor";
import { aiTimer, trackAiCall } from "@/lib/analytics/aiUsage";
import { getAISettings } from "@/lib/account-store";
import { getActiveProjectId } from "@/lib/project-store";
import { isAiEnabled } from "./switches";
import { getAiPolicySnapshot } from "./policy-state";
import { authenticatedPost } from "./http-client";

/** AI completions are requested explicitly; ordinary Monaco suggestions remain independent. */
export function registerAiInlineCompletions(monaco: typeof Monaco): Monaco.IDisposable {
  return monaco.languages.registerInlineCompletionsProvider({ pattern: "**" }, {
    async provideInlineCompletions(model, position, context, cancellation) {
      const projectId = getActiveProjectId(), settings = getAISettings(), policy = getAiPolicySnapshot();
      if (context.triggerKind !== monaco.languages.InlineCompletionTriggerKind.Explicit || !projectId || !policy || !isAiEnabled("inline", projectId) || !settings.includeFileContext || !settings.model || (!settings.apiKey && policy.mode === "normal") || /(^|\/)(\.env[^/]*|credentials?|\.git)(\/|$)/i.test(model.uri.path)) return { items: [] };
      if (settings.costTracking.dailyBudget !== null || settings.costTracking.monthlyBudget !== null) return { items: [] };
      const controller = new AbortController(), dispose = cancellation.onCancellationRequested(() => controller.abort());
      try {
        const prefix = model.getValueInRange({ startLineNumber: Math.max(1, position.lineNumber - 35), startColumn: 1, endLineNumber: position.lineNumber, endColumn: position.column }).slice(-6000);
        const suffix = model.getValueInRange({ startLineNumber: position.lineNumber, startColumn: position.column, endLineNumber: Math.min(model.getLineCount(), position.lineNumber + 8), endColumn: model.getLineMaxColumn(Math.min(model.getLineCount(), position.lineNumber + 8)) }).slice(0, 2000);
        const startedAt = aiTimer();
        const response = await authenticatedPost("/api/studio/ai/completion", { connection: { provider: settings.provider, baseUrl: settings.baseUrl, model: settings.model, apiKey: settings.apiKey || "gateway-managed", maxTokens: 512 }, projectId, language: model.getLanguageId(), prefix, suffix }, controller.signal);
        if (!response.ok) trackAiCall({ surface: "completion", provider: settings.provider, model: settings.model, startedAt, ok: false });
        if (!response.ok || cancellation.isCancellationRequested) return { items: [] };
        const result = await response.json(), text = result.data?.completion;
        trackAiCall({ surface: "completion", provider: settings.provider, model: settings.model, inputTokens: result.usage?.inputTokens, outputTokens: result.usage?.outputTokens, startedAt, ok: true });
        return { items: typeof text === "string" && text ? [{ insertText: text, range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column) }] : [] };
      } catch { return { items: [] }; } finally { dispose.dispose(); }
    },
    disposeInlineCompletions() {},
  });
}
