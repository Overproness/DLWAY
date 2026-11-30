import { describe, expect, it } from "vitest";
import { buildOcrBlocks, mergeRanges, suspectNumericRanges, UNCERTAIN_CONFIDENCE, type RawBlock } from "@/lib/dataHub/parse/ocr/ocrBlocks";

const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
const word = (text: string, confidence = 95, x0 = 0) => ({ text, confidence, bbox: box(x0, 0, x0 + text.length * 10, 20) });
const line = (words: ReturnType<typeof word>[], bbox = box(0, 0, 100, 20)) => ({ words, bbox });

/** What the engine returns for two paragraphs at 300 dpi (4.1667 pixels per page unit). */
function twoParagraphs(): RawBlock[] {
  return [
    {
      paragraphs: [
        { bbox: box(417, 417, 1250, 600), lines: [line([word("We"), word("train"), word("the")], box(417, 417, 1250, 480)), line([word("network"), word("daily.")], box(417, 520, 900, 580))] },
        { bbox: box(417, 800, 1250, 880), lines: [line([word("Dropout"), word("is"), word("0.5.")], box(417, 800, 1100, 880))] },
      ],
    },
  ];
}

describe("a table", () => {
  // a header and two rows, 20 pixels high, columns far apart; the engine read them as one paragraph
  const row = (y: number, cells: [string, number][]) => ({ bbox: box(cells[0][1], y, 600, y + 20), words: cells.map(([text, x]) => ({ text, confidence: 95, bbox: box(x, y, x + text.length * 9, y + 20) })) });
  const table: RawBlock[] = [{ paragraphs: [{ bbox: box(0, 0, 600, 80), lines: [row(0, [["Model", 0], ["CIFAR-10", 250], ["ImageNet", 450]]), row(30, [["ResNet-18", 0], ["94.87", 250], ["69.76", 450]]), row(60, [["ResNet-50", 0], ["95.40", 250], ["76.13", 450]])] }] }];

  it("becomes a block for each cell, in rows, with the row's own height, so a number can be read with its row", () => {
    const { blocks } = buildOcrBlocks(table, { page: 1, scale: 1 });
    expect(blocks.map((b) => b.text)).toEqual(["Model", "CIFAR-10", "ImageNet", "ResNet-18", "94.87", "69.76", "ResNet-50", "95.40", "76.13"]);
    expect(new Set(blocks.slice(3, 6).map((b) => b.bbox[1]))).toEqual(new Set([30]));
    expect(blocks.every((b) => b.origin === "ocr")).toBe(true);
  });

  it("leaves a paragraph of prose with a wide gap now and then as one block", () => {
    const prose: RawBlock[] = [{ paragraphs: [{ bbox: box(0, 0, 600, 80), lines: [row(0, [["We", 0], ["train", 30], ["the", 90], ["model.", 200]]), row(30, [["It", 0], ["converges", 30], ["quickly.", 130]]), row(60, [["All", 0], ["done.", 40]])] }] }];
    expect(buildOcrBlocks(prose, { page: 1, scale: 1 }).blocks).toHaveLength(1);
  });
});

