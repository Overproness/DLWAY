"use client";

import { useState } from "react";
import { Globe, ShieldAlert } from "lucide-react";
import type { PermissionDecision, PermissionRequest } from "@/lib/copilot/types";
import { HubButton, hubInputClass } from "../datahub/ui/hub";
import { DiffView } from "./DiffView";

/** The agent asks before an edit, a command or a web request: what it wants to do, and the choice. */
export function ApprovalCard({
  request,
  onDecision,
}: {
  request: PermissionRequest;
  onDecision: (decision: PermissionDecision) => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  const detail = request.detail;
  const isDiff = Array.isArray(detail);
  const code = !isDiff && "code" in detail ? detail.code : null;
  const url = !isDiff && "url" in detail ? detail.url : null;

  return (
    <div role="group" aria-label="The agent asks for permission" className="overflow-hidden rounded-[12px] border border-hub-warn/45 bg-hub-warn/[0.05]">
      <div className="flex items-start gap-2 px-3 py-2">
        <ShieldAlert aria-hidden className="mt-[2px] h-3.5 w-3.5 shrink-0 text-hub-warn" />
        <div className="min-w-0">
          <p className="text-[12.5px] font-medium leading-snug text-foreground">{request.summary}</p>
          <p className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">{request.tool}</p>
        </div>
      </div>

      {isDiff && (
        <div className="border-y border-hub-warn/20">
          <DiffView hunks={detail} />
        </div>
      )}
      {code !== null && <pre className="max-h-56 overflow-auto whitespace-pre-wrap border-y border-hub-warn/20 bg-background/60 px-3 py-2 font-mono text-[11px] leading-[1.5] text-foreground/90">{code}</pre>}
      {url !== null && (
        <p className="flex items-center gap-1.5 border-y border-hub-warn/20 bg-background/60 px-3 py-1.5 font-mono text-[11px] text-foreground/90">
          <Globe aria-hidden className="h-3 w-3 shrink-0 text-muted-foreground" />
          <span className="truncate" title={url}>
            {url}
          </span>
        </p>
      )}

      {rejecting ? (
        <div className="space-y-1.5 p-2.5">
          <input
            autoFocus
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onDecision({ allow: false, reason: reason.trim() || "No reason given" });
            }}
            placeholder="Why not? The agent reads this (optional)"
            aria-label="Reason for rejecting"
            className={`${hubInputClass} h-8 py-0 font-sans`}
          />
          <div className="flex gap-1.5">
            <HubButton size="sm" variant="danger" onClick={() => onDecision({ allow: false, reason: reason.trim() || "No reason given" })}>
              Reject
            </HubButton>
            <HubButton size="sm" variant="outline" onClick={() => setRejecting(false)}>
              Back
            </HubButton>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 p-2.5">
          <HubButton size="sm" variant="solid" onClick={() => onDecision({ allow: true })}>
            Allow
          </HubButton>
          <HubButton size="sm" variant="outline" className="max-w-full" onClick={() => onDecision({ allow: true, always: true })}>
            <span className="min-w-0 truncate">Always allow {request.tool}</span>
          </HubButton>
          <HubButton size="sm" variant="outline" onClick={() => setRejecting(true)}>
            Reject…
          </HubButton>
        </div>
      )}
    </div>
  );
}
