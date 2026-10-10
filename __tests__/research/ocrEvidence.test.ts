import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chunkMethod, documentChunks } from "@/lib/research/extraction/chunks";
import { alignExtractionEvidence, chunkSchema, validateExtractionEvidence, verifyEvidence } from "@/lib/research/extraction/evidence";
import { readingNote, stagePrompt } from "@/lib/research/extraction/prompts/stages";
import { confirmReadings, markImageReadings, readFromImages, readingsToCheck } from "@/lib/research/reconciliation/ocrReview";
import { DEFAULT_OCR_PREFERENCES, OCR_PREFERENCES_KEY, readOcrPreferences, writeOcrPreferences } from "@/lib/research/ocrPreferences";
import { currentWorkerCount, ocrAssetBase, usesBundledLanguages, workerCount } from "@/lib/dataHub/parse/ocr/ocrAssets";
import { MAX_RENDER_PIXELS, renderScale } from "@/lib/dataHub/parse/ocr/renderScale";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import type { EvidenceRef, Experiment, PaperDocument, PaperPage } from "@/lib/research/types";

const HASH = "1".repeat(64);
const ref = (method: EvidenceRef["method"], over: Partial<EvidenceRef> = {}): EvidenceRef => ({ documentId: "paper", documentHash: HASH, page: 1, blockId: "p1-o0", start: 0, end: 6, quote: "le-3 !", method, ...over });

describe("chunks", () => {
  const doc = (source: PaperDocument["source"]) => ({ id: "paper", hash: HASH, source }) as PaperDocument;
  const block = (over: Partial<PaperPage["blocks"][number]> = {}): PaperPage["blocks"][number] => ({ id: "p1-b0", text: "Learning rate 0.001", bbox: [0, 0, 1, 1], ...over });

  it("takes a chunk's method from what produced its block", () => {
    expect(chunkMethod(doc("pdf"), block())).toBe("text");
    expect(chunkMethod(doc("pdf"), block({ origin: "ocr" }))).toBe("ocr");
    expect(chunkMethod(doc("pdf"), block({ origin: "vision" }))).toBe("vision");
    expect(chunkMethod(doc("pdf"), block({ origin: "manual" }))).toBe("manual");
    expect(chunkMethod(doc("manual"), block())).toBe("manual");
    expect(chunkMethod(doc("arxiv"), block())).toBe("text");
  });

  it("gives a page that has both its own text and OCR text chunks of both methods", () => {
    const page: PaperPage = { page: 1, width: 1, height: 1, rotation: 0, needsOcr: false, warnings: [], blocks: [block(), block({ id: "p1-o0", text: "Dropout is 0.5", origin: "ocr" })] };
    expect(documentChunks(doc("pdf"), [page]).map((c) => [c.blockId, c.method])).toEqual([["p1-b0", "text"], ["p1-o0", "ocr"]]);
  });
});

describe("evidence from OCR text", () => {
  const chunk = { documentId: "paper", documentHash: HASH, page: 1, blockId: "p1-o0", start: 0, text: "rate le-3 !", method: "ocr" as const };

  it("accepts ocr and vision chunks in a task request", () => {
    expect(chunkSchema.safeParse({ ...chunk, method: "ocr" }).success).toBe(true);
    expect(chunkSchema.safeParse({ ...chunk, method: "vision" }).success).toBe(true);
    expect(chunkSchema.safeParse({ ...chunk, method: "scribble" }).success).toBe(false);
  });

  it("verifies a quote against the OCR text exactly as stored, misreads included", () => {
    expect(() => verifyEvidence(ref("ocr", { start: 5, end: 10, quote: "le-3 " }), [chunk])).not.toThrow();
  });

  it("refuses a quote that corrects the OCR text, or that claims another method", () => {
    expect(() => verifyEvidence(ref("ocr", { start: 5, end: 9, quote: "1e-3" }), [chunk])).toThrow();
    expect(() => verifyEvidence(ref("text", { start: 5, end: 9, quote: "le-3" }), [chunk])).toThrow();
    expect(() => verifyEvidence(ref("manual", { start: 5, end: 9, quote: "le-3" }), [chunk])).toThrow();
  });

  it("derives offsets for an OCR quote from the chunk, as for any other", () => {
    const data = { title: "", authors: [], experiments: [], figures: [], diagnostics: [], facts: [{ experimentId: "e", path: "learningRate", valueJson: "0.001", unit: "", evidence: [ref("ocr", { start: 0, end: 4, quote: "le-3" })] }] };
    const aligned = alignExtractionEvidence(data, [chunk]);
    expect(aligned.facts[0].evidence[0].start).toBe(5);
    expect(() => validateExtractionEvidence(aligned, [chunk])).not.toThrow();
  });
});

