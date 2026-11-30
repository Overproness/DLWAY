import { memo, useState, useRef, useCallback, useEffect } from "react";
import { ArrowUp, Bug, FileCode, FileText, Loader2, Zap } from "lucide-react";
import { toast } from "sonner";
import { track } from "@/lib/analytics/track";
import type { OnMount } from "@monaco-editor/react";
import { getAISettings } from "@/lib/account-store";
import { DEFAULT_MODEL } from "@/lib/copilot/models";
import { copilotAuthHeaders, SIGN_IN_MESSAGE } from "@/lib/copilot/authHeaders";
import { requestOpenView } from "@/lib/studioNavigation";
import { MicroLabel } from "../builder/ui";
import { CopyButton } from "../research/kit";
import { FileIcon } from "../explorer/FileIcon";
import { MarkdownMessage } from "./MarkdownMessage";
import { localChatResponse, offlineCopilotTarget } from "@/lib/copilot/offlineLocal";
import { aiTimer, trackAiCall } from "@/lib/analytics/aiUsage";

interface Message {
  role: "user" | "assistant";
  content: string;
}

const DEFAULT_OPENAI_COMPAT_MODEL = "gpt-4.1-mini";
const COPILOT_USAGE_KEY = "studio:copilotUsage";

// Memoized per message: while one message streams in, the finished ones above it are not
// re-rendered or re-parsed on every chunk.
const ChatMessageItem = memo(function ChatMessageItem({
  msg,
  isLoading,
  insertAtCursor,
}: {
  msg: Message;
  isLoading: boolean;
  insertAtCursor: (code: string) => void;
}) {
  if (msg.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[88%] whitespace-pre-wrap break-words rounded-[12px] rounded-br-[4px] border border-primary/25 bg-primary/[0.09] px-3 py-2 text-[12.5px] leading-snug text-foreground">{msg.content}</p>
      </div>
    );
  }
  return (
    <div className="group/message space-y-1.5">
      <MarkdownMessage content={msg.content} onInsertCode={insertAtCursor} />
      {msg.content && !isLoading && (
        <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100">
          <CopyButton text={msg.content} label="Copy the answer" className="h-6 w-6" />
        </div>
      )}
    </div>
  );
});

interface ChatModeProps {
  editorRef?: React.MutableRefObject<Parameters<OnMount>[0] | null>;
  activeFile?: string;
  fileContent?: string;
}

