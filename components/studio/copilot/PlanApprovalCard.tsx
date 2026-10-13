"use client";

import { useState } from "react";
import { ClipboardCheck } from "lucide-react";
import type { PermissionDecision } from "@/lib/copilot/types";
import { HubButton, hubInputClass } from "../datahub/ui/hub";
import { MarkdownMessage } from "./MarkdownMessage";

/** In plan mode the agent researches first and proposes a plan; nothing is edited until it is approved. */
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
    <div role="group" aria-label="The agent's plan" className="overflow-hidden rounded-[12px] border border-primary/40 bg-primary/[0.05]">
      <div className="flex items-center gap-2 border-b border-primary/20 px-3 py-2">
        <ClipboardCheck aria-hidden className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span className="text-[12.5px] font-medium text-foreground">The plan</span>
        <span className="text-[11px] text-muted-foreground">, nothing changes until you approve it</span>
      </div>

      <div className="max-h-72 overflow-y-auto px-3 py-2">
        <MarkdownMessage content={plan} />
      </div>

      {rejecting ? (
        <div className="space-y-1.5 border-t border-primary/20 p-2.5">
          <input
            autoFocus
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onDecision({ allow: false, reason: reason.trim() || "Not specified" });
            }}
            placeholder="What is wrong with the plan?"
            aria-label="What is wrong with the plan"
            className={`${hubInputClass} h-8 py-0 font-sans`}
          />
          <div className="flex gap-1.5">
            <HubButton size="sm" variant="danger" onClick={() => onDecision({ allow: false, reason: reason.trim() || "Not specified" })}>
              Reject the plan
            </HubButton>
            <HubButton size="sm" variant="outline" onClick={() => setRejecting(false)}>
              Back
            </HubButton>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 border-t border-primary/20 p-2.5">
          <HubButton size="sm" variant="gradient" onClick={() => onDecision({ allow: true })}>
            Approve and run
          </HubButton>
          <HubButton size="sm" variant="outline" onClick={() => onDecision({ allow: false })}>
            Keep planning
          </HubButton>
          <HubButton size="sm" variant="outline" onClick={() => setRejecting(true)}>
            Reject…
          </HubButton>
        </div>
      )}
    </div>
  );
}
