"use client";

// Copilot, docked at the Explorer's right while it is open: a chat about the open file, or an agent
// that reads, edits and runs the project's files with your approval.

import { useState, useSyncExternalStore } from "react";
import { getActiveProjectId, subscribeProject } from "@/lib/project-store";
import { AiFeatureGate } from "../ai/AiFeatureGate";
import { Sparkles, X } from "lucide-react";
import type { OnMount } from "@monaco-editor/react";
import { getAISettings } from "@/lib/account-store";
import { supportsToolAgent } from "@/lib/copilot/providerRoute";
import { requestOpenView } from "@/lib/studioNavigation";
import { getLocalModelName, isOfflineAi } from "@/lib/ai/offline";
import { useOfflineAi } from "../ai/OfflineIndicator";
import { Segmented } from "../datahub/ui/hub";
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

/** Whether the agent can run — its tool loop speaks Anthropic's protocol (Anthropic, or a service
 *  that answers the same API at its own address) — and the mode to open in. Read once: the panel
 *  only renders in the browser. */
function initialMode(): { agentAvailable: boolean; mode: Mode } {
  const settings = getAISettings();
  // Offline, the model on this computer is used whatever provider is set up.
  const agentAvailable = (isOfflineAi() || supportsToolAgent(settings.provider)) && settings.agentMode.enabled;
  let stored: Mode | null = null;
  try {
    stored = localStorage.getItem(MODE_KEY) as Mode | null;
  } catch {
    /* storage unavailable */
  }
  return { agentAvailable, mode: agentAvailable ? (stored === "chat" ? "chat" : "agent") : "chat" };
}

export function CopilotPanel({ editorRef, activeFile, fileContent, onClose }: CopilotPanelProps) {
  const projectId = useSyncExternalStore(subscribeProject, getActiveProjectId, () => null);
  const [initial] = useState(initialMode);
  const { agentAvailable } = initial;
  const offline = useOfflineAi();
  const [mode, setMode] = useState<Mode>(initial.mode);

  const selectMode = (next: Mode) => {
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      /* quota */
    }
  };

  return (
    <aside aria-label="Copilot" className="flex h-full min-h-0 flex-col bg-card/40">
      {/* A container: dragged narrow, the header keeps the mode switch and Close, and drops the name first. */}
      <div className="@container flex h-10 shrink-0 items-center gap-1.5 border-b border-border/60 pl-3 pr-1.5">
        <span aria-hidden className="hub-gradient hidden h-5 w-5 shrink-0 place-items-center rounded-[6px] text-primary-foreground @[11rem]:grid">
          <Sparkles className="h-3 w-3" />
        </span>
        <span className="hidden font-display text-[13px] font-semibold tracking-tight text-foreground @[14rem]:inline">Copilot</span>
        <span className="flex-1" />
        {agentAvailable && (
          <Segmented
            size="sm"
            value={mode}
            onChange={selectMode}
            options={[
              { value: "chat", label: "Chat", title: "Ask about the open file" },
              { value: "agent", label: "Agent", title: "Let it read, edit and run the project's files, with your approval" },
            ]}
          />
        )}
        {onClose && (
          <button type="button" onClick={onClose} title="Close Copilot" aria-label="Close Copilot" className="grid h-7 w-7 place-items-center rounded-[7px] text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <AiFeatureGate feature="copilot" projectId={projectId}>
      {offline && (
        <div className="shrink-0 border-b border-border/60 px-3 py-2 text-[11.5px] leading-snug text-muted-foreground">
          {getLocalModelName() ? (
            <>
              Offline AI: <span className="font-medium text-foreground">{getLocalModelName()}</span> on this computer answers. Agent mode needs a model that can use tools, with a context of 16k or more.
            </>
          ) : (
            <>
              Offline AI is on and no model on this computer is connected.{" "}
              <button type="button" onClick={() => requestOpenView({ view: "settings", target: { section: "ai" } })} className="font-medium text-primary hover:underline">
                Connect one
              </button>
              .
            </>
          )}
        </div>
      )}
      {!agentAvailable && (
        <div className="shrink-0 border-b border-border/60 px-3 py-2 text-[11.5px] leading-snug text-muted-foreground">
          Enable coding agent mode in global AI settings to read, edit and run project files.{" "}
          <button type="button" onClick={() => requestOpenView({ view: "settings", tab: "copilot" })} className="font-medium text-primary hover:underline">
            Set it in Settings
          </button>
          .
        </div>
      )}

      <div className="min-h-0 flex-1">
        {mode === "agent" && agentAvailable ? <AgentMode key={projectId} activeFile={activeFile} /> : <ChatMode key={projectId} editorRef={editorRef} activeFile={activeFile} fileContent={fileContent} />}
      </div>
      </AiFeatureGate>
    </aside>
  );
}
