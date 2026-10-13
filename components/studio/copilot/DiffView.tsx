import type { DiffHunk, DiffLine } from "@/lib/copilot/types";
import { cn } from "@/lib/utils";

const MAX_VISIBLE_LINES = 40;

interface RenderableHunk {
  header: string;
  lines: DiffLine[];
}

// Plain data transform (not a component/hook body), so it's fine for this to
// use an internal running counter — kept out of DiffView's render function.
function truncateHunks(hunks: DiffHunk[], maxLines: number): { visible: RenderableHunk[]; truncated: boolean } {
  const visible: RenderableHunk[] = [];
  let shown = 0;
  for (const hunk of hunks) {
    const remaining = maxLines - shown;
    if (remaining <= 0) break;
    const lines = hunk.lines.slice(0, remaining);
    shown += lines.length;
    visible.push({
      header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      lines,
    });
  }
  return { visible, truncated: shown >= maxLines };
}

/** A proposed edit as unified diff lines: added in the success tone, removed in the danger tone. */
export function DiffView({ hunks }: { hunks: DiffHunk[] }) {
  if (hunks.length === 0) return <p className="px-2.5 py-1.5 text-[11px] italic text-muted-foreground">A new file</p>;

  const { visible, truncated } = truncateHunks(hunks, MAX_VISIBLE_LINES);

  return (
    <div className="max-h-72 overflow-auto bg-background/60 py-1 font-mono text-[11px] leading-[1.5]">
      {visible.map((hunk, hi) => (
        <div key={hi}>
          <div className="px-2.5 text-muted-foreground/70">{hunk.header}</div>
          {hunk.lines.map((line, li) => (
            <div
              key={li}
              className={cn(
                "whitespace-pre-wrap px-2.5",
                line.type === "add" ? "bg-hub-success/[0.1] text-hub-success" : line.type === "remove" ? "bg-hub-danger/[0.1] text-hub-danger" : "text-muted-foreground",
              )}
            >
              <span aria-hidden className="mr-1.5 select-none opacity-70">
                {line.type === "add" ? "+" : line.type === "remove" ? "−" : " "}
              </span>
              {line.content}
            </div>
          ))}
        </div>
      ))}
      {truncated && <div className="px-2.5 py-1 italic text-muted-foreground/70">The first {MAX_VISIBLE_LINES} lines of the change are shown.</div>}
    </div>
  );
}