describe("the extraction prompt", () => {
  it("names all four methods", () => {
    expect(stagePrompt("training")).toContain("(text, manual, ocr or vision)");
  });

  it("adds the recognition-error note only to batches that hold text read from images", () => {
    expect(readingNote([{ method: "text" }, { method: "manual" }])).toBe("");
    expect(readingNote([])).toBe("");
    for (const method of ["ocr", "vision"]) {
      const note = readingNote([{ method: "text" }, { method: method }]);
      expect(note).toContain("recognition errors");
      expect(note).toContain("le-3");
      expect(note).toMatch(/never correct a quote/);
    }
  });
});

describe("markImageReadings", () => {
  const value = (method: EvidenceRef["method"][], over: Record<string, unknown> = {}) => ({
    effectiveValue: 0.001, origin: "reported", status: "accepted", reportedCandidates: [], evidence: method.map((m) => ref(m)), defaultRule: null, derivation: null, overrides: [], ...over,
  });
  const experiment = (parameters: Record<string, ReturnType<typeof value>>) => ({ id: "exp", parameters }) as unknown as Experiment;

  it("recognises evidence that was read entirely from page images", () => {
    expect(readFromImages([ref("ocr")])).toBe(true);
    expect(readFromImages([ref("ocr"), ref("vision")])).toBe(true);
    expect(readFromImages([ref("ocr"), ref("text")])).toBe(false);
    expect(readFromImages([ref("manual")])).toBe(false);
    expect(readFromImages([])).toBe(false);
  });

  it("marks a reported value whose only evidence is OCR as needing review", () => {
    const result = markImageReadings(experiment({ learningRate: value(["ocr"]), batchSize: value(["text"]), epochs: value(["text", "ocr"]) }));
    expect(result.parameters.learningRate.status).toBe("needs-review");
    expect(result.parameters.batchSize.status).toBe("accepted");
    expect(result.parameters.epochs.status).toBe("accepted");
  });

  it("leaves conflicts, blocked fields, defaults and a reader's own overrides alone", () => {
    const e = experiment({
      a: value(["ocr"], { status: "conflict" }), b: value(["ocr"], { status: "blocking" }),
      c: value(["ocr"], { origin: "dlway-default" }), d: value(["ocr"], { origin: "user-override" }),
    });
    expect(markImageReadings(e)).toBe(e);
  });

  it("returns the same experiment when nothing was read from images", () => {
    const e = experiment({ batchSize: value(["text"]) });
    expect(markImageReadings(e)).toBe(e);
  });

  it("does not change its input", () => {
    const e = experiment({ learningRate: value(["ocr"]) });
    const before = JSON.stringify(e);
    markImageReadings(e);
    expect(JSON.stringify(e)).toBe(before);
  });

  it("keeps a confirmation when a new analysis reads the same value again", () => {
    const previous = experiment({ learningRate: value(["ocr"], { confirmedAt: 99 }) });
    const result = markImageReadings(experiment({ learningRate: value(["ocr"]) }), previous);
    expect(result.parameters.learningRate.status).toBe("accepted");
    expect((result.parameters.learningRate as { confirmedAt?: number }).confirmedAt).toBe(99);
  });

  it("asks again when the value changed since it was confirmed", () => {
    const previous = experiment({ learningRate: value(["ocr"], { confirmedAt: 99, effectiveValue: 0.01 }) });
    const result = markImageReadings(experiment({ learningRate: value(["ocr"]) }), previous);
    expect(result.parameters.learningRate.status).toBe("needs-review");
    expect((result.parameters.learningRate as { confirmedAt?: number }).confirmedAt).toBeUndefined();
  });

  it("lists what waits for review, and confirms exactly what it is told to", () => {
    const experiments = [experiment({ learningRate: value(["ocr"], { status: "needs-review" }), weightDecay: value(["ocr"], { status: "needs-review" }), batchSize: value(["text"]) })];
    const waiting = readingsToCheck(experiments);
    expect(waiting).toEqual([{ experimentId: "exp", path: "learningRate" }, { experimentId: "exp", path: "weightDecay" }]);

    const once = confirmReadings(experiments, [waiting[0]], 5);
    expect(once[0].parameters.learningRate).toMatchObject({ status: "accepted", confirmedAt: 5 });
    expect(once[0].parameters.weightDecay.status).toBe("needs-review");
    expect(readingsToCheck(once)).toEqual([waiting[1]]);

    const all = confirmReadings(experiments, waiting, 6);
    expect(readingsToCheck(all)).toEqual([]);
    expect(experiments[0].parameters.learningRate.status).toBe("needs-review"); // the input is untouched
  });

  it("does not confirm a value that was not waiting", () => {
    const experiments = [experiment({ batchSize: value(["text"]) })];
    expect(confirmReadings(experiments, [{ experimentId: "exp", path: "batchSize" }], 1)[0].parameters.batchSize).not.toHaveProperty("confirmedAt");
  });
});

