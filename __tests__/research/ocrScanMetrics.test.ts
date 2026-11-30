import { describe, expect, it } from "vitest";
import {
  analyzeOperators,
  classifyPage,
  DEFAULT_OCR_DPI,
  MAX_OCR_DPI,
  MIN_OCR_DPI,
  ocrDpi,
  textQuality,
  type OperatorCodes,
} from "@/lib/dataHub/parse/ocr/scanMetrics";

const SAVE = 10;
const RESTORE = 11;
const TRANSFORM = 12;
const IMAGE = 85;
const INLINE = 86;
const TEXT = 44;
const codes: OperatorCodes = { save: SAVE, restore: RESTORE, transform: TRANSFORM, images: new Set([IMAGE, INLINE]) };
const LETTER = { width: 612, height: 792 };

const run = (ops: [number, unknown][], page = LETTER) => analyzeOperators(ops.map(([fn]) => fn), ops.map(([, args]) => args), codes, page);

describe("classifyPage", () => {
  const base = { chars: 3000, imageCoverage: 0, textQuality: 1 };

  it("calls a page with almost no text empty, whatever else is on it", () => {
    expect(classifyPage({ ...base, chars: 0 })).toBe("no-text");
    expect(classifyPage({ ...base, chars: 19, imageCoverage: 1 })).toBe("no-text");
  });

  it("calls a mostly-picture page with a short text layer a scan, as an IEEE banner makes it", () => {
    expect(classifyPage({ chars: 140, imageCoverage: 0.97, textQuality: 1 })).toBe("scan");
    expect(classifyPage({ chars: 1499, imageCoverage: 0.85, textQuality: 1 })).toBe("scan");
  });

  it("leaves a full-length text page alone even when pictures cover it", () => {
    expect(classifyPage({ chars: 1500, imageCoverage: 1, textQuality: 1 })).toBeNull();
    expect(classifyPage({ chars: 4200, imageCoverage: 0.9, textQuality: 1 })).toBeNull();
  });

  it("leaves a page with a figure and some text alone", () => {
    expect(classifyPage({ chars: 400, imageCoverage: 0.4, textQuality: 1 })).toBeNull();
    expect(classifyPage({ chars: 400, imageCoverage: 0.84, textQuality: 1 })).toBeNull();
  });

  it("calls a text layer that is not text garbled, even a long one", () => {
    expect(classifyPage({ chars: 5000, imageCoverage: 0, textQuality: 0.2 })).toBe("garbled");
    expect(classifyPage({ chars: 5000, imageCoverage: 0, textQuality: 0.5 })).toBeNull();
  });

  it("puts a missing text layer before a garbled one", () => {
    expect(classifyPage({ chars: 5, imageCoverage: 0, textQuality: 0 })).toBe("no-text");
  });
});

describe("textQuality", () => {
  it("scores ordinary prose as readable", () => {
    const prose = "We train the network with the Adam optimizer and a learning rate of 1e-3. The batch size is 64 and training runs for 50 epochs, with early stopping after 5 epochs without improvement.";
    expect(textQuality(prose)).toBeGreaterThan(0.95);
  });

  it("does not take acronyms, symbols or numbers for garbage", () => {
    expect(textQuality("CNNs and LSTM models, SGD with momentum 0.9, WMT14 BLEU 28.4 (p < 0.05) on the MLP baselines")).toBeGreaterThan(0.95);
  });

  it("scores text with replacement and private-use characters as garbage", () => {
    const junk = "��é�  ���  �� �� ����";
    expect(textQuality(junk)).toBeLessThan(0.3);
  });

  it("scores vowelless runs of letters, as a broken font map gives, as garbage", () => {
    expect(textQuality("xkcd qwrt zzzz bcdfg hjklm nprst vwxzq kkkk rrrr tttt wwww")).toBeLessThan(0.3);
  });

  it("scores text spelled out one letter at a time as unreadable", () => {
    expect(textQuality("T h e m o d e l w a s t r a i n e d f o r f i f t y e p o c h s")).toBeLessThan(0.4);
  });

  it("does not judge scripts it has no vowel rule for", () => {
    expect(textQuality("Модель обучалась пятьдесят эпох с оптимизатором Адам и скоростью обучения")).toBeGreaterThan(0.95);
    expect(textQuality("我们使用 Adam 优化器 训练 网络 学习率 为 0.001 批量 大小 为 64 训练 五十 个 周期")).toBeGreaterThan(0.95);
  });

  it("has nothing to say about a page with almost no tokens", () => {
    expect(textQuality("")).toBe(1);
    expect(textQuality("42")).toBe(1);
  });

  it("gives the same answer every time it is asked", () => {
    const junk = "��  ���  �  ���� ";
    expect([textQuality(junk), textQuality(junk), textQuality(junk)]).toEqual([textQuality(junk), textQuality(junk), textQuality(junk)]);
    expect(textQuality(junk)).toBe(textQuality(junk));
  });
});

