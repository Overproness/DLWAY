import type { ToolContext } from "./types";
import type { CopilotProvider } from "./providerRoute";
import { runAgentTurn, NOOP_LOOP_CALLBACKS } from "./agent-loop";

export const DEFAULT_MAX_CONCURRENT_SUBAGENTS = 3;
export const MAX_CONCURRENT_SUBAGENTS_CAP = 5;
export const DEFAULT_MAX_ITERATIONS_PER_SUBAGENT = 15;

export interface SubagentRunnerOptions {
  maxConcurrent?: number;
  maxIterationsPerSubagent?: number;
  model: string;
  apiKey: string;
  maxTokens: number;
  /** The parent conversation whose AI session contains this subagent's traces. */
  aiSessionId: string;
  /** Which service answers (and where): a sub-agent must ask the same one its parent does. */
  provider?: CopilotProvider;
  baseUrl?: string;
  /** Builds a fresh child ToolContext, optionally restricted to a persona's tool subset. spawnSubagent is always null on it (no nesting). */
  makeChildContext: (toolNames: string[] | undefined, signal: AbortSignal) => ToolContext;
  systemPromptParams: { projectName: string; files: Record<string, string>; activeFile?: string };
  parentSignal: AbortSignal;
  onStart: (id: string, prompt: string, label: string) => void;
  onDone: (id: string, result: string, status: "done" | "error" | "aborted") => void;
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);
}

function lastAssistantText(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apiMessages: any[],
): string {
  const assistantMessages = apiMessages.filter((m) => m.role === "assistant");
  const last = assistantMessages[assistantMessages.length - 1];
  if (!Array.isArray(last?.content)) return "";
  return last.content
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .filter((b: any) => b.type === "text")
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((b: any) => b.text)
    .join("\n")
    .trim();
}

/** Builds a concurrency-limited spawn function suitable for ToolContext.spawnSubagent. */
export function createSubagentRunner(options: SubagentRunnerOptions) {
  const maxConcurrent = Math.min(MAX_CONCURRENT_SUBAGENTS_CAP, Math.max(1, options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT_SUBAGENTS));
  const maxIterations = options.maxIterationsPerSubagent ?? DEFAULT_MAX_ITERATIONS_PER_SUBAGENT;
  let active = 0;
  const queue: Array<() => void> = [];

  function acquire(): Promise<void> {
    return new Promise((resolve) => {
      if (active < maxConcurrent) {
        active++;
        resolve();
      } else {
        queue.push(() => {
          active++;
          resolve();
        });
      }
    });
  }

  function release(): void {
    active--;
    const next = queue.shift();
    if (next) next();
  }

  return async function spawn(
    prompt: string,
    spawnOptions?: { context?: string; toolNames?: string[]; label?: string; personaPrompt?: string; model?: string },
  ): Promise<string> {
    const id = newId();
    const label = spawnOptions?.label ?? "subagent";
    options.onStart(id, prompt, label);

    await acquire();
    if (options.parentSignal.aborted) {
      release();
      options.onDone(id, "Cancelled by user", "aborted");
      return "Cancelled by user";
    }

    const childController = new AbortController();
    const onParentAbort = () => childController.abort();
    options.parentSignal.addEventListener("abort", onParentAbort, { once: true });

    try {
      const childCtx = options.makeChildContext(spawnOptions?.toolNames, childController.signal);
      const fullPrompt = spawnOptions?.context ? `${prompt}\n\nContext:\n${spawnOptions.context}` : prompt;
      const customSystemPrompt =
        spawnOptions?.personaPrompt ??
        "You are a subagent working on a specific task delegated by a parent agent. Complete the task and return a concise summary of what you did and found.";

      const result = await runAgentTurn({
        userInput: fullPrompt,
        priorApiMessages: [],
        model: spawnOptions?.model ?? options.model,
        apiKey: options.apiKey,
        maxTokens: options.maxTokens,
        provider: options.provider,
        baseUrl: options.baseUrl,
        maxIterations,
        planMode: false,
        ctx: childCtx,
        toolAvailability: {
          pythonAvailable: childCtx.pyodide !== null,
          gitAvailable: true,
          subagentEnabled: false,
          notebookAvailable: false,
          allowedTools: spawnOptions?.toolNames,
        },
        systemPromptParams: { ...options.systemPromptParams, customSystemPrompt },
        callbacks: NOOP_LOOP_CALLBACKS,
        signal: childController.signal,
        aiSessionId: options.aiSessionId,
      });

      const finalText = lastAssistantText(result.apiMessages) || "(subagent finished with no text summary)";
      options.onDone(id, finalText, result.status === "aborted" ? "aborted" : "done");
      return finalText;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      options.onDone(id, message, "error");
      return `Subagent failed: ${message}`;
    } finally {
      options.parentSignal.removeEventListener("abort", onParentAbort);
      release();
    }
  };
}
