// Reading a page that was scanned sideways: boxes found in the turned image are put back into the page's own frame.
import { describe, expect, it } from "vitest";
import { boxFromTurned, boxToTurned, isQuarterTurn, QUARTER_TURNS, turnedSize, type Box } from "@/lib/dataHub/parse/ocr/rotation";
import { buildOcrBlocks, type RawBlock } from "@/lib/dataHub/parse/ocr/ocrBlocks";

const page = { width: 612, height: 792 };

describe("quarter turns", () => {
  it("recognises exactly the four turns", () => {
    expect(QUARTER_TURNS.every(isQuarterTurn)).toBe(true);
    for (const bad of [45, 360, -90, "90", null, undefined]) expect(isQuarterTurn(bad)).toBe(false);
  });

  it("swaps the sides of the page for a quarter turn and no other", () => {
    expect(turnedSize(page, 0)).toEqual(page);
    expect(turnedSize(page, 180)).toEqual(page);
    expect(turnedSize(page, 90)).toEqual({ width: 792, height: 612 });
    expect(turnedSize(page, 270)).toEqual({ width: 792, height: 612 });
  });

  it("puts a box back where it was, for every turn", () => {
    const box: Box = [72, 100, 300, 14];
    for (const turn of QUARTER_TURNS) {
      const turned = boxToTurned(box, turn, page);
      expect(boxFromTurned(turned, turn, page)).toEqual(box);
    }
  });

  it("maps the corners of a page the way a clockwise turn does", () => {
    // The top-left corner of an upright page is the top-right corner after a quarter turn clockwise.
    expect(boxToTurned([0, 0, 10, 20], 90, page)).toEqual([792 - 20, 0, 20, 10]);
    // A half turn sends the top-left corner to the bottom-right.
    expect(boxToTurned([0, 0, 10, 20], 180, page)).toEqual([612 - 10, 792 - 20, 10, 20]);
    // Three quarters: the top-left corner ends at the bottom-left.
    expect(boxToTurned([0, 0, 10, 20], 270, page)).toEqual([0, 612 - 10, 20, 10]);
  });

  it("keeps a box inside the page it came from", () => {
    for (const turn of QUARTER_TURNS) {
      const size = turnedSize(page, turn);
      const inTurned: Box = [size.width - 120, size.height - 40, 100, 30];
      const [x, y, w, h] = boxFromTurned(inTurned, turn, page);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(page.width + 1e-9);
      expect(y + h).toBeLessThanOrEqual(page.height + 1e-9);
    }
  });
});

describe("buildOcrBlocks on a turned page", () => {
  const raw = (x0: number, y0: number, x1: number, y1: number): RawBlock[] => [
    { paragraphs: [{ bbox: { x0, y0, x1, y1 }, lines: [{ bbox: { x0, y0, x1, y1 }, words: [{ text: "Hello", confidence: 90, bbox: { x0, y0, x1, y1 } }] }] }] },
  ];

  it("leaves the boxes alone when the page was not turned", () => {
    const plain = buildOcrBlocks(raw(200, 100, 600, 130), { page: 1, scale: 2 });
    const zero = buildOcrBlocks(raw(200, 100, 600, 130), { page: 1, scale: 2, turned: { by: 0, page } });
    expect(plain.blocks[0].bbox).toEqual([100, 50, 200, 15]);
    expect(zero.blocks[0].bbox).toEqual(plain.blocks[0].bbox);
  });

  it("maps a block found in a turned image back to the stored page, at the box it really occupies", () => {
    // A line at [72, 100, 300, 14] on the stored page; the image shows the page turned a quarter clockwise, drawn at 2 pixels per unit.
    const own: Box = [72, 100, 300, 14];
    const inImage = boxToTurned(own, 90, page);
    const scale = 2;
    const blocks = buildOcrBlocks(raw(inImage[0] * scale, inImage[1] * scale, (inImage[0] + inImage[2]) * scale, (inImage[1] + inImage[3]) * scale), { page: 1, scale, turned: { by: 90, page } });
    for (const [got, want] of blocks.blocks[0].bbox.map((value, index) => [value, own[index]])) expect(got).toBeCloseTo(want, 6);
    for (const [got, want] of blocks.blocks[0].lines![0].bbox.map((value, index) => [value, own[index]])) expect(got).toBeCloseTo(want, 6);
  });
});
