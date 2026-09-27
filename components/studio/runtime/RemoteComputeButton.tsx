"use client";

import { useState } from "react";
import { CloudCog, Loader2 } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { connectionLabel } from "@/lib/runtime/jupyter/connection";
import { useRemoteRuntimeStore } from "@/lib/runtime/remoteRuntimeStore";
import { RemoteRuntimeDialog } from "./RemoteRuntimeDialog";

export function RemoteComputeButton() {
  const [open, setOpen] = useState(false);
  const config = useRemoteRuntimeStore((state) => state.config);
  const status = useRemoteRuntimeStore((state) => state.status);
  const connected = config !== null;
  const waiting = status === "connecting" || status === "reconnecting";
  const label = config ? connectionLabel(config) : "Browser Python";

  return (
    <>
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>
          <button
            onClick={() => setOpen(true)}
            className={`flex h-8 items-center gap-2 rounded-md border px-2.5 text-xs font-medium transition-colors ${
              connected
                ? "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15"
                : "border-studio-border text-muted-foreground hover:border-primary/40 hover:text-foreground"
            }`}
            aria-label={`Compute runtime: ${label}, ${status}`}
          >
            {waiting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudCog className="h-3.5 w-3.5" />}
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${status === "ready" ? "bg-success" : status === "running" ? "bg-primary animate-pulse" : status === "error" ? "bg-destructive" : "bg-muted-foreground/50"}`} />
            <span className="hidden max-w-[110px] truncate sm:inline">{label}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="text-xs">
          {connected ? `Python runs on ${label}` : "Connect Kaggle or another Jupyter server"}
        </TooltipContent>
      </Tooltip>
      <RemoteRuntimeDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
