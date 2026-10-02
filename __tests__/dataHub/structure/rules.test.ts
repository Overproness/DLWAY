import { describe, it, expect } from "vitest";
import { matchPath, summarizeRules, type StructureRule } from "../../../lib/dataHub/structure/rules";

describe("lib/dataHub/structure/rules.ts", () => {
  const rules: StructureRule[] = [
    { id: "r1", role: "annotation", pattern: "**/*.json" },
    { id: "r2", role: "image", pattern: "images/**/*.jpg" },
  ];

  it("matchPath returns the first matching rule's role", () => {
    expect(matchPath(rules, "annotations.json")).toEqual({ role: "annotation", ruleId: "r1" });
    expect(matchPath(rules, "images/train/0001.jpg")).toEqual({ role: "image", ruleId: "r2" });
  });

  it("matchPath returns null when no rule matches", () => {
    expect(matchPath(rules, "readme.md")).toBeNull();
  });

  it("earlier rules win over later ones for an overlapping pattern", () => {
    const overlapping: StructureRule[] = [
      { id: "specific", role: "test-split", pattern: "images/test/*.jpg" },
      { id: "general", role: "image", pattern: "images/**/*.jpg" },
    ];
    expect(matchPath(overlapping, "images/test/0001.jpg")).toEqual({ role: "test-split", ruleId: "specific" });
    expect(matchPath(overlapping, "images/train/0001.jpg")).toEqual({ role: "image", ruleId: "general" });
  });

  it("a rule with an empty pattern never matches (not treated as a wildcard)", () => {
    expect(matchPath([{ id: "r", role: "x", pattern: "" }], "anything")).toBeNull();
  });

  it("summarizeRules tallies matched/unmatched counts and per-rule match counts", () => {
    const paths = ["annotations.json", "images/train/0001.jpg", "images/train/0002.jpg", "readme.md"];
    const summary = summarizeRules(rules, paths);
    expect(summary.mappedCount).toBe(3);
    expect(summary.totalCount).toBe(4);
    expect(summary.unmatchedPaths).toEqual(["readme.md"]);
    expect(summary.matchCountByRuleId).toEqual({ r1: 1, r2: 2 });
  });

  it("a rule that matches nothing still appears in matchCountByRuleId at 0, not omitted", () => {
    const summary = summarizeRules(rules, ["readme.md"]);
    expect(summary.matchCountByRuleId).toEqual({ r1: 0, r2: 0 });
  });

  it("an empty rule list marks every path unmatched", () => {
    const summary = summarizeRules([], ["a.txt", "b.txt"]);
    expect(summary.mappedCount).toBe(0);
    expect(summary.unmatchedPaths).toEqual(["a.txt", "b.txt"]);
  });
});
