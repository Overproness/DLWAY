"use client";

import { useState } from "react";
import { ChevronDown, CloudCog, Loader2, Plus, Settings2 } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { connectionLabel } from "@/lib/runtime/jupyter/connection";
import { useRemoteRuntimeStore } from "@/lib/runtime/remoteRuntimeStore";
import { RemoteRuntimeDialog } from "./RemoteRuntimeDialog";

const STATUS_WORDS: Record<string, string> = {
  ready: "ready",
  running: "running",
  connecting: "connecting…",
  reconnecting: "reconnecting…",
  error: "needs attention",
  disconnected: "not connected",
};

/**
 * Where Python runs, in the header: a menu of the places it can run. The browser is always one; a
 * Jupyter server (Kaggle, Colab, your own) is another once it has been added. With nothing added the
 * menu says so and offers "Add compute…", which opens the connection dialog.
 */
export function RemoteComputeButton() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const config = useRemoteRuntimeStore((state) => state.config);
  const status = useRemoteRuntimeStore((state) => state.status);
  const disconnect = useRemoteRuntimeStore((state) => state.disconnect);
  const connected = config !== null;
  const waiting = status === "connecting" || status === "reconnecting";
  const label = config ? connectionLabel(config) : "Browser Python";

  const choose = (value: string) => {
    if (value !== "browser" || !connected) return;
    const detached = connectionLabel(config);
    disconnect();
    toast.info("Python now runs in the browser", {
      description: `${detached} was disconnected. Choose “Add compute…” in the same menu to connect it again.`,
    });
  };

  return (
    <>
      <DropdownMenu>
        <Tooltip delayDuration={300}>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                className={`flex h-8 items-center gap-2 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                  connected
                    ? "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15"
                    : "border-studio-border text-muted-foreground hover:border-primary/40 hover:text-foreground"
                }`}
                aria-label={`Where Python runs: ${label}, ${STATUS_WORDS[status] ?? status}. Open to change.`}
              >
                {waiting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudCog className="h-3.5 w-3.5" />}
                <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${status === "ready" ? "bg-success" : status === "running" ? "bg-primary animate-pulse" : status === "error" ? "bg-destructive" : "bg-muted-foreground/50"}`} />
                <span className="hidden max-w-[110px] truncate sm:inline">{label}</span>
                <ChevronDown className="h-3 w-3 opacity-60" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-xs">
            {connected ? `Python runs on ${label}` : "Python runs in the browser, click to add other compute"}
          </TooltipContent>
        </Tooltip>

        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Run Python on</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={connected ? "remote" : "browser"} onValueChange={choose}>
            <DropdownMenuRadioItem value="browser" className="items-start py-2">
              <span className="flex flex-col">
                <span className="text-xs font-medium">Browser Python</span>
                <span className="text-[11px] text-muted-foreground">Runs in this tab. Nothing to set up.</span>
              </span>
            </DropdownMenuRadioItem>
            {connected && (
              <DropdownMenuRadioItem value="remote" className="items-start py-2">
                <span className="flex flex-col">
                  <span className="text-xs font-medium">{label} · Jupyter kernel</span>
                  <span className="text-[11px] text-muted-foreground">{STATUS_WORDS[status] ?? status}</span>
                </span>
              </DropdownMenuRadioItem>
            )}
          </DropdownMenuRadioGroup>
          {!connected && (
            <p className="px-8 py-1.5 text-[11px] leading-snug text-muted-foreground">
              No other compute added yet. Add a Kaggle, Colab or Jupyter server to run Python on its CPU or GPU.
            </p>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setDialogOpen(true)} className="gap-2 text-xs">
            {connected ? <Settings2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
            {connected ? "Manage connection…" : "Add compute…"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RemoteRuntimeDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </>
  );
}
