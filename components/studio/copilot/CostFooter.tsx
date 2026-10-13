import { memo } from "react";
import type { UISummaryBlock } from "./transcript-types";

// Memoized: one of these renders per turn in the transcript; without this it
// re-renders on every streamed delta of the CURRENT turn too, same as every
// other per-block transcript component here.
export const CostFooter = memo(function CostFooter({ summary }: { summary: UISummaryBlock }) {
  const { usage, cost, iterations } = summary;
  const totalInput = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const cacheHitRate = totalInput > 0 ? Math.round((usage.cacheReadTokens / totalInput) * 100) : 0;
  const parts = [
    summary.model,
    `${usage.inputTokens.toLocaleString()} in / ${usage.outputTokens.toLocaleString()} out`,
    ...(cacheHitRate > 0 ? [`${cacheHitRate}% cached`] : []),
    `$${cost.totalCost.toFixed(4)}`,
    `${iterations} iteration${iterations === 1 ? "" : "s"}`,
  ].filter(Boolean);

  return <p className="font-mono text-[10px] leading-relaxed text-muted-foreground/75">{parts.join(" · ")}</p>;
});
