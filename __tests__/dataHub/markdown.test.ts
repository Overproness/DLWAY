import { describe, it, expect } from "vitest";
import { parseMarkdown } from "../../lib/dataHub/parse/markdown";

describe("parseMarkdown", () => {
  it("splits into one row per heading section", () => {
    const md = ["# Title", "Intro text.", "", "## Section A", "Content A.", "## Section B", "Content B."].join("\n");
    const { headers, rows } = parseMarkdown(md, "doc.md");
    const locationCol = headers.indexOf("location");
    const textCol = headers.indexOf("text");
    expect(rows).toHaveLength(3);
    expect(rows[0][locationCol]).toBe("Title");
    expect(rows[1][locationCol]).toBe("Section A");
    expect(String(rows[1][textCol])).toContain("Content A.");
    expect(rows[2][locationCol]).toBe("Section B");
  });

  it("treats text with no headings as a single section", () => {
    const { rows } = parseMarkdown("Just plain text, no headings.", "plain.md");
    expect(rows).toHaveLength(1);
  });
});
