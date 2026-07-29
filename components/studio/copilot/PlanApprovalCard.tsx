"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ClipboardCheck } from "lucide-react";
import type { PermissionDecision } from "@/lib/copilot/types";
import { MarkdownMessage } from "./MarkdownMessage";

export function PlanApprovalCard({
  plan,
  onDecision,
}: {
  plan: string;
  onDecision: (decision: PermissionDecision) => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  return (
    <div className="ml-5.5 rounded-md border border-primary/40 bg-primary/5 overflow-hidden">
      <div className="flex items-center gap-1.5 px-2 py-1.5 border-b border-primary/20">
        <ClipboardCheck className="h-3 w-3 text-primary shrink-0" />
        <span className="text-[11px] font-medium text-foreground">Proposed plan</span>
      </div>

      <div className="px-2 py-1.5 max-h-64 overflow-y-auto">
        <MarkdownMessage content={plan} />
      </div>

      {rejecting ? (
        <div className="p-2 space-y-1.5 border-t border-primary/20">
          <Input
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="What's wrong with this plan?"
            className="h-6 text-[11px]"
          />
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="destructive"
              className="h-6 text-[10px] px-2"
              onClick={() => onDecision({ allow: false, reason: reason.trim() || "Not specified" })}
            >
              Confirm reject
            </Button>
            <Button size="sm" variant="ghost" className="h-6 text-[10px] px-2" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 p-2 border-t border-primary/20">
          <Button size="sm" className="h-6 text-[10px] px-2 bg-primary" onClick={() => onDecision({ allow: true })}>
            Approve &amp; run
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="h-6 text-[10px] px-2"
            onClick={() => onDecision({ allow: false })}
          >
            Keep planning
          </Button>
          <Button size="sm" variant="outline" className="h-6 text-[10px] px-2" onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      )}
    </div>
  );
}
