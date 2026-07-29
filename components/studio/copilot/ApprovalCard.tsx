"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ShieldAlert } from "lucide-react";
import type { PermissionDecision, PermissionRequest } from "@/lib/copilot/types";
import { DiffView } from "./DiffView";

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
  const isCode = !isDiff && "code" in detail;

  return (
    <div className="ml-5.5 rounded-md border border-amber-500/40 bg-amber-500/5 overflow-hidden">
      <div className="flex items-center gap-1.5 px-2 py-1.5 border-b border-amber-500/20">
        <ShieldAlert className="h-3 w-3 text-amber-500 shrink-0" />
        <span className="text-[11px] font-medium text-foreground">{request.summary}</span>
      </div>

      {isDiff && <DiffView hunks={detail} />}
      {isCode && (
        <pre className="text-[10.5px] font-mono px-2 py-1.5 whitespace-pre-wrap max-h-48 overflow-y-auto overflow-x-auto">
          {(detail as { code: string }).code}
        </pre>
      )}

      {rejecting ? (
        <div className="p-2 space-y-1.5">
          <Input
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason (optional)"
            className="h-6 text-[11px]"
          />
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="destructive"
              className="h-6 text-[10px] px-2"
              onClick={() => onDecision({ allow: false, reason: reason.trim() || "No reason given" })}
            >
              Confirm reject
            </Button>
            <Button size="sm" variant="ghost" className="h-6 text-[10px] px-2" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 p-2">
          <Button size="sm" className="h-6 text-[10px] px-2 bg-primary" onClick={() => onDecision({ allow: true })}>
            Allow
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="h-6 text-[10px] px-2 max-w-full"
            onClick={() => onDecision({ allow: true, always: true })}
          >
            <span className="truncate min-w-0">Always allow {request.tool}</span>
          </Button>
          <Button size="sm" variant="outline" className="h-6 text-[10px] px-2" onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      )}
    </div>
  );
}
