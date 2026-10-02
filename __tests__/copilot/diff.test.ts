import { describe, it, expect } from "vitest";
import { computeDiff, formatDiffForModel } from "../../lib/copilot/diff";

describe("computeDiff", () => {
  it("returns no hunks for identical content", () => {
    expect(computeDiff("a\nb\nc", "a\nb\nc")).toEqual([]);
  });

  it("detects a single-line change with context", () => {
    const hunks = computeDiff("a\nb\nc\nd\ne", "a\nb\nX\nd\ne");
    expect(hunks).toHaveLength(1);
    const types = hunks[0].lines.map((l) => l.type);
    expect(types).toContain("remove");
    expect(types).toContain("add");
    expect(types).toContain("context");
  });

  it("merges nearby edits into one hunk", () => {
    const oldContent = Array.from({ length: 20 }, (_, i) => `line${i}`).join("\n");
    const newContent = oldContent.replace("line2", "X2").replace("line4", "X4");
    const hunks = computeDiff(oldContent, newContent);
    expect(hunks).toHaveLength(1);
  });

  it("splits far-apart edits into separate hunks", () => {
    const oldContent = Array.from({ length: 60 }, (_, i) => `line${i}`).join("\n");
    const newContent = oldContent.replace("line2", "X2").replace("line50", "X50");
    const hunks = computeDiff(oldContent, newContent);
    expect(hunks.length).toBeGreaterThanOrEqual(2);
  });

  it("handles a brand new file (empty old content)", () => {
    const hunks = computeDiff("", "new\nfile\ncontent");
    expect(hunks.length).toBeGreaterThan(0);
    expect(hunks.every((h) => h.lines.every((l) => l.type !== "remove"))).toBe(true);
  });
});

describe("formatDiffForModel", () => {
  it("renders a readable unified-diff-like string", () => {
    const hunks = computeDiff("a\nb\nc", "a\nX\nc");
    const text = formatDiffForModel(hunks);
    expect(text).toContain("@@");
    expect(text).toContain("-b");
    expect(text).toContain("+X");
  });

  it("reports no changes for an empty hunk list", () => {
    expect(formatDiffForModel([])).toBe("(no changes)");
  });
});
