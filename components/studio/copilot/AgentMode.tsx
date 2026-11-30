"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { Loader2, RotateCcw, Plug } from "lucide-react";
import { toast } from "sonner";
import { track } from "@/lib/analytics/track";
import { usePythonRuntime } from "@/hooks/use-python-runtime";
import { getWorkspace, openWorkspaceFile } from "@/lib/workspace-store";
import { getAISettings } from "@/lib/account-store";
import { getActiveProjectId } from "@/lib/project-store";
import { runAgentTurn, DEFAULT_MAX_ITERATIONS, type AgentLoopCallbacks } from "@/lib/copilot/agent-loop";
import { createPermissionEngine } from "@/lib/copilot/permissions";
import { createCheckpoint, withCheckpointTracking, computeRevert, type TurnCheckpoint } from "@/lib/copilot/checkpoints";
import { applyWorkspaceChangesAsync } from "@/lib/copilot/workspace-bridge";
import { createHookEngine, getEnabledHookTemplateIds, BUILTIN_HOOK_TEMPLATES, parseHooksFromMarkdown, type NotifyKind } from "@/lib/copilot/hooks";
import { createSubagentRunner } from "@/lib/copilot/subagent";
import { discoverCustomAgents } from "@/lib/copilot/custom-agents";
import {
  getConfiguredServers,
  connectServer,
  disconnectServer,
  getAllConnections,
  buildMCPToolRegistry,
  type MCPConnectionInfo,
} from "@/lib/copilot/mcp-client";
import { getAllCommands, parseSlashInput, findCommand } from "@/lib/copilot/slash-commands";
import { compactSession, COMPACTION_INPUT_TOKEN_THRESHOLD } from "@/lib/copilot/compaction";
import { providerRoute, fallbackModel } from "@/lib/copilot/providerRoute";
import { recordApiRequest, recordTurnUsage, checkRpmLimit, checkDailyTurnLimit, checkBudget, getDailyUsage } from "@/lib/copilot/usage";
import { imageAttachmentsToContentBlocks } from "@/lib/copilot/vision";
import type {
  ToolContext,
  PermissionRequest,
  PermissionDecision,
  TodoItem,
  ToolExecutionResult,
  SlashCommandContext,
  CopilotSession,
} from "@/lib/copilot/types";
import { MarkdownMessage } from "./MarkdownMessage";
import { ThinkingBlock } from "./ThinkingBlock";
import { ToolCallCard } from "./ToolCallCard";
import { ApprovalCard } from "./ApprovalCard";
import { PlanApprovalCard } from "./PlanApprovalCard";
import { TodoPanel } from "./TodoPanel";
import { CostFooter } from "./CostFooter";
import { Composer } from "./Composer";
import { SubagentCard } from "./SubagentCard";
import { ImageBlock } from "./ImageBlock";
import type { UITurn, UIBlock, UIToolBlock, UISubagentBlock, UIImageAttachment } from "./transcript-types";
import { HubButton, Tag } from "../datahub/ui/hub";
import { MicroLabel } from "../builder/ui";
import { offlineCopilotTarget } from "@/lib/copilot/offlineLocal";

/** The one notice a pending approval shows; it closes as soon as the approval is answered. */
const APPROVAL_TOAST = "copilot-approval";

/** Requests that show what the agent is for; a click puts one in the message box to edit or send. */
const AGENT_EXAMPLES = [
  "Explain how this project trains its model, file by file",
  "Find the problems in the open file and fix them",
  "Add a validation split to the training script and report validation accuracy",
];

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);
}

function splitResultContent(result: ToolExecutionResult): { resultText: string; images?: string[] } {
  if (typeof result.content === "string") return { resultText: result.content };
  const text = result.content
    .filter((b) => b.type === "text")
    .map((b) => String(b.text ?? ""))
    .join("\n");
  const images = result.content
    .filter((b) => b.type === "image")
    .map((b) => b.source?.data as string | undefined)
    .filter((d): d is string => Boolean(d));
  return { resultText: text, images: images.length > 0 ? images : undefined };
}

function enabledBuiltinHooks() {
  const ids = new Set(getEnabledHookTemplateIds());
  return BUILTIN_HOOK_TEMPLATES.filter((t) => ids.has(t.id)).map((t) => t.make());
}