describe("buildOcrBlocks", () => {
  const scale = 300 / 72;

  it("makes one block per paragraph, in reading order, with ids that cannot clash with a text layer's", () => {
    const { blocks } = buildOcrBlocks(twoParagraphs(), { page: 3, scale });
    expect(blocks.map((block) => block.id)).toEqual(["p3-o0", "p3-o1"]);
    expect(blocks.map((block) => block.text)).toEqual(["We train the network daily.", "Dropout is 0.5."]);
    expect(blocks.every((block) => block.origin === "ocr")).toBe(true);
  });

  it("puts boxes in page units, so they overlay the page the same way a text layer's do", () => {
    const [first] = buildOcrBlocks(twoParagraphs(), { page: 1, scale }).blocks;
    expect(first.bbox[0]).toBeCloseTo(417 / scale, 5); // about 100 page units
    expect(first.bbox[1]).toBeCloseTo(417 / scale, 5);
    expect(first.bbox[2]).toBeCloseTo((1250 - 417) / scale, 5); // width, not right edge
    expect(first.bbox[3]).toBeCloseTo((600 - 417) / scale, 5);
  });

  it("records each line's range in the block text and its box", () => {
    const [first] = buildOcrBlocks(twoParagraphs(), { page: 1, scale }).blocks;
    expect(first.lines).toHaveLength(2);
    const [a, b] = first.lines!;
    expect(first.text.slice(a.start, a.end)).toBe("We train the");
    expect(first.text.slice(b.start, b.end)).toBe("network daily.");
    // The line break became a single space.
    expect(b.start).toBe(a.end + 1);
    expect(b.bbox[1]).toBeCloseTo(520 / scale, 5);
  });

  it("never edits the text the engine returned beyond joining its words", () => {
    const raw: RawBlock[] = [{ paragraphs: [{ bbox: box(0, 0, 400, 40), lines: [line([word("le-3"), word("Se-4"), word("2.5¢-05")])] }] }];
    const [block] = buildOcrBlocks(raw, { page: 1, scale: 1 }).blocks;
    expect(block.text).toBe("le-3 Se-4 2.5¢-05");
  });

  it("marks words the engine is unsure of, by range", () => {
    const raw: RawBlock[] = [{ paragraphs: [{ bbox: box(0, 0, 400, 40), lines: [line([word("The", 96), word("rate", 41), word("is", 95), word("sma11", UNCERTAIN_CONFIDENCE - 1)])] }] }];
    const [block] = buildOcrBlocks(raw, { page: 1, scale: 1 }).blocks;
    expect(block.text).toBe("The rate is sma11");
    expect(block.uncertain!.map(([s, e]) => block.text.slice(s, e))).toEqual(["rate", "sma11"]);
  });

  it("leaves words at or above the threshold unmarked, and omits the field when nothing is in doubt", () => {
    const raw: RawBlock[] = [{ paragraphs: [{ bbox: box(0, 0, 100, 40), lines: [line([word("Sure", UNCERTAIN_CONFIDENCE), word("words", 99)])] }] }];
    const [block] = buildOcrBlocks(raw, { page: 1, scale: 1 }).blocks;
    expect(block.uncertain).toBeUndefined();
  });

  it("marks number shapes OCR is known to misread, even at high confidence", () => {
    const raw: RawBlock[] = [{ paragraphs: [{ bbox: box(0, 0, 900, 40), lines: [line([word("learning", 97), word("rate", 97), word("le-3", 96), word("decay", 97), word("Se-4", 95)])] }] }];
    const [block] = buildOcrBlocks(raw, { page: 1, scale: 1 }).blocks;
    expect(block.uncertain!.map(([s, e]) => block.text.slice(s, e))).toEqual(["le-3", "Se-4"]);
  });

  it("drops specks and rules the engine took for characters, and paragraphs left empty", () => {
    const raw: RawBlock[] = [
      { paragraphs: [{ bbox: box(0, 0, 10, 10), lines: [line([word("|"), word("-")])] }, { bbox: box(0, 0, 400, 40), lines: [line([word("Real", 90), word("text", 90)])] }] },
      { paragraphs: [{ bbox: box(0, 0, 10, 10), lines: [line([word("  ", 30)])] }] },
    ];
    const { blocks } = buildOcrBlocks(raw, { page: 1, scale: 1 });
    expect(blocks.map((block) => block.text)).toEqual(["Real text"]);
    expect(blocks[0].id).toBe("p1-o0");
  });

  it("keeps a short line that has a letter or digit in it", () => {
    const raw: RawBlock[] = [{ paragraphs: [{ bbox: box(0, 0, 40, 20), lines: [line([word("7")])] }] }];
    expect(buildOcrBlocks(raw, { page: 1, scale: 1 }).blocks.map((block) => block.text)).toEqual(["7"]);
  });

  it("reports confidence per block and for the page", () => {
    const raw: RawBlock[] = [
      { paragraphs: [{ bbox: box(0, 0, 100, 20), lines: [line([word("a", 100), word("b", 80)])] }, { bbox: box(0, 30, 100, 50), lines: [line([word("c", 60)])] }] },
    ];
    const result = buildOcrBlocks(raw, { page: 1, scale: 1 });
    expect(result.blocks.map((block) => block.confidence)).toEqual([90, 60]);
    expect(result.meanConfidence).toBe(80);
    expect(result.words).toBe(3);
  });

  it("returns nothing for a page the engine found nothing on", () => {
    expect(buildOcrBlocks([], { page: 1, scale: 1 })).toEqual({ blocks: [], meanConfidence: 0, words: 0 });
    expect(buildOcrBlocks([{ paragraphs: [] }], { page: 1, scale: 1 }).blocks).toEqual([]);
  });

  it("does not mutate what the engine returned", () => {
    const raw = twoParagraphs();
    const before = JSON.stringify(raw);
    buildOcrBlocks(raw, { page: 1, scale });
    expect(JSON.stringify(raw)).toBe(before);
  });
});

describe("suspectNumericRanges", () => {
  const found = (text: string) => suspectNumericRanges(text).map(([s, e]) => text.slice(s, e));

  it("finds the exponent shapes a serif font is read as", () => {
    expect(found("a learning rate of le-3 and weight decay of Se-4 and 2.5¢-05; lr = 1e-2")).toEqual(["le-3", "Se-4", "2.5¢-05"]);
    expect(found("eps=Ie-8 and 1€-3")).toEqual(["Ie-8", "1€-3"]);
  });

  it("finds powers of ten whose exponent was read as a quote", () => {
    expect(found('values of 10"-3 and 3x10”-4 here')).toEqual(['10"-3', "10”-4"]);
    // a superscript exponent read as ordinary digits
    expect(found("rates 3x1074, 3x 107% and 2.5×10-4")).toEqual(["3x1074", "3x 107", "2.5×10-4"]);
    expect(found("a 1920x1080 frame, 10 x 10 grid and 3x3 filters")).toEqual([]);
  });

  it("finds a letter standing where a digit must be between digits", () => {
    expect(found("1O0 epochs and 2l5 samples")).toEqual(["O", "l"]);
  });

  it("leaves correctly read numbers and ordinary prose alone", () => {
    expect(found("The rate is 0.001 and the loss is 1e-3 at epoch 10, with 2.5e-05 decay and 94.1% accuracy.")).toEqual([]);
    expect(found("We use the e-mail address, an Ie-like profile, the role of Se. Table 3 shows less than 10 of 100.")).toEqual([]);
  });

  it("does not match inside a longer word", () => {
    expect(found("pole-3 and Cole-4 and someone-3")).toEqual([]);
  });
});

describe("mergeRanges", () => {
  it("sorts, joins overlapping and touching ranges, and drops empty ones", () => {
    expect(mergeRanges([[10, 12], [0, 3], [2, 5], [5, 6], [20, 20], [30, 25]])).toEqual([[0, 6], [10, 12]]);
  });

  it("does not change its input", () => {
    const input: [number, number][] = [[4, 6], [1, 5]];
    mergeRanges(input);
    expect(input).toEqual([[4, 6], [1, 5]]);
  });
});
