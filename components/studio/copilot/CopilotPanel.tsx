"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sparkles, X } from "lucide-react";
import type { OnMount } from "@monaco-editor/react";
import { getAISettings } from "@/lib/account-store";
import { speaksAnthropic } from "@/lib/copilot/providerRoute";
import { ChatMode } from "./ChatMode";
import { AgentMode } from "./AgentMode";

type Mode = "chat" | "agent";
const MODE_KEY = "studio:copilotMode";

interface CopilotPanelProps {
  editorRef?: React.MutableRefObject<Parameters<OnMount>[0] | null>;
  activeFile?: string;
  fileContent?: string;
  onClose?: () => void;
}

export function CopilotPanel({ editorRef, activeFile, fileContent, onClose }: CopilotPanelProps) {
  const [agentAvailable, setAgentAvailable] = useState(true);
  const [mode, setMode] = useState<Mode>("agent");

  useEffect(() => {
    const settings = getAISettings();
    // The tool-use loop speaks Anthropic's protocol: Anthropic itself, or a service that answers the same API at its own address.
    const available = speaksAnthropic(settings.provider) && settings.agentMode.enabled;
    setAgentAvailable(available);
    const stored = (typeof window !== "undefined" && localStorage.getItem(MODE_KEY)) as Mode | null;
    setMode(available ? stored ?? "agent" : "chat");
  }, []);

  const selectMode = (next: Mode) => {
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      /* quota */
    }
  };

  return (
    <div className="h-full flex flex-col bg-studio-sidebar border-l border-studio-border">
      <div className="flex flex-wrap items-center justify-between gap-y-1 px-3 py-2 border-b border-studio-border shrink-0">
        <div className="flex items-center gap-2">
          <div className="h-5 w-5 rounded bg-primary/20 flex items-center justify-center">
            <Sparkles className="h-3 w-3 text-primary" />
          </div>
          <span className="text-xs font-semibold text-foreground">Copilot</span>
          <Badge variant="outline" className="text-[9px] h-4 px-1 border-primary/30 text-primary">AI</Badge>
        </div>
        <div className="flex items-center gap-1">
          {agentAvailable && (
            <div className="flex items-center rounded-md border border-studio-border p-0.5 mr-1">
              <button
                onClick={() => selectMode("chat")}
                className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                  mode === "chat" ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Chat
              </button>
              <button
                onClick={() => selectMode("agent")}
                className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                  mode === "agent" ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Agent
              </button>
            </div>
          )}
          {onClose && (
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={onClose}>
              <X className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>

      {!agentAvailable && (
        <div className="px-3 py-1.5 border-b border-studio-border shrink-0 bg-muted/20">
          <p className="text-[10px] text-muted-foreground">
            Agent mode needs the Anthropic provider — enable it in Settings &gt; Copilot Provider to unlock tool-use, edits, and code execution.
          </p>
        </div>
      )}

      <div className="flex-1 min-h-0">
        {mode === "agent" && agentAvailable ? (
          <AgentMode activeFile={activeFile} />
        ) : (
          <ChatMode editorRef={editorRef} activeFile={activeFile} fileContent={fileContent} />
        )}
      </div>
    </div>
  );
}
