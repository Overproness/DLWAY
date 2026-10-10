import { describe, expect, it } from "vitest";
import { blockSegments, citedBox } from "@/lib/research/blockSegments";

describe("blockSegments", () => {
  it("returns plain text as one segment", () => {
    expect(blockSegments({ text: "Learning rate 0.001" })).toEqual([{ text: "Learning rate 0.001", cited: false, uncertain: false }]);
  });

  it("cuts the cited span out of the text, and the pieces put back together are the text", () => {
    const block = { text: "We use Adam with a learning rate of 0.001 here." };
    const segments = blockSegments(block, { start: 36, end: 41 });
    expect(segments.map((s) => [s.text, s.cited])).toEqual([["We use Adam with a learning rate of ", false], ["0.001", true], [" here.", false]]);
    expect(segments.map((s) => s.text).join("")).toBe(block.text);
  });

  it("marks uncertain ranges", () => {
    const block = { text: "rate le-3 and decay Se-4 ok", uncertain: [[5, 9], [20, 24]] as [number, number][] };
    const segments = blockSegments(block);
    expect(segments.filter((s) => s.uncertain).map((s) => s.text)).toEqual(["le-3", "Se-4"]);
    expect(segments.map((s) => s.text).join("")).toBe(block.text);
  });

  it("splits a cited span that overlaps an uncertain range into the parts it covers", () => {
    const block = { text: "learning rate le-3 here", uncertain: [[14, 18]] as [number, number][] };
    const segments = blockSegments(block, { start: 9, end: 16 });
    expect(segments.map((s) => [s.text, s.cited, s.uncertain])).toEqual([
      ["learning ", false, false],
      ["rate ", true, false],
      ["le", true, true],
      ["-3", false, true],
      [" here", false, false],
    ]);
  });

  it("handles a span at either end of the text, and an empty text", () => {
    expect(blockSegments({ text: "abc" }, { start: 0, end: 3 })).toEqual([{ text: "abc", cited: true, uncertain: false }]);
    expect(blockSegments({ text: "abcdef" }, { start: 0, end: 2 }).map((s) => s.text)).toEqual(["ab", "cdef"]);
    expect(blockSegments({ text: "abcdef" }, { start: 4, end: 6 }).map((s) => s.text)).toEqual(["abcd", "ef"]);
    expect(blockSegments({ text: "" })).toEqual([]);
  });

  it("ignores a span or range that lies outside the text", () => {
    const segments = blockSegments({ text: "abc", uncertain: [[10, 20]] }, { start: 50, end: 60 });
    expect(segments).toEqual([{ text: "abc", cited: false, uncertain: false }]);
  });
});

describe("citedBox", () => {
  const lines = [
    { start: 0, end: 20, bbox: [100, 100, 300, 12] as [number, number, number, number] },
    { start: 21, end: 40, bbox: [100, 114, 280, 12] as [number, number, number, number] },
    { start: 41, end: 60, bbox: [100, 128, 250, 12] as [number, number, number, number] },
  ];
  const block = { bbox: [100, 100, 300, 40] as [number, number, number, number], lines };

  it("marks only the line the span is on", () => {
    expect(citedBox(block, { start: 25, end: 30 })).toEqual([100, 114, 280, 12]);
  });

  it("marks every line a span runs across, as one box", () => {
    expect(citedBox(block, { start: 15, end: 45 })).toEqual([100, 100, 300, 40]);
    expect(citedBox(block, { start: 30, end: 50 })).toEqual([100, 114, 280, 26]);
  });

  it("does not take a span that merely touches a line's edge for being on it", () => {
    expect(citedBox(block, { start: 20, end: 21 })).toEqual(block.bbox); // only the joining space
  });

  it("marks the whole block when it has no line geometry, as a PDF's text layer has", () => {
    expect(citedBox({ bbox: [1, 2, 3, 4] }, { start: 0, end: 5 })).toEqual([1, 2, 3, 4]);
    expect(citedBox({ bbox: [1, 2, 3, 4], lines: [] }, { start: 0, end: 5 })).toEqual([1, 2, 3, 4]);
  });

  it("marks the whole block when no span is cited", () => {
    expect(citedBox(block)).toEqual(block.bbox);
    expect(citedBox(block, null)).toEqual(block.bbox);
  });
});
