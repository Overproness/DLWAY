import { diffLines } from "diff";
import type { DiffHunk, DiffLine } from "./types";

const CONTEXT_LINES = 3;

type FlatLine = DiffLine;

function splitLines(value: string): string[] {
  // diffLines() values keep their trailing newline; strip exactly one so we
  // don't emit a phantom empty trailing line for content that ends in \n.
  const withoutTrailingNewline = value.endsWith("\n") ? value.slice(0, -1) : value;
  return withoutTrailingNewline.length === 0 ? [] : withoutTrailingNewline.split("\n");
}

function toFlatLines(oldContent: string, newContent: string): FlatLine[] {
  const parts = diffLines(oldContent, newContent);
  const flat: FlatLine[] = [];
  let oldLine = 1;
  let newLine = 1;

  for (const part of parts) {
    const lines = splitLines(part.value);
    for (const content of lines) {
      if (part.added) {
        flat.push({ type: "add", content, newLineNumber: newLine++ });
      } else if (part.removed) {
        flat.push({ type: "remove", content, oldLineNumber: oldLine++ });
      } else {
        flat.push({ type: "context", content, oldLineNumber: oldLine++, newLineNumber: newLine++ });
      }
    }
  }
  return flat;
}

/** Unified-diff-style hunks (line-based) between two full-file contents. */
export function computeDiff(oldContent: string, newContent: string): DiffHunk[] {
  if (oldContent === newContent) return [];
  const flat = toFlatLines(oldContent, newContent);

  const changeIndices = flat
    .map((line, i) => (line.type !== "context" ? i : -1))
    .filter((i) => i !== -1);
  if (changeIndices.length === 0) return [];

  // Merge change regions whose surrounding context windows overlap so a
  // file with several nearby edits renders as one hunk, not a dozen tiny ones.
  const ranges: Array<[number, number]> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - CONTEXT_LINES);
    const end = Math.min(flat.length - 1, idx + CONTEXT_LINES);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) {
      last[1] = Math.max(last[1], end);
    } else {
      ranges.push([start, end]);
    }
  }

  return ranges.map(([start, end]) => {
    const lines = flat.slice(start, end + 1);
    const firstOld = lines.find((l) => l.oldLineNumber !== undefined)?.oldLineNumber ?? 0;
    const firstNew = lines.find((l) => l.newLineNumber !== undefined)?.newLineNumber ?? 0;
    const oldLines = lines.filter((l) => l.type !== "add").length;
    const newLines = lines.filter((l) => l.type !== "remove").length;
    return {
      oldStart: firstOld,
      oldLines,
      newStart: firstNew,
      newLines,
      lines,
    };
  });
}

/** Render diff hunks as a plain-text unified-diff-like snippet for tool results. */
export function formatDiffForModel(hunks: DiffHunk[]): string {
  if (hunks.length === 0) return "(no changes)";
  return hunks
    .map((hunk) => {
      const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`;
      const body = hunk.lines
        .map((l) => `${l.type === "add" ? "+" : l.type === "remove" ? "-" : " "}${l.content}`)
        .join("\n");
      return `${header}\n${body}`;
    })
    .join("\n");
}