describe("OCR preferences", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("reads scanned pages automatically, in English, until told otherwise", () => {
    expect(readOcrPreferences()).toEqual({ auto: true, languages: ["eng"] });
  });

  it("remembers what was chosen", () => {
    writeOcrPreferences({ auto: false, languages: ["deu", "eng"] });
    expect(readOcrPreferences()).toEqual({ auto: false, languages: ["deu", "eng"] });
  });

  it("falls back to the defaults for anything it cannot use", () => {
    localStorage.setItem(OCR_PREFERENCES_KEY, "not json");
    expect(readOcrPreferences()).toEqual(DEFAULT_OCR_PREFERENCES);
    localStorage.setItem(OCR_PREFERENCES_KEY, JSON.stringify({ auto: "yes", languages: ["../etc/passwd", 7, "ENG"] }));
    expect(readOcrPreferences()).toEqual(DEFAULT_OCR_PREFERENCES);
  });

  it("keeps a valid setting when the other is invalid, and caps the language list", () => {
    localStorage.setItem(OCR_PREFERENCES_KEY, JSON.stringify({ auto: false, languages: "eng" }));
    expect(readOcrPreferences()).toEqual({ auto: false, languages: ["eng"] });
    localStorage.setItem(OCR_PREFERENCES_KEY, JSON.stringify({ auto: true, languages: ["eng", "deu", "fra", "spa", "ita", "por"] }));
    expect(readOcrPreferences().languages).toHaveLength(4);
  });
});

describe("OCR assets and sizing", () => {
  it("serves the engine from a versioned path on this origin, when it is installed", () => {
    const before = process.env.NEXT_PUBLIC_TESSERACT_BUNDLE;
    try {
      process.env.NEXT_PUBLIC_TESSERACT_BUNDLE = "abc123";
      expect(ocrAssetBase("https://dlway.test")).toBe("https://dlway.test/tesseract/abc123");
      delete process.env.NEXT_PUBLIC_TESSERACT_BUNDLE;
      expect(ocrAssetBase("https://dlway.test")).toBeNull();
      process.env.NEXT_PUBLIC_TESSERACT_BUNDLE = "";
      expect(ocrAssetBase("https://dlway.test")).toBeNull();
    } finally {
      if (before === undefined) delete process.env.NEXT_PUBLIC_TESSERACT_BUNDLE;
      else process.env.NEXT_PUBLIC_TESSERACT_BUNDLE = before;
    }
  });

  it("serves only English from the app; any other language is downloaded", () => {
    expect(usesBundledLanguages(["eng"])).toBe(true);
    expect(usesBundledLanguages(["deu"])).toBe(false);
    expect(usesBundledLanguages(["eng", "deu"])).toBe(false);
    expect(usesBundledLanguages([])).toBe(false);
  });

  it("reads one page at a time on a phone or a small machine, and up to four on a big one", () => {
    expect(workerCount({ cores: 8, mobile: true })).toBe(1);
    expect(workerCount({ cores: 8, memoryGb: 2, mobile: false })).toBe(1);
    expect(workerCount({ cores: 1, mobile: false })).toBe(1);
    expect(workerCount({ cores: 4, memoryGb: 8, mobile: false })).toBe(2);
    expect(workerCount({ cores: 16, mobile: false })).toBe(4);
    expect(workerCount({ cores: 64, memoryGb: 8, mobile: false })).toBe(4);
  });

  it("always answers with a usable count, in a browser or not", () => {
    const count = currentWorkerCount();
    expect(Number.isInteger(count)).toBe(true);
    expect(count).toBeGreaterThanOrEqual(1);
    expect(count).toBeLessThanOrEqual(4);
  });

  it("renders at the resolution asked for, unless the page would then be too large", () => {
    expect(renderScale(612, 792, 300)).toBeCloseTo(300 / 72);
    expect(renderScale(612, 792, 150)).toBeCloseTo(150 / 72);
    const poster = renderScale(3000, 4000, 300);
    expect(poster).toBeLessThan(300 / 72);
    expect(3000 * poster * (4000 * poster)).toBeLessThanOrEqual(MAX_RENDER_PIXELS + 1);
  });
});
