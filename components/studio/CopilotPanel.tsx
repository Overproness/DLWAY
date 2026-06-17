import { useState, useRef, useCallback, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Send, Bot, Sparkles, X, Copy, Code2, Loader2,
  FileCode, Zap, Bug, FileText, RotateCcw
} from "lucide-react";
import { toast } from "sonner";
import type { OnMount } from "@monaco-editor/react";
import { getAISettings } from "@/lib/account-store";

interface Message {
  role: "user" | "assistant";
  content: string;
}

const DEFAULT_ANTHROPIC_MODEL = "claude-3-5-sonnet-latest";
const DEFAULT_OPENAI_COMPAT_MODEL = "gpt-4.1-mini";
const COPILOT_USAGE_KEY = "studio:copilotUsage";

interface CopilotPanelProps {
  editorRef?: React.MutableRefObject<Parameters<OnMount>[0] | null>;
  activeFile?: string;
  fileContent?: string;
  onClose?: () => void;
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
      requestTimestamps: Array.isArray(parsed.requestTimestamps)
        ? parsed.requestTimestamps
        : [],
      dailyCounts:
        parsed.dailyCounts && typeof parsed.dailyCounts === "object"
          ? parsed.dailyCounts
          : {},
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

function extractCodeBlocks(text: string): string[] {
  const regex = /```(?:\w+)?\n?([\s\S]*?)```/g;
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    blocks.push(match[1].trim());
  }
  return blocks;
}

