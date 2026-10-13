"use client";

import { memo } from "react";
import { Users } from "lucide-react";
import type { UISubagentBlock } from "./transcript-types";
import { MarkdownMessage } from "./MarkdownMessage";
import { ActivityRow } from "./ToolCallCard";

// Memoized: same rationale as ToolCallCard — one per transcript block.
export const SubagentCard = memo(function SubagentCard({ block }: { block: UISubagentBlock }) {
  return (
    <ActivityRow icon={<Users className="h-3 w-3" />} title={block.label} detail={block.prompt} status={block.status}>
      {block.result ? (
        <div className="max-h-64 overflow-y-auto px-2.5 py-2">
          <MarkdownMessage content={block.result} />
        </div>
      ) : undefined}
    </ActivityRow>
  );
});
