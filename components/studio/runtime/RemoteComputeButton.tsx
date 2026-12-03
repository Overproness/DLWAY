"use client";

import { useState } from "react";
import { ChevronDown, CloudCog, Laptop, Loader2, Server, Settings2 } from "lucide-react";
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
import { OWN_COMPUTE_BLURB, OWN_COMPUTE_LABEL, REMOTE_COMPUTE_OPTIONS } from "@/lib/runtime/computeOptions";
import { connectionLabel } from "@/lib/runtime/jupyter/connection";
import type { RemoteRuntimeProvider } from "@/lib/runtime/jupyter/types";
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
 * Where Python runs, in the header: a menu of the places it can run. Your own compute (this device,
 * in the tab) is always one; Kaggle, Colab and any Jupyter server are listed beside it, and choosing
 * one opens the connection dialog at that provider's steps. Whatever the person has works.
 */
export function RemoteComputeButton() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogProvider, setDialogProvider] = useState<RemoteRuntimeProvider | undefined>(undefined);
  const config = useRemoteRuntimeStore((state) => state.config);
  const status = useRemoteRuntimeStore((state) => state.status);
  const disconnect = useRemoteRuntimeStore((state) => state.disconnect);
  const connected = config !== null;
  const waiting = status === "connecting" || status === "reconnecting";
  const label = config ? connectionLabel(config) : OWN_COMPUTE_LABEL;

  const switchToOwnCompute = () => {
    if (!config) return;
    const detached = connectionLabel(config);
    disconnect();
    toast.info("Python now runs on your own compute", {
      description: `${detached} was disconnected. Choose it in the same menu to connect it again.`,
    });
  };

  const openDialog = (provider?: RemoteRuntimeProvider) => {
    setDialogProvider(provider);
    setDialogOpen(true);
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
                aria-label={`Where Python runs: ${label}, ${connected ? (STATUS_WORDS[status] ?? status) : "this device"}. Open to change.`}
              >
                {waiting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : connected ? <CloudCog className="h-3.5 w-3.5" /> : <Laptop className="h-3.5 w-3.5" />}
                <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${status === "ready" ? "bg-success" : status === "running" ? "bg-primary animate-pulse" : status === "error" ? "bg-destructive" : "bg-muted-foreground/50"}`} />
                <span className="hidden max-w-[130px] truncate sm:inline">{label}</span>
                <ChevronDown className="h-3 w-3 opacity-60" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-xs">
            {connected ? `Python runs on ${label}` : "Python runs on your own compute. Click to use Kaggle, Colab or a Jupyter server"}
          </TooltipContent>
        </Tooltip>

        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Run Python on</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={config ? config.provider : "own"}>
            <DropdownMenuRadioItem value="own" onSelect={switchToOwnCompute} className="items-start py-2">
              <span className="flex flex-col">
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <Laptop className="h-3 w-3 text-muted-foreground" aria-hidden="true" /> {OWN_COMPUTE_LABEL}
                </span>
                <span className="text-[11px] text-muted-foreground">{OWN_COMPUTE_BLURB}</span>
              </span>
            </DropdownMenuRadioItem>
            {REMOTE_COMPUTE_OPTIONS.map((option) => {
              const active = config?.provider === option.provider;
              return (
                <DropdownMenuRadioItem
                  key={option.provider}
                  value={option.provider}
                  onSelect={() => openDialog(option.provider)}
                  className="items-start py-2"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="flex items-center gap-1.5 text-xs font-medium">
                      <Server className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="truncate">{active && label !== option.name ? `${option.name} · ${label}` : option.name}</span>
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {active ? `Connected, ${STATUS_WORDS[status] ?? status}` : option.blurb}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          {connected ? (
            <DropdownMenuItem onSelect={() => openDialog()} className="gap-2 text-xs">
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" /> Manage connection…
            </DropdownMenuItem>
          ) : (
            <p className="px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
              Whatever you have works. The project, editor and outputs stay here wherever Python runs.
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <RemoteRuntimeDialog open={dialogOpen} onOpenChange={setDialogOpen} provider={dialogProvider} />
    </>
  );
}
