"use client";
// The experimental model that runs in the browser itself (module plan M12, Route 2): off until turned on, downloaded only when asked, and used by the canvas command bar for what
// its typed-command grammar does not read, when no server on this computer is connected.

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { BROWSER_MODEL, browserModelOn, loadBrowserModel, setBrowserModelOn, subscribeBrowserModel } from "@/lib/ai/local/browserModel";

type Status = { kind: "idle" } | { kind: "busy"; text: string } | { kind: "ready" } | { kind: "error"; message: string };

export function BrowserModelPanel() {
  const on = useSyncExternalStore(subscribeBrowserModel, browserModelOn, () => false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const download = async () => {
    setStatus({ kind: "busy", text: "Starting…" });
    try {
      await loadBrowserModel({ progress: (fraction, text) => setStatus({ kind: "busy", text: text || `${Math.round(fraction * 100)}%` }) });
      setStatus({ kind: "ready" });
    } catch (error) {
      setStatus({ kind: "error", message: error instanceof Error ? error.message : "It could not be loaded." });
    }
  };

  return (
    <div className="space-y-2 border-t border-border/60 pt-3">
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5" checked={on} onChange={(event) => setBrowserModelOn(event.target.checked)} />
        <span>
          <span className="font-medium">A model in this browser (experimental)</span>
          <span className="block text-muted-foreground">
            {BROWSER_MODEL.label}, {BROWSER_MODEL.download} downloaded once, needs WebGPU with 16-bit shaders. It is asked only for what typed commands do not read, where it got about two in three right in our test, so every edit is shown before anything changes. A server on this computer does better, and is used instead when one is connected.
          </span>
        </span>
      </label>
      {on && (
        <div className="ml-6 flex flex-wrap items-center gap-2 text-xs">
          <Button size="sm" variant="outline" disabled={status.kind === "busy"} onClick={() => void download()}>
            {status.kind === "ready" ? "Loaded" : "Download and load now"}
          </Button>
          <span role="status" className={status.kind === "error" ? "text-destructive" : "text-muted-foreground"}>
            {status.kind === "busy" ? status.text : status.kind === "error" ? status.message : status.kind === "ready" ? "Ready. Otherwise it loads when first needed." : ""}
          </span>
        </div>
      )}
    </div>
  );
}