interface CopilotUsage {
  requestTimestamps: number[];
  dailyCounts: Record<string, number>;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function readCopilotUsage(): CopilotUsage {
  try {
    const parsed = JSON.parse(localStorage.getItem(COPILOT_USAGE_KEY) || "{}");
    return {
      requestTimestamps: Array.isArray(parsed.requestTimestamps) ? parsed.requestTimestamps : [],
      dailyCounts: parsed.dailyCounts && typeof parsed.dailyCounts === "object" ? parsed.dailyCounts : {},
    };
  } catch {
    return { requestTimestamps: [], dailyCounts: {} };
  }
}

function writeCopilotUsage(usage: CopilotUsage) {
  try {
    localStorage.setItem(COPILOT_USAGE_KEY, JSON.stringify(usage));
  } catch {
    /* quota */
  }
}

function getLimitError(settings: ReturnType<typeof getAISettings>): string | null {
  const usage = readCopilotUsage();
  const now = Date.now();
  const recent = usage.requestTimestamps.filter((ts) => now - ts < 60_000);
  const rpm = Math.max(1, settings.requestsPerMinute || 1);
  const dailyLimit = Math.max(1, settings.dailyMessageLimit || 1);
  const usedToday = usage.dailyCounts[todayKey()] || 0;

  if (recent.length >= rpm) {
    return `Copilot rate limit reached (${rpm} requests/minute). Wait a moment or increase the limit in Settings.`;
  }
  if (usedToday >= dailyLimit) {
    return `Copilot daily message limit reached (${dailyLimit}). Raise the limit in Settings to continue.`;
  }
  return null;
}

function recordCopilotRequest() {
  const usage = readCopilotUsage();
  const now = Date.now();
  const day = todayKey();
  const next: CopilotUsage = {
    requestTimestamps: [...usage.requestTimestamps.filter((ts) => now - ts < 60_000), now],
    dailyCounts: { [day]: (usage.dailyCounts[day] || 0) + 1 },
  };
  writeCopilotUsage(next);
}

const QUICK_ACTIONS = [
  { icon: FileText, label: "Explain this file", prompt: "Explain what this file does, its purpose, and the key functions or classes." },
  { icon: Bug, label: "Find bugs", prompt: "Review this code carefully and identify any bugs, potential errors, or edge cases that could cause problems." },
  { icon: FileCode, label: "Document it", prompt: "Add documentation comments (docstrings in Python, JSDoc in JavaScript and TypeScript) to every function and class in this file that lacks them." },
  { icon: Zap, label: "Optimize", prompt: "Suggest optimizations for this code. Focus on performance, readability, and best practices." },
];

export function ChatMode({ editorRef, activeFile, fileContent }: ChatModeProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // SSE delivers content in many small chunks (often 20-60/s) — flushing a
  // setMessages() per chunk re-renders the full message list that often.
  // Coalescing same-frame chunks into one rAF-scheduled flush cuts that to
  // at most one render per animation frame regardless of chunk rate.
  const streamFlushRafRef = useRef<number | null>(null);
  // Read when shown: whether the chat sends the open file along is a Copilot setting.
  const [readsFile] = useState(() => getAISettings().includeFileContext);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    return () => {
      if (streamFlushRafRef.current !== null) cancelAnimationFrame(streamFlushRafRef.current);
    };
  }, []);

  const sendMessage = useCallback(
    async (userContent: string) => {
      if (!userContent.trim() || isLoading) return;

      const settings = getAISettings();
      const limitError = getLimitError(settings);
      if (limitError) {
        setMessages((prev) => [...prev, { role: "assistant", content: limitError }]);
        return;
      }

      const userMsg: Message = { role: "user", content: userContent };
      track("copilot_message");
      setMessages((prev) => [...prev, userMsg]);
      setInput("");
      setIsLoading(true);

      const fileContext = settings.includeFileContext
        ? `The user is working on: ${activeFile || "unknown file"}
Current file content:
\`\`\`
${fileContent || "(empty file)"}
\`\`\``
        : "The user has disabled active file context for this Copilot request.";
      const customPrompt = settings.customSystemPrompt.trim();
      const systemPrompt = `${customPrompt ? `${customPrompt}\n\n` : ""}You are an AI coding assistant embedded in the DLWAY IDE for deep learning and ML.
${fileContext}

Help the user understand, improve, or extend their code. Format code in markdown code blocks when code is useful. Keep answers concise and practical.`;

      const apiMessages = [
        { role: "system", content: systemPrompt },
        ...(settings.includeConversationHistory ? messages : []),
        userMsg,
      ];

      // Measured for the admin panel's AI numbers (lib/analytics/aiUsage.ts): provider, model, tokens, time, outcome. Never the text.
      let measured: { provider: string; model: string; startedAt: number } | null = null;
      const chatUsage: { input?: number; output?: number } = {};
      try {
        const model = settings.model.trim() || (settings.provider === "anthropic" ? DEFAULT_MODEL : settings.provider === "openai-compatible" ? DEFAULT_OPENAI_COMPAT_MODEL : "");
        // With Offline AI on, the model on this computer answers, called from the page itself; no key is needed.
        const local = offlineCopilotTarget();
        if (!local && !settings.apiKey.trim()) {
          throw new Error("Copilot is not configured. Add an API key in Settings > Copilot Provider.");
        }
        recordCopilotRequest();
        measured = { provider: local ? "local" : settings.provider, model: local ? local.model : model, startedAt: aiTimer() };

        const response = local
          ? await localChatResponse(local, apiMessages, { temperature: settings.temperature, maxTokens: settings.maxTokens })
          : await fetch("/api/studio/copilot", {
              method: "POST",
              headers: { "Content-Type": "application/json", ...(await copilotAuthHeaders()) },
              body: JSON.stringify({ settings: { ...settings, model }, messages: apiMessages }),
            });

        if (!response.ok) {
          if (response.status === 401) throw new Error(SIGN_IN_MESSAGE);
          if (response.status === 429) throw new Error("Rate limit exceeded. Please wait a moment.");
          if (response.status === 402) throw new Error("Usage limit reached. Add credits in workspace settings.");
          throw new Error(`API error: ${response.status}`);
        }

        if (!response.body) throw new Error("No response body");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let assistantContent = "";

        setMessages((prev) => [...prev, { role: "assistant", content: "" }]);

        const flushAssistantContent = () => {
          setMessages((prev) =>
            prev.map((m, i) => (i === prev.length - 1 && m.role === "assistant" ? { ...m, content: assistantContent } : m)),
          );
        };
        const scheduleFlush = () => {
          if (streamFlushRafRef.current !== null) return;
          streamFlushRafRef.current = requestAnimationFrame(() => {
            streamFlushRafRef.current = null;
            flushAssistantContent();
          });
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let newlineIdx: number;
          while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
            let line = buffer.slice(0, newlineIdx);
            buffer = buffer.slice(newlineIdx + 1);
            if (line.endsWith("\r")) line = line.slice(0, -1);
            if (!line.startsWith("data: ")) continue;
            const jsonStr = line.slice(6).trim();
            if (jsonStr === "[DONE]") break;
            try {
              const parsed = JSON.parse(jsonStr);
              if (parsed.usage) {
                chatUsage.input = parsed.usage.prompt_tokens ?? parsed.usage.input_tokens;
                chatUsage.output = parsed.usage.completion_tokens ?? parsed.usage.output_tokens;
              }
              const chunk = parsed.choices?.[0]?.delta?.content;
              if (chunk) {
                assistantContent += chunk;
                scheduleFlush();
              }
            } catch {
              /* partial JSON */
            }
          }
        }

        // Guarantee the final content is committed even if a flush was still
        // pending (or the last chunk arrived after the last scheduled frame).
        if (streamFlushRafRef.current !== null) {
          cancelAnimationFrame(streamFlushRafRef.current);
          streamFlushRafRef.current = null;
        }
        flushAssistantContent();
        if (measured) trackAiCall({ surface: "chat", ...measured, inputTokens: chatUsage.input, outputTokens: chatUsage.output, ok: true });
      } catch (err) {
        if (measured) trackAiCall({ surface: "chat", ...measured, ok: false });
        const errMsg = err instanceof Error ? err.message : "Unknown error";
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: `${errMsg}\n\nConfigure the provider in Settings > Copilot Provider, then try again.` },
        ]);
      } finally {
        setIsLoading(false);
      }
    },
    [isLoading, messages, activeFile, fileContent],
  );

  const insertAtCursor = useCallback(
    (text: string) => {
      const editor = editorRef?.current as Parameters<OnMount>[0] & {
        executeEdits?: (source: string, edits: Array<{ range: unknown; text: string; forceMoveMarkers: boolean }>) => void;
        getPosition?: () => { lineNumber: number; column: number } | null;
      } | null;
      if (!editor) {
        toast.error("No active editor");
        return;
      }
      const pos = editor.getPosition?.();
      if (!pos) {
        toast.error("No cursor position");
        return;
      }
      editor.executeEdits?.("copilot", [
        {
          range: { startLineNumber: pos.lineNumber, startColumn: pos.column, endLineNumber: pos.lineNumber, endColumn: pos.column },
          text,
          forceMoveMarkers: true,
        },
      ]);
      toast.success("Code inserted at cursor");
    },
    [editorRef],
  );

  const waiting = isLoading && messages[messages.length - 1]?.role !== "assistant";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-1.5 text-[11.5px] text-muted-foreground">
        {readsFile && activeFile ? (
          <>
            <span className="shrink-0">Reads</span>
            <FileIcon path={activeFile} size={14} />
            <span className="min-w-0 truncate font-mono text-[11px] text-foreground/85" title={activeFile}>
              {activeFile}
            </span>
          </>
        ) : (
          <span className="min-w-0 truncate">{readsFile ? "No file is open" : "The open file is not sent: "}</span>
        )}
        {!readsFile && (
          <button type="button" onClick={() => requestOpenView({ view: "settings", tab: "copilot" })} className="shrink-0 font-medium text-primary hover:underline">
            Settings
          </button>
        )}
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
        {messages.length === 0 && (
          <div className="space-y-3 pt-2">
            <div>
              <p className="font-display text-[14px] font-semibold tracking-tight text-foreground">Ask about the open file</p>
              <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">Answers can carry code; Insert puts a block at the cursor.</p>
            </div>
            <MicroLabel>Start with</MicroLabel>
            <div className="grid grid-cols-2 gap-1.5">
              {QUICK_ACTIONS.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  onClick={() => void sendMessage(action.prompt)}
                  title={action.prompt}
                  className="group flex items-center gap-2 rounded-[10px] border border-border bg-card/60 px-2.5 py-2 text-left transition-colors hover:border-primary/40 hover:bg-primary/[0.05]"
                >
                  <action.icon aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
                  <span className="text-[12px] text-foreground/90">{action.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, i) => (
          <ChatMessageItem key={i} msg={msg} isLoading={isLoading} insertAtCursor={insertAtCursor} />
        ))}

        {waiting && (
          <p className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
            <Loader2 aria-hidden className="h-3 w-3 animate-spin text-primary" /> Copilot is thinking…
          </p>
        )}
      </div>

      <div className="shrink-0 border-t border-border/60 p-2">
        <div className="flex items-end gap-2 rounded-[12px] border border-border bg-background px-2.5 py-2 transition-colors focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            placeholder="Ask Copilot about your code…"
            aria-label="Message to Copilot"
            rows={2}
            disabled={isLoading}
            className="max-h-40 min-h-0 flex-1 resize-none bg-transparent text-[12.5px] leading-snug text-foreground outline-none placeholder:text-muted-foreground/60 disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => void sendMessage(input)}
            disabled={!input.trim() || isLoading}
            title="Send (Enter)"
            aria-label="Send"
            className="hub-gradient grid h-7 w-7 shrink-0 place-items-center rounded-[8px] text-primary-foreground transition-opacity disabled:opacity-35"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        </div>
        <p className="mt-1 px-1 text-[10.5px] text-muted-foreground/70">Enter sends · Shift+Enter for a new line</p>
      </div>
    </div>
  );
}
