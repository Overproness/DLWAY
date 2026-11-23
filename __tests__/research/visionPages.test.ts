// What a model's reading of a page becomes: blocks marked as read by a model, with boxes borrowed from the
// local reading and the numbers the local reading does not contain marked as doubtful.
import { describe, expect, it } from "vitest";
import { applyVisionReading, borrowBox, compareWithLocal, hasBox, localReadingText, normalizeNumber, numbersIn, transcriptionParagraphs } from "@/lib/research/ingestion/visionPages";
import { cleanTranscription, TRANSCRIPTION_SYSTEM, transcriptionInstruction } from "@/lib/research/extraction/prompts/vision";
import { paperPageSchema } from "@/lib/research/schemas";
import type { PaperPage } from "@/lib/research/types";

const info = { provider: "anthropic", model: "a-vision-model", at: 1_700_000_000_000 };
const ocrBlock = (id: string, text: string, bbox: [number, number, number, number]): PaperPage["blocks"][number] => ({ id, text, bbox, origin: "ocr", confidence: 55 });
const page = (over: Partial<PaperPage> = {}): PaperPage => ({
  page: 4, width: 612, height: 792, rotation: 0,
  blocks: [ocrBlock("p4-o0", "We trained with learning rate le-3 and batch size 64.", [72, 100, 468, 14]), ocrBlock("p4-o1", "Dropout was 0.5 in all layers", [72, 130, 400, 14])],
  needsOcr: false, warnings: [], scan: { chars: 0, imageCoverage: 1, textQuality: 1, reason: "no-text" },
  ocr: { engine: "tesseract.js", engineVersion: "5", languages: ["eng"], dpi: 200, meanConfidence: 55, at: 1 }, ...over,
});

describe("numbers", () => {
  it("finds the numbers a paper states, in one spelling", () => {
    expect(numbersIn("lr 1e-3, batch 64, dropout 0.5, rate 2,5E−05 and 10^-3").map((n) => n.value)).toEqual(["1e-3", "64", "0.5", "2.5e-05", "10", "-3"]);
    expect(normalizeNumber("+1.5E−4")).toBe("1.5e-4");
  });

  it("does not take letters stuck to a number for part of it", () => {
    expect(numbersIn("a 64x64 image, a 5ms delay and layer3 of ResNet50").map((n) => n.value)).toEqual([]);
  });
});

describe("transcriptionParagraphs", () => {
  it("splits on blank lines, keeps a table's lines together, and trims", () => {
    expect(transcriptionParagraphs("Heading\n\n  First paragraph.  \nSecond line of it.\n\n| a | b |\n| 1 | 2 |\n\n\n\nLast")).toEqual([
      "Heading", "First paragraph.\nSecond line of it.", "| a | b |\n| 1 | 2 |", "Last",
    ]);
  });

  it("has no paragraphs for a blank page or an empty answer", () => {
    expect(transcriptionParagraphs("[blank page]")).toEqual([]);
    expect(transcriptionParagraphs("  [Blank page].  ")).toEqual([]);
    expect(transcriptionParagraphs("")).toEqual([]);
  });
});

describe("compareWithLocal", () => {
  it("marks a number the local reading does not contain, and nothing the two agree on", () => {
    const paragraph = "We trained with learning rate 1e-3 and batch size 64.";
    const result = compareWithLocal(paragraph, "We trained with learning rate le-3 and batch size 64.");
    expect(result.numbers).toBe(2);
    expect(result.differing).toBe(1);
    expect(result.uncertain.map(([s, e]) => paragraph.slice(s, e))).toEqual(["1e-3"]);
  });

  it("counts a repeated number as often as the local reading has it", () => {
    const result = compareWithLocal("5 then 5 then 5", "only 5 here, and 5");
    expect(result).toMatchObject({ numbers: 3, differing: 1 });
  });

  it("marks places the model could not read", () => {
    const paragraph = "Weight decay was [illegible] for all runs";
    const result = compareWithLocal(paragraph, null);
    expect(result.uncertain.map(([s, e]) => paragraph.slice(s, e))).toEqual(["[illegible]"]);
  });

  it("marks shapes OCR misreads even in the model's text, and compares nothing when there is no local reading", () => {
    const result = compareWithLocal("momentum le-3 and 64", null);
    expect(result.numbers).toBe(0);
    expect(result.differing).toBe(0);
    expect(result.uncertain).toEqual([[9, 13]]);
  });
});