describe("analyzeOperators", () => {
  it("counts the glyphs painted invisibly, with the painting mode kept and restored like the rest of the graphics state", () => {
    const MODE = 82;
    const SHOW = 44;
    const withText: OperatorCodes = { ...codes, renderingMode: MODE, texts: new Set([SHOW]) };
    const glyphs = (n: number) => [Array.from({ length: n }, () => ({})), -250];
    const ops: [number, unknown][] = [[SHOW, [glyphs(1)[0]]], [SAVE, null], [MODE, [3]], [SHOW, [glyphs(9)[0]]], [RESTORE, null], [SHOW, [[{}, 120, {}]]]];
    const result = analyzeOperators(ops.map(([fn]) => fn), ops.map(([, args]) => args), withText, LETTER);
    expect(result.invisibleText).toBeCloseTo(9 / 12);
  });

  it("calls a full-page picture with its text painted invisibly a scan with a layer of its own, even a long one", () => {
    const base = { chars: 4000, textQuality: 1 };
    expect(classifyPage({ ...base, imageCoverage: 1, invisibleText: 1 })).toBe("hidden-text");
    expect(classifyPage({ ...base, imageCoverage: 0.4, invisibleText: 1 })).toBeNull();
    expect(classifyPage({ ...base, imageCoverage: 1, invisibleText: 0.2 })).toBeNull();
  });

  it("finds a full-page scan and its resolution", () => {
    // 2550 x 3300 pixels drawn over the whole 8.5 x 11 inch page: 300 dpi.
    const result = run([[SAVE, null], [TRANSFORM, [612, 0, 0, 792, 0, 0]], [IMAGE, ["img_1", 2550, 3300]], [RESTORE, null]]);
    expect(result.coverage).toBeCloseTo(1);
    expect(result.dpi).toBe(300);
  });

  it("measures a picture that covers part of the page", () => {
    const result = run([[SAVE, null], [TRANSFORM, [306, 0, 0, 396, 100, 100]], [IMAGE, ["img_1", 1275, 1650]], [RESTORE, null]]);
    expect(result.coverage).toBeCloseTo(0.25);
    expect(result.dpi).toBe(300);
  });

  it("composes the matrices applied before a picture, in order", () => {
    // Half-size first, then the page-size matrix: the picture is a quarter of the page.
    const result = run([[SAVE, null], [TRANSFORM, [612, 0, 0, 792, 0, 0]], [TRANSFORM, [0.5, 0, 0, 0.5, 0, 0]], [IMAGE, ["a", 100, 100]], [RESTORE, null]]);
    expect(result.coverage).toBeCloseTo(0.25);
  });

  it("forgets a matrix when its state is restored", () => {
    const result = run([
      [SAVE, null], [TRANSFORM, [612, 0, 0, 792, 0, 0]], [RESTORE, null],
      [SAVE, null], [TRANSFORM, [61.2, 0, 0, 79.2, 0, 0]], [IMAGE, ["small", 100, 100]], [RESTORE, null],
    ]);
    expect(result.coverage).toBeCloseTo(0.01);
  });

  it("adds up a page scanned in strips", () => {
    const strip = (y: number): [number, unknown][] => [[SAVE, null], [TRANSFORM, [612, 0, 0, 264, 0, y]], [IMAGE, ["strip", 2550, 1100]], [RESTORE, null]];
    const result = run([...strip(0), ...strip(264), ...strip(528)]);
    expect(result.coverage).toBeCloseTo(1);
  });

  it("does not count more than the whole page", () => {
    const result = run([[SAVE, null], [TRANSFORM, [1224, 0, 0, 1584, -100, -100]], [IMAGE, ["huge", 5000, 6000]], [RESTORE, null]]);
    expect(result.coverage).toBe(1);
  });

  it("takes the resolution from the largest picture", () => {
    const result = run([
      [SAVE, null], [TRANSFORM, [72, 0, 0, 72, 0, 0]], [IMAGE, ["logo", 72, 72]], [RESTORE, null],
      [SAVE, null], [TRANSFORM, [612, 0, 0, 792, 0, 0]], [IMAGE, ["page", 1275, 1650]], [RESTORE, null],
    ]);
    expect(result.dpi).toBe(150);
  });

  it("reads the size of an inline picture from its data", () => {
    const result = run([[SAVE, null], [TRANSFORM, [612, 0, 0, 792, 0, 0]], [INLINE, [{ width: 1700, height: 2200 }]], [RESTORE, null]]);
    expect(result.dpi).toBe(200);
  });

  it("finds nothing on a page of text and lines", () => {
    const result = run([[SAVE, null], [TEXT, ["Hello"]], [RESTORE, null]]);
    expect(result).toEqual({ coverage: 0, dpi: undefined, invisibleText: 0 });
  });

  it("is not thrown by a restore with nothing saved or a malformed matrix", () => {
    expect(() => run([[RESTORE, null], [TRANSFORM, [1, 2]], [TRANSFORM, null], [IMAGE, null]])).not.toThrow();
  });

  it("measures a rotated scan by its area", () => {
    // A 90 degree turn: the unit square is mapped through [0 792; -612 0].
    const result = run([[SAVE, null], [TRANSFORM, [0, 792, -612, 0, 612, 0]], [IMAGE, ["page", 3300, 2550]], [RESTORE, null]]);
    expect(result.coverage).toBeCloseTo(1);
  });
});

describe("ocrDpi", () => {
  it("reads a scan at its own resolution, within what the engine does well", () => {
    expect(ocrDpi({ dpi: 200 })).toBe(200);
    expect(ocrDpi({ dpi: 150 })).toBe(150);
  });

  it("does not read below 150 or above 300 dpi", () => {
    expect(ocrDpi({ dpi: 72 })).toBe(MIN_OCR_DPI);
    expect(ocrDpi({ dpi: 600 })).toBe(MAX_OCR_DPI);
  });

  it("reads a page of unknown resolution at 300 dpi", () => {
    expect(ocrDpi(undefined)).toBe(DEFAULT_OCR_DPI);
    expect(ocrDpi({})).toBe(DEFAULT_OCR_DPI);
  });
});
