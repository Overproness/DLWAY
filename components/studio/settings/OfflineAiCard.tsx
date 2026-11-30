"use client";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { setOfflineAi } from "@/lib/ai/offline";
import { OfflineIndicator, useOfflineAi } from "../ai/OfflineIndicator";
import { RequestLog } from "../ai/RequestLog";
import { LocalModelPanel } from "./LocalModelPanel";
import { BrowserModelPanel } from "./BrowserModelPanel";

/** The Offline AI switch and the log that proves it: nothing AI-related leaves this device while it is on. */
export function OfflineAiCard() {
  const on = useOfflineAi();
  const [error, setError] = useState<string | null>(null);
  return (
    <Card id="offline-ai" className="scroll-mt-4 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            Offline AI <OfflineIndicator />
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            While this is on, the Studio sends nothing to an AI service: DLWAY&apos;s AI routes (Copilot, the Studio Agent, Research extraction, completions) are refused before any request is made, anything already running is stopped, and usage analytics is paused entirely. The log below shows every request the Studio&apos;s network guard saw, the refused ones too.
          </p>
        </div>
        <Switch
          aria-label="Offline AI"
          checked={on}
          onCheckedChange={(next) => {
            setError(setOfflineAi(next) ? null : "This browser could not save the setting.");
          }}
        />
      </div>
      <div className="mt-4 space-y-2 rounded-md border border-border bg-foreground/[0.03] p-3 text-xs text-muted-foreground">
        <p>
          <strong className="text-foreground">What this does not cover.</strong> It is about AI only. The Studio page itself is served by DLWAY, and anything else you start (a Kaggle or Hugging Face import, publishing a page) still uses the network. A Studio that works with no network at all is a separate piece of work.
        </p>
        <p>
          <strong className="text-foreground">What works with it on.</strong> With a model on this computer connected below, the Copilot, the Studio Agent and the Model Builder&apos;s canvas bar (Ctrl J) use it, called from your browser; without one the Copilot and the Agent say so, and the canvas bar reads typed edits with no model at all. An installation under an industry policy records approved workflows on its server, so its Studio Agent does not run with this on. Research can still read scanned pages with OCR, and with a model on this computer or in this browser. The rule-based assistants (formula explanations, fixes, insights) never use a model and keep working.
        </p>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-xs text-destructive">
          {error}
        </p>
      )}
      <LocalModelPanel />
      <BrowserModelPanel />
      <div className="mt-5">
        <h4 className="mb-2 text-xs font-semibold">Request log</h4>
        <RequestLog />
      </div>
    </Card>
  );
}