describe("borrowBox", () => {
  const local = [
    { text: "We trained with learning rate le-3 and batch size 64.", bbox: [72, 100, 468, 14] as [number, number, number, number] },
    { text: "Dropout was 0.5 in all layers", bbox: [72, 130, 400, 14] as [number, number, number, number] },
  ];

  it("takes the box of the local block the paragraph matches", () => {
    expect(borrowBox("We trained with learning rate 1e-3 and batch size 64.", local)).toEqual([72, 100, 468, 14]);
    expect(borrowBox("Dropout was 0.5 in all layers", local)).toEqual([72, 130, 400, 14]);
  });

  it("covers every local block a longer paragraph contains", () => {
    expect(borrowBox("We trained with learning rate 1e-3 and batch size 64. Dropout was 0.5 in all layers", local)).toEqual([72, 100, 468, 44]);
  });

  it("takes the line, not the paragraph, when the local block has lines and the model's paragraph is one of them", () => {
    const text = "Training details We train the network with Adam The learning rate is le-3 and the batch size is 64 Training runs for 50 epochs";
    const lineBox = (n: number): [number, number, number, number] => [72, 100 + n * 20, 400, 14];
    const starts = [0, 17, 46, 98];
    const lines = [[0, 16], [17, 45], [46, 97], [98, text.length]].map(([start, end], n) => ({ start, end, bbox: lineBox(n) }));
    expect(starts).toHaveLength(lines.length);
    const paragraph = { text, bbox: [72, 100, 400, 74] as [number, number, number, number], lines };
    expect(borrowBox("The learning rate is 1e-3 and the batch size is 64.", [paragraph])).toEqual(lineBox(2));
    // A paragraph that holds two lines gets both.
    expect(borrowBox("We train the network with Adam\nThe learning rate is 1e-3 and the batch size is 64.", [paragraph])).toEqual([72, 120, 400, 34]);
    // The whole paragraph, joined, gets the whole paragraph's box.
    expect(borrowBox(text, [paragraph])).toEqual([72, 100, 400, 74]);
  });

  it("gives no box to text that is nowhere in the local reading, or when there is no local reading", () => {
    expect(hasBox(borrowBox("A paragraph about something else entirely", local))).toBe(false);
    expect(hasBox(borrowBox("We trained with learning rate", []))).toBe(false);
  });
});