function MarkdownMessage({ content }: { content: string }) {
  // Simple markdown renderer for code blocks and basic formatting
  const parts = content.split(/(```[\s\S]*?```)/g);
  return (
    <div className="text-xs leading-5 space-y-1.5 text-foreground">
      {parts.map((part, i) => {
        if (part.startsWith("```")) {
          const codeMatch = part.match(/```(\w+)?\n?([\s\S]*?)```/);
          const code = codeMatch ? codeMatch[2].trim() : part.slice(3, -3).trim();
          return (
            <pre key={i} className="bg-studio-bg border border-studio-border rounded p-2 overflow-x-auto font-mono text-[11px] leading-4 text-foreground whitespace-pre-wrap">
              {code}
            </pre>
          );
        }
        // Inline `code`
        const inlineParts = part.split(/(`[^`]+`)/g);
        return (
          <span key={i}>
            {inlineParts.map((ip, j) => {
              if (ip.startsWith("`") && ip.endsWith("`")) {
                return <code key={j} className="bg-muted px-1 rounded text-[11px] font-mono">{ip.slice(1, -1)}</code>;
              }
              // Bold
              return <span key={j} dangerouslySetInnerHTML={{ __html: ip.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>") }} />;
            })}
          </span>
        );
      })}
    </div>
  );
}

const QUICK_ACTIONS = [
  { icon: FileText, label: "Explain this file", prompt: "Explain what this file does, its purpose, and the key functions or classes." },
  { icon: Bug, label: "Find bugs", prompt: "Review this code carefully and identify any bugs, potential errors, or edge cases that could cause problems." },
  { icon: FileCode, label: "Generate docstrings", prompt: "Add Python docstrings to all functions and classes in this file that are missing them." },
  { icon: Zap, label: "Optimize", prompt: "Suggest optimizations for this code. Focus on performance, readability, and best practices." },
];

export function CopilotPanel({ editorRef, activeFile, fileContent, onClose }: CopilotPanelProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showQuickActions, setShowQuickActions] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const sendMessage = useCallback(async (userContent: string) => {
    if (!userContent.trim() || isLoading) return;

    const settings = getAISettings();
    const limitError = getLimitError(settings);
    if (limitError) {
      setMessages(prev => [...prev, { role: "assistant", content: limitError }]);
      setShowQuickActions(false);
      return;
    }

    const userMsg: Message = { role: "user", content: userContent };
    setMessages(prev => [...prev, userMsg]);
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
      const model =
        settings.model.trim() ||
        (settings.provider === "anthropic"
          ? DEFAULT_ANTHROPIC_MODEL
          : DEFAULT_OPENAI_COMPAT_MODEL);
      if (!settings.apiKey.trim()) {
        throw new Error("Copilot is not configured. Add an API key in Settings > Copilot Provider.");
      }
      recordCopilotRequest();

      const response = await fetch("/api/studio/copilot", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          settings: { ...settings, model },
          messages: apiMessages,
        }),
      });

      if (!response.ok) {
        if (response.status === 429) throw new Error("Rate limit exceeded. Please wait a moment.");
        if (response.status === 402) throw new Error("Usage limit reached. Add credits in workspace settings.");
        throw new Error(`API error: ${response.status}`);
      }

      if (!response.body) throw new Error("No response body");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let assistantContent = "";

      // Add empty assistant message
      setMessages(prev => [...prev, { role: "assistant", content: "" }]);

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
              setMessages(prev => prev.map((m, i) =>
                i === prev.length - 1 && m.role === "assistant"
                  ? { ...m, content: assistantContent }
                  : m
              ));
            }
          } catch { /* partial JSON */ }
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Unknown error";
      setMessages(prev => [...prev, { role: "assistant", content: `${errMsg}\n\nConfigure the provider in Settings > Copilot Provider, then try again.` }]);
    } finally {
      setIsLoading(false);
    }
  }, [isLoading, messages, activeFile, fileContent]);

  const insertAtCursor = useCallback((text: string) => {
    const editor = editorRef?.current as Parameters<OnMount>[0] & {
      executeEdits?: (source: string, edits: Array<{ range: unknown; text: string; forceMoveMarkers: boolean }>) => void;
      getSelection?: () => { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number } | null;
      getPosition?: () => { lineNumber: number; column: number } | null;
    } | null;
    if (!editor) { toast.error("No active editor"); return; }
    const pos = editor.getPosition?.();
    if (!pos) { toast.error("No cursor position"); return; }
    editor.executeEdits?.("copilot", [{
      range: { startLineNumber: pos.lineNumber, startColumn: pos.column, endLineNumber: pos.lineNumber, endColumn: pos.column },
      text,
      forceMoveMarkers: true,
    }]);
    toast.success("Code inserted at cursor");
  }, [editorRef]);

  const clearChat = () => {
    setMessages([]);
    setShowQuickActions(true);
  };

  return (
    <div className="h-full flex flex-col bg-studio-sidebar border-l border-studio-border">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-studio-border shrink-0">
        <div className="flex items-center gap-2">
          <div className="h-5 w-5 rounded bg-primary/20 flex items-center justify-center">
            <Sparkles className="h-3 w-3 text-primary" />
          </div>
          <span className="text-xs font-semibold text-foreground">Copilot Chat</span>
          <Badge variant="outline" className="text-[9px] h-4 px-1 border-primary/30 text-primary">AI</Badge>
        </div>
        <div className="flex items-center gap-1">
          {messages.length > 0 && (
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={clearChat} title="Clear chat">
              <RotateCcw className="h-3 w-3" />
            </Button>
          )}
          {onClose && (
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={onClose}>
              <X className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>

      {/* Context chip */}
      {activeFile && (
        <div className="px-3 py-1.5 border-b border-studio-border shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-muted-foreground">Context:</span>
            <div className="flex items-center gap-1 bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5">
              <FileCode className="h-2.5 w-2.5 text-primary" />
              <span className="text-[10px] text-primary font-mono">{activeFile}</span>
            </div>
          </div>
        </div>
      )}

      {/* Messages */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3 py-3 space-y-4"
      >
        {/* Quick actions */}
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
            <p className="text-[10px] text-muted-foreground text-center">
              Or ask anything about your code below ↓
            </p>
          </div>
        )}

        {/* Conversation */}
        {messages.map((msg, i) => (
          <div key={i} className={`space-y-1 ${msg.role === "user" ? "items-end" : "items-start"} flex flex-col`}>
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
              <span className="text-[10px] text-muted-foreground font-medium">
                {msg.role === "assistant" ? "Copilot" : "You"}
              </span>
            </div>

            <div className={`ml-5.5 rounded-lg px-3 py-2 max-w-full ${
              msg.role === "user"
                ? "bg-primary/10 border border-primary/20"
                : "bg-studio-bg border border-studio-border"
            }`}>
              {msg.role === "assistant" ? (
                <MarkdownMessage content={msg.content} />
              ) : (
                <p className="text-xs text-foreground">{msg.content}</p>
              )}
            </div>

            {/* Action buttons for assistant messages */}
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
                {extractCodeBlocks(msg.content).length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-5 px-2 text-[10px] text-primary hover:text-primary hover:bg-primary/10"
                    onClick={() => {
                      const blocks = extractCodeBlocks(msg.content);
                      insertAtCursor(blocks[0]);
                    }}
                  >
                    <Code2 className="h-2.5 w-2.5 mr-1" />
                    Insert at cursor
                  </Button>
                )}
              </div>
            )}
          </div>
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

      {/* Input */}
      <div className="border-t border-studio-border p-2 shrink-0">
        <div className="flex items-center gap-2 bg-studio-bg border border-studio-border rounded-md px-2.5 py-1.5 focus-within:border-primary/50 transition-colors">
          <Input
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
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
        <p className="text-[9px] text-muted-foreground/50 text-center mt-1">
          AI Copilot · Press Enter to send
        </p>
      </div>
    </div>
  );
}
