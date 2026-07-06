import type { DiffHunk, DiffLine } from "@/lib/copilot/types";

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

export function DiffView({ hunks }: { hunks: DiffHunk[] }) {
  if (hunks.length === 0) return <p className="text-[10px] text-muted-foreground italic px-2 py-1">New file</p>;

  const { visible, truncated } = truncateHunks(hunks, MAX_VISIBLE_LINES);

  return (
    <div className="font-mono text-[10.5px] leading-4 overflow-x-auto">
      {visible.map((hunk, hi) => (
        <div key={hi}>
          <div className="text-muted-foreground/70 px-2">{hunk.header}</div>
          {hunk.lines.map((line, li) => (
            <div
              key={li}
              className={`px-2 whitespace-pre-wrap ${
                line.type === "add"
                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : line.type === "remove"
                    ? "bg-red-500/10 text-red-600 dark:text-red-400"
                    : "text-muted-foreground"
              }`}
            >
              {line.type === "add" ? "+" : line.type === "remove" ? "-" : " "}
              {line.content}
            </div>
          ))}
        </div>
      ))}
      {truncated && (
        <div className="px-2 py-1 text-muted-foreground/70 italic">[diff truncated — showing first {MAX_VISIBLE_LINES} lines]</div>
      )}
    </div>
  );
}
