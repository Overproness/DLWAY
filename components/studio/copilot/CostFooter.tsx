import type { UISummaryBlock } from "./transcript-types";

export function CostFooter({ summary }: { summary: UISummaryBlock }) {
  const { usage, cost, iterations } = summary;
  const totalInput = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const cacheHitRate = totalInput > 0 ? Math.round((usage.cacheReadTokens / totalInput) * 100) : 0;

  return (
    <div className="ml-5.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[9.5px] text-muted-foreground/70">
      <span>{summary.model}</span>
      <span>·</span>
      <span>
        {usage.inputTokens.toLocaleString()} in / {usage.outputTokens.toLocaleString()} out
      </span>
      {cacheHitRate > 0 && (
        <>
          <span>·</span>
          <span>{cacheHitRate}% cached</span>
        </>
      )}
      <span>·</span>
      <span>${cost.totalCost.toFixed(4)}</span>
      <span>·</span>
      <span>
        {iterations} iteration{iterations === 1 ? "" : "s"}
      </span>
    </div>
  );
}