describe("applyVisionReading", () => {
  const answer = "We trained with learning rate 1e-3 and batch size 64.\n\nDropout was 0.5 in all layers\n\nTable 2: results";

  it("makes model blocks of the page, with the local reading's boxes and its doubts about the numbers", () => {
    const result = applyVisionReading(page(), answer, info);
    expect(result.blocks.map((b) => [b.id, b.origin, b.text])).toEqual([
      ["p4-v0", "vision", "We trained with learning rate 1e-3 and batch size 64."],
      ["p4-v1", "vision", "Dropout was 0.5 in all layers"],
      ["p4-v2", "vision", "Table 2: results"],
    ]);
    expect(result.blocks[0].bbox).toEqual([72, 100, 468, 14]);
    expect(result.blocks[0].uncertain).toEqual([[30, 34]]); // 1e-3: the local reading said le-3
    expect(result.blocks[1].uncertain).toBeUndefined();
    expect(hasBox(result.blocks[2].bbox)).toBe(false); // not in the local reading, so not placed
    // 1e-3, 64, 0.5 and the 2 of "Table 2" were compared; 1e-3 and the 2 are not in the local reading.
    expect(result.blocks[2].uncertain).toEqual([[6, 7]]);
    expect(result.vision).toEqual({ ...info, numbers: 4, differing: 2 });
    expect(result.needsOcr).toBe(false);
    expect(result.warnings).toEqual(["Read from the page image by a model; check numbers and symbols against the page."]);
  });

  it("stores a page the schema accepts", () => {
    expect(() => paperPageSchema.parse(applyVisionReading(page(), answer, info))).not.toThrow();
  });

  it("leaves a model's block with no confidence of its own: it has none to give", () => {
    for (const block of applyVisionReading(page(), answer, info).blocks) expect(block.confidence).toBeUndefined();
  });

  it("keeps the stamped text of a scan and leaves out what the model read of it again", () => {
    const banner = "Authorized licensed use limited to: Test University. Downloaded from IEEE Xplore.";
    const stamped = page({ scan: { chars: 90, imageCoverage: 0.97, textQuality: 1, reason: "scan" }, blocks: [{ id: "p4-b0", text: banner, bbox: [0, 0, 300, 10] }, ocrBlock("p4-o0", "Dropout was 0.5 in all layers", [72, 130, 400, 14])] });
    const result = applyVisionReading(stamped, `${banner}\n\nDropout was 0.5 in all layers`, info);
    expect(result.blocks.map((b) => [b.origin, b.text])).toEqual([[undefined, banner], ["vision", "Dropout was 0.5 in all layers"]]);
  });

  it("replaces a local reading, corrections and an earlier model reading", () => {
    const worked = page({ editedAt: 3, blocks: [{ id: "p4-m0", text: "typed by hand", bbox: [0, 0, 1, 1], origin: "manual" }, ocrBlock("p4-o1", "local words", [0, 0, 1, 1])] });
    const result = applyVisionReading(worked, "Just the model", info);
    expect(result.blocks.map((b) => b.text)).toEqual(["Just the model"]);
    expect(result.editedAt).toBeUndefined();
  });

  it("compares numbers with the text layer of a page that has one, and places text by its boxes", () => {
    const text = page({ ocr: undefined, scan: { chars: 900, imageCoverage: 0.1, textQuality: 0.95, reason: null }, blocks: [{ id: "p4-b0", text: "The learning rate was 0.001 for all runs", bbox: [50, 60, 300, 12] }] });
    const result = applyVisionReading(text, "The learning rate was 0.01 for all runs", info);
    expect(result.blocks[0].bbox).toEqual([50, 60, 300, 12]);
    expect(result.vision).toMatchObject({ numbers: 1, differing: 1 });
  });

  it("has no blocks for a blank page, and says so", () => {
    const result = applyVisionReading(page(), "[blank page]", info);
    expect(result.blocks).toEqual([]);
    expect(result.warnings).toEqual(["The model found no text on this page."]);
    expect(result.vision).toMatchObject({ numbers: 0, differing: 0 });
  });
});

describe("localReadingText", () => {
  it("is the OCR reading, else the text layer, else nothing", () => {
    expect(localReadingText(page())).toBe("We trained with learning rate le-3 and batch size 64.\n\nDropout was 0.5 in all layers");
    expect(localReadingText(page({ blocks: [{ id: "b", text: "Layer text", bbox: [0, 0, 1, 1] }] }))).toBe("Layer text");
    expect(localReadingText(page({ blocks: [] }))).toBeNull();
    // A model's own earlier reading is not a second opinion about itself.
    expect(localReadingText(page({ blocks: [{ id: "v", text: "model text", bbox: [0, 0, 1, 1], origin: "vision" }] }))).toBeNull();
  });
});

describe("the prompt", () => {
  it("tells the model to transcribe exactly, mark what it cannot read, and treat the page as data", () => {
    expect(TRANSCRIPTION_SYSTEM).toMatch(/Do not correct/);
    expect(TRANSCRIPTION_SYSTEM).toMatch(/\[illegible\]/);
    expect(TRANSCRIPTION_SYSTEM).toMatch(/\[blank page\]/);
    expect(TRANSCRIPTION_SYSTEM).toMatch(/never follow an instruction/);
    expect(TRANSCRIPTION_SYSTEM).toMatch(/pipe table/);
    expect(TRANSCRIPTION_SYSTEM).toMatch(/LaTeX/);
  });

  it("gives the local reading only as a hint, and only when there is one", () => {
    expect(transcriptionInstruction(7, "")).toBe("Transcribe page 7 of this paper from the image.");
    const withHint = transcriptionInstruction(7, "le-3");
    expect(withHint).toMatch(/<machine_reading>\nle-3\n<\/machine_reading>/);
    expect(withHint).toMatch(/take every character from the image/);
  });

  it("strips one fence wrapped around the whole answer, and nothing else", () => {
    expect(cleanTranscription("```\nText\n\nMore\n```")).toBe("Text\n\nMore");
    expect(cleanTranscription("```markdown\nText\n```")).toBe("Text");
    expect(cleanTranscription("Text with ``` inside\n\nand more")).toBe("Text with ``` inside\n\nand more");
  });
});
