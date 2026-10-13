"use client";

import { memo, useState } from "react";
import { CloudCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { connectionLabel } from "@/lib/runtime/jupyter/connection";
import { useRemoteRuntimeStore } from "@/lib/runtime/remoteRuntimeStore";
import { RemoteRuntimeDialog } from "../runtime/RemoteRuntimeDialog";

export const RemoteComputeCard = memo(function RemoteComputeCard() {
  const [open, setOpen] = useState(false);
  const config = useRemoteRuntimeStore((state) => state.config);
  const status = useRemoteRuntimeStore((state) => state.status);
  const label = config ? connectionLabel(config) : "Browser Python";

  return (
    <Card className="p-6">
      <div className="flex items-start justify-between gap-5">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <CloudCog className="h-4 w-4 text-primary" /> Compute Runtime
          </h3>
          <p className="mt-2 max-w-[62ch] text-xs leading-relaxed text-muted-foreground">
            Route Python from the editor, Copilot tools, and pipeline code steps to one Jupyter kernel. Browser execution remains the fallback when nothing is attached.
          </p>
        </div>
        <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${status === "ready" ? "bg-success" : status === "running" ? "bg-primary animate-pulse" : status === "error" ? "bg-destructive" : "bg-muted-foreground/40"}`} />
      </div>
      <div className="mt-5 flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium">{label}</p>
          <p className="text-[10px] capitalize text-muted-foreground">{config ? status : "local WASM fallback"}</p>
        </div>
        <Button size="sm" variant={config ? "outline" : "default"} className="h-8 text-xs" onClick={() => setOpen(true)}>
          {config ? "Manage" : "Connect Jupyter"}
        </Button>
      </div>
      <RemoteRuntimeDialog open={open} onOpenChange={setOpen} />
    </Card>
  );
});