function exportTranscript(turns: UITurn[], format: "markdown" | "json") {
  let content: string;
  let mime: string;
  let ext: string;
  if (format === "json") {
    content = JSON.stringify(turns, null, 2);
    mime = "application/json";
    ext = "json";
  } else {
    content = turns
      .map((t) => {
        if (t.role === "user") return `## User\n\n${t.text ?? ""}`;
        const body = (t.blocks ?? [])
          .map((b) => {
            if (b.kind === "text") return b.text;
            if (b.kind === "thinking") return `_(thinking)_ ${b.text}`;
            if (b.kind === "tool") return `\`[tool: ${b.name}]\` ${b.resultText ?? ""}`;
            if (b.kind === "subagent") return `\`[subagent: ${b.label}]\` ${b.result ?? ""}`;
            return "";
          })
          .join("\n\n");
        return `## Assistant\n\n${body}`;
      })
      .join("\n\n---\n\n");
    mime = "text/markdown";
    ext = "md";
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `dlway-session.${ext}`;
  a.click();
  URL.revokeObjectURL(url);
}

export function AgentMode({ activeFile }: { activeFile?: string }) {
  const [turns, setTurns] = useState<UITurn[]>([]);
  const [input, setInput] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [planMode, setPlanMode] = useState(false);
  const [pendingApproval, setPendingApproval] = useState<{
    request: PermissionRequest;
    resolve: (d: PermissionDecision) => void;
  } | null>(null);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [images, setImages] = useState<UIImageAttachment[]>([]);
  const [mcpConnections, setMcpConnections] = useState<MCPConnectionInfo[]>([]);
  const [modelOverride, setModelOverride] = useState<string | null>(null);
  // Lazy useState initializer (not a ref) so the one-time Date.now() call is
  // the React-sanctioned pattern for computing initial state, not a plain
  // impure call in the render body.
  const [createdAt, setCreatedAt] = useState(() => Date.now());

  const pyodide = usePythonRuntime();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const apiMessagesRef = useRef<any[]>([]);
  const turnStartIndicesRef = useRef<number[]>([]);
  const todosRef = useRef<TodoItem[]>([]);
  const sessionAllowlistRef = useRef<Set<string>>(new Set());
  const abortControllerRef = useRef<AbortController | null>(null);
  const checkpointsRef = useRef<Map<string, TurnCheckpoint>>(new Map());
  const scrollRef = useRef<HTMLDivElement>(null);
  // Text/thinking deltas arrive in many small chunks per second — flushing a
  // setTurns() per chunk re-renders the ENTIRE turn list (every earlier tool
  // call/diff/subagent card in the conversation, not just the streaming
  // block), the same class of bug fixed in BuilderCanvas's node-drag path.
  // ChatMode already coalesces its own stream into one rAF-scheduled flush
  // per frame; runTurn below mirrors that for onTextDelta/onThinkingDelta.
  const streamFlushRafRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (streamFlushRafRef.current !== null) cancelAnimationFrame(streamFlushRafRef.current);
    };
  }, []);

  const notify = useCallback((message: string, kind: NotifyKind) => {
    if (kind === "error") toast.error(message);
    else if (kind === "permission") toast.warning("The agent is waiting for your approval", { id: APPROVAL_TOAST, description: message });
    else if (kind === "budget") toast.warning(message);
    else toast.info(message);
  }, []);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [turns]);

  // Session lifecycle hooks + MCP connections (Phase 10 / 11).
  useEffect(() => {
    const files = getWorkspace().files;
    const sessionHooks = createHookEngine({ hooks: [...parseHooksFromMarkdown(files["DLWAY.md"] ?? ""), ...enabledBuiltinHooks()], pyodide: null, notify });
    void sessionHooks.runSessionStart();

    const servers = getConfiguredServers(files).filter((s) => s.enabled);
    void Promise.all(servers.map((s) => connectServer(s))).then(setMcpConnections);

    return () => {
      void sessionHooks.runSessionEnd();
      for (const s of servers) disconnectServer(s.name);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateAssistantBlocks = useCallback((turnId: string, updater: (blocks: UIBlock[]) => UIBlock[]) => {
    setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, blocks: updater(t.blocks ?? []) } : t)));
  }, []);

  const revertTurn = useCallback((turnId: string) => {
    const checkpoint = checkpointsRef.current.get(turnId);
    if (!checkpoint) return;
    const { files, deletions } = computeRevert(checkpoint);
    void applyWorkspaceChangesAsync(files, deletions);
    checkpointsRef.current.delete(turnId);
    setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, hasCheckpoint: false } : t)));
    toast.success("Reverted this turn's changes");
  }, []);

  const revertLastTurn = useCallback(() => {
    const last = [...turns].reverse().find((t) => t.role === "assistant" && t.hasCheckpoint);
    if (!last) {
      toast.error("Nothing to undo.");
      return;
    }
    revertTurn(last.id);
  }, [turns, revertTurn]);

  const stop = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const clearSession = useCallback(() => {
    setTurns([]);
    apiMessagesRef.current = [];
    turnStartIndicesRef.current = [];
    todosRef.current = [];
    setTodos([]);
    checkpointsRef.current.clear();
    setCreatedAt(Date.now());
  }, []);

  const runTurn = useCallback(
    async (displayText: string, sendText: string, attachedImages: UIImageAttachment[]) => {
      const settings = getAISettings();
      // With Offline AI on, the model on this computer answers; the provider and key in Settings are not used.
      let local: ReturnType<typeof offlineCopilotTarget>;
      try {
        local = offlineCopilotTarget();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Offline AI is on and no model on this computer is connected.");
        return;
      }
      if (!local && settings.provider === "openai-compatible") {
        toast.warning("Agent mode with an OpenAI-compatible backend is experimental, reliability varies by provider.");
      }
      if (!local && !settings.apiKey.trim()) {
        toast.error("Add an API key in Settings > Copilot Provider first.");
        return;
      }

      const rpmError = checkRpmLimit(settings.requestsPerMinute);
      if (rpmError) {
        toast.error(rpmError);
        return;
      }
      const dailyError = checkDailyTurnLimit(settings.dailyMessageLimit);
      if (dailyError) {
        toast.error(dailyError);
        return;
      }
      // A model on this computer costs nothing, so a spending limit does not hold it back.
      const budget = local ? null : checkBudget(settings.costTracking);
      if (budget?.blocked) {
        toast.error(budget.message!);
        return;
      }
      if (budget?.warning) toast.warning(budget.warning);
      track("copilot_message");

      const userTurnId = newId();
      const assistantTurnId = newId();
      turnStartIndicesRef.current.push(apiMessagesRef.current.length);
      setTurns((prev) => [
        ...prev,
        { id: userTurnId, role: "user", text: displayText, images: attachedImages.length > 0 ? attachedImages : undefined },
        { id: assistantTurnId, role: "assistant", blocks: [] },
      ]);
      setInput("");
      setImages([]);
      setIsRunning(true);

      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      const checkpoint = createCheckpoint(assistantTurnId);
      checkpointsRef.current.set(assistantTurnId, checkpoint);
      const checkpointedApply = withCheckpointTracking(applyWorkspaceChangesAsync, () => getWorkspace().files, checkpoint);
      const trackedApply = async (files: Record<string, string>, deletions: string[] = []) => {
        const wasEmpty = checkpoint.snapshots.size === 0;
        await checkpointedApply(files, deletions);
        if (wasEmpty && checkpoint.snapshots.size > 0) {
          setTurns((prev) => prev.map((t) => (t.id === assistantTurnId ? { ...t, hasCheckpoint: true } : t)));
        }
      };

      let activeTextId: string | null = null;
      let activeThinkingId: string | null = null;
      const toolStart = new Map<string, number>();

      // Coalesced text/thinking delta buffers — see streamFlushRafRef above.
      let pendingTextId: string | null = null;
      let pendingText = "";
      let pendingThinkingId: string | null = null;
      let pendingThinking = "";
      const flushPendingDeltas = () => {
        if (streamFlushRafRef.current !== null) {
          cancelAnimationFrame(streamFlushRafRef.current);
          streamFlushRafRef.current = null;
        }
        if (pendingTextId && pendingText) {
          const id = pendingTextId;
          const delta = pendingText;
          pendingText = "";
          updateAssistantBlocks(assistantTurnId, (blocks) =>
            blocks.map((b) => (b.kind === "text" && b.id === id ? { ...b, text: b.text + delta } : b)),
          );
        }
        if (pendingThinkingId && pendingThinking) {
          const id = pendingThinkingId;
          const delta = pendingThinking;
          pendingThinking = "";
          updateAssistantBlocks(assistantTurnId, (blocks) =>
            blocks.map((b) => (b.kind === "thinking" && b.id === id ? { ...b, text: b.text + delta } : b)),
          );
        }
      };
      const scheduleFlush = () => {
        if (streamFlushRafRef.current !== null) return;
        streamFlushRafRef.current = requestAnimationFrame(() => {
          streamFlushRafRef.current = null;
          flushPendingDeltas();
        });
      };

      const onPrompt = (req: PermissionRequest): Promise<PermissionDecision> => {
        if (req.tool !== "exit_plan" && Array.isArray(req.detail) && req.toolCallId) {
          const toolCallId = req.toolCallId;
          const diff = req.detail;
          updateAssistantBlocks(assistantTurnId, (blocks) =>
            blocks.map((b) => (b.kind === "tool" && b.id === toolCallId ? { ...b, diff } : b)),
          );
        }
        if (req.tool !== "exit_plan") void hookEngine.runNotification(req.summary, "permission");
        return new Promise<PermissionDecision>((resolve) => {
          setPendingApproval({ request: req, resolve });
        });
      };

      const permissionEngine = createPermissionEngine(settings.agentMode.permissionMode, onPrompt, abortController.signal, sessionAllowlistRef.current);

      const files = getWorkspace().files;
      const hookEngine = createHookEngine({ hooks: [...parseHooksFromMarkdown(files["DLWAY.md"] ?? ""), ...enabledBuiltinHooks()], pyodide: pyodide.status === "ready" ? pyodide : null, notify });

      const connectedMcp = getAllConnections().some((c) => c.status === "connected");
      const mcpRegistry = connectedMcp ? buildMCPToolRegistry() : null;
      const customAgents = discoverCustomAgents(files);

      function makeChildContext(toolNames: string[] | undefined, signal: AbortSignal): ToolContext {
        return {
          getFiles: () => getWorkspace().files,
          applyChanges: trackedApply,
          openFile: (path) => openWorkspaceFile(path),
          // A runtime that is still starting is handed over: run_python waits for it. Only one that failed is left out.
          pyodide: pyodide.status === "error" ? null : pyodide,
          requestPermission: permissionEngine.requestPermission,
          turnReadPaths: new Set<string>(),
          abortSignal: signal,
          sessionTodos: todosRef.current,
          hooks: hookEngine,
          mcpTools: mcpRegistry,
          spawnSubagent: null,
          notebookBridge: null,
        };
      }

      const workspace = getWorkspace();
      const model = local?.model ?? modelOverride ?? settings.model.trim() ?? settings.agentMode.defaultModel;

      const subagentRunner = createSubagentRunner({
        model,
        apiKey: settings.apiKey,
        maxTokens: settings.maxTokens || 8192,
        ...providerRoute(settings),
        makeChildContext,
        systemPromptParams: { projectName: workspace.projectName, files: workspace.files, activeFile },
        parentSignal: abortController.signal,
        onStart: (id, prompt, label) => {
          updateAssistantBlocks(assistantTurnId, (blocks) => [...blocks, { kind: "subagent", id, prompt, label, status: "running" }]);
        },
        onDone: (id, result, status) => {
          updateAssistantBlocks(assistantTurnId, (blocks) =>
            blocks.map((b) => (b.kind === "subagent" && b.id === id ? { ...b, status, result } : b)),
          );
          void hookEngine.runSubagentStop({ id, prompt: "", label: "", status, result });
        },
      });

      const ctx: ToolContext = {
        getFiles: () => getWorkspace().files,
        applyChanges: trackedApply,
        openFile: (path) => openWorkspaceFile(path),
        pyodide: pyodide.status === "error" ? null : pyodide,
        requestPermission: permissionEngine.requestPermission,
        turnReadPaths: new Set<string>(),
        abortSignal: abortController.signal,
        sessionTodos: todosRef.current,
        hooks: hookEngine,
        mcpTools: mcpRegistry,
        spawnSubagent: subagentRunner,
        notebookBridge: null,
      };

      const callbacks: AgentLoopCallbacks = {
        onTextDelta(text) {
          if (!activeTextId) {
            activeTextId = newId();
            const id = activeTextId;
            updateAssistantBlocks(assistantTurnId, (blocks) => [...blocks, { kind: "text", id, text, streaming: true }]);
          } else {
            pendingTextId = activeTextId;
            pendingText += text;
            scheduleFlush();
          }
        },
        onThinkingDelta(text) {
          if (!activeThinkingId) {
            activeThinkingId = newId();
            const id = activeThinkingId;
            updateAssistantBlocks(assistantTurnId, (blocks) => [...blocks, { kind: "thinking", id, text, streaming: true }]);
          } else {
            pendingThinkingId = activeThinkingId;
            pendingThinking += text;
            scheduleFlush();
          }
        },
        onToolCallStart(id, name) {
          flushPendingDeltas();
          activeTextId = null;
          activeThinkingId = null;
          toolStart.set(id, Date.now());
          updateAssistantBlocks(assistantTurnId, (blocks) => [...blocks, { kind: "tool", id, name, input: {}, status: "running" }]);
        },
        onToolCallInput() {},
        onToolCallResult(id, result) {
          const durationMs = Date.now() - (toolStart.get(id) ?? Date.now());
          const { resultText, images: resultImages } = splitResultContent(result);
          updateAssistantBlocks(assistantTurnId, (blocks) =>
            blocks.map((b) =>
              b.kind === "tool" && b.id === id
                ? { ...b, status: result.isError ? "error" : "done", resultText, images: resultImages, durationMs }
                : b,
            ),
          );
        },
        onFileChange() {},
        onTodoUpdate(next) {
          setTodos(next);
        },
        onSubagentStart() {},
        onSubagentDone() {},
        onImageOutput() {},
        onUsageUpdate() {},
        onApiRequest() {
          recordApiRequest();
        },
        onTurnComplete(summary) {
          flushPendingDeltas();
          updateAssistantBlocks(assistantTurnId, (blocks) => [
            ...blocks,
            { kind: "summary", usage: summary.usage, cost: summary.cost, iterations: summary.iterations, model: summary.cost.modelId },
          ]);
        },
        onError(message) {
          flushPendingDeltas();
          updateAssistantBlocks(assistantTurnId, (blocks) => [
            ...blocks,
            { kind: "text", id: newId(), text: `Error: ${message}`, streaming: false },
          ]);
          toast.error(message);
        },
      };

      try {
        const userContentBlocks =
          attachedImages.length > 0
            ? [...imageAttachmentsToContentBlocks(attachedImages), { type: "text", text: sendText }]
            : undefined;

        const mcpToolSummaries = mcpRegistry?.getToolDefinitions().map((t) => `${t.name}: ${t.description}`);

        const result = await runAgentTurn({
          projectId: getActiveProjectId(),
          userInput: sendText,
          userContentBlocks,
          priorApiMessages: apiMessagesRef.current,
          model,
          apiKey: settings.apiKey,
          maxTokens: settings.maxTokens || 8192,
          maxIterations: settings.agentMode.maxIterationsPerTurn || DEFAULT_MAX_ITERATIONS,
          planMode,
          ctx,
          toolAvailability: {
            pythonAvailable: ctx.pyodide !== null,
            gitAvailable: true,
            subagentEnabled: true,
            notebookAvailable: false,
            mcpTools: mcpRegistry?.getToolDefinitions(),
          },
          systemPromptParams: {
            projectName: workspace.projectName,
            files: workspace.files,
            activeFile,
            customSystemPrompt: settings.customSystemPrompt,
            userMemory: settings.userMemory,
            customAgents,
            mcpToolSummaries,
          },
          callbacks,
          signal: abortController.signal,
          ...providerRoute(settings),
        });

        recordTurnUsage(model, result.usage, result.cost.totalCost);
        setPlanMode(result.finalInteractionMode === "plan");

        if (result.lastInputTokens > COMPACTION_INPUT_TOKEN_THRESHOLD) {
          await hookEngine.runPreCompact();
          try {
            const compacted = await compactSession({
              apiMessages: result.apiMessages,
              turnStartIndices: turnStartIndicesRef.current,
              model,
              apiKey: settings.apiKey,
              maxTokens: settings.maxTokens || 8192,
              ...providerRoute(settings),
              signal: abortController.signal,
            });
            apiMessagesRef.current = compacted.messages;
            turnStartIndicesRef.current = compacted.turnStartIndices;
            if (compacted.summaryText) {
              setTurns((prev) => [
                ...prev,
                { id: newId(), role: "assistant", blocks: [{ kind: "text", id: newId(), text: ": Context compacted:", streaming: false }] },
              ]);
            }
          } catch {
            apiMessagesRef.current = result.apiMessages;
          }
        } else {
          apiMessagesRef.current = result.apiMessages;
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Agent turn failed");
      } finally {
        flushPendingDeltas();
        setIsRunning(false);
        abortControllerRef.current = null;
        toast.dismiss(APPROVAL_TOAST);
        setPendingApproval(null);
      }
    },
    [planMode, pyodide, activeFile, updateAssistantBlocks, modelOverride, notify],
  );

  const sendMessage = useCallback(
    async (raw: string) => {
      if ((!raw.trim() && images.length === 0) || isRunning) return;
      const files = getWorkspace().files;
      const parsedSlash = images.length === 0 ? parseSlashInput(raw) : null;

      if (parsedSlash) {
        const command = findCommand(files, parsedSlash.name);
        if (!command) {
          toast.error(`Unknown command: /${parsedSlash.name}`);
          return;
        }
        setInput("");

        const daily = getDailyUsage();
        const syntheticSession: CopilotSession = {
          id: "current",
          title: turns[0]?.text ?? "New chat",
          createdAt,
          updatedAt: Date.now(),
          turns: [],
          apiMessages: apiMessagesRef.current,
          todos: todosRef.current,
          model: modelOverride ?? fallbackModel(getAISettings(), getAISettings().agentMode.defaultModel),
          usage: { inputTokens: daily.inputTokens, outputTokens: daily.outputTokens, cacheReadTokens: daily.cacheReadTokens, cacheWriteTokens: daily.cacheWriteTokens },
        };

        const slashCtx: SlashCommandContext = {
          session: syntheticSession,
          activeFile,
          getFiles: () => getWorkspace().files,
          updateModel: (model) => {
            setModelOverride(model);
          },
          clearSession,
          openSettings: () => toast.info("Open Settings from the sidebar to configure Copilot."),
          triggerCompaction: async (instructions) => {
            const settings = getAISettings();
            const controller = new AbortController();
            const compacted = await compactSession({
              apiMessages: apiMessagesRef.current,
              turnStartIndices: turnStartIndicesRef.current,
              model: modelOverride ?? fallbackModel(settings, settings.agentMode.defaultModel),
              apiKey: settings.apiKey,
              maxTokens: settings.maxTokens || 8192,
              ...providerRoute(settings),
              customInstructions: instructions,
              signal: controller.signal,
            });
            apiMessagesRef.current = compacted.messages;
            turnStartIndicesRef.current = compacted.turnStartIndices;
          },
          getCurrentUsage: getDailyUsage,
          permissionMode: getAISettings().agentMode.permissionMode,
          sessionAllowlist: [...sessionAllowlistRef.current],
          todos: todosRef.current,
          revertLastTurn,
          togglePlanMode: () => setPlanMode((p) => !p),
          exportSession: (format) => exportTranscript(turns, format),
        };

        let result;
        try {
          result = await command.execute(parsedSlash.args, slashCtx);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Command failed");
          return;
        }

        if (result.type === "system_action") {
          toast.success(result.message);
          return;
        }
        if (result.type === "ui_action") {
          result.action();
          return;
        }
        if (result.type === "display") {
          setTurns((prev) => [
            ...prev,
            { id: newId(), role: "user", text: raw },
            { id: newId(), role: "assistant", blocks: [{ kind: "text", id: newId(), text: result.content, streaming: false }] },
          ]);
          return;
        }
        await runTurn(raw, result.prompt, []);
        return;
      }

      await runTurn(raw, raw, images);
    },
    [isRunning, images, turns, activeFile, clearSession, revertLastTurn, modelOverride, runTurn, createdAt],
  );

  const lastTurn = turns[turns.length - 1];
  const waitingForFirstToken = isRunning && lastTurn?.role === "assistant" && (lastTurn.blocks?.length ?? 0) === 0 && !pendingApproval;
  // getAllCommands scans every workspace file (frontmatter parsing per
  // candidate path) — memoized on the files reference so it doesn't re-run
  // on every render (every streamed delta, every keystroke in the composer),
  // only when the workspace's files object actually changes.
  const workspaceFiles = getWorkspace().files;
  const commands = useMemo(() => getAllCommands(workspaceFiles), [workspaceFiles]);
  const connectedServerCount = mcpConnections.filter((c) => c.status === "connected").length;

  const answerApproval = (decision: PermissionDecision) => {
    toast.dismiss(APPROVAL_TOAST);
    pendingApproval?.resolve(decision);
    setPendingApproval(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {mcpConnections.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground">
          <Plug aria-hidden className="h-3 w-3" />
          <span>MCP servers</span>
          <Tag tone={connectedServerCount === mcpConnections.length ? "success" : connectedServerCount > 0 ? "warn" : "danger"}>
            {connectedServerCount}/{mcpConnections.length} connected
          </Tag>
        </div>
      )}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {turns.length === 0 && (
          <div className="space-y-3 pt-2">
            <div>
              <p className="font-display text-[14px] font-semibold tracking-tight text-foreground">Give the agent a task</p>
              <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
                It reads, searches, edits and runs the project&apos;s files, and asks before it changes anything or runs code, as your Copilot settings say. Every turn&apos;s edits can be reverted.
              </p>
            </div>
            <MicroLabel>For example</MicroLabel>
            <ul className="space-y-1.5">
              {AGENT_EXAMPLES.map((example) => (
                <li key={example}>
                  <button
                    type="button"
                    onClick={() => setInput(example)}
                    title="Put this in the message box"
                    className="w-full rounded-[10px] border border-border bg-card/60 px-2.5 py-2 text-left text-[12px] text-foreground/85 transition-colors hover:border-primary/40 hover:bg-primary/[0.05]"
                  >
                    {example}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {turns.map((turn) =>
          turn.role === "user" ? (
            <div key={turn.id} className="flex flex-col items-end gap-1.5">
              {turn.images && turn.images.length > 0 && (
                <div className="flex flex-wrap justify-end gap-1.5">
                  {turn.images.map((img, i) => (
                    <ImageBlock key={i} data={img.data} mimeType={img.mimeType} />
                  ))}
                </div>
              )}
              <p className="max-w-[88%] whitespace-pre-wrap break-words rounded-[12px] rounded-br-[4px] border border-primary/25 bg-primary/[0.09] px-3 py-2 text-[12.5px] leading-snug text-foreground">{turn.text}</p>
            </div>
          ) : (
            <div key={turn.id} className="space-y-2">
              {(turn.blocks ?? []).map((block) => {
                if (block.kind === "text") return <MarkdownMessage key={block.id} content={block.text} />;
                if (block.kind === "thinking") return <ThinkingBlock key={block.id} text={block.text} streaming={block.streaming} />;
                if (block.kind === "tool") return <ToolCallCard key={block.id} block={block as UIToolBlock} />;
                if (block.kind === "subagent") return <SubagentCard key={block.id} block={block as UISubagentBlock} />;
                if (block.kind === "summary") return <CostFooter key={`${turn.id}-summary`} summary={block} />;
                return null;
              })}
              {turn.hasCheckpoint && (
                <HubButton size="xs" variant="outline" onClick={() => revertTurn(turn.id)} title="Put back the files this turn changed">
                  <RotateCcw aria-hidden className="h-3 w-3" /> Revert this turn&apos;s changes
                </HubButton>
              )}
            </div>
          ),
        )}

        {waitingForFirstToken && (
          <p className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
            <Loader2 aria-hidden className="h-3 w-3 animate-spin text-primary" /> The agent is working…
          </p>
        )}

        {pendingApproval &&
          (pendingApproval.request.tool === "exit_plan" ? (
            <PlanApprovalCard plan={(pendingApproval.request.detail as { plan: string }).plan} onDecision={answerApproval} />
          ) : (
            <ApprovalCard request={pendingApproval.request} onDecision={answerApproval} />
          ))}
      </div>

      {todos.length > 0 && (
        <div className="shrink-0 px-2 pt-2">
          <TodoPanel todos={todos} />
        </div>
      )}

      <Composer
        value={input}
        onChange={setInput}
        onSend={() => sendMessage(input)}
        onStop={stop}
        isRunning={isRunning}
        planMode={planMode}
        onTogglePlanMode={() => setPlanMode((p) => !p)}
        commands={commands}
        images={images}
        onImagesChange={setImages}
      />
    </div>
  );
}
