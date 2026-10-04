import { memo, useState, useRef, useCallback, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Send, Bot, Sparkles, Copy, Code2, Loader2, FileCode, Zap, Bug, FileText } from "lucide-react";
import { toast } from "sonner";
import type { OnMount } from "@monaco-editor/react";
import { getAISettings } from "@/lib/account-store";
import { DEFAULT_MODEL } from "@/lib/copilot/models";
import { copilotAuthHeaders, SIGN_IN_MESSAGE } from "@/lib/copilot/authHeaders";
import { MarkdownMessage, extractCodeBlocks } from "./MarkdownMessage";

interface Message {
  role: "user" | "assistant";
  content: string;
}

const DEFAULT_OPENAI_COMPAT_MODEL = "gpt-4.1-mini";
const COPILOT_USAGE_KEY = "studio:copilotUsage";

// Memoized per-message list item: extractCodeBlocks does a global regex scan
// of the message content — this used to run twice (once for the "has code"
// check, once again on click) directly in the messages.map() body on EVERY
// render of the whole list, including every rAF-flushed streaming update of
// whichever message is still in progress. Memoized + computed once here, so
// finished messages don't get re-scanned just because a later message in the
// same conversation is still streaming.
const ChatMessageItem = memo(function ChatMessageItem({
  msg,
  isLoading,
  insertAtCursor,
}: {
  msg: Message;
  isLoading: boolean;
  insertAtCursor: (code: string) => void;
}) {
  const codeBlocks = useMemo(() => extractCodeBlocks(msg.content), [msg.content]);
  return (
    <div className={`space-y-1 ${msg.role === "user" ? "items-end" : "items-start"} flex flex-col`}>
      <div className="flex items-center gap-1.5">
        {msg.role === "assistant" ? (
          <div className="h-4 w-4 rounded-full bg-primary/20 flex items-center justify-center shrink-0">
            <Sparkles className="h-2.5 w-2.5 text-primary" />
          </div>
        ) : (
          <div className="h-4 w-4 rounded-full bg-muted flex items-center justify-center shrink-0">
            <Bot className="h-2.5 w-2.5 text-muted-foreground" />
          </div>
        )}
        <span className="text-[10px] text-muted-foreground font-medium">{msg.role === "assistant" ? "Copilot" : "You"}</span>
      </div>

      <div
        className={`ml-5.5 rounded-lg px-3 py-2 max-w-full ${
          msg.role === "user" ? "bg-primary/10 border border-primary/20" : "bg-studio-bg border border-studio-border"
        }`}
      >
        {msg.role === "assistant" ? <MarkdownMessage content={msg.content} /> : <p className="text-xs text-foreground">{msg.content}</p>}
      </div>

      {msg.role === "assistant" && msg.content && !isLoading && (
        <div className="ml-5.5 flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-5 px-2 text-[10px] text-muted-foreground hover:text-foreground"
            onClick={() => navigator.clipboard.writeText(msg.content).then(() => toast.success("Copied!"))}
          >
            <Copy className="h-2.5 w-2.5 mr-1" />
            Copy
          </Button>
          {codeBlocks.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-5 px-2 text-[10px] text-primary hover:text-primary hover:bg-primary/10"
              onClick={() => insertAtCursor(codeBlocks[0])}
            >
              <Code2 className="h-2.5 w-2.5 mr-1" />
              Insert at cursor
            </Button>
          )}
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
  { icon: FileCode, label: "Generate docstrings", prompt: "Add Python docstrings to all functions and classes in this file that are missing them." },
  { icon: Zap, label: "Optimize", prompt: "Suggest optimizations for this code. Focus on performance, readability, and best practices." },
];

export function ChatMode({ editorRef, activeFile, fileContent }: ChatModeProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showQuickActions, setShowQuickActions] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // SSE delivers content in many small chunks (often 20-60/s) — flushing a
  // setMessages() per chunk re-renders the full message list that often.
  // Coalescing same-frame chunks into one rAF-scheduled flush cuts that to
  // at most one render per animation frame regardless of chunk rate.
  const streamFlushRafRef = useRef<number | null>(null);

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
        setShowQuickActions(false);
        return;
      }

      const userMsg: Message = { role: "user", content: userContent };
      setMessages((prev) => [...prev, userMsg]);
      setInput("");
      setIsLoading(true);
      setShowQuickActions(false);

      const fileContext = settings.includeFileContext
        ? `The user is working on: ${activeFile || "unknown file"}
Current file content:
\`\`\`
${fileContent || "(empty file)"}
\`\`\``
        : "The user has disabled active file context for this Copilot request.";
      const customPrompt = settings.customSystemPrompt.trim();
      const systemPrompt = `${customPrompt ? `${customPrompt}\n\n` : ""}You are an AI coding assistant embedded in the DLWΛY IDE for deep learning and ML.
${fileContext}

Help the user understand, improve, or extend their code. Format code in markdown code blocks when code is useful. Keep answers concise and practical.`;

      const apiMessages = [
        { role: "system", content: systemPrompt },
        ...(settings.includeConversationHistory ? messages : []),
        userMsg,
      ];

      try {
        const model = settings.model.trim() || (settings.provider === "anthropic" ? DEFAULT_MODEL : settings.provider === "openai-compatible" ? DEFAULT_OPENAI_COMPAT_MODEL : "");
        if (!settings.apiKey.trim()) {
          throw new Error("Copilot is not configured. Add an API key in Settings > Copilot Provider.");
        }
        recordCopilotRequest();

        const response = await fetch("/api/studio/copilot", {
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
      } catch (err) {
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
        getSelection?: () => { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number } | null;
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

  return (
    <div className="h-full flex flex-col">
      {activeFile && (
        <div className="px-3 py-1.5 border-b border-studio-border shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[10px] text-muted-foreground shrink-0">Context:</span>
            <div className="flex items-center gap-1 min-w-0 bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5">
              <FileCode className="h-2.5 w-2.5 text-primary shrink-0" />
              <span className="text-[10px] text-primary font-mono truncate min-w-0" title={activeFile}>{activeFile}</span>
            </div>
          </div>
        </div>
      )}

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {showQuickActions && messages.length === 0 && (
          <div className="space-y-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">Quick Actions</p>
            <div className="grid grid-cols-1 gap-1.5">
              {QUICK_ACTIONS.map((action) => (
                <button
                  key={action.label}
                  onClick={() => sendMessage(action.prompt)}
                  className="flex items-center gap-2 p-2 rounded-md border border-studio-border bg-studio-bg hover:bg-muted/50 hover:border-primary/30 transition-colors text-left group"
                >
                  <action.icon className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary shrink-0" />
                  <span className="text-xs text-muted-foreground group-hover:text-foreground">{action.label}</span>
                </button>
              ))}
            </div>
            <Separator className="my-3 opacity-50" />
            <p className="text-[10px] text-muted-foreground text-center">Or ask anything about your code below ↓</p>
          </div>
        )}

        {messages.map((msg, i) => (
          <ChatMessageItem key={i} msg={msg} isLoading={isLoading} insertAtCursor={insertAtCursor} />
        ))}

        {isLoading && (
          <div className="flex items-center gap-2 ml-1">
            <div className="h-4 w-4 rounded-full bg-primary/20 flex items-center justify-center shrink-0">
              <Loader2 className="h-2.5 w-2.5 text-primary animate-spin" />
            </div>
            <span className="text-[11px] text-muted-foreground">Copilot is thinking...</span>
          </div>
        )}
      </div>

      <div className="border-t border-studio-border p-2 shrink-0">
        <div className="flex items-center gap-2 bg-studio-bg border border-studio-border rounded-md px-2.5 py-1.5 focus-within:border-primary/50 transition-colors">
          <Input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendMessage(input);
              }
            }}
            placeholder="Ask Copilot anything..."
            className="flex-1 bg-transparent border-0 p-0 text-xs h-auto outline-none focus-visible:ring-0 focus-visible:ring-offset-0 shadow-none placeholder:text-muted-foreground/50"
            disabled={isLoading}
          />
          <Button
            size="icon"
            className="h-6 w-6 bg-primary hover:bg-primary/90 shrink-0"
            onClick={() => sendMessage(input)}
            disabled={!input.trim() || isLoading}
          >
            <Send className="h-3 w-3" />
          </Button>
        </div>
        <p className="text-[9px] text-muted-foreground/50 text-center mt-1">AI Copilot · Press Enter to send</p>
      </div>
    </div>
  );
}
